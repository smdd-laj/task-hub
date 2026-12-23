import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { validateRecord } from "../scripts/board-store.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "bin", "taskhub.mjs")

function tmpDir(t, prefix = "taskhub-wa-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function parseOut(stdout) {
  try {
    return JSON.parse(stdout)
  } catch {
    return null
  }
}

function runCliAsync(home, args, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, USERPROFILE: home, HOME: home, ...extraEnv }
    })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk)
    })
    child.on("close", (code) => {
      resolve({ status: code, stdout, stderr, json: parseOut(stdout) })
    })
  })
}

function gitBinDir() {
  const names = process.platform === "win32" ? ["git.exe", "git.cmd", "git"] : ["git"]
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue
    for (const name of names) {
      if (fs.existsSync(path.join(dir, name))) return dir
    }
  }
  return ""
}

function isolatedPath(home) {
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })
  const gitDir = gitBinDir()
  assert.ok(gitDir, "git executable directory found")
  const dirs = [gitDir, emptyBin]
  if (process.platform === "win32") {
    const sys32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32")
    if (fs.existsSync(sys32)) dirs.push(sys32)
  }
  return dirs.join(path.delimiter)
}

function makeRepo(t, baseDir, name = "demo") {
  const repoDir = path.join(baseDir, name)
  fs.mkdirSync(repoDir, { recursive: true })
  const git = (args, cwd = repoDir) => spawnSync("git", args, { cwd, encoding: "utf8" })
  assert.equal(git(["init", "-q"]).status, 0)
  assert.equal(git(["config", "user.email", "test@example.com"]).status, 0)
  assert.equal(git(["config", "user.name", "test"]).status, 0)
  fs.writeFileSync(path.join(repoDir, "a.txt"), "hello\n")
  assert.equal(git(["add", "."]).status, 0)
  assert.equal(git(["commit", "-q", "-m", "init"]).status, 0)
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim()
  return { repoDir, branch, git }
}

function legacyPayload(tasks) {
  return JSON.stringify({ version: 1, tasks }, null, 2) + "\n"
}

function recordFixture(over = {}) {
  return {
    version: 1,
    id: "task-wk1",
    title: "Worker Add",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadW",
    workers: [],
    links: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function startFakeSessionServer(t, handler) {
  let hits = 0
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
    })
    req.on("end", () => {
      hits++
      requests.push({ method: req.method, url: req.url, body })
      const result = handler(req, body) || { status: 404, body: { error: "not-found" } }
      res.writeHead(result.status || 200, { "content-type": "application/json" })
      res.end(JSON.stringify(result.body))
    })
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  t.after(() => {
    try {
      server.close()
    } catch {}
  })
  return { port: server.address().port, get hits() { return hits }, requests }
}

async function setup(t, { handler, recordOver = {}, backupAsFile = false } = {}) {
  const home = tmpDir(t, "taskhub-wa-home-")
  const base = tmpDir(t, "taskhub-wa-base-")
  const { repoDir, branch, git } = makeRepo(t, base, "demo")
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const boardBackup = path.join(taskHub, "board", "backup")
  fs.mkdirSync(boardTasks, { recursive: true })
  if (backupAsFile) fs.writeFileSync(boardBackup, "not-a-dir\n")

  fs.writeFileSync(
    path.join(taskHub, "repos.json"),
    JSON.stringify({ repos: [{ alias: "demo", path: repoDir, base: branch }] }, null, 2) + "\n"
  )

  const record = recordFixture(recordOver)
  if (recordOver.workers === undefined) {
    record.workers = [
      { sessionId: "ses_existing", label: "旧工人", project: "old", directory: path.join(home, "old-worker"), role: "helper" }
    ]
  }
  const recordPath = path.join(boardTasks, record.id + ".json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)

  const legacyText = legacyPayload([{ id: "task-old", title: "旧", status: "active", coordinator: "ses_old", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacyText)

  const fake = await startFakeSessionServer(t, handler || (() => ({ body: { data: { id: "ses_worker01" } } })))
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ desktopLocalPort: fake.port, projects: [] }))

  const env = { PATH: isolatedPath(home) }
  const wtPath = (slug) => path.join(base, "demo--worktrees", slug)
  return { home, base, repoDir, branch, git, taskHub, boardTasks, boardBackup, record, recordPath, recordText, legacyText, fake, settings, env, wtPath }
}

const baseArgs = ["worker-add", "--task", "task-wk1", "--session", "ses_leadW", "--repo", "demo", "--branch", "feature/w1"]

test("worker-add --dry-run prints a full plan without worktree/session/record side effects", async (t) => {
  const fx = await setup(t)
  const res = await runCliAsync(
    fx.home,
    [...baseArgs, "--project", "proj1", "--label", "自定义标签", "--dry-run"],
    fx.env
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  const j = res.json
  assert.equal(j.dryRun, true)
  assert.equal(j.task, "task-wk1")
  assert.equal(j.repo, "demo")
  assert.equal(j.worktree.path, fx.wtPath("w1"))
  assert.equal(j.worktree.branch, "feature/w1")
  assert.equal(j.worktree.baseRef, fx.branch)
  assert.match(j.worktree.fetchNote, /fetch skipped/)
  assert.equal(j.session.title, "task-wk1 · 自定义标签")
  assert.equal(j.session.agent, "分档开发主代理")
  assert.deepEqual(j.worker, { label: "自定义标签", project: "proj1", directory: fx.wtPath("w1") })
  assert.equal(j.rev, 2)

  assert.equal(fx.fake.hits, 0)
  assert.equal(fs.existsSync(fx.wtPath("w1")), false)
  assert.equal(fs.existsSync(fx.boardBackup), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
})

test("worker-add invalid params and --dry-run do not fetch; real run still fetches origin", async (t) => {
  const fx = await setup(t)
  assert.equal(fx.git(["remote", "add", "origin", fx.repoDir], fx.repoDir).status, 0)
  const remoteRef = "refs/remotes/origin/" + fx.branch
  const hasRemoteRef = () => fx.git(["rev-parse", "--verify", remoteRef], fx.repoDir).status === 0
  assert.equal(hasRemoteRef(), false, "fresh repo should not have origin tracking ref yet")

  // 不依赖 repo 的参数错误应在 prepareWorktree（及 fetch）之前拒绝
  const emptyProject = await runCliAsync(fx.home, [...baseArgs, "--project", ""], fx.env)
  assert.notEqual(emptyProject.status, 0)
  assert.equal(emptyProject.json.error, "missing-fields")
  assert.equal(hasRemoteRef(), false)
  const longLabel = await runCliAsync(fx.home, [...baseArgs, "--label", "x".repeat(121)], fx.env)
  assert.notEqual(longLabel.status, 0)
  assert.equal(longLabel.json.error, "invalid-record")
  assert.equal(hasRemoteRef(), false)
  assert.equal(fs.existsSync(fx.wtPath("w1")), false)
  assert.equal(fx.fake.hits, 0)

  // dry-run 不 fetch、不联网；plan 注明以本地 refs 为准
  const dry = await runCliAsync(fx.home, [...baseArgs, "--dry-run"], fx.env)
  assert.equal(dry.status, 0, dry.stdout + dry.stderr)
  assert.equal(dry.json.dryRun, true)
  assert.match(dry.json.worktree.fetchNote, /fetch skipped/)
  assert.equal(hasRemoteRef(), false, "dry-run must not run git fetch")
  assert.equal(fs.existsSync(fx.wtPath("w1")), false)
  assert.equal(fx.fake.hits, 0)

  // 真跑仍 fetch（origin tracking ref 出现且 baseRef 用 origin/<base>）
  const real = await runCliAsync(fx.home, baseArgs, fx.env)
  assert.equal(real.status, 0, real.stdout + real.stderr)
  assert.equal(hasRemoteRef(), true, "real run should fetch origin")
  assert.equal(real.json.worktree.baseRef, "origin/" + fx.branch)
  assert.equal(fs.existsSync(fx.wtPath("w1")), true)
  assert.equal(fx.fake.hits, 1)
})

test("worker-add creates worktree + session and appends worker to thin record (defaults + overrides)", async (t) => {
  let seq = 0
  const ids = ["ses_worker01", "ses_worker02"]
  const fx = await setup(t, {
    handler: () => ({ body: { data: { id: ids[seq++] || "ses_workerExtra" } } })
  })

  const first = await runCliAsync(fx.home, baseArgs, fx.env)
  assert.equal(first.status, 0, first.stdout + first.stderr)
  const j1 = first.json
  assert.equal(j1.task, "task-wk1")
  assert.equal(j1.worktree.path, fx.wtPath("w1"))
  assert.equal(j1.worktree.branch, "feature/w1")
  assert.equal(j1.worktree.baseRef, fx.branch)
  assert.ok(j1.worktree.head && j1.worktree.head.length >= 4)
  assert.deepEqual(j1.worker, {
    sessionId: "ses_worker01",
    label: "demo · feature/w1",
    directory: fx.wtPath("w1")
  })
  assert.equal("role" in j1.worker, false)
  assert.equal(j1.record.rev, 2)
  assert.ok(Number.isInteger(j1.record.updatedAt) && j1.record.updatedAt > fx.record.updatedAt)
  assert.deepEqual(j1.session, { agent: "分档开发主代理", via: "http" })

  assert.equal(fx.fake.hits, 1)
  const sent1 = JSON.parse(fx.fake.requests[0].body)
  assert.equal(sent1.title, "task-wk1 · demo · feature/w1")
  assert.equal(sent1.agent, "分档开发主代理")
  assert.equal(path.resolve(sent1.location.directory), path.resolve(fx.wtPath("w1")))

  assert.equal(fs.existsSync(fx.wtPath("w1")), true)
  assert.equal(fs.readFileSync(path.join(fx.wtPath("w1"), "a.txt"), "utf8").replace(/\r\n/g, "\n"), "hello\n")

  const recordAfterFirst = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(validateRecord(recordAfterFirst), [])
  assert.equal(recordAfterFirst.rev, 2)
  assert.equal(recordAfterFirst.leadSessionId, "ses_leadW")
  assert.equal(recordAfterFirst.title, "Worker Add")
  assert.deepEqual(recordAfterFirst.constraints, ["c1"])
  assert.equal(recordAfterFirst.statusLine, "推进中")
  assert.equal(recordAfterFirst.createdAt, fx.record.createdAt)
  assert.equal(recordAfterFirst.workers.length, 2)
  assert.deepEqual(recordAfterFirst.workers[0], fx.record.workers[0])
  assert.deepEqual(recordAfterFirst.workers[1], j1.worker)
  assert.equal("role" in recordAfterFirst.workers[1], false)

  const backupAfterFirst = path.join(fx.boardBackup, "task-wk1.bak")
  assert.equal(fs.readFileSync(backupAfterFirst, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)

  const firstRecordText = fs.readFileSync(fx.recordPath, "utf8")
  const second = await runCliAsync(
    fx.home,
    [
      "worker-add", "--task", "task-wk1", "--session", "ses_leadW", "--repo", "demo",
      "--branch", "hotfix/w2", "--base", fx.branch, "--expect-rev", "2",
      "--agent", "信箱调度", "--title", "自定义会话", "--label", "自定义Label", "--project", "projX"
    ],
    fx.env
  )
  assert.equal(second.status, 0, second.stdout + second.stderr)
  const j2 = second.json
  assert.equal(j2.worktree.path, fx.wtPath("w2"))
  assert.equal(j2.worktree.branch, "hotfix/w2")
  assert.equal(j2.worktree.baseRef, fx.branch)
  assert.deepEqual(j2.worker, {
    sessionId: "ses_worker02",
    label: "自定义Label",
    project: "projX",
    directory: fx.wtPath("w2")
  })
  assert.equal(j2.record.rev, 3)
  assert.deepEqual(j2.session, { agent: "信箱调度", via: "http" })
  assert.equal(fx.fake.hits, 2)
  const sent2 = JSON.parse(fx.fake.requests[1].body)
  assert.equal(sent2.title, "自定义会话")
  assert.equal(sent2.agent, "信箱调度")
  assert.equal(path.resolve(sent2.location.directory), path.resolve(fx.wtPath("w2")))
  assert.equal(fs.existsSync(fx.wtPath("w2")), true)

  const recordAfterSecond = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(validateRecord(recordAfterSecond), [])
  assert.equal(recordAfterSecond.rev, 3)
  assert.equal(recordAfterSecond.workers.length, 3)
  assert.deepEqual(recordAfterSecond.workers[1], j1.worker)
  assert.deepEqual(recordAfterSecond.workers[2], j2.worker)
  assert.equal(fs.readFileSync(backupAfterFirst, "utf8"), firstRecordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
})

test("worker-add validation errors fail non-zero with no worktree/session/record side effects", async (t) => {
  const fx = await setup(t, { handler: () => ({ body: { data: { id: "ses_shouldnot" } } }) })
  const notGit = path.join(fx.home, "not-a-git")
  fs.mkdirSync(notGit, { recursive: true })
  const longLabel = "x".repeat(121)

  const cases = [
    ["wrong session", ["--session", "ses_other"], "lead-mismatch"],
    ["wrong expect-rev", ["--expect-rev", "9"], "rev-conflict"],
    ["non-int expect-rev", ["--expect-rev", "abc"], "bad-arg"],
    ["unknown repo", ["--repo", "nope"], "repo-unknown"],
    ["non-git repo", ["--repo", notGit], "repo-not-git-root"],
    ["bad branch", ["--branch", "main"], "bad-branch"],
    ["bad agent", ["--agent", "not-an-agent"], "bad-agent"],
    ["missing record", ["--task", "task-nope"], "record-not-found"],
    ["bad task id", ["--task", "BAD_ID"], "bad-task"],
    ["label too long", ["--label", longLabel], "invalid-record"],
    ["empty project", ["--project", ""], "missing-fields"],
    ["empty label", ["--label", ""], "missing-fields"],
    ["empty title", ["--title", ""], "missing-fields"],
    ["missing repo flag", ["--repo"], "missing-fields"]
  ]
  for (const [name, extra, expected] of cases) {
    const args = [...baseArgs, ...extra]
    const res = await runCliAsync(fx.home, args, fx.env)
    assert.notEqual(res.status, 0, name + " should fail: " + res.stdout)
    assert.equal(res.json && res.json.error, expected, name + ": " + res.stdout + res.stderr)
    assert.equal(fx.fake.hits, 0, name + " must not create session")
    assert.equal(fs.existsSync(fx.wtPath("w1")), false, name + " must not create worktree")
    assert.equal(fs.existsSync(fx.boardBackup), false, name + " must not write backup")
    assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText, name + " must not write record")
    assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
  }

  // 已存在分支：在建 worktree/会话前拒绝
  assert.equal(fx.git(["branch", "feature/taken"], fx.repoDir).status, 0)
  const taken = await runCliAsync(fx.home, [...baseArgs.slice(0, -1), "feature/taken"], fx.env)
  assert.notEqual(taken.status, 0)
  assert.equal(taken.json.error, "branch-exists")
  assert.equal(fx.fake.hits, 0)
  assert.equal(fs.existsSync(fx.wtPath("taken")), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("worker-add session failure leaves worktree (not rolled back) and record untouched", async (t) => {
  const fx = await setup(t, { handler: () => ({ status: 500, body: { error: "boom" } }) })
  const res = await runCliAsync(fx.home, baseArgs, fx.env)
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "session-create-failed")
  assert.ok(res.json.detail.includes(fx.wtPath("w1")), "detail should include worktree path: " + res.json.detail)
  assert.match(res.json.detail, /boom|HTTP 500|create-failed/)
  assert.equal(fx.fake.hits, 1)
  assert.equal(fs.existsSync(fx.wtPath("w1")), true)
  assert.equal(fs.existsSync(fx.boardBackup), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("worker-add duplicate sessionId fails without record write (worktree remains)", async (t) => {
  const fx = await setup(t, { handler: () => ({ body: { data: { id: "ses_existing" } } }) })
  const res = await runCliAsync(fx.home, baseArgs, fx.env)
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "duplicate-session")
  assert.ok(res.json.detail.includes("ses_existing"))
  assert.ok(res.json.detail.includes(fx.wtPath("w1")))
  assert.equal(fx.fake.hits, 1)
  assert.equal(fs.existsSync(fx.wtPath("w1")), true)
  assert.equal(fs.existsSync(fx.boardBackup), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("worker-add record write failure keeps old record and reports sessionId + worktree path", async (t) => {
  const fx = await setup(t, {
    backupAsFile: true,
    handler: () => ({ body: { data: { id: "ses_workerRecFail" } } })
  })
  const res = await runCliAsync(fx.home, baseArgs, fx.env)
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "backup-failed")
  assert.ok(res.json.detail.includes("sessionId=ses_workerRecFail"), res.json.detail)
  assert.ok(res.json.detail.includes(fx.wtPath("w1")), res.json.detail)
  assert.equal(fx.fake.hits, 1)
  assert.equal(fs.existsSync(fx.wtPath("w1")), true)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(fx.boardBackup, "utf8"), "not-a-dir\n")
})

test("worker-add allows board operator (whitelist) to append worker; strangers still rejected", async (t) => {
  const fx = await setup(t, {
    handler: () => ({ body: { data: { id: "ses_opWorker01" } } })
  })
  fs.writeFileSync(
    path.join(fx.taskHub, "operators.json"),
    JSON.stringify(
      { version: 1, operators: [{ sessionId: "ses_opW", label: "看板管家", addedAt: 1700000000000 }] },
      null,
      2
    ) + "\n"
  )

  const stranger = await runCliAsync(
    fx.home,
    ["worker-add", "--task", "task-wk1", "--session", "ses_stranger", "--repo", "demo", "--branch", "feature/w1-bad"],
    fx.env
  )
  assert.notEqual(stranger.status, 0)
  assert.equal(stranger.json.error, "lead-mismatch")
  assert.ok(stranger.json.detail.includes("看板管家"), stranger.json.detail)
  assert.equal(fx.fake.hits, 0)
  assert.equal(fs.existsSync(fx.wtPath("w1-bad")), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)

  const res = await runCliAsync(
    fx.home,
    ["worker-add", "--task", "task-wk1", "--session", "ses_opW", "--repo", "demo", "--branch", "feature/w1-op"],
    fx.env
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.by, "operator")
  assert.equal(res.json.record.rev, 2)
  assert.equal(res.json.worker.sessionId, "ses_opWorker01")
  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.leadSessionId, "ses_leadW")
  assert.equal(record.rev, 2)
  assert.equal(record.workers.length, 2)
  assert.equal(record.workers[1].sessionId, "ses_opWorker01")
  assert.equal(fs.readFileSync(path.join(fx.boardBackup, "task-wk1.bak"), "utf8"), fx.recordText)
})

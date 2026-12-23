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

function tmpDir(t, prefix = "taskhub-p2-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function parseOut(stdout) {
  let json = null
  try {
    json = JSON.parse(stdout)
  } catch {}
  return json
}

function runCli(home, args, extraEnv = {}) {
  const env = { ...process.env, USERPROFILE: home, HOME: home, ...extraEnv }
  const res = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: parseOut(res.stdout) }
}

/** 测试进程内起了假 HTTP 服务时必须异步 spawn，不能用 spawnSync 堵住事件循环。 */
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

function legacyPayload(tasks) {
  return JSON.stringify({ version: 1, tasks }, null, 2) + "\n"
}

function recordFixture(over = {}) {
  return {
    version: 1,
    id: "task-p2a",
    title: "Phase2 A",
    goal: "g",
    acceptance: "a",
    constraints: [],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadA",
    workers: [{ sessionId: "ses_wA", label: "工人A", project: "proj", role: "helper" }],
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
      const result = handler(req, body)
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

test("legacy write commands are deprecated (non-zero, no tasks.json writes)", (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧任务", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const siteDir = path.join(home, "fake-site")

  const cases = [
    ["board-add", "--task", "task-old1", "--repo", "demo"],
    ["repo-record", "--task", "task-old1", "--repo", "demo", "--path", home, "--branch", "feature/x"],
    ["member-add", "--task", "task-old1", "--session", "ses_new1", "--title", "t"],
    ["coordinator", "--task", "task-old1", "--session", "ses_new1"],
    ["board-gen", "--all"],
    ["board-gen", "--all", "--site", siteDir]
  ]
  for (const args of cases) {
    const res = runCli(home, args)
    assert.notEqual(res.status, 0, args.join(" "))
    assert.equal(res.json && res.json.error, "deprecated", args.join(" "))
    assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy, args.join(" "))
  }
  assert.equal(fs.existsSync(siteDir), false)
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
})

test("new task-create dry-run plans only; no dir, session, or record", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const fake = await startFakeSessionServer(t, () => ({ body: { data: { id: "ses_shouldnot" } } }))
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const settingsRaw = JSON.stringify({ desktopLocalPort: fake.port, projects: [] })
  fs.writeFileSync(settings, settingsRaw)
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  const res = runCli(
    home,
    ["task-create", "--title", "新任务", "--goal", "目标", "--accept", "验收", "--constraints-json", '["约束一"]', "--dry-run"],
    { PATH: emptyBin }
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.dryRun, true)
  assert.match(res.json.id, /^task-[a-z0-9-]+$/)
  assert.equal(res.json.title, "新任务")
  assert.equal(res.json.status, "active")
  assert.equal(res.json.statusLine, "待负责人补写")
  assert.deepEqual(res.json.constraints, ["约束一"])
  assert.deepEqual(res.json.workers, [])
  assert.deepEqual(res.json.links, [])
  assert.equal(fake.hits, 0)
  assert.equal(fs.existsSync(path.join(taskHub, "tasks", res.json.id)), false)
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
  assert.equal(fs.readFileSync(settings, "utf8"), settingsRaw)
})

test("new task-create creates minimal dir + lead session via HTTP + first record (no old docs)", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const fake = await startFakeSessionServer(t, (req, body) => {
    if (req.method === "POST" && req.url === "/api/session") return { body: { data: { id: "ses_fakeLead01" } } }
    return { status: 404, body: { error: "not-found" } }
  })
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ desktopLocalPort: fake.port, projects: [] }))
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  const res = await runCliAsync(
    home,
    ["task-create", "--title", "新任务", "--goal", "目标", "--accept", "验收", "--constraints-json", '["c1","c2"]'],
    { PATH: emptyBin }
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  const id = res.json.id
  assert.match(id, /^task-[a-z0-9-]+$/)
  assert.equal(res.json.coordinator, "ses_fakeLead01")
  assert.equal(res.json.leadSessionId, "ses_fakeLead01")
  assert.equal(res.json.rev, 1)
  assert.equal(fake.hits, 1)
  const sent = JSON.parse(fake.requests[0].body)
  assert.equal(sent.title, "负责人 · 新任务")
  assert.equal(sent.agent, "信箱调度")
  assert.equal(path.resolve(sent.location.directory), path.resolve(path.join(taskHub, "tasks", id)))

  // 最小任务目录：只有目录，无任何旧文档/子目录/文件
  const taskDir = path.join(taskHub, "tasks", id)
  assert.equal(fs.existsSync(taskDir), true)
  assert.deepEqual(fs.readdirSync(taskDir), [])

  // 首版薄记录
  const recordPath = path.join(taskHub, "board", "tasks", id + ".json")
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"))
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.version, 1)
  assert.equal(record.id, id)
  assert.equal(record.title, "新任务")
  assert.equal(record.goal, "目标")
  assert.equal(record.acceptance, "验收")
  assert.deepEqual(record.constraints, ["c1", "c2"])
  assert.equal(record.status, "active")
  assert.equal(record.statusLine, "待负责人补写")
  assert.equal(record.leadSessionId, "ses_fakeLead01")
  assert.deepEqual(record.workers, [])
  assert.deepEqual(record.links, [])
  assert.equal(record.rev, 1)
  assert.equal(fs.readdirSync(path.join(taskHub, "board", "tasks")).length, 1)

  // 项目已注册进 settings（临时 HOME），旧 tasks.json 未改
  const settingsAfter = JSON.parse(fs.readFileSync(settings, "utf8"))
  assert.equal(settingsAfter.projects.length, 1)
  assert.equal(settingsAfter.projects[0].path, taskDir)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
})

test("new task-create failure paths leave no half-built record or dir", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const fake = await startFakeSessionServer(t, () => ({ status: 500, body: { error: "boom" } }))
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const settingsRaw = JSON.stringify({ desktopLocalPort: fake.port, projects: [] })
  fs.writeFileSync(settings, settingsRaw)
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  // 会话创建失败：不留目录、不留记录、不注册项目
  const failed = await runCliAsync(home, ["task-create", "--title", "失败任务", "--goal", "g", "--accept", "a"], { PATH: emptyBin })
  assert.notEqual(failed.status, 0)
  assert.equal(failed.json.error, "create-failed")
  assert.equal(fake.hits, 1)
  const tasksRoot = path.join(taskHub, "tasks")
  if (fs.existsSync(tasksRoot)) assert.deepEqual(fs.readdirSync(tasksRoot), [])
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
  assert.equal(fs.readFileSync(settings, "utf8"), settingsRaw)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)

  // 非法参数（constraints 超长）：不建目录、不建会话、不写记录
  const hitsBefore = fake.hits
  const tooLong = "x".repeat(301)
  const invalid = await runCliAsync(
    home,
    ["task-create", "--title", "坏参数", "--goal", "g", "--accept", "a", "--constraints-json", JSON.stringify([tooLong])],
    { PATH: emptyBin }
  )
  assert.notEqual(invalid.status, 0)
  assert.equal(invalid.json.error, "invalid-record")
  assert.equal(fake.hits, hitsBefore)
  if (fs.existsSync(tasksRoot)) assert.deepEqual(fs.readdirSync(tasksRoot), [])
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)

  // 缺字段
  const missing = await runCliAsync(home, ["task-create", "--title", "缺验收"], { PATH: emptyBin })
  assert.notEqual(missing.status, 0)
  assert.equal(missing.json.error, "missing-fields")
  assert.equal(fake.hits, hitsBefore)
})

test("task-create rejects sibling prefix dir and tolerates malformed legacy tasks", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacyBad = JSON.stringify({ version: 1, tasks: "not-an-array" }, null, 2) + "\n"
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacyBad)
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  // 前缀绕过：tasks-evil 不在 tasks/ 下，旧 startsWith 会放过，现在必须拒
  const evilDir = path.join(taskHub, "tasks-evil")
  const badDir = runCli(
    home,
    ["task-create", "--title", "t", "--goal", "g", "--accept", "a", "--dir", evilDir],
    { PATH: emptyBin }
  )
  assert.notEqual(badDir.status, 0)
  assert.equal(badDir.json.error, "bad-dir")
  assert.equal(fs.existsSync(evilDir), false)

  // 坏 legacy shape 不崩：dry-run 正常出计划
  const dry = runCli(home, ["task-create", "--title", "t", "--goal", "g", "--accept", "a", "--dry-run"], { PATH: emptyBin })
  assert.equal(dry.status, 0, dry.stdout + dry.stderr)
  assert.equal(dry.json.dryRun, true)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacyBad)

  // 坏 legacy shape 下真实创建仍可完成（HTTP 会话 + 首版记录）
  const fake = await startFakeSessionServer(t, () => ({ body: { data: { id: "ses_malformedLegacy01" } } }))
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ desktopLocalPort: fake.port, projects: [] }))
  const created = await runCliAsync(home, ["task-create", "--title", "坏legacy", "--goal", "g", "--accept", "a"], { PATH: emptyBin })
  assert.equal(created.status, 0, created.stdout + created.stderr)
  assert.equal(created.json.leadSessionId, "ses_malformedLegacy01")
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacyBad)
})

test("task-create --lead-session dry-run plans reuse without dir/session/record/settings writes", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const fake = await startFakeSessionServer(t, () => ({ body: { data: { id: "ses_shouldnot" } } }))
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const settingsRaw = JSON.stringify({ desktopLocalPort: fake.port, projects: [{ id: "keep", path: "C:\\keep" }] })
  fs.writeFileSync(settings, settingsRaw)
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  const res = runCli(
    home,
    ["task-create", "--title", "复用负责人", "--goal", "g", "--accept", "a", "--lead-session", "ses_reuseLead01", "--dry-run"],
    { PATH: emptyBin }
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.dryRun, true)
  assert.equal(res.json.leadSessionId, "ses_reuseLead01")
  assert.equal(res.json.reusedLead, true)
  assert.equal(res.json.agent, "")
  assert.match(res.json.id, /^task-[a-z0-9-]+$/)
  assert.equal(fake.hits, 0)
  assert.equal(fs.existsSync(path.join(taskHub, "tasks", res.json.id)), false)
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
  assert.equal(fs.readFileSync(settings, "utf8"), settingsRaw)
})

test("task-create --lead-session reuses existing session: no session/project created, dir + record written", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const settingsRaw = JSON.stringify({ projects: [{ id: "keep", path: "C:\\keep" }] }, null, 2) + "\n"
  fs.writeFileSync(settings, settingsRaw)
  // PATH 为空且无宿主端口：成功即证明没有调用 opencode/宿主建会话
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  const res = runCli(
    home,
    ["task-create", "--title", "复用任务", "--goal", "目标", "--accept", "验收", "--constraints-json", '["c1"]', "--lead-session", "ses_reuseLead02"],
    { PATH: emptyBin }
  )
  assert.equal(res.status, 0, res.stdout + res.stderr)
  const id = res.json.id
  assert.match(id, /^task-[a-z0-9-]+$/)
  assert.equal(res.json.leadSessionId, "ses_reuseLead02")
  assert.equal(res.json.coordinator, "ses_reuseLead02")
  assert.equal(res.json.reusedLead, true)
  assert.equal(res.json.projectId, "")
  assert.equal(res.json.projectError, "")
  assert.equal(res.json.via, "")
  assert.equal(res.json.rev, 1)

  const taskDir = path.join(taskHub, "tasks", id)
  assert.equal(fs.existsSync(taskDir), true)
  assert.deepEqual(fs.readdirSync(taskDir), [])

  const recordPath = path.join(taskHub, "board", "tasks", id + ".json")
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"))
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.version, 1)
  assert.equal(record.id, id)
  assert.equal(record.title, "复用任务")
  assert.equal(record.goal, "目标")
  assert.equal(record.acceptance, "验收")
  assert.deepEqual(record.constraints, ["c1"])
  assert.equal(record.status, "active")
  assert.equal(record.statusLine, "待负责人补写")
  assert.equal(record.leadSessionId, "ses_reuseLead02")
  assert.deepEqual(record.workers, [])
  assert.deepEqual(record.links, [])
  assert.equal(record.rev, 1)
  assert.equal(fs.readdirSync(path.join(taskHub, "board", "tasks")).length, 1)
  assert.equal(fs.existsSync(path.join(taskHub, "board", "backup", id + ".bak")), false)

  // 不注册空任务项目；旧 tasks.json 与 settings 未改
  assert.equal(fs.readFileSync(settings, "utf8"), settingsRaw)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
})

test("task-create --lead-session rejects bad/missing value and --agent combo with no side effects", async (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-old1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const settings = path.join(home, ".config", "openchamber", "settings.json")
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const settingsRaw = JSON.stringify({ desktopLocalPort: 1, projects: [] })
  fs.writeFileSync(settings, settingsRaw)
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  const cases = [
    [["task-create", "--title", "t", "--goal", "g", "--accept", "a", "--lead-session", "not-a-session"], "bad-session"],
    [["task-create", "--title", "t", "--goal", "g", "--accept", "a", "--lead-session"], "missing-fields"],
    [["task-create", "--title", "t", "--goal", "g", "--accept", "a", "--lead-session", "ses_reuseLead03", "--agent", "信箱调度"], "bad-arg"]
  ]
  for (const [args, code] of cases) {
    const res = runCli(home, args, { PATH: emptyBin })
    assert.notEqual(res.status, 0, args.join(" "))
    assert.equal(res.json && res.json.error, code, args.join(" ") + ": " + res.stdout)
  }
  const tasksRoot = path.join(taskHub, "tasks")
  if (fs.existsSync(tasksRoot)) assert.deepEqual(fs.readdirSync(tasksRoot), [])
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
  assert.equal(fs.readFileSync(settings, "utf8"), settingsRaw)
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
})

test("worktree-create creates a worktree but does not touch roster or records", (t) => {
  const home = tmpDir(t, "taskhub-p2-wt-home-")
  const base = tmpDir(t, "taskhub-p2-wt-")
  const repoDir = path.join(base, "repo")
  fs.mkdirSync(repoDir, { recursive: true })
  const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8" })
  assert.equal(git(["init", "-q"], repoDir).status, 0)
  assert.equal(git(["config", "user.email", "test@example.com"], repoDir).status, 0)
  assert.equal(git(["config", "user.name", "test"], repoDir).status, 0)
  fs.writeFileSync(path.join(repoDir, "a.txt"), "hello\n")
  assert.equal(git(["add", "."], repoDir).status, 0)
  assert.equal(git(["commit", "-q", "-m", "init"], repoDir).status, 0)
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], repoDir).stdout.trim()

  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = legacyPayload([{ id: "task-x1", title: "旧", status: "active", coordinator: "ses_old1", members: [] }])
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  fs.writeFileSync(path.join(taskHub, "repos.json"), JSON.stringify({ repos: [{ alias: "demo", path: repoDir, base: branch }] }))

  const res = runCli(home, ["worktree-create", "--repo", "demo", "--branch", "feature/p2-wt", "--task", "task-x1"])
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.task, "task-x1")
  assert.equal(res.json.recorded, "")
  assert.equal(res.json.branch, "feature/p2-wt")
  const wtPath = res.json.path
  assert.equal(fs.existsSync(wtPath), true)
  assert.equal(fs.readFileSync(path.join(wtPath, "a.txt"), "utf8").replace(/\r\n/g, "\n"), "hello\n")
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
})

test("list/doctor read new records and report orphans (no legacy summary)", (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  fs.writeFileSync(path.join(boardTasks, "task-p2a.json"), JSON.stringify(recordFixture({ id: "task-p2a", status: "active" }), null, 2) + "\n")
  fs.writeFileSync(
    path.join(boardTasks, "task-p2b.json"),
    JSON.stringify(recordFixture({ id: "task-p2b", status: "dropped", leadSessionId: "ses_leadB", workers: [] }), null, 2) + "\n"
  )
  fs.writeFileSync(path.join(boardTasks, "task-broken.json"), "{bad")
  fs.mkdirSync(path.join(taskHub, "tasks", "task-a1k8p8"), { recursive: true })
  const boardBefore = fs.readdirSync(boardTasks).sort()

  const list = runCli(home, ["list"])
  assert.equal(list.status, 0)
  assert.equal(list.json.source, "board/tasks")
  assert.deepEqual(list.json.records.map((r) => r.id), ["task-p2a", "task-p2b"])
  assert.deepEqual(list.json.errors.map((e) => e.file), ["task-broken.json"])
  assert.equal("legacy" in list.json, false)
  assert.equal("legacyError" in list.json, false)

  const active = runCli(home, ["list", "--active"])
  assert.equal(active.status, 0)
  assert.deepEqual(active.json.records.map((r) => r.id), ["task-p2a"])

  const doc = runCli(home, ["doctor"])
  assert.equal(doc.status, 0)
  assert.equal(doc.json.records, 2)
  assert.equal(doc.json.active, 1)
  assert.deepEqual(doc.json.orphanDirs, ["task-a1k8p8"])
  assert.equal("legacy" in doc.json, false)
  assert.equal(doc.json.ok, false)
  assert.deepEqual(doc.json.recordErrors.map((e) => e.file), ["task-broken.json"])

  // 只读：不写 tasks.json、不改任何文件、不删坏记录
  assert.equal(fs.existsSync(path.join(taskHub, "tasks.json")), false)
  assert.deepEqual(fs.readdirSync(boardTasks).sort(), boardBefore)
  assert.equal(fs.readFileSync(path.join(boardTasks, "task-broken.json"), "utf8"), "{bad")

  // 已移除的 legacy 命令不再可用
  for (const args of [
    ["task-show", "--task", "task-p2a"],
    ["overview", "--task", "task-p2a"],
    ["check", "--task", "task-p2a"],
    ["record-migrate", "--all"],
    ["record-export-legacy", "--all"]
  ]) {
    const res = runCli(home, args)
    assert.notEqual(res.status, 0, args.join(" "))
    assert.equal(res.json && res.json.error, "unknown-command", args.join(" "))
  }
})

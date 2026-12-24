import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { validateRecord } from "../scripts/board-store.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SERVICE = path.join(ROOT, "service", "main.js")

function tmpDir(t, prefix = "taskhub-twk-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {}
  })
  return dir
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once("error", reject)
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForHealth(port, token, child) {
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error("service exited early: " + child.exitCode)
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      if (res.ok) return
    } catch {}
    await sleep(50)
  }
  throw new Error("service did not become healthy")
}

async function startFakeHost(t, handler) {
  const hits = []
  const server = http.createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => {
      body += String(chunk)
    })
    req.on("end", () => {
      const record = { method: req.method, url: req.url, headers: req.headers, body }
      if (req.method === "POST" && req.url === "/api/session") {
        hits.push(record)
        const result =
          (handler && handler(record, hits.length - 1)) || { status: 200, body: { data: { id: "ses_newWorker1" } } }
        res.writeHead(result.status || 200, { "content-type": "application/json" })
        res.end(JSON.stringify(result.body))
        return
      }
      res.writeHead(404, { "content-type": "application/json" })
      res.end('{"error":"not-found"}')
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
  return { port: server.address().port, hits }
}

function recordFixture(over = {}) {
  return {
    version: 1,
    id: "task-wka",
    title: "面板新会话",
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

async function setup(t, { recordOver = {}, handler, backupAsFile = false, token = "svc-token-host" } = {}) {
  const home = tmpDir(t, "taskhub-twk-home-")
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const backupDir = path.join(taskHub, "board", "backup")
  const taskDir = path.join(taskHub, "tasks", "task-wka")
  const worktreeDir = path.join(home, "worktrees", "demo")
  fs.mkdirSync(boardTasks, { recursive: true })
  fs.mkdirSync(taskDir, { recursive: true })
  fs.mkdirSync(worktreeDir, { recursive: true })
  if (backupAsFile) fs.writeFileSync(backupDir, "not-a-dir\n")

  const record = recordFixture(recordOver)
  if (recordOver.workers === undefined) {
    record.workers = [
      { sessionId: "ses_existing", label: "旧工人", project: "old", directory: path.join(home, "old-worker"), role: "helper" }
    ]
  }
  const recordPath = path.join(boardTasks, record.id + ".json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)

  const legacyText =
    JSON.stringify({ version: 1, tasks: [{ id: "task-old", title: "旧", status: "dropped", goal: "g" }] }, null, 2) + "\n"
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacyText)

  const fakeHost = await startFakeHost(t, handler)
  const openchamberDir = path.join(home, "openchamber-settings")
  fs.mkdirSync(openchamberDir, { recursive: true })
  fs.writeFileSync(
    path.join(openchamberDir, "settings.json"),
    JSON.stringify({ desktopLocalPort: fakeHost.port, desktopLocalClientToken: "host-token" })
  )
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  let port = await freePort()
  while (port === fakeHost.port) port = await freePort()
  const child = spawn(process.execPath, [SERVICE], {
    env: {
      ...process.env,
      USERPROFILE: home,
      HOME: home,
      PATH: emptyBin,
      OPENCHAMBER_SERVICE_PORT: String(port),
      OPENCHAMBER_SERVICE_TOKEN: token,
      OPENCHAMBER_DATA_DIR: openchamberDir
    },
    stdio: "ignore"
  })
  t.after(() => {
    try {
      child.kill()
    } catch {}
  })
  await waitForHealth(port, token, child)

  const baseUrl = `http://127.0.0.1:${port}`
  async function post(payload, opts = {}) {
    const headers = { "content-type": "application/json", ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    const body = typeof payload === "string" ? payload : JSON.stringify(payload)
    const res = await fetch(`${baseUrl}/task-worker`, { method: opts.method || "POST", headers, body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardTasks, backupDir, taskDir, worktreeDir, recordPath, recordText, legacyText, fakeHost, port, token, baseUrl, post, child }
}

test("POST /task-worker creates session, appends worker, bumps rev, preserves fields, no role", async (t) => {
  const fx = await setup(t)
  const res = await fx.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "新会话 A",
    directory: fx.worktreeDir,
    agent: "分档开发主代理",
    label: "显示名 B",
    project: "proj",
    expectRev: 1
  })
  assert.equal(res.status, 201, res.text)
  const j = res.json
  assert.equal(j.ok, true)
  assert.match(j.sessionId, /^ses_/i)
  assert.equal(j.sessionId, "ses_newWorker1")
  assert.deepEqual(j.worker, {
    sessionId: "ses_newWorker1",
    label: "显示名 B",
    project: "proj",
    directory: path.resolve(fx.worktreeDir)
  })
  assert.equal("role" in j.worker, false)
  assert.equal(j.record.rev, 2)
  assert.ok(Number.isInteger(j.record.updatedAt) && j.record.updatedAt > 1700000000000)

  assert.equal(fx.fakeHost.hits.length, 1)
  const hit = fx.fakeHost.hits[0]
  assert.equal(hit.headers.authorization, "Bearer host-token")
  const sent = JSON.parse(hit.body)
  assert.equal(sent.title, "新会话 A")
  assert.equal(sent.agent, "分档开发主代理")
  assert.equal(path.resolve(sent.location.directory), path.resolve(fx.worktreeDir))

  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.rev, 2)
  assert.equal(record.leadSessionId, "ses_leadW")
  assert.equal(record.title, "面板新会话")
  assert.deepEqual(record.constraints, ["c1"])
  assert.equal(record.createdAt, 1700000000000)
  assert.equal(record.workers.length, 2)
  assert.equal(record.workers[0].sessionId, "ses_existing")
  assert.deepEqual(record.workers[1], j.worker)
  assert.equal("role" in record.workers[1], false)
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-wka.bak"), "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)

  // /board / health 不回归；旧写端点仍 410
  const board = await fetch(`${fx.baseUrl}/board`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(board.status, 200)
  const boardBody = await board.json()
  assert.equal(boardBody.records[0].workers.length, 2)
  const health = await fetch(`${fx.baseUrl}/health`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(health.status, 200)
  const oldSave = await fetch(`${fx.baseUrl}/tasks/save`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fx.token}`, "content-type": "application/json" },
    body: "{}"
  })
  assert.equal(oldSave.status, 410)
  const oldCreate = await fetch(`${fx.baseUrl}/createSession`, {
    headers: { Authorization: `Bearer ${fx.token}` }
  })
  assert.equal(oldCreate.status, 410)
  assert.equal(fs.existsSync(path.join(fx.taskDir, "HEAD.md")), false)
})

test("POST /task-worker defaults use task directory, agent 分档开发主代理, label=title, no project/role", async (t) => {
  const fx = await setup(t, {
    handler: () => ({ body: { data: { id: "ses_default01" } } })
  })
  const res = await fx.post({ taskId: "task-wka", session: "ses_leadW", title: "默认标题" })
  assert.equal(res.status, 201, res.text)
  assert.equal(res.json.sessionId, "ses_default01")
  assert.deepEqual(res.json.worker, {
    sessionId: "ses_default01",
    label: "默认标题",
    directory: path.resolve(fx.taskDir)
  })
  assert.equal("role" in res.json.worker, false)
  assert.equal("project" in res.json.worker, false)
  assert.equal(fx.fakeHost.hits.length, 1)
  const sent = JSON.parse(fx.fakeHost.hits[0].body)
  assert.equal(sent.title, "默认标题")
  assert.equal(sent.agent, "分档开发主代理")
  assert.equal(path.resolve(sent.location.directory), path.resolve(fx.taskDir))
  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.rev, 2)
  assert.equal(record.workers.length, 2)
})

test("POST /task-worker rejects missing/bad auth, bad bodies and invalid fields with no side effects", async (t) => {
  const fx = await setup(t)
  const notDir = path.join(fx.home, "a-file")
  fs.writeFileSync(notDir, "x")
  const base = { taskId: "task-wka", session: "ses_leadW", title: "ok", directory: fx.worktreeDir }

  const noAuth = await fetch(`${fx.baseUrl}/task-worker`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(base)
  })
  assert.equal(noAuth.status, 401)
  const wrongAuth = await fetch(`${fx.baseUrl}/task-worker`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: "Bearer wrong" },
    body: JSON.stringify(base)
  })
  assert.equal(wrongAuth.status, 401)

  const cases = [
    ["bad json", "{bad", 400, "bad-json", {}],
    ["non-object", "[]", 400, "bad-body", {}],
    ["unknown field", { ...base, extra: 1 }, 400, "unknown-field", {}],
    ["body too large", { ...base, title: "x".repeat(17000) }, 413, "body-too-large", {}],
    ["bad task id", { ...base, taskId: "BAD" }, 400, "bad-task", {}],
    ["missing record", { ...base, taskId: "task-nope" }, 404, "record-not-found", {}],
    ["bad session", { ...base, session: "not-a-session" }, 400, "bad-session", {}],
    ["rev conflict", { ...base, expectRev: 9 }, 409, "rev-conflict", {}],
    ["non-int expectRev", { ...base, expectRev: "1" }, 400, "bad-arg", {}],
    ["empty title", { ...base, title: "   " }, 400, "bad-title", {}],
    ["long title", { ...base, title: "x".repeat(201) }, 400, "bad-title", {}],
    ["default label too long", { ...base, title: "x".repeat(121) }, 400, "bad-label", {}],
    ["empty label", { ...base, label: "" }, 400, "bad-label", {}],
    ["long label", { ...base, label: "x".repeat(121) }, 400, "bad-label", {}],
    ["empty project", { ...base, project: "" }, 400, "bad-project", {}],
    ["long project", { ...base, project: "x".repeat(81) }, 400, "bad-project", {}],
    ["bad agent", { ...base, agent: "not-an-agent" }, 400, "bad-agent", {}],
    ["relative directory", { ...base, directory: "relative/dir" }, 400, "bad-dir", {}],
    ["missing directory", { ...base, directory: path.join(fx.home, "missing-dir") }, 400, "bad-dir", {}],
    ["file directory", { ...base, directory: notDir }, 400, "bad-dir", {}]
  ]
  for (const [name, payload, status, code] of cases) {
    const res = await fx.post(payload)
    assert.equal(res.status, status, name + ": " + res.text)
    assert.equal(res.json && res.json.error, code, name + ": " + res.text)
    assert.equal(fx.fakeHost.hits.length, 0, name + " must not create session")
    assert.equal(fs.existsSync(fx.backupDir), false, name + " must not write backup")
    assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText, name + " must not write record")
    assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
  }

  const wrongMethod = await fetch(`${fx.baseUrl}/task-worker`, {
    method: "GET",
    headers: { Authorization: `Bearer ${fx.token}` }
  })
  assert.equal(wrongMethod.status, 405)
  const wrongMethodBody = await wrongMethod.json()
  assert.equal(wrongMethodBody.error, "method-not-allowed")
})

test("POST /task-worker rejects overlong title (201 chars) with no side effects", async (t) => {
  const fx = await setup(t)
  const res = await fx.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "x".repeat(201),
    directory: fx.worktreeDir
  })
  assert.equal(res.status, 400, res.text)
  assert.equal(res.json && res.json.error, "bad-title")
  assert.equal(fx.fakeHost.hits.length, 0)
  assert.equal(fs.existsSync(fx.backupDir), false)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
})

test("POST /task-worker rejects >30 workers via placeholder validation before creating session", async (t) => {
  const workers = Array.from({ length: 30 }, (_, i) => ({
    sessionId: "ses_w" + i,
    label: "工人" + i,
    directory: "C:\\work\\w" + i
  }))
  const fx = await setup(t, { recordOver: { workers } })
  const res = await fx.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "超过上限",
    directory: fx.worktreeDir
  })
  assert.equal(res.status, 400, res.text)
  assert.equal(res.json.error, "invalid-record")
  assert.equal(fx.fakeHost.hits.length, 0)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("POST /task-worker duplicate session and session-create failure keep record untouched", async (t) => {
  const dup = await setup(t, {
    handler: () => ({ body: { data: { id: "ses_existing" } } })
  })
  const dupRes = await dup.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "重复",
    directory: dup.worktreeDir
  })
  assert.equal(dupRes.status, 409, dupRes.text)
  assert.equal(dupRes.json.error, "duplicate-session")
  assert.equal(dupRes.json.sessionId, "ses_existing")
  assert.equal(dupRes.json.directory, path.resolve(dup.worktreeDir))
  assert.equal(dup.fakeHost.hits.length, 1)
  assert.equal(fs.readFileSync(dup.recordPath, "utf8"), dup.recordText)
  assert.equal(fs.existsSync(dup.backupDir), false)

  const failed = await setup(t, {
    handler: () => ({ status: 500, body: { error: "boom" } })
  })
  const failRes = await failed.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "失败",
    directory: failed.worktreeDir
  })
  assert.equal(failRes.status, 502, failRes.text)
  assert.equal(failRes.json.error, "session-create-failed")
  assert.ok(failRes.json.detail.includes(path.resolve(failed.worktreeDir)))
  assert.equal(failed.fakeHost.hits.length, 1)
  assert.equal(fs.readFileSync(failed.recordPath, "utf8"), failed.recordText)
  assert.equal(fs.existsSync(failed.backupDir), false)
})

test("POST /task-worker record write failure keeps old record and reports sessionId + directory", async (t) => {
  const fx = await setup(t, {
    backupAsFile: true,
    handler: () => ({ body: { data: { id: "ses_writeFail" } } })
  })
  const res = await fx.post({
    taskId: "task-wka",
    session: "ses_leadW",
    title: "写盘失败",
    directory: fx.worktreeDir
  })
  assert.equal(res.status, 500, res.text)
  assert.equal(res.json.error, "backup-failed")
  assert.equal(res.json.sessionId, "ses_writeFail")
  assert.equal(res.json.directory, path.resolve(fx.worktreeDir))
  assert.ok(res.json.detail.includes("sessionId=ses_writeFail"))
  assert.ok(res.json.detail.includes(path.resolve(fx.worktreeDir)))
  assert.equal(fx.fakeHost.hits.length, 1)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(fx.backupDir, "utf8"), "not-a-dir\n")
})

test("POST /task-worker accepts any valid session (session is audit only)", async (t) => {
  const fx = await setup(t, { handler: () => ({ body: { data: { id: "ses_anyWorker1" } } }) })
  const res = await fx.post({
    taskId: "task-wka",
    session: "ses_anyone",
    title: "任意会话建会话",
    directory: fx.worktreeDir,
    expectRev: 1
  })
  assert.equal(res.status, 201, res.text)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.sessionId, "ses_anyWorker1")
  assert.equal(res.json.record.rev, 2)
  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.leadSessionId, "ses_leadW")
})

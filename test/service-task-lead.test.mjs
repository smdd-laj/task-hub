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

function tmpDir(t, prefix = "taskhub-tlead-") {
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

function recordFixture(over = {}) {
  return {
    version: 1,
    id: "task-tlead1",
    title: "设为负责人任务",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadS",
    workers: [
      { sessionId: "ses_w1", label: "工人一", project: "p1", directory: "C:\\work\\w1" },
      { sessionId: "ses_w2", label: "工人二", project: "p2", directory: "/home/w2" },
      { sessionId: "ses_w3", label: "工人三", directory: "/home/w3" }
    ],
    links: [{ label: "旧链接", href: "https://old.example/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { operators = true, operatorsRaw = null, token = "SI_SECRET_TOKEN_TLEAD3FKQ", record: recordOverride = null } = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const backupDir = path.join(taskHub, "board", "backup")
  fs.mkdirSync(boardTasks, { recursive: true })

  const record = recordOverride || recordFixture()
  const recordPath = path.join(boardTasks, record.id + ".json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  const operatorsPath = path.join(taskHub, "operators.json")
  if (operatorsRaw !== null) fs.writeFileSync(operatorsPath, operatorsRaw)
  else if (operators) {
    fs.writeFileSync(
      operatorsPath,
      JSON.stringify({ version: 1, operators: [{ sessionId: "ses_opS", label: "secret-op-label", addedAt: 1700000000000 }] }, null, 2) + "\n"
    )
  }

  const hostHits = []
  const host = http.createServer((req, res) => {
    hostHits.push({ method: req.method, url: req.url })
    res.writeHead(404, { "content-type": "application/json" })
    res.end('{"error":"not-found"}')
  })
  await new Promise((resolve, reject) => {
    host.once("error", reject)
    host.listen(0, "127.0.0.1", resolve)
  })
  t.after(() => {
    try {
      host.close()
    } catch {}
  })
  const hostPort = host.address().port
  const openchamberDir = path.join(home, "openchamber-settings")
  fs.mkdirSync(openchamberDir, { recursive: true })
  fs.writeFileSync(
    path.join(openchamberDir, "settings.json"),
    JSON.stringify({ desktopLocalPort: hostPort, desktopLocalClientToken: "SI_SECRET_TOKEN_HOST5ZQK" })
  )
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  let port = await freePort()
  while (port === hostPort) port = await freePort()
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
  async function post(routePath, payload, opts = {}) {
    const headers = { "content-type": "application/json", ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    const body = typeof payload === "string" ? payload : JSON.stringify(payload)
    const res = await fetch(`${baseUrl}${routePath}`, { method: opts.method || "POST", headers, body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  async function get(routePath) {
    const res = await fetch(`${baseUrl}${routePath}`, { headers: { Authorization: `Bearer ${token}` } })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  function readRecordFile() {
    return JSON.parse(fs.readFileSync(recordPath, "utf8"))
  }
  async function readLogUntil(needle) {
    const logFile = path.join(taskHub, "service.log")
    const deadline = Date.now() + 2000
    let logText = ""
    while (Date.now() < deadline) {
      logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
      if (logText.includes(needle)) break
      await sleep(50)
    }
    return logText
  }
  return {
    home,
    taskHub,
    boardTasks,
    backupDir,
    recordPath,
    recordText,
    operatorsPath,
    hostHits,
    port,
    token,
    baseUrl,
    post,
    get,
    readRecordFile,
    readLogUntil
  }
}

test("POST /task-lead: non-worker session becomes lead (workers untouched, rev+1, backup, read-back)", async (t) => {
  const fx = await setup(t)
  const res = await fx.post("/task-lead", {
    taskId: "task-tlead1",
    session: "ses_anyone",
    expectRev: 1,
    leadSessionId: "ses_newLead"
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.taskId, "task-tlead1")
  assert.equal(res.json.rev, 2)
  assert.equal(res.json.leadSessionId, "ses_newLead")
  assert.equal(res.json.promoted, false)

  const record = fx.readRecordFile()
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.rev, 2)
  assert.ok(Number.isInteger(record.updatedAt) && record.updatedAt > 1700000000000)
  assert.equal(record.leadSessionId, "ses_newLead")
  // 普通会话入 lead：workers 原样、顺序不变，其它字段不动
  assert.deepEqual(record.workers, JSON.parse(fx.recordText).workers)
  assert.equal(record.statusLine, "推进中")
  assert.deepEqual(record.links, [{ label: "旧链接", href: "https://old.example/1" }])
  assert.equal(record.createdAt, 1700000000000)
  // 备份是写前原文；文件回读即新记录
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-tlead1.bak"), "utf8"), fx.recordText)
  assert.deepEqual(JSON.parse(fs.readFileSync(fx.recordPath, "utf8")), record)
  // 不调宿主任何写端点
  assert.equal(fx.hostHits.some((h) => h.method !== "GET"), false)
})

test("POST /task-lead: promoting a worker removes it from workers[] and keeps the rest in order (promoted:true)", async (t) => {
  const fx = await setup(t)
  const res = await fx.post("/task-lead", {
    taskId: "task-tlead1",
    session: "ses_leadS",
    expectRev: 1,
    leadSessionId: "ses_w2"
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.promoted, true)
  assert.equal(res.json.rev, 2)
  assert.equal(res.json.leadSessionId, "ses_w2")

  const record = fx.readRecordFile()
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.leadSessionId, "ses_w2")
  // 被升为 lead 的成员从 workers 移除；其余 workers 原样且顺序保留
  assert.deepEqual(record.workers.map((w) => w.sessionId), ["ses_w1", "ses_w3"])
  assert.deepEqual(record.workers[0], JSON.parse(fx.recordText).workers[0])
  assert.deepEqual(record.workers[1], JSON.parse(fx.recordText).workers[2])
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-tlead1.bak"), "utf8"), fx.recordText)

  // 日志：含 task-lead ok / by= / promoted=true，不打印 token 与 operator 白名单内容
  const logText = await fx.readLogUntil("task-lead ok")
  assert.ok(logText.includes("task-lead ok task=task-tlead1"), "log should record task-lead ok with task id")
  assert.ok(logText.includes("by=ses_leadS"), "log should record audit session")
  assert.ok(logText.includes("promoted=true"), "log should record promoted flag")
  assert.equal(logText.includes(fx.token), false, "log must not print service token")
  assert.equal(logText.includes("secret-op-label"), false, "log must not print operator whitelist content")
})

test("POST /task-lead: rejects already-lead / operator target / stale or bad expectRev without touching the record", async (t) => {
  const fx = await setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const base = { taskId: "task-tlead1", session: "ses_anyone", expectRev: 1 }

  // 目标已是当前负责人 → 409 already-lead
  const already = await fx.post("/task-lead", { ...base, leadSessionId: "ses_leadS" })
  assert.equal(already.status, 409)
  assert.equal(already.json.error, "already-lead")

  // 目标是看板管家白名单成员 → 400 operator-cannot-be-lead（与 CLI lead-set 同码同文案）
  const operator = await fx.post("/task-lead", { ...base, leadSessionId: "ses_opS" })
  assert.equal(operator.status, 400)
  assert.equal(operator.json.error, "operator-cannot-be-lead")
  assert.equal(operator.json.detail, "看板管家不能作为 lead，请改用普通会话")

  // expectRev 缺失 / 非整数 / 不匹配
  const missingRev = await fx.post("/task-lead", { taskId: "task-tlead1", session: "ses_anyone", leadSessionId: "ses_newLead" })
  assert.equal(missingRev.status, 400)
  assert.equal(missingRev.json.error, "missing-fields")
  const badRev = await fx.post("/task-lead", { ...base, expectRev: "abc", leadSessionId: "ses_newLead" })
  assert.equal(badRev.status, 400)
  assert.equal(badRev.json.error, "bad-arg")
  const floatRev = await fx.post("/task-lead", { ...base, expectRev: 1.5, leadSessionId: "ses_newLead" })
  assert.equal(floatRev.status, 400)
  assert.equal(floatRev.json.error, "bad-arg")
  const stale = await fx.post("/task-lead", { ...base, expectRev: 2, leadSessionId: "ses_newLead" })
  assert.equal(stale.status, 409)
  assert.equal(stale.json.error, "rev-conflict")

  // 全部拒绝均不改文件、不产生备份
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(path.join(fx.backupDir, "task-tlead1.bak")), false)
})

test("POST /task-lead: input validation, missing task, non-POST method and auth (no write on any error)", async (t) => {
  const fx = await setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const base = { taskId: "task-tlead1", session: "ses_anyone", expectRev: 1, leadSessionId: "ses_newLead" }

  // body：未知字段 / 坏 JSON / 非对象
  const unknown = await fx.post("/task-lead", { ...base, extra: 1 })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, "unknown-field")
  const badJson = await fx.post("/task-lead", "{not-json")
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.error, "bad-json")
  const arrayBody = await fx.post("/task-lead", [])
  assert.equal(arrayBody.status, 400)
  assert.equal(arrayBody.json.error, "bad-body")

  // taskId / 记录
  const missingTask = await fx.post("/task-lead", { ...base, taskId: undefined })
  assert.equal(missingTask.status, 400)
  assert.equal(missingTask.json.error, "bad-task")
  const badTask = await fx.post("/task-lead", { ...base, taskId: "BAD-ID" })
  assert.equal(badTask.status, 400)
  assert.equal(badTask.json.error, "bad-task")
  const notFound = await fx.post("/task-lead", { ...base, taskId: "task-nope" })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.json.error, "record-not-found")

  // session（审计，必填且只校验格式）
  const missingSession = await fx.post("/task-lead", { ...base, session: undefined })
  assert.equal(missingSession.status, 400)
  assert.equal(missingSession.json.error, "bad-session")
  const badSession = await fx.post("/task-lead", { ...base, session: "not-a-session" })
  assert.equal(badSession.status, 400)
  assert.equal(badSession.json.error, "bad-session")

  // leadSessionId 缺失 / 格式错
  const missingLead = await fx.post("/task-lead", { ...base, leadSessionId: undefined })
  assert.equal(missingLead.status, 400)
  assert.equal(missingLead.json.error, "bad-session")
  const badLead = await fx.post("/task-lead", { ...base, leadSessionId: "bad" })
  assert.equal(badLead.status, 400)
  assert.equal(badLead.json.error, "bad-session")

  // 非 POST → 405；未带 token → 401
  const getRes = await fx.get("/task-lead")
  assert.equal(getRes.status, 405)
  assert.equal(getRes.json.error, "method-not-allowed")
  const unauth = await fx.post("/task-lead", base, { auth: false })
  assert.equal(unauth.status, 401)

  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(path.join(fx.backupDir, "task-tlead1.bak")), false)
})

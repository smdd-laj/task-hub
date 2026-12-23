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

function tmpDir(t, prefix = "taskhub-tstat-") {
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
    id: "task-stat1",
    title: "状态切换任务",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadS",
    workers: [{ sessionId: "ses_w1", label: "工人", project: "p", directory: "C:\\work\\w1" }],
    links: [{ label: "旧链接", href: "https://old.example/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { operators = true, operatorsRaw = null, token = "svc-status-token" } = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const backupDir = path.join(taskHub, "board", "backup")
  fs.mkdirSync(boardTasks, { recursive: true })

  const record = recordFixture()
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
    JSON.stringify({ desktopLocalPort: hostPort, desktopLocalClientToken: "host-token" })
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
  async function post(payload, opts = {}) {
    const headers = { "content-type": "application/json", ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    const body = typeof payload === "string" ? payload : JSON.stringify(payload)
    const res = await fetch(`${baseUrl}/task-status`, { method: opts.method || "POST", headers, body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardTasks, backupDir, recordPath, recordText, operatorsPath, hostHits, port, token, baseUrl, post }
}

test("POST /task-status: lead/operator change status, rev+1, preserves fields, old endpoints 410", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-stat1" }

  // 负责人 active → blocked
  const blocked = await fx.post({ ...base, session: "ses_leadS", expectRev: 1, status: "blocked" })
  assert.equal(blocked.status, 200, blocked.text)
  assert.equal(blocked.json.ok, true)
  assert.equal(blocked.json.status, "blocked")
  assert.equal(blocked.json.record.rev, 2)
  assert.ok(Number.isInteger(blocked.json.record.updatedAt))
  let record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.status, "blocked")
  assert.equal(record.rev, 2)
  assert.equal(record.title, "状态切换任务")
  assert.equal(record.goal, "g")
  assert.deepEqual(record.constraints, ["c1"])
  assert.equal(record.leadSessionId, "ses_leadS")
  assert.equal(record.workers.length, 1)
  assert.deepEqual(record.links, [{ label: "旧链接", href: "https://old.example/1" }])
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-stat1.bak"), "utf8"), fx.recordText)

  // 看板管家 blocked → done
  const done = await fx.post({ ...base, session: "ses_opS", expectRev: 2, status: "done" })
  assert.equal(done.status, 200, done.text)
  assert.equal(done.json.status, "done")
  assert.equal(done.json.record.rev, 3)
  record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.status, "done")
  assert.equal(record.leadSessionId, "ses_leadS")
  assert.equal(record.statusLine, "推进中")

  // 负责人 done → dropped → active
  const dropped = await fx.post({ ...base, session: "ses_leadS", expectRev: 3, status: "dropped" })
  assert.equal(dropped.status, 200, dropped.text)
  assert.equal(dropped.json.record.rev, 4)
  const active = await fx.post({ ...base, session: "ses_leadS", expectRev: 4, status: "active" })
  assert.equal(active.status, 200, active.text)
  assert.equal(active.json.record.rev, 5)

  // 日志含 by=lead / by=operator，不打印 token 与白名单 label
  const logFile = path.join(fx.taskHub, "service.log")
  const deadline = Date.now() + 2000
  let logText = ""
  while (Date.now() < deadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes("task-status ok") && logText.includes("by=operator")) break
    await sleep(50)
  }
  assert.ok(logText.includes("task-status ok"), "service log should record task-status ok")
  assert.ok(logText.includes("by=lead"), "log should record lead writer")
  assert.ok(logText.includes("by=operator"), "log should record operator writer")
  assert.equal(logText.includes(fx.token), false, "log must not print service token")
  assert.equal(logText.includes("secret-op-label"), false, "log must not print operator whitelist content")

  // /board 反映最新 status 且无 legacy 字段
  const board = await fetch(`${fx.baseUrl}/board`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(board.status, 200)
  const boardBody = await board.json()
  assert.equal(boardBody.records[0].status, "active")
  assert.equal(boardBody.records[0].rev, 5)
  assert.equal("legacy" in boardBody, false)

  // 旧端点仍 410
  const oldSave = await fetch(`${fx.baseUrl}/tasks/save`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fx.token}`, "content-type": "application/json" },
    body: "{}"
  })
  assert.equal(oldSave.status, 410)
  const oldCreate = await fetch(`${fx.baseUrl}/createSession`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(oldCreate.status, 410)
  assert.equal(fx.hostHits.some((h) => h.method === "POST" && h.url === "/api/session"), false)
})

test("POST /task-status rejects strangers, bad input, rev conflicts and missing records", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-stat1", session: "ses_leadS", expectRev: 1, status: "done" }
  const before = fs.readFileSync(fx.recordPath, "utf8")

  // 陌生会话 403
  const stranger = await fx.post({ ...base, session: "ses_stranger" })
  assert.equal(stranger.status, 403)
  assert.equal(stranger.json.error, "lead-mismatch")
  assert.ok(stranger.json.detail.includes("看板管家"))
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  // 非法 status 400
  const badStatus = await fx.post({ ...base, status: "paused" })
  assert.equal(badStatus.status, 400)
  assert.equal(badStatus.json.error, "bad-status")
  const missingStatus = await fx.post({ taskId: "task-stat1", session: "ses_leadS", expectRev: 1 })
  assert.equal(missingStatus.status, 400)
  assert.equal(missingStatus.json.error, "bad-status")

  // expectRev 缺失/类型错/不匹配
  const noRev = await fx.post({ taskId: "task-stat1", session: "ses_leadS", status: "done" })
  assert.equal(noRev.status, 400)
  assert.equal(noRev.json.error, "missing-fields")
  const badRev = await fx.post({ ...base, expectRev: "1" })
  assert.equal(badRev.status, 400)
  assert.equal(badRev.json.error, "bad-arg")
  const conflict = await fx.post({ ...base, expectRev: 99 })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.error, "rev-conflict")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  // 缺失字段/类型/未知字段/bad JSON/bad session/bad task
  const missingTask = await fx.post({ session: "ses_leadS", expectRev: 1, status: "done" })
  assert.equal(missingTask.status, 400)
  assert.equal(missingTask.json.error, "bad-task")
  const badTask = await fx.post({ ...base, taskId: "BAD-ID" })
  assert.equal(badTask.status, 400)
  assert.equal(badTask.json.error, "bad-task")
  const badSession = await fx.post({ ...base, session: "nope" })
  assert.equal(badSession.status, 400)
  assert.equal(badSession.json.error, "bad-session")
  const missingSession = await fx.post({ taskId: "task-stat1", expectRev: 1, status: "done" })
  assert.equal(missingSession.status, 400)
  assert.equal(missingSession.json.error, "bad-session")
  const unknown = await fx.post({ ...base, extra: 1 })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, "unknown-field")
  const badJson = await fx.post("{not-json")
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.error, "bad-json")
  const arrayBody = await fx.post([])
  assert.equal(arrayBody.status, 400)
  assert.equal(arrayBody.json.error, "bad-body")

  // 记录不存在 404
  const notFound = await fx.post({ ...base, taskId: "task-missing" })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.json.error, "record-not-found")

  // 方法/鉴权
  const getRes = await fetch(`${fx.baseUrl}/task-status`, { method: "GET", headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(getRes.status, 405)
  const getJson = await getRes.json()
  assert.equal(getJson.error, "method-not-allowed")
  const noAuth = await fx.post(base, { auth: false })
  assert.equal(noAuth.status, 401)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
})

test("POST /task-status: unreadable record file is 500 record-unreadable; body over 16KB is 413", async (t) => {
  const fx = await setup(t)
  const badPath = path.join(fx.boardTasks, "task-badrec.json")
  fs.writeFileSync(badPath, "{bad")
  const badRec = await fx.post({ taskId: "task-badrec", session: "ses_leadS", expectRev: 1, status: "done" })
  assert.equal(badRec.status, 500)
  assert.equal(badRec.json.error, "record-unreadable")
  assert.ok(String(badRec.json.detail || "").includes("parse-failed"))
  assert.equal(fs.readFileSync(badPath, "utf8"), "{bad")

  const oversize = await fx.post({
    taskId: "task-stat1",
    session: "ses_leadS",
    expectRev: 1,
    status: "done",
    pad: "x".repeat(17 * 1024)
  })
  assert.equal(oversize.status, 413)
  assert.equal(oversize.json.error, "body-too-large")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("POST /task-status: missing or corrupt operators.json denies operator but lead still works", async (t) => {
  const missing = await setup(t, { operators: false })
  const base = { taskId: "task-stat1", expectRev: 1, status: "blocked" }
  const opDenied = await missing.post({ ...base, session: "ses_opS" })
  assert.equal(opDenied.status, 403)
  assert.equal(opDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(missing.recordPath, "utf8"), missing.recordText)
  const leadOk = await missing.post({ ...base, session: "ses_leadS" })
  assert.equal(leadOk.status, 200, leadOk.text)

  const corrupt = await setup(t, { operatorsRaw: "{broken" })
  const corruptDenied = await corrupt.post({ ...base, session: "ses_opS" })
  assert.equal(corruptDenied.status, 403)
  assert.equal(corruptDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(corrupt.operatorsPath, "utf8"), "{broken")
  assert.equal(fs.readFileSync(corrupt.recordPath, "utf8"), corrupt.recordText)
})

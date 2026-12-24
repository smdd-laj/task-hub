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

function tmpDir(t, prefix = "taskhub-border-") {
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

function recordFixture(id, over = {}) {
  return {
    version: 1,
    id,
    title: "任务 " + id,
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadA",
    workers: [{ sessionId: "ses_w1", label: "工人1", project: "p1", directory: "C:\\work\\w1", role: "helper" }],
    links: [{ label: "旧链接", href: "https://old.example/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { operators = true, operatorsRaw = null, records = null, token = "svc-order-token" } = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardDir = path.join(taskHub, "board")
  const boardTasks = path.join(boardDir, "tasks")
  const backupDir = path.join(boardDir, "backup")
  fs.mkdirSync(boardTasks, { recursive: true })

  const recs = records || [
    recordFixture("task-aaa", { leadSessionId: "ses_leadA" }),
    recordFixture("task-bbb", { leadSessionId: "ses_leadB" }),
    recordFixture("task-ccc", { leadSessionId: "ses_leadC" })
  ]
  for (const rec of recs) {
    fs.writeFileSync(path.join(boardTasks, rec.id + ".json"), JSON.stringify(rec, null, 2) + "\n")
  }
  const operatorsPath = path.join(taskHub, "operators.json")
  if (operatorsRaw !== null) fs.writeFileSync(operatorsPath, operatorsRaw)
  else if (operators) {
    fs.writeFileSync(
      operatorsPath,
      JSON.stringify({ version: 1, operators: [{ sessionId: "ses_opO", label: "secret-order-label", addedAt: 1700000000000 }] }, null, 2) + "\n"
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
  async function post(urlPath, payload, opts = {}) {
    const headers = { "content-type": "application/json", ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    const body = typeof payload === "string" ? payload : JSON.stringify(payload)
    const res = await fetch(`${baseUrl}${urlPath}`, { method: opts.method || "POST", headers, body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  async function get(urlPath) {
    const res = await fetch(`${baseUrl}${urlPath}`, { headers: { Authorization: `Bearer ${token}` } })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardDir, boardTasks, backupDir, operatorsPath, orderFile: path.join(boardDir, "order.json"), hostHits, port, token, baseUrl, post, get }
}

test("POST /task-order: lead/operator reorder, /board sorts by order, normalize and auth", async (t) => {
  const fx = await setup(t)

  // 负责人排序：order 中存在的在前，未列出的按 id 升序追加
  const lead = await fx.post("/task-order", { session: "ses_leadA", ids: ["task-ccc", "task-aaa"] })
  assert.equal(lead.status, 200, lead.text)
  assert.equal(lead.json.ok, true)
  assert.deepEqual(lead.json.order, ["task-ccc", "task-aaa", "task-bbb"])
  assert.deepEqual(JSON.parse(fs.readFileSync(fx.orderFile, "utf8")), { version: 1, ids: ["task-ccc", "task-aaa", "task-bbb"] })

  const board1 = await fx.get("/board")
  assert.equal(board1.status, 200)
  assert.deepEqual(board1.json.records.map((r) => r.id), ["task-ccc", "task-aaa", "task-bbb"])
  assert.equal("legacy" in board1.json, false)

  // 看板管家排序
  const op = await fx.post("/task-order", { session: "ses_opO", ids: ["task-bbb", "task-ccc", "task-aaa"] })
  assert.equal(op.status, 200, op.text)
  assert.deepEqual(op.json.order, ["task-bbb", "task-ccc", "task-aaa"])
  const board2 = await fx.get("/board")
  assert.deepEqual(board2.json.records.map((r) => r.id), ["task-bbb", "task-ccc", "task-aaa"])

  // 不存在的 id 忽略
  const ignored = await fx.post("/task-order", { session: "ses_leadB", ids: ["task-zzz", "task-aaa"] })
  assert.equal(ignored.status, 200, ignored.text)
  assert.deepEqual(ignored.json.order, ["task-aaa", "task-bbb", "task-ccc"])

  // 日志：by=lead / by=operator，不打印 token 与白名单 label
  const logFile = path.join(fx.taskHub, "service.log")
  const deadline = Date.now() + 2000
  let logText = ""
  while (Date.now() < deadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes("task-order ok by=operator") && logText.includes("task-order ok by=lead")) break
    await sleep(50)
  }
  assert.ok(logText.includes("task-order ok by=lead"), "log should record lead writer")
  assert.ok(logText.includes("task-order ok by=operator"), "log should record operator writer")
  assert.equal(logText.includes(fx.token), false, "log must not print service token")
  assert.equal(logText.includes("secret-order-label"), false, "log must not print operator whitelist content")

  // 陌生会话 403
  const stranger = await fx.post("/task-order", { session: "ses_stranger", ids: ["task-aaa"] })
  assert.equal(stranger.status, 403)
  assert.equal(stranger.json.error, "lead-mismatch")
  assert.ok(stranger.json.detail.includes("看板管家"))

  // 非法 ids：非数组/非字符串/格式错/重复/超限
  for (const bad of [
    { session: "ses_leadA", ids: "task-aaa" },
    { session: "ses_leadA", ids: [1] },
    { session: "ses_leadA", ids: ["TASK-BAD"] },
    { session: "ses_leadA", ids: ["task-aaa", "task-aaa"] },
    { session: "ses_leadA", ids: Array.from({ length: 501 }, (_, i) => "task-o" + i) }
  ]) {
    const res = await fx.post("/task-order", bad)
    assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 80))
    assert.equal(res.json.error, "invalid-order")
  }

  // 缺失/类型/未知字段/bad JSON/bad session/body 超限/方法/鉴权
  const noSession = await fx.post("/task-order", { ids: ["task-aaa"] })
  assert.equal(noSession.status, 400)
  assert.equal(noSession.json.error, "bad-session")
  const badSession = await fx.post("/task-order", { session: "nope", ids: [] })
  assert.equal(badSession.status, 400)
  assert.equal(badSession.json.error, "bad-session")
  const unknown = await fx.post("/task-order", { session: "ses_leadA", ids: [], extra: 1 })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, "unknown-field")
  const badJson = await fx.post("/task-order", "{not-json")
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.error, "bad-json")
  const oversize = await fx.post("/task-order", { session: "ses_leadA", ids: ["task-aaa"], pad: "x".repeat(17 * 1024) })
  assert.equal(oversize.status, 413)
  assert.equal(oversize.json.error, "body-too-large")
  const getRes = await fetch(`${fx.baseUrl}/task-order`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(getRes.status, 405)
  const getJson = await getRes.json()
  assert.equal(getJson.error, "method-not-allowed")
  const noAuth = await fx.post("/task-order", { session: "ses_leadA", ids: [] }, { auth: false })
  assert.equal(noAuth.status, 401)

  // 坏 order.json 不影响 /board 200：忽略 order，按 id 升序
  fs.writeFileSync(fx.orderFile, "{bad")
  const board3 = await fx.get("/board")
  assert.equal(board3.status, 200)
  assert.deepEqual(board3.json.records.map((r) => r.id), ["task-aaa", "task-bbb", "task-ccc"])

  // 旧端点仍 410
  const oldSave = await fx.post("/tasks/save", {})
  assert.equal(oldSave.status, 410)
  const oldCreate = await fx.get("/createSession")
  assert.equal(oldCreate.status, 410)
  assert.equal(fx.hostHits.some((h) => h.method === "POST" && h.url === "/api/session"), false)
})

test("POST /task-order: missing/corrupt operators.json denies operator but lead still works", async (t) => {
  const missing = await setup(t, { operators: false })
  const opDenied = await missing.post("/task-order", { session: "ses_opO", ids: ["task-aaa"] })
  assert.equal(opDenied.status, 403)
  assert.equal(opDenied.json.error, "lead-mismatch")
  assert.equal(fs.existsSync(missing.orderFile), false)
  const leadOk = await missing.post("/task-order", { session: "ses_leadA", ids: ["task-aaa"] })
  assert.equal(leadOk.status, 200, leadOk.text)

  const corrupt = await setup(t, { operatorsRaw: "{broken" })
  const corruptDenied = await corrupt.post("/task-order", { session: "ses_opO", ids: ["task-aaa"] })
  assert.equal(corruptDenied.status, 403)
  assert.equal(corruptDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(corrupt.operatorsPath, "utf8"), "{broken")
  assert.equal(fs.existsSync(corrupt.orderFile), false)
})

test("POST /task-order: write failure returns 500, cleans tmp and keeps /board usable", async (t) => {
  const fx = await setup(t)
  const first = await fx.post("/task-order", { session: "ses_leadA", ids: ["task-ccc", "task-aaa"] })
  assert.equal(first.status, 200, first.text)
  const logFile = path.join(fx.taskHub, "service.log")
  const okCount = () => {
    const text = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    return (text.match(/task-order ok /g) || []).length
  }
  const okBefore = okCount()

  // 用目录占住 order.json 目标路径 → rename 失败，返回 500 write-failed 且不残留 tmp
  fs.rmSync(fx.orderFile, { force: true })
  fs.mkdirSync(fx.orderFile, { recursive: true })
  const failed = await fx.post("/task-order", { session: "ses_leadA", ids: ["task-bbb", "task-aaa"] })
  assert.equal(failed.status, 500, failed.text)
  assert.equal(failed.json.error, "write-failed")
  assert.ok(String(failed.json.detail || "").length > 0)
  const leftovers = fs.readdirSync(fx.boardDir).filter((name) => name.startsWith("order.json.tmp-"))
  assert.deepEqual(leftovers, [])
  assert.equal(okCount(), okBefore, "failed write must not log task-order ok")

  // /board 仍 200：order 路径不可读被忽略，回退 id 升序
  const board = await fx.get("/board")
  assert.equal(board.status, 200)
  assert.deepEqual(board.json.records.map((r) => r.id), ["task-aaa", "task-bbb", "task-ccc"])

  // 恢复路径后可再次写入
  fs.rmSync(fx.orderFile, { recursive: true, force: true })
  const retry = await fx.post("/task-order", { session: "ses_leadA", ids: ["task-bbb", "task-aaa"] })
  assert.equal(retry.status, 200, retry.text)
  assert.deepEqual(retry.json.order, ["task-bbb", "task-aaa", "task-ccc"])
  assert.deepEqual(JSON.parse(fs.readFileSync(fx.orderFile, "utf8")).ids, ["task-bbb", "task-aaa", "task-ccc"])
})

function workersRecord() {
  return recordFixture("task-wrk1", {
    leadSessionId: "ses_leadW",
    workers: [
      { sessionId: "ses_w1", label: "工人一", project: "p1", directory: "C:\\work\\w1", role: "helper" },
      { sessionId: "ses_w2", label: "工人二", project: "p2", directory: "C:\\work\\w2" },
      { sessionId: "ses_w3", label: "工人三", project: "p3" }
    ]
  })
}

test("POST /task-workers-order: lead/operator reorder workers with rev+1 and preserved fields", async (t) => {
  const fx = await setup(t, { records: [workersRecord()] })
  const recordPath = path.join(fx.boardTasks, "task-wrk1.json")
  const beforeText = fs.readFileSync(recordPath, "utf8")
  const base = { taskId: "task-wrk1", session: "ses_leadW" }

  // 负责人重排
  const lead = await fx.post("/task-workers-order", { ...base, expectRev: 1, workerIds: ["ses_w3", "ses_w1", "ses_w2"] })
  assert.equal(lead.status, 200, lead.text)
  assert.equal(lead.json.ok, true)
  assert.equal(lead.json.record.rev, 2)
  assert.ok(Number.isInteger(lead.json.record.updatedAt))
  let rec = JSON.parse(fs.readFileSync(recordPath, "utf8"))
  assert.deepEqual(validateRecord(rec), [])
  assert.equal(rec.rev, 2)
  assert.deepEqual(rec.workers.map((w) => w.sessionId), ["ses_w3", "ses_w1", "ses_w2"])
  assert.deepEqual(rec.workers[1], { sessionId: "ses_w1", label: "工人一", project: "p1", directory: "C:\\work\\w1", role: "helper" })
  assert.equal(rec.workers[0].label, "工人三")
  assert.equal(rec.workers[2].project, "p2")
  // 其它字段与 leadSessionId 不变
  assert.equal(rec.title, "任务 task-wrk1")
  assert.equal(rec.status, "active")
  assert.equal(rec.leadSessionId, "ses_leadW")
  assert.deepEqual(rec.links, [{ label: "旧链接", href: "https://old.example/1" }])
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-wrk1.bak"), "utf8"), beforeText)

  // 看板管家重排
  const op = await fx.post("/task-workers-order", { ...base, session: "ses_opO", expectRev: 2, workerIds: ["ses_w2", "ses_w3", "ses_w1"] })
  assert.equal(op.status, 200, op.text)
  assert.equal(op.json.record.rev, 3)
  rec = JSON.parse(fs.readFileSync(recordPath, "utf8"))
  assert.deepEqual(rec.workers.map((w) => w.sessionId), ["ses_w2", "ses_w3", "ses_w1"])
  assert.equal(rec.leadSessionId, "ses_leadW")

  // 日志脱敏
  const logFile = path.join(fx.taskHub, "service.log")
  const deadline = Date.now() + 2000
  let logText = ""
  while (Date.now() < deadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes("task-workers-order ok") && logText.includes("by=operator")) break
    await sleep(50)
  }
  assert.ok(logText.includes("task-workers-order ok task=task-wrk1"), "log should record task-workers-order")
  assert.ok(logText.includes("by=lead"), "log should record lead writer")
  assert.ok(logText.includes("by=operator"), "log should record operator writer")
  assert.equal(logText.includes(fx.token), false, "log must not print service token")
  assert.equal(logText.includes("secret-order-label"), false, "log must not print operator whitelist content")

  // /board 反映新 worker 顺序
  const board = await fx.get("/board")
  assert.deepEqual(board.json.records[0].workers.map((w) => w.sessionId), ["ses_w2", "ses_w3", "ses_w1"])
})

test("POST /task-workers-order rejects strangers, bad permutations, rev conflicts and missing records", async (t) => {
  const fx = await setup(t, { records: [workersRecord()] })
  const recordPath = path.join(fx.boardTasks, "task-wrk1.json")
  const before = fs.readFileSync(recordPath, "utf8")
  const base = { taskId: "task-wrk1", session: "ses_leadW", expectRev: 1, workerIds: ["ses_w1", "ses_w2", "ses_w3"] }

  // 陌生会话 403
  const stranger = await fx.post("/task-workers-order", { ...base, session: "ses_stranger" })
  assert.equal(stranger.status, 403)
  assert.equal(stranger.json.error, "lead-mismatch")
  assert.ok(stranger.json.detail.includes("看板管家"))

  // workerIds 非排列/重复/长度不符/非数组/未知 id
  for (const workerIds of [
    "ses_w1",
    ["ses_w1", "ses_w2"],
    ["ses_w1", "ses_w1", "ses_w2"],
    ["ses_w1", "ses_w2", "ses_unknown"],
    ["ses_w1", "ses_w2", 3]
  ]) {
    const res = await fx.post("/task-workers-order", { ...base, workerIds })
    assert.equal(res.status, 400, JSON.stringify(workerIds))
    assert.equal(res.json.error, "invalid-workers")
  }

  // expectRev 缺失/类型错/冲突
  const noRev = await fx.post("/task-workers-order", { taskId: "task-wrk1", session: "ses_leadW", workerIds: base.workerIds })
  assert.equal(noRev.status, 400)
  assert.equal(noRev.json.error, "missing-fields")
  const badRev = await fx.post("/task-workers-order", { ...base, expectRev: "1" })
  assert.equal(badRev.status, 400)
  assert.equal(badRev.json.error, "bad-arg")
  const conflict = await fx.post("/task-workers-order", { ...base, expectRev: 99 })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.error, "rev-conflict")

  // 坏输入/记录不存在/坏记录/方法/鉴权/body 超限
  const badTask = await fx.post("/task-workers-order", { ...base, taskId: "BAD-ID" })
  assert.equal(badTask.status, 400)
  assert.equal(badTask.json.error, "bad-task")
  const notFound = await fx.post("/task-workers-order", { ...base, taskId: "task-missing" })
  assert.equal(notFound.status, 404)
  assert.equal(notFound.json.error, "record-not-found")
  const badSession = await fx.post("/task-workers-order", { ...base, session: "nope" })
  assert.equal(badSession.status, 400)
  assert.equal(badSession.json.error, "bad-session")
  const unknown = await fx.post("/task-workers-order", { ...base, extra: 1 })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, "unknown-field")
  const badJson = await fx.post("/task-workers-order", "{not-json")
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.error, "bad-json")
  const oversize = await fx.post("/task-workers-order", { ...base, pad: "x".repeat(17 * 1024) })
  assert.equal(oversize.status, 413)
  assert.equal(oversize.json.error, "body-too-large")
  const getRes = await fetch(`${fx.baseUrl}/task-workers-order`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(getRes.status, 405)
  const getJson = await getRes.json()
  assert.equal(getJson.error, "method-not-allowed")
  const noAuth = await fx.post("/task-workers-order", base, { auth: false })
  assert.equal(noAuth.status, 401)

  const badPath = path.join(fx.boardTasks, "task-badrec.json")
  fs.writeFileSync(badPath, "{bad")
  const badRec = await fx.post("/task-workers-order", { ...base, taskId: "task-badrec" })
  assert.equal(badRec.status, 500)
  assert.equal(badRec.json.error, "record-unreadable")
  assert.equal(fs.readFileSync(badPath, "utf8"), "{bad")

  assert.equal(fs.readFileSync(recordPath, "utf8"), before)

  // 旧端点仍 410
  const oldSave = await fx.post("/tasks/save", {})
  assert.equal(oldSave.status, 410)
})

test("POST /task-workers-order: missing/corrupt operators.json denies operator but lead still works", async (t) => {
  const base = { taskId: "task-wrk1", expectRev: 1, workerIds: ["ses_w3", "ses_w2", "ses_w1"] }
  const missing = await setup(t, { records: [workersRecord()], operators: false })
  const opDenied = await missing.post("/task-workers-order", { ...base, session: "ses_opO" })
  assert.equal(opDenied.status, 403)
  assert.equal(opDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(path.join(missing.boardTasks, "task-wrk1.json"), "utf8").includes('"rev": 1'), true)
  const leadOk = await missing.post("/task-workers-order", { ...base, session: "ses_leadW" })
  assert.equal(leadOk.status, 200, leadOk.text)

  const corrupt = await setup(t, { records: [workersRecord()], operatorsRaw: "{broken" })
  const corruptDenied = await corrupt.post("/task-workers-order", { ...base, session: "ses_opO" })
  assert.equal(corruptDenied.status, 403)
  assert.equal(corruptDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(corrupt.operatorsPath, "utf8"), "{broken")
  assert.equal(fs.readFileSync(path.join(corrupt.boardTasks, "task-wrk1.json"), "utf8").includes('"rev": 1'), true)
})

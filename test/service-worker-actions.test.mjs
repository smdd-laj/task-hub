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

function tmpDir(t, prefix = "taskhub-wact-") {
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
    id: "task-wact1",
    title: "成员管理任务",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadS",
    workers: [
      { sessionId: "ses_w1", label: "工人一", project: "p1", directory: "C:\\work\\w1" },
      { sessionId: "ses_w2", label: "工人二", directory: "/home/w2" }
    ],
    links: [{ label: "旧链接", href: "https://old.example/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { operators = true, operatorsRaw = null, token = "SI_SECRET_TOKEN_WACT3FKQ", record: recordOverride = null } = {}) {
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
  function readRecordFile() {
    return JSON.parse(fs.readFileSync(recordPath, "utf8"))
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
    readRecordFile
  }
}

test("POST /task-worker-update: lead/operator patch one worker, rev+1, other workers and lead preserved", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-wact1" }

  // 负责人改显示名（首尾空白 trim）
  const renamed = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { label: "  新名字  " }
  })
  assert.equal(renamed.status, 200, renamed.text)
  assert.equal(renamed.json.ok, true)
  assert.deepEqual(renamed.json.worker, { sessionId: "ses_w1", label: "新名字", project: "p1", directory: "C:\\work\\w1" })
  assert.equal(renamed.json.record.rev, 2)
  assert.ok(Number.isInteger(renamed.json.record.updatedAt))
  let record = fx.readRecordFile()
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.rev, 2)
  assert.equal(record.workers[0].label, "新名字")
  assert.equal(record.workers[0].project, "p1")
  assert.equal(record.workers[0].directory, "C:\\work\\w1")
  // 其它 worker、负责人、链接等原样保留
  assert.deepEqual(record.workers[1], JSON.parse(fx.recordText).workers[1])
  assert.equal(record.leadSessionId, "ses_leadS")
  assert.deepEqual(record.links, [{ label: "旧链接", href: "https://old.example/1" }])
  assert.equal(record.statusLine, "推进中")
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-wact1.bak"), "utf8"), fx.recordText)

  // 看板管家改项目 + 清空目录（空串表示清空）
  const cleared = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_opS",
    expectRev: 2,
    workerId: "ses_w1",
    patch: { project: "p2", directory: "" }
  })
  assert.equal(cleared.status, 200, cleared.text)
  assert.equal(cleared.json.worker.project, "p2")
  assert.equal(cleared.json.worker.directory, "")
  assert.equal(cleared.json.record.rev, 3)
  record = fx.readRecordFile()
  assert.equal(record.workers[0].project, "p2")
  assert.equal(record.workers[0].directory, "")
  assert.equal(record.workers[0].label, "新名字")

  // 只改项目时 label/目录不动
  const projectOnly = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_leadS",
    expectRev: 3,
    workerId: "ses_w2",
    patch: { project: "p3" }
  })
  assert.equal(projectOnly.status, 200, projectOnly.text)
  record = fx.readRecordFile()
  assert.equal(record.workers[1].label, "工人二")
  assert.equal(record.workers[1].project, "p3")
  assert.equal(record.workers[1].directory, "/home/w2")

  // 上限与 record schema 一致：label 120 / project 80 / directory 500（非空须绝对路径）都合法
  const maxLabel = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_leadS",
    expectRev: 4,
    workerId: "ses_w2",
    patch: { label: "l".repeat(120) }
  })
  assert.equal(maxLabel.status, 200, maxLabel.text)
  assert.equal(maxLabel.json.worker.label.length, 120)
  const maxProject = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_leadS",
    expectRev: 5,
    workerId: "ses_w2",
    patch: { project: "p".repeat(80) }
  })
  assert.equal(maxProject.status, 200, maxProject.text)
  assert.equal(maxProject.json.worker.project.length, 80)
  const maxDirectory = "C:\\" + "d".repeat(497)
  const maxDirRes = await fx.post("/task-worker-update", {
    ...base,
    session: "ses_leadS",
    expectRev: 6,
    workerId: "ses_w2",
    patch: { directory: maxDirectory }
  })
  assert.equal(maxDirRes.status, 200, maxDirRes.text)
  assert.equal(maxDirRes.json.worker.directory.length, 500)
  assert.equal(fx.readRecordFile().rev, 7)

  // 日志含 by=lead / by=operator 且不打印 token/白名单内容
  const logFile = path.join(fx.taskHub, "service.log")
  const deadline = Date.now() + 2000
  let logText = ""
  while (Date.now() < deadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes("task-worker-update ok") && logText.includes("by=operator")) break
    await sleep(50)
  }
  assert.ok(logText.includes("task-worker-update ok"), "log should record task-worker-update ok")
  assert.ok(logText.includes("by=lead"), "log should record lead writer")
  assert.ok(logText.includes("by=operator"), "log should record operator writer")
  assert.ok(logText.includes("worker=ses_w1"), "log should record the worker id")
  assert.equal(logText.includes(fx.token), false, "log must not print service token")
  assert.equal(logText.includes("secret-op-label"), false, "log must not print operator whitelist content")

  // 旧端点仍 410（新增入口不改旧行为）
  const oldSave = await fx.post("/tasks/save", {}, {})
  assert.equal(oldSave.status, 410)
  const oldCreate = await fetch(`${fx.baseUrl}/createSession`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(oldCreate.status, 410)
})

test("POST /task-worker-remove: lead/operator drop the registration without deleting the host session", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-wact1" }

  const removed = await fx.post("/task-worker-remove", {
    ...base,
    session: "ses_opS",
    expectRev: 1,
    workerId: "ses_w2"
  })
  assert.equal(removed.status, 200, removed.text)
  assert.equal(removed.json.ok, true)
  assert.equal(removed.json.removed, "ses_w2")
  assert.equal(removed.json.record.rev, 2)
  let record = fx.readRecordFile()
  assert.deepEqual(validateRecord(record), [])
  assert.deepEqual(record.workers.map((w) => w.sessionId), ["ses_w1"])
  assert.equal(record.leadSessionId, "ses_leadS")
  assert.equal(record.statusLine, "推进中")
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-wact1.bak"), "utf8"), fx.recordText)

  // 只摘登记：不调宿主删会话（宿主请求里不应出现 POST/DELETE）
  assert.equal(fx.hostHits.some((h) => h.method !== "GET"), false, "removing a worker must not call host write endpoints")

  // 负责人不能被移出
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const leadRemove = await fx.post("/task-worker-remove", {
    ...base,
    session: "ses_leadS",
    expectRev: 2,
    workerId: "ses_leadS"
  })
  assert.equal(leadRemove.status, 400)
  assert.equal(leadRemove.json.error, "cannot-remove-lead")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  // 已移除的成员再次移除 → 404
  const again = await fx.post("/task-worker-remove", {
    ...base,
    session: "ses_leadS",
    expectRev: 2,
    workerId: "ses_w2"
  })
  assert.equal(again.status, 404)
  assert.equal(again.json.error, "worker-not-found")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  // 日志
  const logFile = path.join(fx.taskHub, "service.log")
  const deadline = Date.now() + 2000
  let logText = ""
  while (Date.now() < deadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes("task-worker-remove ok")) break
    await sleep(50)
  }
  assert.ok(logText.includes("task-worker-remove ok"))
  assert.ok(logText.includes("worker=ses_w2"))
  assert.ok(logText.includes("by=operator"))
  assert.equal(logText.includes(fx.token), false)
  assert.equal(logText.includes("secret-op-label"), false)
})

test("member write endpoints reject strangers, bad input, bad patch and rev conflicts without touching the record", async (t) => {
  const fx = await setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const updateBase = {
    taskId: "task-wact1",
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { label: "新名字" }
  }
  const removeBase = { taskId: "task-wact1", session: "ses_leadS", expectRev: 1, workerId: "ses_w1" }

  for (const routePath of ["/task-worker-update", "/task-worker-remove"]) {
    const payload = routePath === "/task-worker-update" ? updateBase : removeBase

    // 陌生会话 403
    const stranger = await fx.post(routePath, { ...payload, session: "ses_stranger" })
    assert.equal(stranger.status, 403, routePath)
    assert.equal(stranger.json.error, "lead-mismatch")
    assert.ok(String(stranger.json.detail).includes("看板管家"))

    // 请求体：未知字段 / 坏 JSON / 非对象
    const unknown = await fx.post(routePath, { ...payload, extra: 1 })
    assert.equal(unknown.status, 400)
    assert.equal(unknown.json.error, "unknown-field")
    const badJson = await fx.post(routePath, "{not-json")
    assert.equal(badJson.status, 400)
    assert.equal(badJson.json.error, "bad-json")
    const arrayBody = await fx.post(routePath, [])
    assert.equal(arrayBody.status, 400)
    assert.equal(arrayBody.json.error, "bad-body")

    // taskId / 记录
    const missingTask = await fx.post(routePath, { ...payload, taskId: undefined })
    assert.equal(missingTask.status, 400)
    assert.equal(missingTask.json.error, "bad-task")
    const badTask = await fx.post(routePath, { ...payload, taskId: "BAD-ID" })
    assert.equal(badTask.status, 400)
    assert.equal(badTask.json.error, "bad-task")
    const notFound = await fx.post(routePath, { ...payload, taskId: "task-missing" })
    assert.equal(notFound.status, 404)
    assert.equal(notFound.json.error, "record-not-found")

    // session
    const badSession = await fx.post(routePath, { ...payload, session: "nope" })
    assert.equal(badSession.status, 400)
    assert.equal(badSession.json.error, "bad-session")
    const missingSession = await fx.post(routePath, { ...payload, session: undefined })
    assert.equal(missingSession.status, 400)
    assert.equal(missingSession.json.error, "bad-session")

    // expectRev：缺失 / 类型错 / 不匹配
    const noRev = await fx.post(routePath, { ...payload, expectRev: undefined })
    assert.equal(noRev.status, 400)
    assert.equal(noRev.json.error, "missing-fields")
    const badRev = await fx.post(routePath, { ...payload, expectRev: "1" })
    assert.equal(badRev.status, 400)
    assert.equal(badRev.json.error, "bad-arg")
    const conflict = await fx.post(routePath, { ...payload, expectRev: 99 })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.json.error, "rev-conflict")

    // workerId 缺失/类型错/空串：400 missing-fields / bad-arg（不落到 404）
    const noWorkerId = await fx.post(routePath, { ...payload, workerId: undefined })
    assert.equal(noWorkerId.status, 400)
    assert.equal(noWorkerId.json.error, "missing-fields")
    const numericWorkerId = await fx.post(routePath, { ...payload, workerId: 7 })
    assert.equal(numericWorkerId.status, 400)
    assert.equal(numericWorkerId.json.error, "bad-arg")
    assert.ok(String(numericWorkerId.json.detail).includes("workerId"))
    const emptyWorkerId = await fx.post(routePath, { ...payload, workerId: "   " })
    assert.equal(emptyWorkerId.status, 400)
    assert.equal(emptyWorkerId.json.error, "bad-arg")
    assert.ok(String(emptyWorkerId.json.detail).includes("workerId"))

    // 未知成员
    const noWorker = await fx.post(routePath, { ...payload, workerId: "ses_nobody" })
    assert.equal(noWorker.status, 404)
    assert.equal(noWorker.json.error, "worker-not-found")

    // GET 405 / 缺鉴权 401
    const getRes = await fetch(`${fx.baseUrl}${routePath}`, { method: "GET", headers: { Authorization: `Bearer ${fx.token}` } })
    assert.equal(getRes.status, 405)
    assert.equal((await getRes.json()).error, "method-not-allowed")
    const noAuth = await fx.post(routePath, payload, { auth: false })
    assert.equal(noAuth.status, 401)
  }

  // patch 白名单与边界（上限与 record schema 一致：label ≤120、project ≤80、directory ≤500 且非空须绝对路径）
  const badPatches = [
    { patch: "nope" },
    { patch: null },
    { patch: [] },
    { patch: {} },
    { patch: { role: "main" } },
    { patch: { label: 7 } },
    { patch: { label: "   " } },
    { patch: { label: "a".repeat(121) } },
    { patch: { project: 7 } },
    { patch: { project: "p".repeat(81) } },
    { patch: { directory: 7 } },
    { patch: { directory: "d".repeat(501) } },
    { patch: { directory: "relative/dir" } }
  ]
  for (const item of badPatches) {
    const res = await fx.post("/task-worker-update", { ...updateBase, ...item })
    assert.equal(res.status, 400, JSON.stringify(item))
    assert.equal(res.json.error, "invalid-patch", JSON.stringify(item))
  }
  // detail 能看出字段与规则
  const tooLongLabel = await fx.post("/task-worker-update", { ...updateBase, patch: { label: "a".repeat(121) } })
  assert.ok(String(tooLongLabel.json.detail).includes("label"), "detail should name label")
  assert.ok(String(tooLongLabel.json.detail).includes("120"), "detail should name the 120 limit")
  const project81 = await fx.post("/task-worker-update", { ...updateBase, patch: { project: "p".repeat(81) } })
  assert.equal(project81.status, 400)
  assert.ok(String(project81.json.detail).includes("project"), "detail should name project")
  assert.ok(String(project81.json.detail).includes("80"), "detail should name the 80 limit")
  const dirRelative = await fx.post("/task-worker-update", { ...updateBase, patch: { directory: "relative/dir" } })
  assert.equal(dirRelative.status, 400)
  assert.ok(String(dirRelative.json.detail).includes("absolute path"), "relative directory must be rejected as non-absolute")

  // 全程记录未被改动
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fx.hostHits.some((h) => h.method !== "GET"), false)
})

test("member write endpoints: body over 16KB is 413, unreadable record is 500, missing/corrupt operators deny operators only", async (t) => {
  const fx = await setup(t)
  const oversize = await fx.post("/task-worker-update", {
    taskId: "task-wact1",
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { label: "x".repeat(17 * 1024) }
  })
  assert.equal(oversize.status, 413)
  assert.equal(oversize.json.error, "body-too-large")
  const oversizeRemove = await fx.post("/task-worker-remove", {
    taskId: "task-wact1",
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    pad: "x".repeat(17 * 1024)
  })
  assert.equal(oversizeRemove.status, 413)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)

  const badPath = path.join(fx.boardTasks, "task-badrec.json")
  fs.writeFileSync(badPath, "{bad")
  for (const routePath of ["/task-worker-update", "/task-worker-remove"]) {
    const payload = {
      taskId: "task-badrec",
      session: "ses_leadS",
      expectRev: 1,
      workerId: "ses_w1",
      ...(routePath === "/task-worker-update" ? { patch: { label: "x" } } : {})
    }
    const res = await fx.post(routePath, payload)
    assert.equal(res.status, 500)
    assert.equal(res.json.error, "record-unreadable")
    assert.ok(String(res.json.detail || "").includes("parse-failed"))
  }
  assert.equal(fs.readFileSync(badPath, "utf8"), "{bad")

  // 缺 operators.json：operator 被拒，负责人仍可用
  const missing = await setup(t, { operators: false })
  const opDenied = await missing.post("/task-worker-update", {
    taskId: "task-wact1",
    session: "ses_opS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { label: "x" }
  })
  assert.equal(opDenied.status, 403)
  assert.equal(opDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(missing.recordPath, "utf8"), missing.recordText)
  const leadOk = await missing.post("/task-worker-update", {
    taskId: "task-wact1",
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { label: "x" }
  })
  assert.equal(leadOk.status, 200, leadOk.text)
  const opRemoveDenied = await missing.post("/task-worker-remove", {
    taskId: "task-wact1",
    session: "ses_opS",
    expectRev: 2,
    workerId: "ses_w1"
  })
  assert.equal(opRemoveDenied.status, 403)

  // 坏 operators.json：同样只拒 operator
  const corrupt = await setup(t, { operatorsRaw: "{broken" })
  const corruptDenied = await corrupt.post("/task-worker-remove", {
    taskId: "task-wact1",
    session: "ses_opS",
    expectRev: 1,
    workerId: "ses_w1"
  })
  assert.equal(corruptDenied.status, 403)
  assert.equal(corruptDenied.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(corrupt.operatorsPath, "utf8"), "{broken")
  assert.equal(fs.readFileSync(corrupt.recordPath, "utf8"), corrupt.recordText)
})

test("POST /task-worker-update: a patch that pushes the record over 16KB is 400 invalid-record", async (t) => {
  const rec = recordFixture({
    goal: "g".repeat(2000),
    acceptance: "a".repeat(2000),
    statusLine: "s".repeat(150),
    constraints: Array.from({ length: 20 }, (_, i) => "c" + i + "x".repeat(290))
  })
  const size = () => Buffer.byteLength(JSON.stringify(rec, null, 2) + "\n", "utf8")
  // 填充到距 16KB 上限 ~490 字节以内：patch 一个 500 字目录正好把整条记录顶过 schema 上限。
  while (size() < 15895) {
    if (rec.links.length >= 19) throw new Error("fixture cannot reach the target size")
    const need = 15895 - size()
    rec.links.push({ label: "pad" + rec.links.length, href: "https://e.co/" + "x".repeat(Math.max(20, Math.min(970, need))) })
  }
  assert.ok(size() > 15894 && size() <= 16384, "fixture must stay readable and just below the limit: " + size())
  assert.deepEqual(validateRecord(rec), [])
  const fx = await setup(t, { record: rec })
  const res = await fx.post("/task-worker-update", {
    taskId: rec.id,
    session: "ses_leadS",
    expectRev: 1,
    workerId: "ses_w1",
    patch: { directory: "C:\\" + "d".repeat(496) }
  })
  assert.equal(res.status, 400, res.text)
  assert.equal(res.json.error, "invalid-record")
  assert.ok(String(res.json.detail).includes("exceeds"), "detail should explain the record size limit")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

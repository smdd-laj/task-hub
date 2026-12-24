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

function tmpDir(t, prefix = "taskhub-tlnk-") {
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
    id: "task-lnk1",
    title: "链接管理任务",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadL",
    workers: [{ sessionId: "ses_w1", label: "工人", project: "p", directory: "C:\\work\\w1" }],
    links: [{ label: "旧链接", href: "https://old.example/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { recordOver = {}, backupAsFile = false, token = "svc-links-token" } = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const backupDir = path.join(taskHub, "board", "backup")
  fs.mkdirSync(boardTasks, { recursive: true })
  if (backupAsFile) fs.writeFileSync(backupDir, "not-a-dir\n")

  const record = recordFixture(recordOver)
  const recordPath = path.join(boardTasks, record.id + ".json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  const legacyText =
    JSON.stringify({ version: 1, tasks: [{ id: "task-old", title: "旧", status: "dropped", goal: "g" }] }, null, 2) + "\n"
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacyText)

  const hostHits = []
  const host = http.createServer((req, res) => {
    hostHits.push({ method: req.method, url: req.url, headers: req.headers })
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
    const res = await fetch(`${baseUrl}/task-links`, { method: opts.method || "POST", headers, body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardTasks, backupDir, recordPath, recordText, legacyText, hostHits, port, token, baseUrl, post }
}

test("POST /task-links adds/updates/deletes/clears links with backup, rev+1 and preserved fields", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-lnk1", session: "ses_leadL" }

  // 新增
  const added = await fx.post({
    ...base,
    expectRev: 1,
    links: [
      { label: "MR 123（用途·待审核）", href: "https://example.com/mr/123" },
      { label: "文档", href: "/docs/x" }
    ]
  })
  assert.equal(added.status, 200, added.text)
  assert.equal(added.json.ok, true)
  assert.deepEqual(added.json.links, [
    { label: "MR 123（用途·待审核）", href: "https://example.com/mr/123" },
    { label: "文档", href: "/docs/x" }
  ])
  assert.equal(added.json.record.rev, 2)
  assert.ok(Number.isInteger(added.json.record.updatedAt))
  let record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(validateRecord(record), [])
  assert.equal(record.rev, 2)
  assert.deepEqual(record.links, added.json.links)
  assert.deepEqual(record.workers, fx.recordText ? JSON.parse(fx.recordText).workers : [])
  assert.deepEqual(record.constraints, ["c1"])
  assert.equal(record.leadSessionId, "ses_leadL")
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-lnk1.bak"), "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)

  // 修改
  const updated = await fx.post({
    ...base,
    expectRev: 2,
    links: [{ label: "MR 123（用途·已合并）", href: "https://example.com/mr/123" }]
  })
  assert.equal(updated.status, 200, updated.text)
  assert.equal(updated.json.record.rev, 3)
  assert.equal(updated.json.links[0].label, "MR 123（用途·已合并）")

  // 清空（全部删完）
  const cleared = await fx.post({ ...base, expectRev: 3, links: [] })
  assert.equal(cleared.status, 200, cleared.text)
  assert.deepEqual(cleared.json.links, [])
  assert.equal(cleared.json.record.rev, 4)
  record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.deepEqual(record.links, [])
  assert.equal(record.rev, 4)
  assert.equal(record.title, "链接管理任务")
  assert.equal(record.leadSessionId, "ses_leadL")
  assert.equal(record.workers.length, 1)
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-lnk1.bak"), "utf8").includes("MR 123"), true)

  // /board 回归 + 旧端点仍 410
  const board = await fetch(`${fx.baseUrl}/board`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(board.status, 200)
  const boardBody = await board.json()
  assert.equal(boardBody.records[0].links.length, 0)
  const oldSave = await fetch(`${fx.baseUrl}/tasks/save`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fx.token}`, "content-type": "application/json" },
    body: "{}"
  })
  assert.equal(oldSave.status, 410)
  const oldCreate = await fetch(`${fx.baseUrl}/createSession`, { headers: { Authorization: `Bearer ${fx.token}` } })
  assert.equal(oldCreate.status, 410)
  assert.equal(
    fx.hostHits.some((h) => h.method === "POST" && h.url === "/api/session"),
    false,
    "POST /task-links must not create sessions"
  )
})

test("POST /task-links rejects missing/bad auth, wrong method and bad bodies", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-lnk1", session: "ses_leadL", links: [] }

  const noAuth = await fetch(`${fx.baseUrl}/task-links`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(base)
  })
  assert.equal(noAuth.status, 401)
  const wrongAuth = await fetch(`${fx.baseUrl}/task-links`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: "Bearer wrong" },
    body: JSON.stringify(base)
  })
  assert.equal(wrongAuth.status, 401)

  const wrongMethod = await fetch(`${fx.baseUrl}/task-links`, {
    method: "GET",
    headers: { Authorization: `Bearer ${fx.token}` }
  })
  assert.equal(wrongMethod.status, 405)
  assert.equal((await wrongMethod.json()).error, "method-not-allowed")

  const cases = [
    ["bad json", "{bad", 400, "bad-json"],
    ["non-object", "[]", 400, "bad-body"],
    ["unknown field", { ...base, extra: 1 }, 400, "unknown-field"],
    ["body too large", { ...base, pad: "x".repeat(70000) }, 413, "body-too-large"]
  ]
  for (const [name, payload, status, code] of cases) {
    const res = await fx.post(payload)
    assert.equal(res.status, status, name + ": " + res.text)
    assert.equal(res.json && res.json.error, code, name + ": " + res.text)
    assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText, name + " must not write record")
    assert.equal(fs.existsSync(fx.backupDir), false, name + " must not write backup")
  }
})

test("POST /task-links validates task/session/rev/links with no side effects", async (t) => {
  const fx = await setup(t)
  const base = { taskId: "task-lnk1", session: "ses_leadL", links: [{ label: "ok", href: "https://e.example/x" }] }

  const cases = [
    ["bad task id", { ...base, taskId: "BAD" }, 400, "bad-task"],
    ["missing record", { ...base, taskId: "task-nope" }, 404, "record-not-found"],
    ["bad session", { ...base, session: "not-a-session" }, 400, "bad-session"],
    ["non-int expectRev", { ...base, expectRev: "1" }, 400, "bad-arg"],
    ["rev conflict", { ...base, expectRev: 9 }, 409, "rev-conflict"],
    ["links not array", { ...base, links: "nope" }, 400, "invalid-links"],
    ["links missing", { taskId: "task-lnk1", session: "ses_leadL" }, 400, "invalid-links"],
    ["too many links", { ...base, links: Array.from({ length: 21 }, (_, i) => ({ label: "l" + i, href: "https://e.example/" + i })) }, 400, "invalid-links"],
    ["empty label", { ...base, links: [{ label: "  ", href: "https://e.example/x" }] }, 400, "invalid-links"],
    ["long label", { ...base, links: [{ label: "x".repeat(81), href: "https://e.example/x" }] }, 400, "invalid-links"],
    ["bad href scheme", { ...base, links: [{ label: "a", href: "ftp://e.example/x" }] }, 400, "invalid-links"],
    ["relative href", { ...base, links: [{ label: "a", href: "relative/path" }] }, 400, "invalid-links"],
    ["local path href", { ...base, links: [{ label: "a", href: "C:\\local\\file.txt" }] }, 400, "invalid-links"],
    ["double slash href", { ...base, links: [{ label: "a", href: "//evil.example/x" }] }, 400, "invalid-links"],
    ["long href", { ...base, links: [{ label: "a", href: "https://e.example/" + "x".repeat(1001) }] }, 400, "invalid-links"],
    ["unknown link field", { ...base, links: [{ label: "a", href: "https://e.example/x", extra: 1 }] }, 400, "invalid-links"]
  ]
  for (const [name, payload, status, code] of cases) {
    const res = await fx.post(payload)
    assert.equal(res.status, status, name + ": " + res.text)
    assert.equal(res.json && res.json.error, code, name + ": " + res.text)
    assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText, name + " must not write record")
    assert.equal(fs.existsSync(fx.backupDir), false, name + " must not write backup")
    assert.equal(fs.readFileSync(path.join(fx.taskHub, "tasks.json"), "utf8"), fx.legacyText)
  }
  // 坏链接 detail 带字段路径
  const badLabel = await fx.post({ ...base, links: [{ label: "", href: "https://e.example/x" }] })
  assert.equal(badLabel.status, 400)
  assert.ok(badLabel.json.detail.includes("links[0].label"), badLabel.json.detail)
})

test("POST /task-links record write failure keeps old record untouched", async (t) => {
  const fx = await setup(t, { backupAsFile: true })
  const res = await fx.post({
    taskId: "task-lnk1",
    session: "ses_leadL",
    expectRev: 1,
    links: [{ label: "新链接", href: "https://example.com/new" }]
  })
  assert.equal(res.status, 500, res.text)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.error, "backup-failed")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
  assert.equal(fs.readFileSync(fx.backupDir, "utf8"), "not-a-dir\n")
})

test("POST /task-links without expectRev still writes and bumps rev", async (t) => {
  const fx = await setup(t)
  const res = await fx.post({
    taskId: "task-lnk1",
    session: "ses_leadL",
    links: [{ label: "无版本字段", href: "https://example.com/no-rev" }]
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.record.rev, 2)
  assert.deepEqual(res.json.links, [{ label: "无版本字段", href: "https://example.com/no-rev" }])
  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.rev, 2)
  assert.deepEqual(record.links, res.json.links)
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-lnk1.bak"), "utf8"), fx.recordText)
})

test("POST /task-links returns 500 record-unreadable for corrupt record without rewriting it", async (t) => {
  const fx = await setup(t)
  const broken = "{bad"
  fs.writeFileSync(fx.recordPath, broken)
  const res = await fx.post({
    taskId: "task-lnk1",
    session: "ses_leadL",
    expectRev: 1,
    links: [{ label: "a", href: "https://e.example/x" }]
  })
  assert.equal(res.status, 500, res.text)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.error, "record-unreadable")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), broken)
  assert.equal(fs.existsSync(fx.backupDir), false)
})

test("POST /task-links accepts any valid session (session is audit only)", async (t) => {
  const fx = await setup(t)
  const res = await fx.post({
    taskId: "task-lnk1",
    session: "ses_anyone",
    expectRev: 1,
    links: [{ label: "MR 9", href: "https://e.example/mr/9" }]
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.record.rev, 2)
  assert.deepEqual(res.json.links, [{ label: "MR 9", href: "https://e.example/mr/9" }])
  const record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.leadSessionId, "ses_leadL")
})

import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SERVICE = path.join(ROOT, "service", "main.js")

function tmpDir(t, prefix = "taskhub-opsvc-") {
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

async function setup(t) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  const worktreeDir = path.join(home, "worktrees", "demo")
  fs.mkdirSync(boardTasks, { recursive: true })
  fs.mkdirSync(worktreeDir, { recursive: true })
  const record = {
    version: 1,
    id: "task-ops",
    title: "Operator 服务任务",
    goal: "g",
    acceptance: "a",
    constraints: [],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadS",
    workers: [],
    links: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1
  }
  const recordPath = path.join(boardTasks, "task-ops.json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  const operatorsPath = path.join(taskHub, "operators.json")
  fs.writeFileSync(
    operatorsPath,
    JSON.stringify({ version: 1, operators: [{ sessionId: "ses_opSvc", label: "看板管家", addedAt: 1700000000000 }] }, null, 2) + "\n"
  )

  const hostHits = []
  const host = http.createServer((req, res) => {
    hostHits.push({ method: req.method, url: req.url, headers: req.headers })
    if (req.method === "POST" && req.url === "/api/session") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: { id: "ses_opNew" } }))
      return
    }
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
  const token = "svc-operator-token"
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
  async function request(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    if (opts.body !== undefined) headers["content-type"] = "application/json"
    const res = await fetch(baseUrl + pathname, {
      method: opts.method || "GET",
      headers,
      body: opts.body !== undefined ? (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body)) : undefined
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardTasks, worktreeDir, recordPath, recordText, operatorsPath, port, token, baseUrl, hostHits, request }
}

test("service allows board operator on /task-worker and /task-links; rejects strangers and bad/missing whitelist", async (t) => {
  const fx = await setup(t)

  const board = await fx.request("/board")
  assert.equal(board.status, 200, board.text)
  assert.deepEqual(board.json.runtime.operators, ["ses_opSvc"])

  // operator 调 /task-worker
  const worker = await fx.request("/task-worker", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_opSvc", title: "op 建会话", directory: fx.worktreeDir, expectRev: 1 }
  })
  assert.equal(worker.status, 201, worker.text)
  assert.equal(worker.json.sessionId, "ses_opNew")
  assert.equal(worker.json.record.rev, 2)
  let record = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(record.leadSessionId, "ses_leadS")
  assert.equal(record.workers.length, 1)
  assert.equal(record.workers[0].sessionId, "ses_opNew")

  // operator 调 /task-links
  const links = await fx.request("/task-links", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_opSvc", expectRev: 2, links: [{ label: "MR 1", href: "https://example.com/mr/1" }] }
  })
  assert.equal(links.status, 200, links.text)
  assert.equal(links.json.record.rev, 3)
  assert.deepEqual(links.json.links, [{ label: "MR 1", href: "https://example.com/mr/1" }])

  // 非 operator 仍 403
  const strangerWorker = await fx.request("/task-worker", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_stranger", title: "x", directory: fx.worktreeDir }
  })
  assert.equal(strangerWorker.status, 403)
  assert.equal(strangerWorker.json.error, "lead-mismatch")
  const strangerLinks = await fx.request("/task-links", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_stranger", links: [] }
  })
  assert.equal(strangerLinks.status, 403)
  assert.equal(strangerLinks.json.error, "lead-mismatch")

  const recordAfter = fs.readFileSync(fx.recordPath, "utf8")
  // 白名单损坏：不放行、/board 仍 200 且 operators=[]
  fs.writeFileSync(fx.operatorsPath, "{bad")
  const boardBad = await fx.request("/board")
  assert.equal(boardBad.status, 200, boardBad.text)
  assert.deepEqual(boardBad.json.runtime.operators, [])
  const badLinks = await fx.request("/task-links", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_opSvc", expectRev: 3, links: [] }
  })
  assert.equal(badLinks.status, 403)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), recordAfter)

  // 白名单删除：同样拒绝
  fs.unlinkSync(fx.operatorsPath)
  const boardMissing = await fx.request("/board")
  assert.equal(boardMissing.status, 200)
  assert.deepEqual(boardMissing.json.runtime.operators, [])
  const missingWorker = await fx.request("/task-worker", {
    method: "POST",
    body: { taskId: "task-ops", session: "ses_opSvc", title: "x", directory: fx.worktreeDir }
  })
  assert.equal(missingWorker.status, 403)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), recordAfter)

  // 其它端点回归
  const health = await fx.request("/health")
  assert.equal(health.status, 200)
  const states = await fx.request("/states?ids=ses_leadS")
  assert.equal(states.status, 200)
  const graph = await fx.request("/task-graph?task=task-ops")
  assert.equal(graph.status, 200)
  assert.equal(graph.json.ok, true)
  const oldSave = await fx.request("/tasks/save", { method: "POST", body: "{}" })
  assert.equal(oldSave.status, 410)

  // 日志不打印 token / 白名单内容
  const logFile = path.join(fx.taskHub, "service.log")
  const logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
  assert.equal(logText.includes("host-token"), false)
  assert.equal(logText.includes("看板管家"), false)
})

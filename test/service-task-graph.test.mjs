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

function tmpDir(t, prefix = "taskhub-graph-") {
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
    id: "task-graph1",
    title: "执行图任务",
    goal: "g",
    acceptance: "a",
    constraints: [],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadG",
    workers: [
      { sessionId: "ses_w1", label: "jonglfow-micro 编排会话", project: "micro", directory: "C:\\work\\micro" },
      { sessionId: "ses_w2", label: "worker2", directory: "C:\\work\\w2-fallback" }
    ],
    links: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

async function setup(t, { recordOver = {}, rowsRef, modeRef } = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  const record = recordFixture(recordOver)
  const recordPath = path.join(boardTasks, record.id + ".json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  const legacyText =
    JSON.stringify({ version: 1, tasks: [{ id: "task-old", title: "旧", status: "dropped", goal: "g" }] }, null, 2) + "\n"
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacyText)

  const hostRequests = []
  const host = http.createServer((req, res) => {
    hostRequests.push({ method: req.method, url: req.url, headers: req.headers })
    if (req.method === "GET" && req.url === "/api/session?limit=500") {
      if (modeRef && modeRef.value === "hang") return
      if (modeRef && modeRef.value !== "ok") {
        res.writeHead(500, { "content-type": "application/json" })
        res.end('{"error":"host-down"}')
        return
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: rowsRef ? rowsRef.value : [] }))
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
  const token = "svc-graph-token"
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
  async function get(pathname, opts = {}) {
    const headers = { ...(opts.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts.auth !== false) {
      headers.Authorization = `Bearer ${opts.token || token}`
    }
    const res = await fetch(baseUrl + pathname, { method: opts.method || "GET", headers, body: opts.body })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }
  return { home, taskHub, boardTasks, recordPath, recordText, legacyText, hostRequests, port, token, baseUrl, get }
}

const GRAPH_ROWS = [
  {
    id: "ses_leadG",
    title: "负责人会话标题",
    agent: "分档开发主代理",
    model: "magpie/group/never-stuck",
    outcome: null,
    time: { created: 1700000000000, updated: 1700000001000 },
    location: { directory: "C:\\work\\lead" },
    // 与 worker ses_w1 互为 parent（roots 预占 visited：不能互相嵌套/重复/递归爆栈）
    parentId: "ses_w1"
  },
  {
    id: "ses_w1",
    title: "宿主标题不优先",
    agent: "分档开发主代理",
    model: { providerID: "magpie", modelID: "group/never-stuck" },
    outcome: "succeeded",
    time: { created: 1700000002000, updated: 1700000003000 },
    directory: "C:\\work\\micro",
    parentId: "ses_leadG"
  },
  {
    id: "ses_c1",
    title: "scout 子会话",
    agent: "code-scout",
    model: "magpie/group/never-stuck",
    outcome: null,
    time: { created: 1700000000, updated: 1700000009 },
    location: { directory: "C:\\work\\other-repo" },
    parentID: "ses_w1"
  },
  {
    id: "ses_c1a",
    title: "implementer 孙会话",
    agent: "implementer",
    model: "magpie/group/never-stuck",
    outcome: "failed",
    time: { created: 1700000004000, updated: 1700000005000 },
    location: { directory: "C:\\work\\other-repo" },
    parentId: "ses_c1"
  },
  {
    id: "ses_orphan",
    title: "孤儿",
    agent: "general",
    outcome: null,
    time: { created: 1700000006000, updated: 1700000007000 },
    parentId: "ses_not_in_tree"
  },
  // 成环：ses_cycA → ses_cycB → ses_cycA（第二个 ses_cycA 行制造环；visited 去重防爆栈/重复）
  {
    id: "ses_cycA",
    title: "环 A",
    agent: "general",
    outcome: null,
    time: { created: 1700000008000, updated: 1700000009000 },
    parentId: "ses_w1"
  },
  {
    id: "ses_cycA",
    title: "环 A（环边）",
    agent: "general",
    outcome: null,
    time: { created: 1700000008000, updated: 1700000009000 },
    parentId: "ses_cycB"
  },
  {
    id: "ses_cycB",
    title: "环 B",
    agent: "general",
    outcome: null,
    time: { created: 1700000008100, updated: 1700000009100 },
    parentId: "ses_cycA"
  }
]

test("GET /task-graph builds skeleton + multi-level descendants with normalized fields; ignores orphans", async (t) => {
  const rowsRef = { value: GRAPH_ROWS }
  const modeRef = { value: "ok" }
  const fx = await setup(t, { rowsRef, modeRef })

  const res = await fx.get("/task-graph?task=task-graph1")
  assert.equal(res.status, 200, res.text)
  const g = res.json
  assert.equal(g.ok, true)
  assert.equal(g.taskId, "task-graph1")
  assert.equal(g.degraded, false)
  assert.ok(Number.isInteger(g.generatedAt) || typeof g.generatedAt === "number")

  // 负责人骨架
  assert.equal(g.lead.sessionId, "ses_leadG")
  assert.equal(g.lead.role, "lead")
  assert.equal(g.lead.title, "负责人会话标题")
  assert.equal(g.lead.agent, "分档开发主代理")
  assert.equal(g.lead.model, "magpie/group/never-stuck")
  assert.equal(g.lead.outcome, null)
  assert.deepEqual(g.lead.time, { created: 1700000000000, updated: 1700000001000 })
  assert.equal(g.lead.directory, "C:\\work\\lead")
  assert.deepEqual(g.lead.children, [])

  // worker 顺序/字段/后代
  assert.equal(g.workers.length, 2)
  const w1 = g.workers[0]
  assert.equal(w1.sessionId, "ses_w1")
  assert.equal(w1.role, "worker")
  assert.equal(w1.title, "jonglfow-micro 编排会话")
  assert.equal(w1.label, "jonglfow-micro 编排会话")
  assert.equal(w1.project, "micro")
  assert.equal(w1.model, "magpie/group/never-stuck")
  assert.equal(w1.outcome, "succeeded")
  assert.equal(w1.directory, "C:\\work\\micro")
  assert.equal(w1.children.length, 2)
  const c1 = w1.children[0]
  assert.equal(c1.sessionId, "ses_c1")
  assert.equal(c1.role, "subagent")
  assert.equal(c1.title, "scout 子会话")
  assert.equal(c1.agent, "code-scout")
  assert.equal(c1.model, "magpie/group/never-stuck")
  assert.equal(c1.outcome, null)
  assert.equal(c1.directory, "C:\\work\\other-repo")
  // 秒级时间戳归一到毫秒
  assert.deepEqual(c1.time, { created: 1700000000000, updated: 1700000009000 })
  assert.equal(c1.children.length, 1)
  const c1a = c1.children[0]
  assert.equal(c1a.sessionId, "ses_c1a")
  assert.equal(c1a.role, "subagent")
  assert.equal(c1a.title, "implementer 孙会话")
  assert.equal(c1a.agent, "implementer")
  assert.equal(c1a.outcome, "failed")
  assert.deepEqual(c1a.children, [])

  // 成环 A→B→A：只挂一次、不递归爆栈
  const cycA = w1.children[1]
  assert.equal(cycA.sessionId, "ses_cycA")
  assert.equal(cycA.title, "环 A")
  assert.equal(cycA.children.length, 1)
  assert.equal(cycA.children[0].sessionId, "ses_cycB")
  assert.deepEqual(cycA.children[0].children, [])

  const w2 = g.workers[1]
  assert.equal(w2.sessionId, "ses_w2")
  assert.equal(w2.title, "worker2")
  assert.equal(w2.directory, "C:\\work\\w2-fallback")
  assert.equal(w2.outcome, null)
  assert.deepEqual(w2.time, { created: 0, updated: 0 })
  assert.deepEqual(w2.children, [])

  // 孤儿不出现、同一 session 不出两次
  const seen = []
  const walk = (n) => {
    seen.push(n.sessionId)
    for (const c of n.children || []) walk(c)
  }
  walk(g.lead)
  for (const w of g.workers) walk(w)
  assert.equal(seen.includes("ses_orphan"), false)
  assert.equal(new Set(seen).size, seen.length)
  assert.deepEqual(seen.sort(), ["ses_c1", "ses_c1a", "ses_cycA", "ses_cycB", "ses_leadG", "ses_w1", "ses_w2"])

  // 请求带 Bearer token；记录文件未被改写
  const hit = fx.hostRequests.find((r) => r.method === "GET" && r.url === "/api/session?limit=500")
  assert.ok(hit)
  assert.equal(hit.headers.authorization, "Bearer host-token")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)

  // 读回归：/board 仍 200；旧端点仍 410；task-links 未复活（GET 405）
  const board = await fx.get("/board")
  assert.equal(board.status, 200)
  const oldSave = await fx.get("/tasks/save", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
  assert.equal(oldSave.status, 410)
  const linksGet = await fx.get("/task-links")
  assert.equal(linksGet.status, 405)
})

test("GET /task-graph enforces auth, method, task id and record errors", async (t) => {
  const fx = await setup(t, { rowsRef: { value: [] }, modeRef: { value: "ok" } })

  const noAuth = await fx.get("/task-graph?task=task-graph1", { auth: false })
  assert.equal(noAuth.status, 401)
  const wrongAuth = await fx.get("/task-graph?task=task-graph1", { token: "wrong" })
  assert.equal(wrongAuth.status, 401)

  const wrongMethod = await fx.get("/task-graph?task=task-graph1", { method: "POST", body: "{}" })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.json.error, "method-not-allowed")

  const noTask = await fx.get("/task-graph")
  assert.equal(noTask.status, 400)
  assert.equal(noTask.json.error, "bad-task")
  const badTask = await fx.get("/task-graph?task=BAD")
  assert.equal(badTask.status, 400)
  assert.equal(badTask.json.error, "bad-task")
  const missing = await fx.get("/task-graph?task=task-nope")
  assert.equal(missing.status, 404)
  assert.equal(missing.json.error, "record-not-found")

  // 损坏记录 → 500 record-unreadable 且文件不变
  const broken = "{bad"
  fs.writeFileSync(fx.recordPath, broken)
  const unreadable = await fx.get("/task-graph?task=task-graph1")
  assert.equal(unreadable.status, 500, unreadable.text)
  assert.equal(unreadable.json.error, "record-unreadable")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), broken)
})

test("GET /task-graph degrades to skeleton 200 when host fails", async (t) => {
  const rowsRef = { value: GRAPH_ROWS }
  const modeRef = { value: "fail" }
  const fx = await setup(t, { rowsRef, modeRef })

  const res = await fx.get("/task-graph?task=task-graph1")
  assert.equal(res.status, 200, res.text)
  const g = res.json
  assert.equal(g.ok, true)
  assert.equal(g.degraded, true)
  assert.ok(typeof g.hostError === "string" && g.hostError.length > 0)
  assert.equal(g.lead.sessionId, "ses_leadG")
  assert.equal(g.lead.role, "lead")
  assert.deepEqual(g.lead.children, [])
  assert.equal(g.workers.length, 2)
  assert.equal(g.workers[0].sessionId, "ses_w1")
  assert.equal(g.workers[0].title, "jonglfow-micro 编排会话")
  assert.deepEqual(g.workers[0].children, [])
  assert.equal(g.workers[1].sessionId, "ses_w2")
  assert.deepEqual(g.workers[1].children, [])
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

test("GET /task-graph degrades to skeleton 200 when host times out", async (t) => {
  const rowsRef = { value: GRAPH_ROWS }
  const modeRef = { value: "hang" }
  const fx = await setup(t, { rowsRef, modeRef })
  const started = Date.now()
  const res = await fx.get("/task-graph?task=task-graph1")
  const elapsed = Date.now() - started
  assert.equal(res.status, 200, res.text)
  const g = res.json
  assert.equal(g.ok, true)
  assert.equal(g.degraded, true)
  assert.ok(typeof g.hostError === "string" && g.hostError.length > 0)
  assert.equal(g.lead.sessionId, "ses_leadG")
  assert.deepEqual(g.lead.children, [])
  assert.equal(g.workers.length, 2)
  assert.deepEqual(g.workers[0].children, [])
  // 服务端 2s 超时后降级返回（不挂死）
  assert.ok(elapsed >= 1500 && elapsed < 6000, "timeout degrade elapsed=" + elapsed)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), fx.recordText)
})

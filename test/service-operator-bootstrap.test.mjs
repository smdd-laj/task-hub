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

function tmpDir(t, prefix = "taskhub-opboot-") {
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

const DEAD_BODY = (sid) => ({ _tag: "SessionNotFoundError", message: "Session not found: " + sid })

async function setup(t, opts = {}) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  const operatorsPath = path.join(taskHub, "operators.json")
  if (opts.operatorsRaw !== undefined) {
    fs.writeFileSync(operatorsPath, opts.operatorsRaw)
  } else if (Array.isArray(opts.operators)) {
    fs.writeFileSync(operatorsPath, JSON.stringify({ version: 1, operators: opts.operators }, null, 2) + "\n")
  }

  const hostHits = []
  let postCount = 0
  let createdSeq = 0
  const singleHits = new Map()
  const listHits = []
  const host = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1")
    const hit = { method: req.method, url: req.url }
    hostHits.push(hit)
    if (req.method === "POST" && parsedUrl.pathname === "/api/session") {
      postCount += 1
      let body = ""
      for await (const chunk of req) body += chunk
      let parsed = null
      try {
        parsed = JSON.parse(body)
      } catch {}
      hit.body = parsed
      const cfg = opts.postSession || {}
      if (cfg.delayMs) await sleep(cfg.delayMs)
      if (cfg.status && cfg.status !== 200) {
        res.writeHead(cfg.status, { "content-type": "application/json" })
        res.end(cfg.body || JSON.stringify({ error: "boom" }))
        return
      }
      if (cfg.noId) {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ data: {} }))
        return
      }
      createdSeq += 1
      const id = typeof cfg.id === "function" ? cfg.id(createdSeq, parsed) : cfg.id || `ses_new${createdSeq}`
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: { id } }))
      return
    }
    if (req.method === "GET" && parsedUrl.pathname === "/api/session") {
      listHits.push(req.url)
      const rows = typeof opts.listRows === "function" ? opts.listRows(listHits.length) : opts.listRows || []
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: rows }))
      return
    }
    const single = /^\/api\/session\/([^/]+)$/.exec(parsedUrl.pathname)
    if (req.method === "GET" && single) {
      const id = decodeURIComponent(single[1])
      const n = (singleHits.get(id) || 0) + 1
      singleHits.set(id, n)
      const behavior =
        typeof opts.single === "function"
          ? opts.single(id, n)
          : (opts.single && opts.single[id]) || { status: 200, body: { data: { id } } }
      if (behavior && behavior.delayMs) await sleep(behavior.delayMs)
      const status = behavior && behavior.status ? behavior.status : 200
      res.writeHead(status, { "content-type": "application/json" })
      res.end(JSON.stringify(behavior && behavior.body !== undefined ? behavior.body : { data: { id } }))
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
  const token = "svc-operator-bootstrap-token"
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
  async function request(pathname, opts2 = {}) {
    const headers = { ...(opts2.headers || {}) }
    if (!("authorization" in headers) && !("Authorization" in headers) && opts2.auth !== false) {
      headers.Authorization = `Bearer ${opts2.token || token}`
    }
    if (opts2.body !== undefined) headers["content-type"] = "application/json"
    const res = await fetch(baseUrl + pathname, {
      method: opts2.method || "GET",
      headers,
      body: opts2.body !== undefined ? (typeof opts2.body === "string" ? opts2.body : JSON.stringify(opts2.body)) : undefined
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, json, text }
  }

  function readLog() {
    const file = path.join(taskHub, "service.log")
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""
  }

  return {
    home,
    taskHub,
    boardTasks,
    tasksRoot: path.join(taskHub, "tasks"),
    operatorsPath,
    port,
    token,
    baseUrl,
    hostHits,
    listHits,
    postCount: () => postCount,
    singleHits: (id) => singleHits.get(id) || 0,
    request,
    readLog
  }
}

function readOperatorsFile(file) {
  return JSON.parse(fs.readFileSync(file, "utf8")).operators
}

const entry = (sid, addedAt = 1700000000000) => ({ sessionId: sid, label: "看板管家", addedAt })

test("T1: empty whitelist -> POST creates a 看板管家 session in tasks root, records it; second POST is 409", async (t) => {
  const fx = await setup(t)
  const first = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerA" } })
  assert.equal(first.status, 201, first.text)
  assert.equal(first.json.ok, true)
  assert.match(first.json.sessionId, /^ses_/)
  assert.equal(first.json.operator.label, "看板管家")
  assert.deepEqual(first.json.dropped, [])
  assert.equal(fx.postCount(), 1)
  const postHit = fx.hostHits.find((h) => h.method === "POST" && h.url === "/api/session")
  assert.equal(postHit.body.agent, "看板管家")
  assert.equal(postHit.body.title, "看板管家")
  assert.equal(path.resolve(postHit.body.location.directory), path.resolve(fx.tasksRoot))
  assert.equal(fs.existsSync(fx.tasksRoot), true)
  const ops = readOperatorsFile(fx.operatorsPath)
  assert.equal(ops.length, 1)
  assert.equal(ops[0].sessionId, first.json.sessionId)

  const second = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerB" } })
  assert.equal(second.status, 409, second.text)
  assert.equal(second.json.error, "operator-exists")
  assert.equal(second.json.sessionId, first.json.sessionId)
  assert.equal(fx.postCount(), 1)
})

test("T2: dead entry -> /board marks stale, POST replaces it with new session, next /board sees live", async (t) => {
  const fx = await setup(t, {
    operators: [entry("ses_old")],
    single: { ses_old: { status: 404, body: DEAD_BODY("ses_old") } }
  })
  const board1 = await fx.request("/board")
  assert.equal(board1.status, 200, board1.text)
  assert.deepEqual(board1.json.runtime.operators, ["ses_old"])
  assert.deepEqual(board1.json.runtime.operatorsLive, { checked: true, live: [], stale: ["ses_old"] })
  assert.ok(fx.singleHits("ses_old") >= 2, "SessionNotFound 404 should be retried once")

  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 201, post.text)
  assert.deepEqual(post.json.dropped, ["ses_old"])
  const ops = readOperatorsFile(fx.operatorsPath)
  assert.deepEqual(ops.map((o) => o.sessionId), [post.json.sessionId])

  const board2 = await fx.request("/board")
  assert.deepEqual(board2.json.runtime.operatorsLive, { checked: true, live: [post.json.sessionId], stale: [] })
})

test("T3: live entry -> POST returns 409 operator-exists with its id, no host POST and file untouched", async (t) => {
  const fx = await setup(t, {
    operators: [entry("ses_opSvc")],
    single: { ses_opSvc: { status: 200, body: { data: { id: "ses_opSvc" } } } }
  })
  const before = fs.readFileSync(fx.operatorsPath, "utf8")
  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 409, post.text)
  assert.equal(post.json.error, "operator-exists")
  assert.equal(post.json.sessionId, "ses_opSvc")
  assert.equal(fx.postCount(), 0)
  assert.equal(fs.readFileSync(fx.operatorsPath, "utf8"), before)
})

test("T4: probe 500 -> /board checked=false keeps operators list; POST 503 host-unavailable without side effects", async (t) => {
  const fx = await setup(t, {
    operators: [entry("ses_opSvc")],
    single: { ses_opSvc: { status: 500, body: { error: "boom" } } }
  })
  const before = fs.readFileSync(fx.operatorsPath, "utf8")
  const board = await fx.request("/board")
  assert.equal(board.status, 200, board.text)
  assert.deepEqual(board.json.runtime.operators, ["ses_opSvc"])
  assert.deepEqual(board.json.runtime.operatorsLive, { checked: false, live: [], stale: [] })

  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 503, post.text)
  assert.equal(post.json.error, "host-unavailable")
  assert.equal(fx.postCount(), 0)
  assert.equal(fs.readFileSync(fx.operatorsPath, "utf8"), before)
})

test("T5: truncated host list (500 rows) does not affect liveness; SessionNotFound 404 body marks stale", async (t) => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: "ses_row" + i }))
  const fx = await setup(t, {
    operators: [entry("ses_opSvc")],
    single: {
      ses_opSvc: { status: 200, body: { data: { id: "ses_opSvc" } } },
      ses_dead: { status: 404, body: DEAD_BODY("ses_dead") }
    },
    listRows: rows
  })
  const board = await fx.request("/board")
  assert.equal(board.status, 200, board.text)
  assert.deepEqual(board.json.runtime.operatorsLive, { checked: true, live: ["ses_opSvc"], stale: [] })
  assert.ok(fx.listHits.length >= 1, "host list endpoint was hit")

  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 409, post.text)
  assert.equal(post.json.error, "operator-exists")
  assert.equal(post.json.sessionId, "ses_opSvc")

  fs.writeFileSync(fx.operatorsPath, JSON.stringify({ version: 1, operators: [entry("ses_dead")] }, null, 2) + "\n")
  const board2 = await fx.request("/board")
  assert.deepEqual(board2.json.runtime.operatorsLive, { checked: true, live: [], stale: ["ses_dead"] })
})

test("T6: host session create failure -> 502 session-create-failed, file unchanged", async (t) => {
  const fx = await setup(t, { postSession: { status: 500, body: JSON.stringify({ error: "boom" }) } })
  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 502, post.text)
  assert.equal(post.json.error, "session-create-failed")
  assert.equal(fs.existsSync(fx.operatorsPath), false)
})

test("T7: unreadable operators.json -> 409 operators-unreadable, bad file kept", async (t) => {
  const fx = await setup(t, { operatorsRaw: "{bad" })
  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 409, post.text)
  assert.equal(post.json.error, "operators-unreadable")
  assert.equal(fs.readFileSync(fx.operatorsPath, "utf8"), "{bad")
  assert.equal(fx.postCount(), 0)
})

test("T8: 20 stale entries -> POST prunes all and writes only the new session", async (t) => {
  const ops = Array.from({ length: 20 }, (_, i) => entry("ses_m" + i, 1700000000000 + i))
  const single = {}
  for (const item of ops) single[item.sessionId] = { status: 404, body: DEAD_BODY(item.sessionId) }
  const fx = await setup(t, { operators: ops, single })
  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 201, post.text)
  assert.equal(post.json.dropped.length, 20)
  const after = readOperatorsFile(fx.operatorsPath)
  assert.deepEqual(after.map((o) => o.sessionId), [post.json.sessionId])
})

test("T9: concurrent POSTs share one host create; logs keep each caller's own by=", async (t) => {
  const fx = await setup(t, { postSession: { delayMs: 100, id: "ses_shared" } })
  const [a, b] = await Promise.all([
    fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerA" } }),
    fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerB" } })
  ])
  assert.equal(a.status, 201, a.text)
  assert.equal(b.status, 201, b.text)
  assert.equal(a.json.sessionId, "ses_shared")
  assert.equal(b.json.sessionId, "ses_shared")
  assert.equal(fx.postCount(), 1)
  assert.equal(readOperatorsFile(fx.operatorsPath).length, 1)

  const okLines = fx
    .readLog()
    .split(/\r?\n/)
    .filter((line) => line.includes("operator-bootstrap ok"))
  assert.equal(okLines.length, 2, okLines.join("\n"))
  assert.ok(okLines.some((line) => line.includes("by=ses_callerA")))
  assert.ok(okLines.some((line) => line.includes("by=ses_callerB")))
})

test("T10: body validation precedes inflight; logs never carry token or label", async (t) => {
  const fx = await setup(t)
  const missing = await fx.request("/operator-bootstrap", { method: "POST", body: {} })
  assert.equal(missing.status, 400, missing.text)
  assert.equal(missing.json.error, "bad-session")
  const unknown = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller", extra: 1 } })
  assert.equal(unknown.status, 400, unknown.text)
  assert.equal(unknown.json.error, "unknown-field")
  const get = await fx.request("/operator-bootstrap")
  assert.equal(get.status, 405, get.text)
  const big = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller", pad: "x".repeat(17 * 1024) } })
  assert.equal(big.status, 413, big.text)
  assert.equal(big.json.error, "body-too-large")
  const malformed = await fx.request("/operator-bootstrap", { method: "POST", body: "{bad" })
  assert.equal(malformed.status, 400, malformed.text)
  assert.equal(malformed.json.error, "bad-json")
  assert.equal(fx.postCount(), 0)
  assert.equal(fs.existsSync(fx.operatorsPath), false)

  const ok = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(ok.status, 201, ok.text)
  const logText = fx.readLog()
  assert.ok(logText.includes("operator-bootstrap ok"), logText)
  assert.ok(/operator-bootstrap fail code=bad-session\b/.test(logText), logText)
  assert.ok(/operator-bootstrap fail code=unknown-field\b/.test(logText), logText)
  assert.equal(logText.includes("host-token"), false)
  assert.equal(logText.includes("看板管家"), false)
})

test("T12: pin keeps the new session live on immediate /board and re-POST; SessionNotFound 404 retries once to live", async (t) => {
  const dead = (sid) => ({ status: 404, body: DEAD_BODY(sid) })
  const fx = await setup(t, {
    postSession: { id: "ses_opNew" },
    single: (id, n) => {
      if ((id === "ses_opNew" || id === "ses_retry") && n === 1) return dead(id)
      return { status: 200, body: { data: { id } } }
    }
  })
  const first = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerA" } })
  assert.equal(first.status, 201, first.text)
  assert.equal(first.json.sessionId, "ses_opNew")

  const board1 = await fx.request("/board")
  assert.equal(board1.status, 200, board1.text)
  assert.deepEqual(board1.json.runtime.operatorsLive, { checked: true, live: ["ses_opNew"], stale: [] })
  assert.equal(fx.singleHits("ses_opNew"), 0, "pinned new session should not need a host probe")

  const second = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_callerB" } })
  assert.equal(second.status, 409, second.text)
  assert.equal(second.json.error, "operator-exists")
  assert.equal(second.json.sessionId, "ses_opNew")
  assert.equal(fx.postCount(), 1)

  // 白名单追加一个首次单查 404 SessionNotFound、之后 200 的条目：探测须重试一次后判 live
  fs.writeFileSync(
    fx.operatorsPath,
    JSON.stringify(
      { version: 1, operators: [entry("ses_opNew", 1700000001000), entry("ses_retry", 1700000001001)] },
      null,
      2
    ) + "\n"
  )
  const board2 = await fx.request("/board")
  assert.equal(board2.status, 200, board2.text)
  assert.equal(board2.json.runtime.operatorsLive.checked, true)
  assert.ok(board2.json.runtime.operatorsLive.live.includes("ses_opNew"))
  assert.ok(board2.json.runtime.operatorsLive.live.includes("ses_retry"))
  assert.deepEqual(board2.json.runtime.operatorsLive.stale, [])
  assert.equal(fx.singleHits("ses_opNew"), 0)
  assert.equal(fx.singleHits("ses_retry"), 2)
})

test("T13: generic 404 is unknown (not stale) -> /board unchecked, POST 503, no side effects", async (t) => {
  const fx = await setup(t, {
    operators: [entry("ses_opSvc")],
    single: { ses_opSvc: { status: 404, body: { error: "not-found" } } }
  })
  const before = fs.readFileSync(fx.operatorsPath, "utf8")
  const board = await fx.request("/board")
  assert.equal(board.status, 200, board.text)
  assert.deepEqual(board.json.runtime.operatorsLive, { checked: false, live: [], stale: [] })

  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 503, post.text)
  assert.equal(post.json.error, "host-unavailable")
  assert.equal(fx.postCount(), 0)
  assert.equal(fs.readFileSync(fx.operatorsPath, "utf8"), before)
  assert.ok(fx.singleHits("ses_opSvc") >= 1)
})

test("T14: live and unknown mixed -> POST prefers live (409 operator-exists) and does not create", async (t) => {
  const fx = await setup(t, {
    operators: [entry("ses_live"), entry("ses_bad", 1700000000001)],
    single: {
      ses_live: { status: 200, body: { data: { id: "ses_live" } } },
      ses_bad: { status: 500, body: { error: "boom" } }
    }
  })
  const before = fs.readFileSync(fx.operatorsPath, "utf8")
  const post = await fx.request("/operator-bootstrap", { method: "POST", body: { session: "ses_caller" } })
  assert.equal(post.status, 409, post.text)
  assert.equal(post.json.error, "operator-exists")
  assert.equal(post.json.sessionId, "ses_live")
  assert.equal(fx.postCount(), 0)
  assert.equal(fs.readFileSync(fx.operatorsPath, "utf8"), before)
})

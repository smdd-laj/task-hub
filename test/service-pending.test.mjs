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

function tmpDir(t, prefix = "taskhub-pend-") {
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

function leadSession(id, questions, answered) {
  return {
    id,
    time: { updated: Date.now() },
    metadata: { openchamber: { lead: { digest: { questions }, answered } } }
  }
}

async function setup(t, { rowsRef, modeRef }) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  const record = {
    version: 1,
    id: "task-pend1",
    title: "待回答问题任务",
    goal: "g",
    acceptance: "a",
    constraints: [],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadP",
    workers: [
      { sessionId: "ses_workerP", label: "工人" },
      { sessionId: "ses_workerDone", label: "已答工人" }
    ],
    links: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1
  }
  fs.writeFileSync(path.join(boardTasks, "task-pend1.json"), JSON.stringify(record, null, 2) + "\n")

  const requests = []
  const server = http.createServer((req, res) => {
    const entry = { method: req.method, url: req.url, headers: req.headers }
    requests.push(entry)
    if (req.method === "GET" && req.url === "/api/session?limit=500") {
      const mode = modeRef.value
      if (mode !== "ok") {
        res.writeHead(mode === "404" ? 404 : 500, { "content-type": "application/json" })
        res.end('{"error":"host-fail"}')
        return
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: rowsRef.value }))
      return
    }
    res.writeHead(404, { "content-type": "application/json" })
    res.end('{"error":"not-found"}')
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
  const hostPort = server.address().port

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
  const token = "svc-pending-token"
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

  async function board() {
    const res = await fetch(`http://127.0.0.1:${port}/board`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    return { status: res.status, json, text }
  }
  function closeHost() {
    return new Promise((resolve) => {
      try {
        server.close(() => resolve())
      } catch {
        resolve()
      }
    })
  }
  return { home, port, token, requests, board, closeHost }
}

test("GET /board runtime.pending lists unanswered lead.digest questions for referenced sessions", async (t) => {
  const rowsRef = {
    value: [
      leadSession(
        "ses_leadP",
        [
          { id: "q1", at: 100, title: "问题一" },
          { id: "q2", at: 200, question: "问题二?" },
          { id: "q3", at: 300, title: "问题三" },
          { id: "q4", at: 400, title: "问题四" },
          { id: "q5", at: 500, title: "问题五" }
        ],
        ["q2@200"]
      ),
      leadSession(
        "ses_workerP",
        [
          { id: "w1", at: 10, title: "工人问题" },
          { id: "w2", at: 20, title: "已答问题" }
        ],
        ["w2@20"]
      ),
      leadSession("ses_workerDone", [{ id: "d1", at: 1, title: "已答" }], ["d1@1"]),
      leadSession("ses_other", [{ id: "x1", at: 1, title: "无关会话" }], [])
    ]
  }
  const modeRef = { value: "ok" }
  const fx = await setup(t, { rowsRef, modeRef })

  const res = await fx.board()
  assert.equal(res.status, 200, res.text)
  const pending = res.json.runtime && res.json.runtime.pending
  assert.ok(pending && typeof pending === "object")
  assert.deepEqual(Object.keys(pending).sort(), ["ses_leadP", "ses_workerP"])
  assert.equal(pending.ses_leadP.count, 4)
  assert.deepEqual(pending.ses_leadP.titles, ["问题一", "问题三", "问题四"])
  assert.ok(pending.ses_leadP.updatedAt > 1700000000000)
  assert.equal(pending.ses_workerP.count, 1)
  assert.deepEqual(pending.ses_workerP.titles, ["工人问题"])

  // 带 Bearer 请求宿主本地 API
  const hit = fx.requests.find((r) => r.method === "GET" && r.url === "/api/session?limit=500")
  assert.ok(hit, "service should GET /api/session?limit=500 from host")
  assert.equal(hit.headers.authorization, "Bearer host-token")

  // /states 响应保持现状（不含 pending）
  const statesRes = await fetch(`http://127.0.0.1:${fx.port}/states?ids=ses_leadP`, {
    headers: { Authorization: `Bearer ${fx.token}` }
  })
  assert.equal(statesRes.status, 200)
  const statesBody = await statesRes.json()
  assert.equal("pending" in statesBody, false)

  // 全部回答后：pending 为空对象
  rowsRef.value = [
    leadSession("ses_leadP", [{ id: "q1", at: 100, title: "问题一" }], ["q1@100"]),
    leadSession("ses_workerP", [], [])
  ]
  await sleep(1650)
  const cleared = await fx.board()
  assert.equal(cleared.status, 200, cleared.text)
  assert.deepEqual(cleared.json.runtime.pending, {})

  // 再次出现未回答问题；宿主 500 失败：保留旧值且 /board 仍 200
  rowsRef.value = [leadSession("ses_leadP", [{ id: "q9", at: 900, title: "新问题" }], [])]
  await sleep(1650)
  const again = await fx.board()
  assert.equal(again.status, 200, again.text)
  assert.equal(again.json.runtime.pending.ses_leadP.count, 1)

  modeRef.value = "500"
  await sleep(1650)
  const kept = await fx.board()
  assert.equal(kept.status, 200, kept.text)
  assert.equal(kept.json.runtime.pending.ses_leadP.count, 1)
  assert.deepEqual(kept.json.runtime.pending.ses_leadP.titles, ["新问题"])
})

test("GET /board keeps old pending for referenced sessions missing from rows and supports digest.answered", async (t) => {
  const rowsRef = {
    value: [
      leadSession("ses_leadP", [{ id: "q1", at: 100, title: "问题一" }], []),
      leadSession("ses_workerP", [{ id: "w1", at: 10, title: "工人问题" }], [])
    ]
  }
  const modeRef = { value: "ok" }
  const fx = await setup(t, { rowsRef, modeRef })
  const first = await fx.board()
  assert.equal(first.status, 200, first.text)
  assert.equal(first.json.runtime.pending.ses_leadP.count, 1)
  assert.equal(first.json.runtime.pending.ses_workerP.count, 1)

  // 下一次 rows 缺 ses_workerP（如 limit=500 截断/暂缺行）→ 保留旧值；
  // ses_leadP 的 answered 挂在 digest.answered（无 lead.answered）也能排除已答。
  rowsRef.value = [
    {
      id: "ses_leadP",
      time: { updated: Date.now() },
      metadata: {
        openchamber: {
          lead: {
            digest: {
              questions: [
                { id: "q1", at: 100, title: "问题一" },
                { id: "q2", at: 200, title: "问题二" }
              ],
              answered: ["q1@100"]
            }
          }
        }
      }
    }
  ]
  await sleep(1650)
  const second = await fx.board()
  assert.equal(second.status, 200, second.text)
  assert.equal(second.json.runtime.pending.ses_leadP.count, 1)
  assert.deepEqual(second.json.runtime.pending.ses_leadP.titles, ["问题二"])
  assert.equal(second.json.runtime.pending.ses_workerP.count, 1)
  assert.deepEqual(second.json.runtime.pending.ses_workerP.titles, ["工人问题"])
})

test("GET /board stays 200 with empty pending when host returns 404 or is unreachable", async (t) => {
  const rowsRef = { value: [] }
  const modeRef = { value: "404" }
  const fx = await setup(t, { rowsRef, modeRef })
  const res = await fx.board()
  assert.equal(res.status, 200, res.text)
  assert.deepEqual(res.json.runtime.pending, {})
  assert.equal(Array.isArray(res.json.records), true)

  // 宿主端口拒绝连接：TTL 过期后再取，/board 仍 200 且 pending 为空
  await fx.closeHost()
  await sleep(1650)
  const res2 = await fx.board()
  assert.equal(res2.status, 200, res2.text)
  assert.deepEqual(res2.json.runtime.pending, {})
})

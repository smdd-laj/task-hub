import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SERVICE = path.join(ROOT, "service", "main.js")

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
  return new Promise((r) => setTimeout(r, ms))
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

test("service GET /board: auth, records+legacy+errors+runtime, no derived files", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "taskhub-service-home-"))
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  fs.writeFileSync(
    path.join(taskHub, "tasks.json"),
    JSON.stringify(
      {
        version: 1,
        tasks: [
          { id: "task-old1", title: "旧任务", status: "dropped", goal: "旧目标", secret: "drop-me" },
          { id: "task-old2", title: "旧活跃", status: "active", goal: "旧目标2" }
        ]
      },
      null,
      2
    ) + "\n"
  )
  const record = {
    version: 1,
    id: "task-svc1",
    title: "服务任务",
    goal: "g",
    acceptance: "a",
    constraints: [],
    status: "active",
    statusLine: "进行中",
    leadSessionId: "ses_leadSvc1",
    workers: [{ sessionId: "ses_workerSvc1", label: "工人", role: "helper" }],
    links: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1
  }
  fs.writeFileSync(path.join(boardTasks, "task-svc1.json"), JSON.stringify(record, null, 2) + "\n")
  fs.writeFileSync(path.join(boardTasks, "task-broken.json"), "{bad")

  const legacyBefore = fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8")
  const boardBefore = fs.readdirSync(boardTasks).sort()

  // 隔离宿主与 CLI：宿主端口用测试自起的假宿主（不连真实 57123），PATH 置空不 spawn 真 opencode
  const openchamberDir = path.join(home, "openchamber-settings")
  fs.mkdirSync(openchamberDir, { recursive: true })
  const deadHostPort = await freePort()
  let hostHits = 0
  const fakeHost = net.createServer((socket) => {
    hostHits++
    let buf = ""
    socket.on("data", (d) => {
      buf += String(d)
      if (buf.includes("\r\n\r\n")) {
        socket.end("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
      }
    })
    socket.on("error", () => {})
  })
  await new Promise((resolve, reject) => {
    fakeHost.once("error", reject)
    fakeHost.listen(deadHostPort, "127.0.0.1", resolve)
  })
  t.after(() => {
    try {
      fakeHost.close()
    } catch {}
  })
  fs.writeFileSync(
    path.join(openchamberDir, "settings.json"),
    JSON.stringify({ desktopLocalPort: deadHostPort, desktopLocalClientToken: "irrelevant" })
  )
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })

  let port = await freePort()
  while (port === deadHostPort) port = await freePort()
  const token = "test-token-board"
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
    try {
      fs.rmSync(home, { recursive: true, force: true })
    } catch {}
  })

  await waitForHealth(port, token, child)

  // 宿主隔离证据：事件流连的是测试假宿主端口，且日志里从未出现真实 57123
  const hitDeadline = Date.now() + 3000
  while (!hostHits && Date.now() < hitDeadline) await sleep(50)
  assert.ok(hostHits > 0, "service should connect to the fake host port from temp settings")
  const logFile = path.join(taskHub, "service.log")
  let logText = ""
  const logDeadline = Date.now() + 3000
  while (Date.now() < logDeadline) {
    logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : ""
    if (logText.includes(`127.0.0.1:${deadHostPort}`)) break
    await sleep(50)
  }
  assert.ok(logText.includes(`127.0.0.1:${deadHostPort}`), "service log should reference the fake host port")
  assert.equal(logText.includes("57123"), false, "service must not touch the real host port 57123")

  // 无 Bearer → 401
  const noAuth = await fetch(`http://127.0.0.1:${port}/board`)
  assert.equal(noAuth.status, 401)

  // /board 200 且结构完整
  const res = await fetch(`http://127.0.0.1:${port}/board`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get("content-type"), "application/json")
  const body = await res.json()
  assert.equal(body.version, 1)
  assert.equal(typeof body.generatedAt, "number")
  assert.deepEqual(body.records.map((r) => r.id), ["task-svc1"])
  assert.equal(body.errors.length, 1)
  assert.equal(body.errors[0].file, "task-broken.json")
  assert.equal(body.legacy.length, 2)
  assert.deepEqual(Object.keys(body.legacy[0]).sort(), ["goal", "id", "status", "title"])
  assert.equal(body.legacy.some((l) => "secret" in l), false)
  assert.equal(body.runtime && typeof body.runtime.at, "number")
  assert.equal(typeof body.runtime.stream, "boolean")
  assert.equal(typeof body.runtime.states, "object")

  // /states 兼容仍可用
  const statesRes = await fetch(`http://127.0.0.1:${port}/states?ids=ses_leadSvc1`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(statesRes.status, 200)
  const statesBody = await statesRes.json()
  assert.equal(typeof statesBody.at, "number")
  assert.equal(typeof statesBody.states, "object")

  // 记录变化后下次请求实时反映
  record.statusLine = "更新了"
  record.rev = 2
  fs.writeFileSync(path.join(boardTasks, "task-svc1.json"), JSON.stringify(record, null, 2) + "\n")
  const res2 = await fetch(`http://127.0.0.1:${port}/board`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  const body2 = await res2.json()
  assert.equal(body2.records[0].statusLine, "更新了")
  assert.equal(body2.records[0].rev, 2)

  // /board 不写任何派生文件、不改旧 tasks.json、不删坏文件
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacyBefore)
  assert.deepEqual(fs.readdirSync(boardTasks).sort(), boardBefore)
  assert.equal(fs.readFileSync(path.join(boardTasks, "task-broken.json"), "utf8"), "{bad")
  const rootEntries = fs.readdirSync(taskHub).sort()
  assert.deepEqual(rootEntries.filter((f) => !f.startsWith("board") && f !== "tasks.json"), ["service.log"])
  assert.equal(fs.existsSync(path.join(home, "public")), false)

  // ?refresh=1 语义：先返回当前 runtime，再异步 cliSeed 校准（不等待刷新完成）
  const refreshRes = await fetch(`http://127.0.0.1:${port}/board?refresh=1`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(refreshRes.status, 200)
  const refreshBody = await refreshRes.json()
  assert.equal(typeof refreshBody.runtime.at, "number")
  assert.deepEqual(refreshBody.records.map((r) => r.id), ["task-svc1"])

  // 坏 tasks.json（falsy 合法 JSON null）仍 200：legacy 空、errors 有 shape
  fs.writeFileSync(path.join(taskHub, "tasks.json"), "null")
  const nullRes = await fetch(`http://127.0.0.1:${port}/board`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(nullRes.status, 200)
  const nullBody = await nullRes.json()
  assert.deepEqual(nullBody.legacy, [])
  assert.ok(nullBody.errors.some((e) => e.file === "tasks.json" && /shape/.test(e.error)))

  // 缺 board/tasks 目录仍 200：records 空，legacy 错误保留
  fs.rmSync(boardTasks, { recursive: true, force: true })
  const noDirRes = await fetch(`http://127.0.0.1:${port}/board`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  assert.equal(noDirRes.status, 200)
  const noDirBody = await noDirRes.json()
  assert.deepEqual(noDirBody.records, [])
  assert.ok(noDirBody.errors.some((e) => e.file === "tasks.json"))
})

test("service deprecates write endpoints with 410 and writes nothing", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "taskhub-service-deprecated-"))
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacy = JSON.stringify({ version: 1, tasks: [{ id: "task-old1", title: "旧", status: "dropped", goal: "g" }] }, null, 2) + "\n"
  fs.writeFileSync(path.join(taskHub, "tasks.json"), legacy)
  const openchamberDir = path.join(home, "openchamber-settings")
  fs.mkdirSync(openchamberDir, { recursive: true })
  const deadHostPort = await freePort()
  fs.writeFileSync(
    path.join(openchamberDir, "settings.json"),
    JSON.stringify({ desktopLocalPort: deadHostPort, desktopLocalClientToken: "x" })
  )
  const emptyBin = path.join(home, "empty-bin")
  fs.mkdirSync(emptyBin, { recursive: true })
  let port = await freePort()
  while (port === deadHostPort) port = await freePort()
  const token = "dep-token"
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
    try {
      fs.rmSync(home, { recursive: true, force: true })
    } catch {}
  })
  await waitForHealth(port, token, child)
  const before = fs.readdirSync(taskHub).sort()
  const auth = { Authorization: `Bearer ${token}`, "content-type": "application/json" }

  const calls = [
    ["POST", "/tasks/save", JSON.stringify({ op: "upsert", task: { id: "task-x" } })],
    ["GET", "/schedules", null],
    ["POST", "/schedules", JSON.stringify({ taskId: "task-x", sessionId: "ses_x", enabled: true })],
    ["DELETE", "/schedules?taskId=task-x", null],
    ["GET", "/createSession?directory=C%3A%5Cwork&title=t", null],
    ["POST", "/createSession", JSON.stringify({ directory: "C:\\work", title: "t" })],
    ["GET", "/sendFile?sessionId=ses_x&name=seed-abc.txt", null],
    ["POST", "/archiveTask", JSON.stringify({ id: "task-old1", dir: "" })],
    ["GET", "/registerProject?dir=C%3A%5Cwork&label=x", null]
  ]
  for (const [method, path, body] of calls) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: auth,
      body: body === null ? undefined : body
    })
    assert.equal(res.status, 410, `${method} ${path}`)
    const data = await res.json()
    assert.equal(data.ok, false)
    assert.equal(data.error.kind, "deprecated")
    assert.equal(typeof data.error.endpoint, "string")
  }

  // 无 Bearer 仍先 401（不进入 deprecated 分支）
  const noAuth = await fetch(`http://127.0.0.1:${port}/tasks/save`, { method: "POST" })
  assert.equal(noAuth.status, 401)

  // 不落盘：tasks.json 不变、不建 board/tasks、不建 _backup、不建 seed 文件
  assert.equal(fs.readFileSync(path.join(taskHub, "tasks.json"), "utf8"), legacy)
  assert.deepEqual(fs.readdirSync(taskHub).sort(), before)
  assert.equal(fs.existsSync(path.join(taskHub, "board")), false)
  assert.equal(fs.existsSync(path.join(taskHub, "_backup")), false)
  assert.equal(fs.existsSync(path.join(taskHub, "schedules.json")), false)
  assert.equal(fs.existsSync(path.join(home, "overwrite")), false)
})

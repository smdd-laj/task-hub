/**
 * Task Hub 状态服务。
 *
 * 主路径：订阅 OpenChamber 的全局事件流，按事件维护每个会话在不在跑。
 * 备路径：事件流断开超过 30 秒，退回用 opencode CLI 快照轮询。
 *
 * 宿主的 listSessions 对 worktree 目录会给 unknown，所以不用它。
 *
 * 契约（GUEST_SERVICES.md）：只听 127.0.0.1:OPENCHAMBER_SERVICE_PORT，
 * 每个请求带 Authorization: Bearer OPENCHAMBER_SERVICE_TOKEN，GET /health 就绪。
 */
import http from "node:http"
import { readFileSync, appendFileSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { execFile } from "node:child_process"
import { makeBoardView } from "../scripts/board-store.mjs"

const PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT || 0)
const TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN || ""

const STREAM_STALE_MS = 30000
const CLI_POLL_MS = 4000

const LOG_DIR = join(homedir(), ".task-hub")
const LOG_FILE = join(LOG_DIR, "service.log")
// Phase 2：tasks.json 仅作只读 legacy 摘要；薄记录真源在 board/tasks。
const TASKS_FILE = join(LOG_DIR, "tasks.json")
const BOARD_TASKS_DIR = join(LOG_DIR, "board", "tasks")

function log(line) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`)
  } catch {}
}

// 2026-11-05：服务静默退出会让面板的 serviceRequest 一直挂着；先把死因落盘。
process.on("uncaughtException", (error) => {
  log(`uncaughtException ${String((error && error.stack) || error).slice(0, 1500)}`)
  process.exit(1)
})
process.on("unhandledRejection", (reason) => {
  log(`unhandledRejection ${String((reason && reason.stack) || reason).slice(0, 1500)}`)
})

/** sessionID -> { running, since, lastMs, updatedAt } */
const states = new Map()
let lastEventAt = 0
let streamOk = false
let cliAt = 0
let cliInflight = null

/* ---------------- host endpoint ---------------- */

function hostEndpoint() {
  const home = process.env.OPENCHAMBER_DATA_DIR || join(homedir(), ".config", "openchamber")
  let port = 0
  let token = ""
  try {
    const settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"))
    port = Number(settings.desktopLocalPort) || 0
    token = String(settings.desktopLocalClientToken || "")
  } catch {}
  if (!port) port = 57123
  return { port, token }
}

/* ---------------- event stream ---------------- */

function noteRunning(id, at) {
  const current = states.get(id) || { running: false, since: 0, lastMs: 0, updatedAt: 0 }
  current.running = true
  current.since = current.since && current.running ? current.since : at
  if (!current.since) current.since = at
  states.set(id, current)
}

function noteIdle(id, at, durationMs) {
  const current = states.get(id) || { running: false, since: 0, lastMs: 0, updatedAt: 0 }
  const start = current.since || 0
  current.running = false
  current.lastMs = Number(durationMs) || (start ? Math.max(0, at - start) : current.lastMs || 0)
  current.since = 0
  states.set(id, current)
}

/**
 * 用宿主的 busy/idle 时间戳校准一个会话的状态，返回是否发生了翻转。
 *
 * 2026-11-07：事件流断一次，「执行结束」事件就丢了，running 会永久挂在 true，
 * 看板一直给一个已经空闲的会话计时。所以补数据必须双向校准，而不是只敢置忙。
 * 返回 false 表示这条会话没有时间戳（老会话），由调用方走「最后一条消息」的回退判据。
 */
function reconcileState(current, session, now) {
  const turn = (session && session.metadata && session.metadata.openchamber && session.metadata.openchamber.turn) || {}
  const updated = Number(session && session.time && session.time.updated) || 0
  const busy = Number(session && session.time && session.time.busy) || 0
  const idle = Number(session && session.time && session.time.idle) || 0
  if (updated) current.updatedAt = updated
  if (!busy && !idle) return false

  const was = Boolean(current.running)
  const ended = Number(turn.endedAt) || 0
  // 结束后 updated 会被同一笔写入顶高几毫秒到几秒。这个缝不算新的一轮，
  // 否则每个会话结束都要再转三分钟。只有明显晚于 idle 和 ended、并且还在动，才是思考。
  const settled = Math.max(idle, ended)
  const thinking = busy <= idle && updated > settled + 3000 && now - updated < 60 * 1000
  if (busy > idle) {
    current.running = true
    current.since = busy
  } else if (thinking) {
    current.running = true
    current.since = current.since && current.since > settled ? current.since : updated
  } else {
    current.running = false
    current.since = 0
    current.lastMs =
      (busy && idle > busy ? idle - busy : 0) || Number(turn.durationMs) || current.lastMs || 0
  }
  return was !== current.running
}

function handleEvent(event) {
  const type = event && event.type
  const data = (event && event.data) || {}
  const id = data.sessionID
  const at = Number(event.created) || Date.now()
  lastEventAt = Date.now()

  if (type === "server.connected") {
    streamOk = true
    // 断线期间的事件补不回来：重连后立刻对一次快照，否则「执行结束」丢了就会一直显示运行中。
    cliSeed(true).catch((error) => log(`resync failed ${String((error && error.message) || error)}`))
    return
  }
  if (!id) return

  const current = states.get(id) || { running: false, since: 0, lastMs: 0, updatedAt: 0 }
  current.updatedAt = at

  if (type === "session.execution.started" || type === "session.step.started" || type === "session.text.started") {
    if (!current.running) {
      current.running = true
      current.since = Number(data.started) || at
    }
  } else if (type === "session.execution.succeeded" || type === "session.execution.failed" || type === "session.execution.interrupted") {
    const started = current.since
    const ended = Number(data.endedAt) || at
    current.running = false
    current.lastMs = Number(data.durationMs) || (started ? Math.max(0, ended - started) : current.lastMs)
    current.since = 0
  } else if (type === "session.step.ended") {
    // 一步结束不等于整轮结束；只有明确没有后续事件时才靠超时回落。
    current.updatedAt = at
  } else if (type === "session.usage.updated") {
    const tokens = data.tokens
    if (tokens && typeof tokens === "object") current.tokens = tokens
  }

  states.set(id, current)
}

async function followStream() {
  const { port, token } = hostEndpoint()
  const url = `http://127.0.0.1:${port}/api/global/event`
  const headers = { Accept: "text/event-stream" }
  if (token) headers.Authorization = `Bearer ${token}`

  try {
    const res = await fetch(url, { headers })
    log(`stream ${url} status=${res.status} token=${token ? "yes" : "no"}`)
    if (!res.ok || !res.body) {
      streamOk = false
      setTimeout(() => void followStream(), 5000)
      return
    }
    streamOk = true
    lastEventAt = Date.now()
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split("\n\n")
      buffer = parts.pop() || ""
      for (const chunk of parts) {
        const line = chunk.split("\n").find((l) => l.startsWith("data:"))
        if (!line) continue
        try {
          handleEvent(JSON.parse(line.slice(5).trim()))
        } catch {}
      }
    }
    streamOk = false
  } catch {
    streamOk = false
    log("stream error")
  }
  setTimeout(() => void followStream(), 3000)
}

function streamAlive() {
  return streamOk && Date.now() - lastEventAt < STREAM_STALE_MS
}

/* ---------------- CLI fallback ---------------- */

function cli(args, timeout = 12000) {
  return new Promise((resolve) => {
    execFile(
      "opencode",
      args,
      { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(error ? null : stdout)
    )
  })
}

/* ---------------- deprecated write endpoints ---------------- */
// Phase 2：旧写入口（名册保存、巡检日程、建会话、发文件、归档任务、注册项目）全部停用，
// 只保留读路径（/board、/states、/health）与 SSE/CLI 校准。任何写请求返回 410，不落盘。
const DEPRECATED_ENDPOINTS = {
  "/tasks/save": "taskhub record-set（负责人经薄记录写入）",
  "/schedules": "已取消定时巡检；由负责人/协调会话按需处理",
  "/createSession": "taskhub task-create 或宿主 startSession",
  "/sendFile": "会话内直接发送消息",
  "/archiveTask": "不删任务目录（只读保留）",
  "/registerProject": "taskhub task-create / OpenChamber 项目设置"
}

function deprecatedResponse(res, pathname) {
  res.writeHead(410, { "content-type": "application/json" })
  res.end(
    JSON.stringify({
      ok: false,
      error: {
        kind: "deprecated",
        endpoint: pathname,
        replacement: DEPRECATED_ENDPOINTS[pathname] || "",
        message: "Phase 2: this write endpoint is retired"
      }
    })
  )
}

async function cliSeed(force = false) {
  if (cliInflight) return cliInflight
  if (!force && Date.now() - cliAt < CLI_POLL_MS) return
  cliInflight = (async () => {
    const seedStarted = Date.now()
    const out = await cli(["api", "get", "/api/session?limit=500"])
    if (!out) return
    let rows = []
    try {
      const parsed = JSON.parse(out)
      rows = Array.isArray(parsed) ? parsed : parsed.data || []
    } catch {
      return
    }
    const now = Date.now()
    let flipped = 0
    for (const session of rows) {
      const current = states.get(session.id) || { running: false, since: 0, lastMs: 0, updatedAt: 0 }
      const turn = session.metadata?.openchamber?.turn || {}
      if (!current.running) current.lastMs = current.lastMs || Number(turn.durationMs) || 0
      current.updatedAt = current.updatedAt || Number(session.time?.updated) || 0

      // 先按宿主的 busy/idle 真值校准：这条能把「丢了结束事件」的假 running 清掉。
      if (reconcileState(current, session, now)) {
        flipped++
        log(`state ${current.running ? "running" : "idle"} ${session.id} by timestamps`)
      }
      states.set(session.id, current)
    }
    cliAt = Date.now()
    const running = [...states.values()].filter((s) => s.running).length
    log(`seed sessions=${rows.length} running=${running} ms=${Date.now() - seedStarted}`)
  })().finally(() => {
    cliInflight = null
  })
  return cliInflight
}

/* ---------------- http ---------------- */

const server = http.createServer(async (req, res) => {
  const auth = req.headers.authorization || ""
  if (TOKEN && auth !== `Bearer ${TOKEN}`) {
    // 2026-11-05：宿主等不到 ready 时所有 serviceRequest 都会 20s 超时，先把鉴权失败记下来。
    log(`auth rejected path=${req.url} auth=${auth ? "present" : "missing"}`)
    res.writeHead(401, { "content-type": "application/json" })
    res.end('{"error":"unauthorized"}')
    return
  }

  const url = new URL(req.url || "/", "http://127.0.0.1")

  if (url.pathname === "/health") {
    log("health ok")
    res.writeHead(200, { "content-type": "application/json" })
    res.end('{"ok":true}')
    return
  }

  if (url.pathname === "/states") {
    const ids = (url.searchParams.get("ids") || "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => /^ses_[A-Za-z0-9]+$/.test(id))

    const force = url.searchParams.get("force") === "1"
    const now = Date.now()
    const out = {}
    for (const id of ids) {
      const state = states.get(id)
      if (!state) continue
      out[id] = {
        running: Boolean(state.running),
        since: state.since || 0,
        lastMs: state.lastMs || 0,
        updatedAt: state.updatedAt || 0,
        source: streamAlive() ? "stream" : "cli"
      }
    }
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ at: now, stream: streamAlive(), states: out }))
    const stale = !streamAlive() && now - cliAt > CLI_POLL_MS
    const missing = ids.some((id) => !states.has(id)) && now - cliAt > CLI_POLL_MS
    if (force || stale || missing) {
      cliSeed(force).catch((error) => log(`seed failed ${String((error && error.message) || error)}`))
    }
    return
  }

  // Phase 1 只读数据出口：薄记录（board/tasks）+ 旧 tasks.json 摘要 + 现有 states 运行时；
  // 每次请求实时拼装，不落任何派生文件（Phase 2 面板切换到 /board 后仍是唯一读源）。
  if (url.pathname === "/board" && req.method === "GET") {
    try {
      const view = makeBoardView({ tasksDir: BOARD_TASKS_DIR, legacyPath: TASKS_FILE })
      const referenced = new Set()
      for (const record of view.records) {
        referenced.add(record.leadSessionId)
        for (const worker of record.workers || []) referenced.add(worker.sessionId)
      }
      const now = Date.now()
      const source = streamAlive() ? "stream" : "cli"
      const runtimeStates = {}
      for (const id of referenced) {
        const state = states.get(id)
        if (!state) continue
        runtimeStates[id] = {
          running: Boolean(state.running),
          since: state.since || 0,
          lastMs: state.lastMs || 0,
          updatedAt: state.updatedAt || 0,
          source
        }
      }
      const runtime = { at: now, stream: streamAlive(), source, states: runtimeStates }
      // ?refresh=1 语义同 /states?force=1：先返回当前 runtime，再异步触发 cliSeed 校准，不等待刷新完成。
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ ...view, runtime }))
      const force = url.searchParams.get("refresh") === "1"
      const stale = !streamAlive() && now - cliAt > CLI_POLL_MS
      const missing = [...referenced].some((id) => !states.has(id)) && now - cliAt > CLI_POLL_MS
      if (force || stale || missing) {
        cliSeed(force).catch((error) => log(`seed failed ${String((error && error.message) || error)}`))
      }
    } catch (error) {
      log(`board failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" })
        res.end(JSON.stringify({ error: "board-failed", detail: String((error && error.message) || error).slice(0, 200) }))
      }
    }
    return
  }

  // Phase 2：以下旧写入口全部停用（返回 410，不落盘），只保留 /board、/states、/health 只读投影。
  if (Object.prototype.hasOwnProperty.call(DEPRECATED_ENDPOINTS, url.pathname)) {
    deprecatedResponse(res, url.pathname)
    return
  }

  res.writeHead(404, { "content-type": "application/json" })
  res.end('{"error":"not-found"}')
})

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[task-hub] service on 127.0.0.1:${PORT}`)
  log(`listening port=${PORT}`)
  followStream().catch((error) => log(`stream loop failed ${String((error && error.message) || error)}`))
  cliSeed().catch((error) => log(`seed failed ${String((error && error.message) || error)}`))
  // 事件流看着活着也可能漏事件（重连、通道抖动），每 60 秒按时间戳对一次真值。
  setInterval(() => {
    cliSeed(true).catch((error) => log(`reconcile failed ${String((error && error.message) || error)}`))
  }, 60000)
})

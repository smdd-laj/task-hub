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
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync, renameSync, unlinkSync, copyFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, dirname } from "node:path"
import { execFile } from "node:child_process"
import { makeBoardView } from "../scripts/board-store.mjs"

const PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT || 0)
const TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN || ""

const CACHE_MS = 1000
const STREAM_STALE_MS = 30000
const CLI_POLL_MS = 4000

const LOG_DIR = join(homedir(), ".task-hub")
const LOG_FILE = join(LOG_DIR, "service.log")
const SCHEDULES_FILE = join(LOG_DIR, "schedules.json")
// 面板与别的工具共用同一份名册；面板改它一律经 POST /tasks/save，由这里校验后再落盘。
const TASKS_FILE = join(LOG_DIR, "tasks.json")
const OPENCHAMBER_SETTINGS = join(homedir(), ".config", "openchamber", "settings.json")
const TASKS_ROOT = join(homedir(), ".task-hub", "tasks")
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

/** 建会话要能区分「成功」「参数错」「引擎不可用」，cli() 只回 stdout 或 null，不够用。 */
function cliRaw(args, timeout = 30000) {
  return new Promise((resolve) => {
    execFile(
      "opencode",
      args,
      { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          text: String(stdout || ""),
          err: String(stderr || ""),
          message: error ? String(error.message || "") : ""
        })
      }
    )
  })
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve) => {
    let size = 0
    let tooBig = false
    const chunks = []
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on("data", (chunk) => {
      size += chunk.length
      // 超限只停止累积、继续读到 end：先 destroy 会让客户端收不到 400。
      if (size > limit) {
        tooBig = true
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => done(tooBig ? null : Buffer.concat(chunks).toString("utf8")))
    // 中途断开时 end 不一定来，兜底收尾，避免处理函数永久挂住。
    req.on("close", () => done(null))
    req.on("error", () => done(null))
  })
}

/* ---------------- task roster ---------------- */

// 面板经宿主的 service-request 发来的 body 只能是字符串，且宿主上限 64,000 字符。
// 单条任务留出余量后单独限 60,000，超了直接 413，别让宿主先报一个看不懂的 HOST_REJECTED。
const TASK_BODY_MAX = 60000
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function rosterFail(status, error, detail) {
  return { status, error, detail: detail ? String(detail).slice(0, 200) : "" }
}

/** 读名册。只有「文件不存在」算空名册；读错、解析失败、结构不对一律拒绝写盘。 */
function readRoster() {
  let text = null
  try {
    text = readFileSync(TASKS_FILE, "utf8")
  } catch (error) {
    if (error && error.code === "ENOENT") return { text: null, tasks: [] }
    return rosterFail(409, "tasks-unreadable", (error && error.message) || error)
  }
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {}
  if (!parsed || !Array.isArray(parsed.tasks)) return rosterFail(409, "tasks-unreadable", "shape")
  return { text, tasks: parsed.tasks }
}

/** 当日首次写前留备份，再写临时文件 rename 替换；半截文件不会留在名册位置。 */
function writeRoster(tasks, existingText) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
  } catch {}
  if (existingText !== null && existingText !== undefined) {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, "")
    const backup = TASKS_FILE + ".bak-daily-" + day
    if (!existsSync(backup)) {
      try {
        copyFileSync(TASKS_FILE, backup)
      } catch (error) {
        return rosterFail(500, "backup-failed", (error && error.message) || error)
      }
    }
  }
  const tmp = TASKS_FILE + ".tmp-" + process.pid
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, tasks }, null, 2) + "\n", "utf8")
    renameSync(tmp, TASKS_FILE)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {}
    return rosterFail(500, "write-failed", (error && error.message) || error)
  }
  return {}
}

/** 单条任务的结构校验：只挡明显写坏的载荷，不收紧存量字段。 */
function validTask(task) {
  if (!task || typeof task !== "object" || Array.isArray(task)) return "task"
  if (typeof task.id !== "string" || !TASK_ID_RE.test(task.id) || task.id.length > 120) return "id"
  let size = 0
  try {
    size = JSON.stringify(task).length
  } catch {
    return "task"
  }
  if (size > TASK_BODY_MAX) return "size"
  if (task.title != null && (typeof task.title !== "string" || task.title.length > 500)) return "title"
  if (task.progressDir != null && (typeof task.progressDir !== "string" || task.progressDir.length > 500)) return "progressDir"
  if (task.coordinator != null && (typeof task.coordinator !== "string" || task.coordinator.length > 200)) return "coordinator"
  if (task.status != null && (typeof task.status !== "string" || task.status.length > 20)) return "status"
  if (task.members != null) {
    if (!Array.isArray(task.members) || task.members.length > 200) return "members"
    for (const member of task.members) {
      if (!member || typeof member !== "object" || Array.isArray(member)) return "member"
      if (typeof member.sessionId !== "string" || !member.sessionId || member.sessionId.length > 200) return "member.sessionId"
      if (member.title != null && (typeof member.title !== "string" || member.title.length > 500)) return "member.title"
      if (member.directory != null && (typeof member.directory !== "string" || member.directory.length > 500)) return "member.directory"
      if (member.role != null && member.role !== "" && member.role !== "main" && member.role !== "helper") return "member.role"
    }
  }
  return ""
}

/**
 * 把一次保存合并进服务端刚读到的名册。面板只发一条任务/一次删除/一份顺序，
 * 这样面板哪怕停在旧快照，也只会影响它动过的那一条，不会整册覆盖。
 */
function applyRosterOp(existing, body) {
  const op = typeof body.op === "string" ? body.op : Array.isArray(body.tasks) ? "replace" : ""
  if (op === "upsert") {
    const bad = validTask(body.task)
    if (bad === "size") return { error: rosterFail(413, "task-too-large", body.task && body.task.id) }
    if (bad) return { error: rosterFail(400, "bad-task", bad) }
    const task = body.task
    const at = existing.findIndex((row) => row && row.id === task.id)
    const tasks = existing.slice()
    if (at >= 0) tasks[at] = task
    else tasks.push(task)
    return { tasks, op, id: task.id }
  }
  if (op === "remove") {
    const id = typeof body.id === "string" ? body.id.trim() : ""
    if (!TASK_ID_RE.test(id) || id.length > 120) return { error: rosterFail(400, "bad-task", "id") }
    const tasks = existing.filter((row) => !(row && row.id === id))
    return { tasks, op, id, removed: existing.length - tasks.length }
  }
  if (op === "order") {
    const ids = body.ids
    if (!Array.isArray(ids) || ids.length > 2000) return { error: rosterFail(400, "bad-order", "ids") }
    const byId = new Map()
    for (const row of existing) if (row && typeof row.id === "string") byId.set(row.id, row)
    const seen = new Set()
    for (const id of ids) {
      if (typeof id !== "string" || !byId.has(id) || seen.has(id)) return { error: rosterFail(409, "bad-order", id) }
      seen.add(id)
    }
    // 面板没看到的新任务留在末尾，不因为一次排序被丢掉。
    const tasks = ids.map((id) => byId.get(id)).concat(existing.filter((row) => !seen.has(row && row.id)))
    return { tasks, op }
  }
  if (op === "replace") {
    if (!Array.isArray(body.tasks)) return { error: rosterFail(400, "bad-body", "tasks") }
    const allowShrink = Boolean(body.allowShrink)
    if (existing.length && body.tasks.length < existing.length && !allowShrink) {
      return { error: rosterFail(409, "count-shrink", existing.length + " -> " + body.tasks.length) }
    }
    return { tasks: body.tasks, op, allowShrink }
  }
  return { error: rosterFail(400, "bad-op", op) }
}

function projectIdFor(dir) {
  const norm = dir.replace(/\\/g, "/")
  return "path_" + Buffer.from(norm, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

// 新建任务时把它注册成 OpenChamber 项目，否则会话移过去后侧栏看不到。
function registerProject(dir, label) {
  try {
    const settings = JSON.parse(readFileSync(OPENCHAMBER_SETTINGS, "utf8"))
    const id = projectIdFor(dir)
    const projects = Array.isArray(settings.projects) ? settings.projects : []
    const existing = projects.find((p) => p.id === id || p.path === dir)
    if (existing) {
      // 任务项目默认建出来的会话就是协调会话（2026-11-05）。
      if (existing.defaultAgent !== "信箱调度") {
        existing.defaultAgent = "信箱调度"
        settings.projects = projects
        writeFileSync(OPENCHAMBER_SETTINGS, JSON.stringify(settings, null, 2) + "\n", "utf8")
      }
      return { id, added: false }
    }
    const now = Date.now()
    projects.push({
      id,
      path: dir,
      label: label || dir.split(/[\\/]/).filter(Boolean).pop(),
      icon: "folder",
      color: "type",
      defaultAgent: "信箱调度",
      addedAt: now,
      lastOpenedAt: now,
      iconBackground: null,
      sidebarCollapsed: false
    })
    settings.projects = projects
    writeFileSync(OPENCHAMBER_SETTINGS, JSON.stringify(settings, null, 2) + "\n", "utf8")
    log(`registerProject ${dir} id=${id}`)
    return { id, added: true }
  } catch (error) {
    log(`registerProject failed ${String(error && error.message).slice(0, 160)}`)
    return { id: "", added: false, error: "write-failed" }
  }
}

/* ---------------- scheduled patrol ---------------- */

let schedules = []

function loadSchedules() {
  try {
    const data = JSON.parse(readFileSync(SCHEDULES_FILE, "utf8"))
    schedules = Array.isArray(data.schedules) ? data.schedules : []
  } catch {
    schedules = []
  }
  return schedules
}

function saveSchedules() {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    writeFileSync(SCHEDULES_FILE, JSON.stringify({ version: 1, schedules }, null, 2), "utf8")
  } catch (error) {
    log(`schedules write failed ${String(error && error.message).slice(0, 120)}`)
  }
}

function publicSchedule(s) {
  return {
    taskId: s.taskId,
    sessionId: s.sessionId,
    enabled: Boolean(s.enabled),
    intervalMinutes: Number(s.intervalMinutes) || 30,
    maxRuns: Number(s.maxRuns) || 0,
    runs: Number(s.runs) || 0,
    until: s.until || "",
    nextRunAt: Number(s.nextRunAt) || 0,
    lastRunAt: Number(s.lastRunAt) || 0,
    lastResult: s.lastResult || "",
    failures: Number(s.failures) || 0,
    stopReason: s.stopReason || ""
  }
}

async function sendPatrol(sessionId, text) {
  if (!/^ses_[A-Za-z0-9]+$/.test(sessionId) || !text) return false
  const out = await cliRaw([
    "api",
    "POST",
    `/api/session/${sessionId}/prompt`,
    "-d",
    JSON.stringify({ text, delivery: "queue" })
  ])
  if (!out.ok) log(`patrol send failed ${sessionId} ${(out.err || out.message || out.text).slice(0, 160)}`)
  return out.ok
}

async function tickSchedules() {
  loadSchedules()
  const now = Date.now()
  let changed = false
  for (const s of schedules) {
    if (!s.enabled) continue
    if (s.maxRuns > 0 && (s.runs || 0) >= s.maxRuns) {
      s.enabled = false
      s.stopReason = "maxRuns"
      changed = true
      continue
    }
    if (s.until && now > Date.parse(s.until)) {
      s.enabled = false
      s.stopReason = "until"
      changed = true
      continue
    }
    if (!s.nextRunAt) {
      s.nextRunAt = now + (s.intervalMinutes || 30) * 60000
      changed = true
      continue
    }
    if (now < s.nextRunAt) continue
    // 会话忙就跳过本轮，不排队——排队会堆出一串重复巡检。
    const state = states.get(s.sessionId)
    if (state && state.running) {
      s.nextRunAt = now + 60000
      changed = true
      continue
    }
    const ok = await sendPatrol(s.sessionId, s.text)
    s.runs = (s.runs || 0) + 1
    s.lastRunAt = now
    s.lastResult = ok ? "sent" : "failed"
    s.failures = ok ? 0 : (s.failures || 0) + 1
    if (s.failures >= 3) {
      s.enabled = false
      s.stopReason = "failures"
    }
    s.nextRunAt = now + (s.intervalMinutes || 30) * 60000
    changed = true
    log(`patrol ${ok ? "sent" : "failed"} task=${s.taskId} runs=${s.runs}`)
  }
  if (changed) saveSchedules()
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

  // 面板没有建会话能力（宿主只给 startSession，带 chip 语义），建会话统一走这里，
  // 面板拿到 id 后自己写进 tasks.json 的 members。
  // 宿主代理的 POST body 会丢（2026-11-05 实测：GET 正常、POST 必超时），所以 GET 为主，POST 兼容。
  if (url.pathname === "/createSession" && (req.method === "GET" || req.method === "POST")) {
    let directory = ""
    let title = ""
    let agent = ""
    if (req.method === "GET") {
      directory = String(url.searchParams.get("directory") || "").trim()
      title = String(url.searchParams.get("title") || "").trim()
      agent = String(url.searchParams.get("agent") || "").trim()
    } else {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      directory = String((body && body.directory) || "").trim()
      title = String((body && body.title) || "").trim()
      agent = String((body && body.agent) || "").trim()
    }

    const segments = directory.split(/[\\/]/)
    const drivePath = /^[A-Za-z]:[\\/]/.test(directory)
    const posixPath = directory.startsWith("/")
    // 只收绝对路径，且不许 .. 回溯；路径长度也要挡住异常输入。
    if ((!drivePath && !posixPath) || segments.includes("..") || directory.length > 512) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-directory"}')
      return
    }

    const payload = { title: title || "新会话", location: { directory } }
    if (agent) payload.agent = agent
    const out = await cliRaw(["api", "POST", "/api/session", "-d", JSON.stringify(payload)])
    let sessionId = ""
    if (out.ok) {
      try {
        sessionId = String(JSON.parse(out.text).data.id || "")
      } catch {}
    }
    if (!sessionId) {
      log(`createSession failed dir=${directory} ok=${out.ok} err=${out.err.slice(0, 200)}`)
      res.writeHead(502, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: "create-failed", detail: (out.err || out.message || out.text).slice(0, 400) }))
      return
    }
    log(`createSession ok dir=${directory} id=${sessionId}`)
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ sessionId }))
    return
  }

  // 首条消息不能放进 /createSession 的 query：主机代理的 POST body 会丢，长文本也会擅破 query 长度。
  // 面板先把文本写进自己能写的 ~/.task-hub/，再用这条把文件送进会话。
  if (url.pathname === "/sendFile" && (req.method === "GET" || req.method === "POST")) {
    const sessionId = String(url.searchParams.get("sessionId") || "").trim()
    const name = String(url.searchParams.get("name") || "").trim()
    if (!/^ses_[A-Za-z0-9]+$/.test(sessionId) || !/^seed-[A-Za-z0-9]+\.txt$/.test(name)) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-target"}')
      return
    }
    const file = join(LOG_DIR, name)
    let text = ""
    try {
      text = readFileSync(file, "utf8")
    } catch {
      res.writeHead(404, { "content-type": "application/json" })
      res.end('{"error":"no-file"}')
      return
    }
    const sent = await sendPatrol(sessionId, text.slice(0, 8000))
    try {
      unlinkSync(file)
    } catch {}
    if (!sent) {
      res.writeHead(502, { "content-type": "application/json" })
      res.end('{"error":"send-failed"}')
      return
    }
    log(`sendFile ok ${sessionId} chars=${text.length}`)
    res.writeHead(200, { "content-type": "application/json" })
    res.end('{"ok":true}')
    return
  }

  // 删除任务时把目录移进 _backup（软删除，可找回），不直接抹掉。
  if (url.pathname === "/archiveTask" && (req.method === "GET" || req.method === "POST")) {
    let dir = ""
    let id = ""
    if (req.method === "GET") {
      dir = String(url.searchParams.get("dir") || "").trim()
      id = String(url.searchParams.get("id") || "").trim()
    } else {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      dir = String((body && body.dir) || "").trim()
      id = String((body && body.id) || "").trim()
    }
    const abs = dir ? join(dir) : ""
    if (
      !/^(task-|t_)[A-Za-z0-9_-]+$/.test(id) ||
      !abs ||
      dirname(abs).toLowerCase() !== TASKS_ROOT.toLowerCase() ||
      !existsSync(abs)
    ) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-task"}')
      return
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
    const target = join(TASKS_ROOT, "_backup", id + "-" + stamp)
    try {
      mkdirSync(join(TASKS_ROOT, "_backup"), { recursive: true })
      renameSync(abs, target)
    } catch (error) {
      log("archiveTask failed " + id + " " + String((error && error.message) || error).slice(0, 200))
      res.writeHead(500, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: "archive-failed", detail: String((error && error.message) || error).slice(0, 200) }))
      return
    }
    log("archiveTask " + id + " -> " + target)
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ moved: true, path: target }))
    return
  }

  if (url.pathname === "/registerProject" && (req.method === "GET" || req.method === "POST")) {
    let dir = ""
    let label = ""
    if (req.method === "GET") {
      dir = String(url.searchParams.get("dir") || "").trim()
      label = String(url.searchParams.get("label") || "").trim()
    } else {
      const raw = await readBody(req)
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      dir = String((body && body.dir) || "").trim()
      label = String((body && body.label) || "").trim()
    }
    if (!dir.startsWith(TASKS_ROOT) || dir.split(/[\\/]/).includes("..")) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-dir"}')
      return
    }
    const result = registerProject(dir, label)
    res.writeHead(result.error ? 500 : 200, { "content-type": "application/json" })
    res.end(JSON.stringify(result))
    return
  }

  // 面板保存名册的唯一入口。2026-12-10 事故：面板读失败当成空名册，直接把
  // ~/.task-hub/tasks.json 从 17 条覆盖成 1 条。读不明白就 409 停手，写之前留当日备份，再原子替换。
  // 2026-12-11：宿主 service-request 的 body 只收字符串且上限 64,000 字符，整册已装不下，
  // 面板改发 op=upsert/remove/order 的小载荷，服务端按磁盘现状合并；无 op 的整册 body 保留兼容。
  if (url.pathname === "/tasks/save" && req.method === "POST") {
    const raw = await readBody(req)
    let body = null
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      body = null
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      log("tasks/save bad-body")
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-body"}')
      return
    }
    const roster = readRoster()
    if (roster.error) {
      log(`tasks/save refused ${roster.error} ${roster.detail}`)
      res.writeHead(roster.status, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: roster.error }))
      return
    }
    const applied = applyRosterOp(roster.tasks, body)
    if (applied.error) {
      log(`tasks/save refused ${applied.error.error} ${applied.error.detail}`)
      res.writeHead(applied.error.status, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: applied.error.error }))
      return
    }
    const written = writeRoster(applied.tasks, roster.text)
    if (written.error) {
      log(`tasks/save ${written.error} ${written.detail}`)
      res.writeHead(written.status, { "content-type": "application/json" })
      res.end(JSON.stringify({ error: written.error }))
      return
    }
    const extra = applied.op === "remove" ? ` removed=${applied.removed}` : ""
    log(`tasks/save ok op=${applied.op} count=${applied.tasks.length}${extra}`)
    res.writeHead(200, { "content-type": "application/json" })
    const payload = { ok: true, op: applied.op, count: applied.tasks.length }
    if (applied.op === "remove") payload.removed = applied.removed
    res.end(JSON.stringify(payload))
    return
  }

  if (url.pathname === "/schedules" && req.method === "GET") {
    loadSchedules()
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ schedules: schedules.map(publicSchedule) }))
    return
  }

  if (url.pathname === "/schedules" && req.method === "POST") {
    const raw = await readBody(req)
    let body = null
    try {
      body = raw ? JSON.parse(raw) : null
    } catch {
      body = null
    }
    const taskId = String((body && body.taskId) || "").trim()
    const sessionId = String((body && body.sessionId) || "").trim()
    if (!/^[A-Za-z0-9_-]+$/.test(taskId) || !/^ses_[A-Za-z0-9]+$/.test(sessionId)) {
      res.writeHead(400, { "content-type": "application/json" })
      res.end('{"error":"bad-schedule"}')
      return
    }
    loadSchedules()
    let s = schedules.find((x) => x.taskId === taskId)
    if (!s) {
      s = { taskId }
      schedules.push(s)
    }
    const wasEnabled = Boolean(s.enabled)
    s.sessionId = sessionId
    s.text = String((body && body.text) || "").slice(0, 8000)
    s.intervalMinutes = Math.max(5, Math.min(720, Number(body && body.intervalMinutes) || 30))
    s.maxRuns = Math.max(0, Math.min(200, Number(body && body.maxRuns) || 0))
    s.until = String((body && body.until) || "")
    s.enabled = Boolean(body && body.enabled)
    if (!s.enabled) {
      s.stopReason = "manual"
    } else if (!wasEnabled || !s.nextRunAt) {
      s.nextRunAt = Date.now() + s.intervalMinutes * 60000
      s.stopReason = ""
      s.failures = 0
    }
    if (!s.runs) s.runs = 0
    saveSchedules()
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ schedule: publicSchedule(s) }))
    return
  }

  if (url.pathname === "/schedules" && req.method === "DELETE") {
    const taskId = (url.searchParams.get("taskId") || "").trim()
    loadSchedules()
    const before = schedules.length
    schedules = schedules.filter((s) => s.taskId !== taskId)
    if (schedules.length !== before) saveSchedules()
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify({ removed: before - schedules.length }))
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
  loadSchedules()
  // 事件流看着活着也可能漏事件（重连、通道抖动），每 60 秒按时间戳对一次真值。
  setInterval(() => {
    cliSeed(true).catch((error) => log(`reconcile failed ${String((error && error.message) || error)}`))
  }, 60000)
  setInterval(() => {
    tickSchedules().catch((error) => log(`schedule tick failed ${String((error && error.message) || error)}`))
  }, 30000)
  tickSchedules().catch((error) => log(`schedule tick failed ${String((error && error.message) || error)}`))
})

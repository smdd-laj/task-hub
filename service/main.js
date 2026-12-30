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
import { readFileSync, appendFileSync, mkdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, isAbsolute, resolve } from "node:path"
import { execFile } from "node:child_process"
import { makeBoardView, listRecords, readRecord, writeRecordAtomic, validateRecord, readBoardOrder, writeBoardOrder, RECORD_ID_RE, SESSION_ID_RE, RECORD_STATUSES, BOARD_ORDER_MAX } from "../scripts/board-store.mjs"
import { AGENTS, createSession } from "../scripts/create-session.mjs"
import { pendingWorkerCandidate, appendWorkerCandidate, isDuplicateWorker } from "../scripts/worker-append.mjs"
import { readOperators, isOperator, pruneAndAddOperator } from "../scripts/operators.mjs"

const PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT || 0)
const TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN || ""

const STREAM_STALE_MS = 30000
const CLI_POLL_MS = 4000
const TASK_WORKER_BODY_MAX = 16 * 1024
const TASK_LINKS_BODY_MAX = 64 * 1024

const LOG_DIR = join(homedir(), ".task-hub")
const LOG_FILE = join(LOG_DIR, "service.log")
const TASKS_ROOT = join(LOG_DIR, "tasks")
const BOARD_DIR = join(LOG_DIR, "board")
const BOARD_TASKS_DIR = join(BOARD_DIR, "tasks")
const BOARD_BACKUP_DIR = join(BOARD_DIR, "backup")
const BOARD_ORDER_FILE = join(BOARD_DIR, "order.json")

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

/** 共享 createSession 的 CLI runner：execFile opencode，失败返回 ok:false 供回退 HTTP。 */
function serviceRunCli(cmdPath, args, opts = {}) {
  return new Promise((resolvePromise) => {
    execFile(
      cmdPath,
      args,
      { timeout: opts.timeout || 30000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolvePromise({
          ok: !error,
          status: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          out: String(stdout || ""),
          err: String(stderr || ""),
          message: error ? String(error.message || "") : ""
        })
      }
    )
  })
}

/* ---------------- task-worker (new session) ---------------- */

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(JSON.stringify(payload))
}

function sendError(res, status, code, detail = "", extra = {}) {
  sendJson(res, status, {
    ok: false,
    error: String(code || "error"),
    detail: String(detail || "").slice(0, 600),
    ...extra
  })
}

function readJsonBody(req, limit = TASK_WORKER_BODY_MAX) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let size = 0
    let done = false
    // 修复(2026-12-23)：客户端中途断连/中止时也要 settle，避免 Promise 永远挂起。
    const settle = (fn, value) => {
      if (done) return
      done = true
      fn(value)
    }
    req.on("data", (chunk) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        const err = new Error("body too large")
        err.code = "body-too-large"
        settle(rejectPromise, err)
        try {
          req.resume()
        } catch {}
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      settle(resolvePromise, Buffer.concat(chunks).toString("utf8"))
    })
    req.on("error", (error) => {
      settle(rejectPromise, error)
    })
    req.on("aborted", () => {
      const err = new Error("request aborted")
      err.code = "aborted"
      settle(rejectPromise, err)
    })
    req.on("close", () => {
      if (!req.complete) {
        const err = new Error("request closed before completion")
        err.code = "aborted"
        settle(rejectPromise, err)
      }
    })
  })
}

const TASK_WORKER_FIELDS = new Set([
  "taskId",
  "session",
  "title",
  "directory",
  "agent",
  "label",
  "project",
  "expectRev"
])

async function handleTaskWorker(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_WORKER_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }

  if (body.expectRev !== undefined && body.expectRev !== null) {
    if (!Number.isInteger(body.expectRev)) {
      sendError(res, 400, "bad-arg", "expectRev must be an integer")
      return
    }
    if (body.expectRev !== existing.rev) {
      sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
      return
    }
  }

  const title = typeof body.title === "string" ? body.title.trim() : ""
  if (!title || title.length > 200) {
    sendError(res, 400, "bad-title", "title must be 1..200 characters")
    return
  }
  let label = title
  if (body.label !== undefined) {
    label = typeof body.label === "string" ? body.label.trim() : ""
    if (!label || label.length > 120) {
      sendError(res, 400, "bad-label", "label must be 1..120 characters")
      return
    }
  } else if (label.length > 120) {
    sendError(res, 400, "bad-label", "default label (title) exceeds 120 characters")
    return
  }
  let project
  if (body.project !== undefined) {
    project = typeof body.project === "string" ? body.project.trim() : ""
    if (!project || project.length > 80) {
      sendError(res, 400, "bad-project", "project must be 1..80 characters")
      return
    }
  }
  const agent = body.agent === undefined ? "分档开发主代理" : (typeof body.agent === "string" ? body.agent.trim() : "")
  if (!agent || !AGENTS.has(agent)) {
    sendError(res, 400, "bad-agent", "只允许：" + [...AGENTS].join(" / "))
    return
  }

  let dir = ""
  if (body.directory !== undefined && body.directory !== null) {
    if (typeof body.directory !== "string") {
      sendError(res, 400, "bad-dir", "directory must be a string")
      return
    }
    dir = body.directory.trim()
  }
  if (!dir) dir = join(TASKS_ROOT, taskId)
  if (!isAbsolute(dir)) {
    sendError(res, 400, "bad-dir", "directory must be an absolute path")
    return
  }
  dir = resolve(dir)
  let dirOk = false
  try {
    dirOk = statSync(dir).isDirectory()
  } catch {}
  if (!dirOk) {
    sendError(res, 400, "bad-dir", dir)
    return
  }

  const workerFields = {
    label,
    ...(project !== undefined ? { project } : {}),
    directory: dir
  }
  const pending = pendingWorkerCandidate(existing, workerFields)
  if (pending.errors.length) {
    sendError(res, 400, "invalid-record", pending.errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  const sess = await createSession(dir, title, agent, {
    opencode: "opencode",
    runCli: serviceRunCli,
    getEndpoint: hostEndpoint
  })
  if (!sess || !sess.sessionId || sess.error) {
    const reason = sess
      ? `${sess.error || "create-failed"}: ${sess.detail || "session creation failed"}`
      : "create-failed: session creation failed"
    sendError(res, 502, "session-create-failed", `directory=${dir}; ${reason}`)
    return
  }
  const sid = String(sess.sessionId)
  if (!SESSION_ID_RE.test(sid)) {
    sendError(res, 502, "session-create-failed", `directory=${dir}; invalid session id: ${sid.slice(0, 80)}`)
    return
  }
  if (isDuplicateWorker(existing, sid)) {
    sendError(
      res,
      409,
      "duplicate-session",
      `sessionId=${sid}; directory=${dir}; 该会话已存在于本任务`,
      { sessionId: sid, directory: dir }
    )
    return
  }

  const worker = { sessionId: sid, ...workerFields }
  const built = appendWorkerCandidate(existing, worker)
  if (built.errors.length) {
    sendError(
      res,
      400,
      "invalid-record",
      built.errors.map((e) => `${e.field}: ${e.message}`).join("; ") + `; sessionId=${sid}; directory=${dir}`,
      { sessionId: sid, directory: dir }
    )
    return
  }
  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, built.candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = `sessionId=${sid}; directory=${dir}; ${(error && (error.detail || error.message)) || error}`
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail, { sessionId: sid, directory: dir })
    return
  }

  log(`task-worker ok task=${taskId} session=${sid} rev=${written.record.rev} by=${session}`)
  sendJson(res, 201, {
    ok: true,
    sessionId: sid,
    worker,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/* ---------------- task-links (link management) ---------------- */

const TASK_LINKS_FIELDS = new Set(["taskId", "session", "links", "expectRev"])

async function handleTaskLinks(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_LINKS_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_LINKS_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_LINKS_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }

  if (body.expectRev !== undefined && body.expectRev !== null) {
    if (!Number.isInteger(body.expectRev)) {
      sendError(res, 400, "bad-arg", "expectRev must be an integer")
      return
    }
    if (body.expectRev !== existing.rev) {
      sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
      return
    }
  }

  if (!Array.isArray(body.links)) {
    sendError(res, 400, "invalid-links", "links: must be an array")
    return
  }
  // 只允许改 links：候选记录由现有记录派生，其余字段原样保留。
  const candidate = { ...existing, links: body.links }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-links", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  log(`task-links ok task=${taskId} rev=${written.record.rev} by=${session}`)
  sendJson(res, 200, {
    ok: true,
    links: written.record.links,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/* ---------------- task-status (status change) ---------------- */

const TASK_STATUS_FIELDS = new Set(["taskId", "session", "status", "expectRev"])

async function handleTaskStatus(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_STATUS_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }

  const status = typeof body.status === "string" ? body.status.trim() : ""
  if (!RECORD_STATUSES.includes(status)) {
    sendError(res, 400, "bad-status", `${String(body.status === undefined ? "" : body.status).slice(0, 40)}；只允许 ${RECORD_STATUSES.join("/")}`)
    return
  }

  if (body.expectRev === undefined || body.expectRev === null) {
    sendError(res, 400, "missing-fields", "expectRev is required")
    return
  }
  if (!Number.isInteger(body.expectRev)) {
    sendError(res, 400, "bad-arg", "expectRev must be an integer")
    return
  }
  if (body.expectRev !== existing.rev) {
    sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
    return
  }

  // 只改 status：候选记录由现有记录派生，其余字段原样保留。
  const candidate = { ...existing, status }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  log(`task-status ok task=${taskId} rev=${written.record.rev} by=${session}`)
  sendJson(res, 200, {
    ok: true,
    status: written.record.status,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/* ---------------- operator-bootstrap（面板看板管家入口一键新建并登记） ---------------- */

const OPERATOR_BOOTSTRAP_FIELDS = new Set(["session"])
let operatorBootstrapInflight = null

/** 业务段：清已确认失效条目 → 新建看板管家会话 → 原子写回白名单；只返回结果，日志由每个调用方按自己的 session 记。 */
async function runOperatorBootstrap() {
  const opRes = readOperators()
  if (!opRes || !opRes.ok) {
    return { status: 409, code: "operators-unreadable", detail: (opRes && opRes.error) || "operators-unreadable", sid: "-" }
  }
  const ids = opRes.operators.map((item) => item.sessionId)
  const probe = await probeOperators(ids, true)
  if (probe.live.length) {
    return { status: 409, code: "operator-exists", detail: probe.live[0], extra: { sessionId: probe.live[0] }, sid: probe.live[0] }
  }
  if (probe.unknown.length) {
    const firstUnknown = probe.unknown[0]
    return { status: 503, code: "host-unavailable", detail: (probe.errors && probe.errors[firstUnknown]) || "host-unavailable", sid: "-" }
  }
  const staleIds = probe.stale.slice()
  try {
    mkdirSync(TASKS_ROOT, { recursive: true })
  } catch (error) {
    return { status: 502, code: "session-create-failed", detail: `directory=${TASKS_ROOT}; ${String((error && error.message) || error)}`.slice(0, 400), sid: "-" }
  }
  let sess = null
  try {
    sess = await createSession(TASKS_ROOT, "看板管家", "看板管家", {
      opencode: "opencode",
      runCli: serviceRunCli,
      getEndpoint: hostEndpoint
    })
  } catch (error) {
    sess = { error: "create-failed", detail: String((error && error.message) || error) }
  }
  if (!sess || !sess.sessionId || sess.error) {
    const reason = sess ? `${sess.error || "create-failed"}: ${sess.detail || "session creation failed"}` : "create-failed: session creation failed"
    return { status: 502, code: "session-create-failed", detail: `directory=${TASKS_ROOT}; ${reason}`.slice(0, 400), sid: "-" }
  }
  const sid = String(sess.sessionId)
  if (!SESSION_ID_RE.test(sid)) {
    return { status: 502, code: "session-create-failed", detail: `directory=${TASKS_ROOT}; invalid session id: ${sid.slice(0, 80)}`, sid: "-" }
  }
  const written = pruneAndAddOperator(sid, staleIds, "看板管家")
  if (!written || !written.ok) {
    const err = written && written.error
    const code = err === "operators-unreadable" ? "operators-unreadable" : err === "too-many-operators" ? "too-many-operators" : "write-failed"
    if (code === "write-failed") {
      return { status: 500, code, detail: (written && written.detail) || "write-failed", extra: { sessionId: sid }, sid }
    }
    return { status: 409, code, detail: (written && written.detail) || code, sid }
  }
  pinOperatorLive(sid, OPERATOR_PIN_MS)
  return {
    status: 201,
    body: { ok: true, sessionId: sid, operator: written.operator, dropped: Array.isArray(written.dropped) ? written.dropped : [] },
    sid
  }
}

async function handleOperatorBootstrap(req, res) {
  let raw = ""
  let by = "-"
  const fail = (status, code, detail = "", extra = {}, sid = "-") => {
    log(`operator-bootstrap fail code=${code} session=${sid} by=${by}`)
    sendError(res, status, code, detail, extra)
  }
  // 先完成 body 校验再进 in-flight：畸形 body 直接 400，不会搭上别人的 201。
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      fail(413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    fail(400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    fail(400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "bad-body", "request body must be a JSON object")
    return
  }
  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (session && SESSION_ID_RE.test(session)) by = session
  for (const key of Object.keys(body)) {
    if (!OPERATOR_BOOTSTRAP_FIELDS.has(key)) {
      fail(400, "unknown-field", key)
      return
    }
  }
  if (!session || !SESSION_ID_RE.test(session)) {
    fail(400, "bad-session", session.slice(0, 80))
    return
  }
  if (!operatorBootstrapInflight) {
    operatorBootstrapInflight = runOperatorBootstrap().finally(() => {
      operatorBootstrapInflight = null
    })
  }
  let outcome = null
  try {
    outcome = await operatorBootstrapInflight
  } catch (error) {
    outcome = { status: 500, code: "write-failed", detail: String((error && error.message) || error).slice(0, 300), sid: "-" }
  }
  if (outcome.status === 201) {
    const dropped = Array.isArray(outcome.body && outcome.body.dropped) ? outcome.body.dropped.length : 0
    log(`operator-bootstrap ok session=${outcome.body.sessionId} dropped=${dropped} by=${session}`)
    sendJson(res, 201, outcome.body)
    return
  }
  log(`operator-bootstrap fail code=${outcome.code} session=${outcome.sid || "-"} by=${session}`)
  sendError(res, outcome.status, outcome.code, outcome.detail || "", outcome.extra || {})
}

/* ---------------- task-order (board order) ---------------- */

const TASK_ORDER_FIELDS = new Set(["session", "ids"])

async function handleTaskOrder(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_ORDER_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }
  const records = listRecords(BOARD_TASKS_DIR).records

  const ids = body.ids
  if (!Array.isArray(ids) || ids.length > BOARD_ORDER_MAX) {
    sendError(res, 400, "invalid-order", `ids must be an array of at most ${BOARD_ORDER_MAX} task ids`)
    return
  }
  const seen = new Set()
  for (const id of ids) {
    if (typeof id !== "string" || !RECORD_ID_RE.test(id) || seen.has(id)) {
      sendError(res, 400, "invalid-order", "ids must be unique task-<id> strings")
      return
    }
    seen.add(id)
  }

  // 规范化：不存在的 id 忽略；现有 records 中未列出的按 id 升序追加到末尾。
  const existingIds = new Set(records.map((r) => r.id))
  const order = []
  for (const id of ids) {
    if (existingIds.has(id)) order.push(id)
  }
  const listed = new Set(order)
  const rest = records
    .map((r) => r.id)
    .filter((id) => !listed.has(id))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const finalOrder = order.concat(rest)

  try {
    writeBoardOrder(BOARD_ORDER_FILE, finalOrder)
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, 500, code, detail)
    return
  }
  log(`task-order ok by=${session} count=${finalOrder.length}`)
  sendJson(res, 200, { ok: true, order: finalOrder })
}

/* ---------------- task-workers-order (worker reorder) ---------------- */

const TASK_WORKERS_ORDER_FIELDS = new Set(["taskId", "session", "expectRev", "workerIds"])

async function handleTaskWorkersOrder(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_WORKERS_ORDER_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }

  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const workerIds = body.workerIds
  if (!Array.isArray(workerIds) || workerIds.length !== workers.length) {
    sendError(res, 400, "invalid-workers", "workerIds must list every current worker exactly once")
    return
  }
  const byId = new Map(workers.map((w) => [w.sessionId, w]))
  const seen = new Set()
  for (const id of workerIds) {
    if (typeof id !== "string" || !byId.has(id) || seen.has(id)) {
      sendError(res, 400, "invalid-workers", "workerIds must be a permutation of current worker sessionIds")
      return
    }
    seen.add(id)
  }

  if (body.expectRev === undefined || body.expectRev === null) {
    sendError(res, 400, "missing-fields", "expectRev is required")
    return
  }
  if (!Number.isInteger(body.expectRev)) {
    sendError(res, 400, "bad-arg", "expectRev must be an integer")
    return
  }
  if (body.expectRev !== existing.rev) {
    sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
    return
  }

  // 只重排 workers 顺序：保留 worker 对象其它字段，不增删。
  const candidate = { ...existing, workers: workerIds.map((id) => byId.get(id)) }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  log(`task-workers-order ok task=${taskId} rev=${written.record.rev} by=${session}`)
  sendJson(res, 200, {
    ok: true,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/* ---------------- task-worker-update / task-worker-remove (member edits) ---------------- */

const TASK_WORKER_UPDATE_FIELDS = new Set(["taskId", "session", "expectRev", "workerId", "patch"])
const TASK_WORKER_REMOVE_FIELDS = new Set(["taskId", "session", "expectRev", "workerId"])
const WORKER_PATCH_FIELDS = ["label", "project", "directory"]
// 与 scripts/board-store.mjs 的 isAbsolutePath 同判据（该函数未导出）：Windows 盘符或 / 开头。
const WORKER_ABS_PATH_RE = /^([A-Za-z]:[\\/]|\/)/

/**
 * 读取并做两端点共用的前置校验，返回 { taskId, existing, session, workerId, patch } 或 null（已回错误响应）。
 * 顺序与 /task-status 一致：body → JSON → 字段白名单 → taskId → 记录 → session（仅作审计，不校验负责人）→ expectRev → workerId。
 */
async function readWorkerActionRequest(req, res, allowedFields) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return null
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return null
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return null
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return null
  }
  for (const key of Object.keys(body)) {
    if (!allowedFields.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return null
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return null
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return null
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return null
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return null
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return null
  }
  if (body.expectRev === undefined || body.expectRev === null) {
    sendError(res, 400, "missing-fields", "expectRev is required")
    return null
  }
  if (!Number.isInteger(body.expectRev)) {
    sendError(res, 400, "bad-arg", "expectRev must be an integer")
    return null
  }
  if (body.expectRev !== existing.rev) {
    sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
    return null
  }

  // workerId 与 expectRev 一样是必填项：缺失按 missing-fields，类型错/空串按 bad-arg，别让它们落到 404。
  if (body.workerId === undefined || body.workerId === null) {
    sendError(res, 400, "missing-fields", "workerId is required")
    return null
  }
  const workerId = typeof body.workerId === "string" ? body.workerId.trim() : ""
  if (!workerId) {
    sendError(res, 400, "bad-arg", `workerId must be a non-empty string: ${String(body.workerId).slice(0, 80)}`)
    return null
  }

  return { taskId, existing, session, workerId, patch: body.patch }
}

/**
 * 成员行「⋯」弹窗表单保存显示名 / 项目与目录：只改这一个 worker 的 label/project/directory，
 * 其它字段与其它 worker 原样保留；不碰宿主会话，也不改 leadSessionId（设为负责人走 /task-lead）。
 */
async function handleTaskWorkerUpdate(req, res) {
  const ctx = await readWorkerActionRequest(req, res, TASK_WORKER_UPDATE_FIELDS)
  if (!ctx) return
  const { taskId, existing, session, workerId, patch } = ctx

  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const index = workers.findIndex((w) => w && w.sessionId === workerId)
  if (index < 0) {
    sendError(res, 404, "worker-not-found", workerId)
    return
  }

  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    sendError(res, 400, "invalid-patch", "patch must be an object")
    return
  }
  const keys = Object.keys(patch)
  if (!keys.length) {
    sendError(res, 400, "invalid-patch", "patch must not be empty")
    return
  }
  const fields = {}
  for (const key of keys) {
    if (!WORKER_PATCH_FIELDS.includes(key)) {
      sendError(res, 400, "invalid-patch", `unknown patch field: ${key}`)
      return
    }
    // 上限与 scripts/board-store.mjs 的 worker 校验一致（label ≤120、project ≤80、directory ≤500 且非空须绝对路径），
    // 否则这里放过、validateRecord 再报 invalid-record，用户看到的错误码就和字段对不上。
    if (key === "label") {
      if (typeof patch.label !== "string") {
        sendError(res, 400, "invalid-patch", "label: must be a string")
        return
      }
      const label = patch.label.trim()
      if (!label || label.length > 120) {
        sendError(res, 400, "invalid-patch", "label: must be 1..120 characters")
        return
      }
      fields.label = label
      continue
    }
    if (typeof patch[key] !== "string") {
      sendError(res, 400, "invalid-patch", `${key}: must be a string`)
      return
    }
    const value = patch[key].trim()
    if (key === "project" && value.length > 80) {
      sendError(res, 400, "invalid-patch", "project: must be a string of length <= 80")
      return
    }
    if (key === "directory") {
      if (value.length > 500) {
        sendError(res, 400, "invalid-patch", "directory: must be a string of length <= 500")
        return
      }
      // 空串表示清空；非空必须是绝对路径（不做路径存在性检查）。
      if (value && !WORKER_ABS_PATH_RE.test(value)) {
        sendError(res, 400, "invalid-patch", "directory: must be an absolute path")
        return
      }
    }
    fields[key] = value
  }

  const nextWorkers = workers.map((worker, i) => (i === index ? { ...worker, ...fields } : worker))
  const candidate = { ...existing, workers: nextWorkers }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  const saved = (written.record.workers || [])[index] || {}
  log(
    `task-worker-update ok task=${taskId} worker=${workerId} rev=${written.record.rev} by=${session}`
  )
  sendJson(res, 200, {
    ok: true,
    worker: {
      sessionId: String(saved.sessionId || workerId),
      label: String(saved.label || ""),
      project: String(saved.project || ""),
      directory: String(saved.directory || "")
    },
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/**
 * 成员行「⋯」→ 移出任务：只从 workers[] 摘掉登记，不删宿主会话、不动 leadSessionId。
 * 负责人是任务的锚点，必须走任务归档（/task-status 或 record-set），不能当成员移出去。
 */
async function handleTaskWorkerRemove(req, res) {
  const ctx = await readWorkerActionRequest(req, res, TASK_WORKER_REMOVE_FIELDS)
  if (!ctx) return
  const { taskId, existing, session, workerId } = ctx

  if (workerId === existing.leadSessionId) {
    sendError(res, 400, "cannot-remove-lead", workerId)
    return
  }
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  if (!workers.some((w) => w && w.sessionId === workerId)) {
    sendError(res, 404, "worker-not-found", workerId)
    return
  }

  const candidate = { ...existing, workers: workers.filter((w) => w.sessionId !== workerId) }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  log(
    `task-worker-remove ok task=${taskId} worker=${workerId} rev=${written.record.rev} by=${session}`
  )
  sendJson(res, 200, {
    ok: true,
    removed: workerId,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt }
  })
}

/* ---------------- task-lead (promote a member to task lead) ---------------- */

const TASK_LEAD_FIELDS = new Set(["taskId", "session", "expectRev", "leadSessionId"])

/**
 * 成员弹窗「设为负责人」：把目标会话设为 leadSessionId；若它已在 workers[] 里则同时从 workers 移除
 * （保持 workers[].sessionId != leadSessionId 不变量）；其它字段原样，rev+1/备份/原子写。
 */
async function handleTaskLead(req, res) {
  let raw = ""
  try {
    raw = await readJsonBody(req, TASK_WORKER_BODY_MAX)
  } catch (error) {
    if (error && error.code === "body-too-large") {
      sendError(res, 413, "body-too-large", `body exceeds ${TASK_WORKER_BODY_MAX} bytes`)
      return
    }
    sendError(res, 400, "bad-body", String((error && error.message) || error))
    return
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, "bad-json", "request body must be valid JSON")
    return
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    sendError(res, 400, "bad-body", "request body must be a JSON object")
    return
  }
  for (const key of Object.keys(body)) {
    if (!TASK_LEAD_FIELDS.has(key)) {
      sendError(res, 400, "unknown-field", key)
      return
    }
  }

  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", String(body.taskId === undefined ? "" : body.taskId).slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const existing = recordRes.record

  const session = typeof body.session === "string" ? body.session.trim() : ""
  if (!session || !SESSION_ID_RE.test(session)) {
    sendError(res, 400, "bad-session", session.slice(0, 80))
    return
  }
  if (body.expectRev === undefined || body.expectRev === null) {
    sendError(res, 400, "missing-fields", "expectRev is required")
    return
  }
  if (!Number.isInteger(body.expectRev)) {
    sendError(res, 400, "bad-arg", "expectRev must be an integer")
    return
  }
  if (body.expectRev !== existing.rev) {
    sendError(res, 409, "rev-conflict", `expected ${body.expectRev}, found ${existing.rev}`)
    return
  }

  const leadSessionId = typeof body.leadSessionId === "string" ? body.leadSessionId.trim() : ""
  if (!leadSessionId || !SESSION_ID_RE.test(leadSessionId)) {
    sendError(res, 400, "bad-session", leadSessionId.slice(0, 80) || "leadSessionId is required")
    return
  }
  if (isOperator(leadSessionId)) {
    sendError(res, 400, "operator-cannot-be-lead", "看板管家不能作为 lead，请改用普通会话")
    return
  }
  if (leadSessionId === existing.leadSessionId) {
    sendError(res, 409, "already-lead", leadSessionId)
    return
  }

  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const promoted = workers.some((w) => w && w.sessionId === leadSessionId)
  const candidate = {
    ...existing,
    leadSessionId,
    ...(promoted ? { workers: workers.filter((w) => w.sessionId !== leadSessionId) } : {})
  }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, "invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error && error.code ? String(error.code) : "write-failed"
    const detail = (error && (error.detail || error.message)) || String(error)
    sendError(res, code === "rev-conflict" ? 409 : 500, code, detail)
    return
  }

  log(`task-lead ok task=${taskId} by=${session} promoted=${promoted}`)
  sendJson(res, 200, {
    ok: true,
    taskId,
    rev: written.record.rev,
    leadSessionId: written.record.leadSessionId,
    promoted
  })
}

/* ---------------- deprecated write endpoints ---------------- */
// Phase 2：旧写入口（名册保存、巡检日程、建会话、发文件、归档任务、注册项目）全部停用。
// 现役受控写入口（9 个）：POST /task-worker（面板新会话）、POST /task-links（面板链接管理）、POST /task-status（面板状态切换）、
// POST /task-order（任务列表拖动排序）、POST /task-workers-order（成员拖动排序）、
// POST /task-worker-update（成员重命名/项目/目录）、POST /task-worker-remove（成员移出任务）、
// POST /operator-bootstrap（面板看板管家入口一键新建并登记）、POST /task-lead（成员弹窗设为负责人），写入口不校验负责人（session 仅作审计）并写薄记录；
// 其余读路径 /board、/states、/health；以下旧路径即使收到写请求也返回 410，不落盘。
const DEPRECATED_ENDPOINTS = {
  "/tasks/save": "taskhub record-set（薄记录写入）",
  "/schedules": "已取消定时巡检；由负责人/协调会话按需处理",
  "/createSession": "POST /task-worker（面板新会话）或 taskhub task-create / 宿主 startSession",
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
    if (pendingRefs.size) {
      applyPendingRows(rows, pendingRefs)
      pendingAt = Date.now()
      pendingFailed = false
    }
    const running = [...states.values()].filter((s) => s.running).length
    log(`seed sessions=${rows.length} running=${running} ms=${Date.now() - seedStarted}`)
  })().finally(() => {
    cliInflight = null
  })
  return cliInflight
}

/* ---------------- host session cache（/board pending 与 /task-graph 共用） ---------------- */

const HOST_SESSIONS_TTL_MS = 1500
const HOST_SESSIONS_FAIL_TTL_MS = 6500
const HOST_SESSIONS_TIMEOUT_MS = 2000
/** 最近一次成功拉到的宿主会话列表；失败时保留旧 rows 但 ok=false（调用方按需降级）。 */
const hostSessions = { rows: [], at: 0, ok: false, error: "", inflight: null }

/* ---------------- operator liveness probe（/board 与 /operator-bootstrap 共用逐会话探测） ---------------- */

const OPERATOR_PROBE_TTL_MS = 1500
const OPERATOR_PROBE_FAIL_TTL_MS = 6500
const OPERATOR_PROBE_TIMEOUT_MS = 2000
const OPERATOR_PROBE_RETRY_MS = 150
const OPERATOR_PIN_MS = 30000
/** sessionId -> { state:"live"|"stale"|"unknown", at, error, pinnedUntil, inflight } */
const operatorProbe = new Map()

function probeDelay(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

/** 单会话探测：200→live；仅 SessionNotFoundError 式 404（150ms 重试一次仍如此）→stale；其它 404/状态/超时→unknown。 */
async function probeOneSession(id) {
  const { port, token } = hostEndpoint()
  if (!port) return { state: "unknown", error: "no-host-port" }
  const headers = { Accept: "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  const url = `http://127.0.0.1:${port}/api/session/${encodeURIComponent(id)}`
  const once = async () => {
    let res = null
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(OPERATOR_PROBE_TIMEOUT_MS) })
    } catch (error) {
      return { state: "unknown", error: String((error && error.name) || (error && error.message) || error).slice(0, 80) }
    }
    let text = ""
    try {
      text = await res.text()
    } catch {}
    if (res.status === 200) return { state: "live", error: "" }
    if (res.status === 404) {
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {}
      const tag = data && typeof data === "object" ? data._tag : ""
      const message = data && typeof data === "object" && typeof data.message === "string" ? data.message : ""
      if (tag === "SessionNotFoundError" || message.startsWith("Session not found")) {
        return { state: "not-found", error: "session-not-found" }
      }
      return { state: "unknown", error: "host-http-404" }
    }
    return { state: "unknown", error: `host-http-${res.status}` }
  }
  const first = await once()
  if (first.state !== "not-found") return first
  await probeDelay(OPERATOR_PROBE_RETRY_MS)
  const second = await once()
  if (second.state === "not-found") return { state: "stale", error: "session-not-found" }
  return second
}

/**
 * 并行探测一批会话（≤20）：命中未过期 pin（含 force=true）直接按 live；成功 TTL 1500ms、unknown 退避 6500ms、
 * in-flight 去重；bootstrap 用 force=true 强制刷新。返回 { ok, live, stale, unknown, errors }，顺序同入参。
 */
async function probeOperators(ids, force = false) {
  const list = []
  const seen = new Set()
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = typeof raw === "string" ? raw.trim() : ""
    if (!id || seen.has(id)) continue
    seen.add(id)
    list.push(id)
  }
  const now = Date.now()
  const results = await Promise.all(
    list.map(async (id) => {
      const entry = operatorProbe.get(id)
      if (entry && Number(entry.pinnedUntil) > now) return { id, state: "live", error: "" }
      if (entry && !force && entry.at) {
        const ttl = entry.state === "unknown" ? OPERATOR_PROBE_FAIL_TTL_MS : OPERATOR_PROBE_TTL_MS
        if (now - entry.at < ttl) return { id, state: entry.state, error: entry.error || "" }
      }
      if (entry && entry.inflight) {
        const res = await entry.inflight
        return { id, state: res.state, error: res.error || "" }
      }
      const prev = entry || {}
      const inflight = probeOneSession(id)
        .then((res) => {
          const cached = operatorProbe.get(id) || {}
          const pinned = Number(cached.pinnedUntil) > Date.now()
          operatorProbe.set(id, {
            state: pinned ? "live" : res.state,
            at: Date.now(),
            error: pinned ? "" : res.error || "",
            pinnedUntil: pinned ? cached.pinnedUntil : 0,
            inflight: null
          })
          return pinned ? { state: "live", error: "" } : res
        })
        .catch((error) => {
          const res = { state: "unknown", error: String((error && error.message) || error).slice(0, 80) }
          operatorProbe.set(id, { state: res.state, at: Date.now(), error: res.error, pinnedUntil: 0, inflight: null })
          return res
        })
      operatorProbe.set(id, {
        state: prev.state || "unknown",
        at: prev.at || 0,
        error: prev.error || "",
        pinnedUntil: prev.pinnedUntil || 0,
        inflight
      })
      const res = await inflight
      return { id, state: res.state, error: res.error || "" }
    })
  )
  const live = []
  const stale = []
  const unknown = []
  const errors = {}
  for (const item of results) {
    if (item.state === "live") live.push(item.id)
    else if (item.state === "stale") stale.push(item.id)
    else {
      unknown.push(item.id)
      errors[item.id] = item.error || "host-unavailable"
    }
  }
  return { ok: unknown.length === 0, live, stale, unknown, errors }
}

/** 新建会话后钉住为 live（默认 30s）：期间 /board 与 force 探测都直接按 live，不被 TTL 覆盖。 */
function pinOperatorLive(sessionId, ms = OPERATOR_PIN_MS) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : ""
  if (!sid) return
  const now = Date.now()
  const prev = operatorProbe.get(sid) || {}
  const duration = Number.isFinite(Number(ms)) && Number(ms) > 0 ? Number(ms) : OPERATOR_PIN_MS
  operatorProbe.set(sid, {
    state: "live",
    at: now,
    error: "",
    pinnedUntil: now + duration,
    inflight: prev.inflight || null
  })
}

/**
 * 只读拉宿主会话列表（127.0.0.1 + Bearer token）：TTL 1500ms、失败退避 6500ms、in-flight 去重、
 * 2s 超时；失败静默保留旧值。返回 { ok:true, rows } 或 { ok:false, error }，不抛错。
 */
async function getHostSessions(force = false) {
  if (hostSessions.inflight) return hostSessions.inflight
  const ttl = hostSessions.ok ? HOST_SESSIONS_TTL_MS : HOST_SESSIONS_FAIL_TTL_MS
  if (!force && hostSessions.at && Date.now() - hostSessions.at < ttl) {
    return hostSessions.ok
      ? { ok: true, rows: hostSessions.rows }
      : { ok: false, error: hostSessions.error || "host-unavailable" }
  }
  hostSessions.inflight = (async () => {
    const { port, token } = hostEndpoint()
    if (!port) {
      hostSessions.ok = false
      hostSessions.error = "no-host-port"
      return { ok: false, error: hostSessions.error }
    }
    const headers = { Accept: "application/json" }
    if (token) headers.Authorization = `Bearer ${token}`
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/session?limit=500`, {
        headers,
        signal: AbortSignal.timeout(HOST_SESSIONS_TIMEOUT_MS)
      })
      if (!res.ok) {
        hostSessions.ok = false
        hostSessions.error = `host-http-${res.status}`
        return { ok: false, error: hostSessions.error }
      }
      const data = await res.json()
      const rows = Array.isArray(data) ? data : data && Array.isArray(data.data) ? data.data : null
      if (!rows) {
        hostSessions.ok = false
        hostSessions.error = "bad-host-sessions"
        return { ok: false, error: hostSessions.error }
      }
      hostSessions.rows = rows
      hostSessions.ok = true
      hostSessions.error = ""
      return { ok: true, rows }
    } catch (error) {
      hostSessions.ok = false
      hostSessions.error = String((error && error.name) || (error && error.message) || error).slice(0, 80)
      return { ok: false, error: hostSessions.error }
    }
  })().finally(() => {
    hostSessions.at = Date.now()
    hostSessions.inflight = null
  })
  return hostSessions.inflight
}

/* ---------------- pending lead questions（宿主 session metadata） ---------------- */

const PENDING_TTL_MS = 1500
const PENDING_FAIL_TTL_MS = 6500
/** sessionId -> { count, titles, updatedAt }；只保留 /board 引用到的会话。 */
const pendingQuestions = new Map()
let pendingAt = 0
let pendingFailed = false
let pendingInflight = null
let pendingRefs = new Set()

/**
 * 从会话 metadata 算未回答的 lead.digest 问题（等价宿主 openDigest）：
 * questions 在 metadata.openchamber.lead.digest.questions[]，answered 在 lead.answered[]
 * （兼容 digest.answered），键为 "<id>@<at>"。
 */
function leadPendingOfSession(session) {
  try {
    const lead = session && session.metadata && session.metadata.openchamber && session.metadata.openchamber.lead
    if (!lead || typeof lead !== "object") return null
    const digest = lead.digest && typeof lead.digest === "object" ? lead.digest : {}
    const questions = Array.isArray(digest.questions) ? digest.questions : Array.isArray(lead.questions) ? lead.questions : []
    const answeredRaw = Array.isArray(lead.answered) ? lead.answered : Array.isArray(digest.answered) ? digest.answered : []
    const answered = new Set(answeredRaw.map((v) => String(v)))
    const unanswered = questions.filter((q) => q && typeof q === "object" && !answered.has(`${q.id}@${q.at}`))
    if (!unanswered.length) return null
    const titles = unanswered
      .slice(0, 3)
      .map((q) => String(q.title || q.question || q.id || "").trim())
      .filter(Boolean)
    return { count: unanswered.length, titles }
  } catch {
    return null
  }
}

function applyPendingRows(rows, referenced) {
  if (!Array.isArray(rows)) return
  const refs = referenced instanceof Set ? referenced : new Set()
  const updatedAt = Date.now()
  for (const session of rows) {
    if (!session || typeof session !== "object" || !refs.has(session.id)) continue
    const found = leadPendingOfSession(session)
    if (found) pendingQuestions.set(session.id, { count: found.count, titles: found.titles, updatedAt })
    else pendingQuestions.delete(session.id)
  }
  // 修复(2026-12-23)：未出现在本次 rows 里的已引用会话保留旧 pending（limit=500 截断/暂缺行不清空）；
  // 不再被 /board 引用的会话清掉。
  for (const id of [...pendingQuestions.keys()]) {
    if (!refs.has(id)) pendingQuestions.delete(id)
  }
}

/**
 * 通过共享宿主会话缓存刷新 pending（行为与旧实现一致：in-flight 去重优先于 TTL；
 * 成功 TTL 1500ms，失败退避 6500ms，fetch 完成（含失败）后才记 pendingAt；失败静默保留旧值）。
 */
async function refreshPending(force = false, referenced = pendingRefs) {
  const refs = referenced instanceof Set ? referenced : new Set()
  pendingRefs = refs
  if (pendingInflight) return pendingInflight
  const ttl = pendingFailed ? PENDING_FAIL_TTL_MS : PENDING_TTL_MS
  if (!force && Date.now() - pendingAt < ttl) return
  pendingInflight = (async () => {
    const result = await getHostSessions(force)
    if (result && result.ok) {
      applyPendingRows(result.rows, pendingRefs)
      pendingFailed = false
    } else {
      pendingFailed = true
    }
  })().finally(() => {
    pendingAt = Date.now()
    pendingInflight = null
  })
  return pendingInflight
}

/* ---------------- task-graph（只读：薄记录骨架 + 宿主会话 parentID 后代） ---------------- */

function graphMs(value) {
  const n = Number(value) || 0
  if (!n) return 0
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
}

function graphModelOf(session) {
  if (!session || typeof session !== "object") return ""
  const raw = session.model
  if (typeof raw === "string") return raw.trim()
  if (raw && typeof raw === "object") {
    const parts = [raw.providerID || raw.providerId || raw.provider, raw.modelID || raw.modelId || raw.id || raw.model].filter(Boolean)
    if (parts.length) return parts.join("/")
  }
  const provider = session.providerID || session.providerId || ""
  const model = session.modelID || session.modelId || ""
  if (provider && model) return `${provider}/${model}`
  if (model) return String(model)
  const metaModel = session.metadata && session.metadata.openchamber && session.metadata.openchamber.model
  return typeof metaModel === "string" ? metaModel : ""
}

function graphOutcomeOf(session) {
  if (!session || typeof session !== "object") return null
  const raw = session.outcome
  if (typeof raw === "string" && raw.trim()) return raw.trim()
  const metaOutcome = session.metadata && session.metadata.openchamber && session.metadata.openchamber.outcome
  if (typeof metaOutcome === "string" && metaOutcome.trim()) return metaOutcome.trim()
  return null
}

function graphAgentOf(session) {
  if (!session || typeof session !== "object") return ""
  if (typeof session.agent === "string" && session.agent.trim()) return session.agent.trim()
  const metaAgent = session.metadata && session.metadata.openchamber && session.metadata.openchamber.agent
  return typeof metaAgent === "string" ? metaAgent.trim() : ""
}

function graphDirectoryOf(session) {
  if (!session || typeof session !== "object") return ""
  return String((session.location && session.location.directory) || session.directory || "").trim()
}

function graphTimeOf(session) {
  const time = (session && session.time) || {}
  return { created: graphMs(time.created), updated: graphMs(time.updated) }
}

function graphParentIdOf(session) {
  return (session && (session.parentId || session.parentID)) || null
}

function graphNode(session, { sessionId, role, title, directory } = {}) {
  const row = session && typeof session === "object" ? session : null
  const sid = sessionId || (row && row.id) || ""
  const agent = graphAgentOf(row)
  const rowTitle = row && typeof row.title === "string" ? row.title.trim() : ""
  const fallback = agent || sid.slice(-6)
  return {
    sessionId: sid,
    title: String(title !== undefined ? title : rowTitle || fallback),
    agent,
    model: graphModelOf(row),
    outcome: graphOutcomeOf(row),
    time: graphTimeOf(row),
    directory: graphDirectoryOf(row) || String(directory || ""),
    role
  }
}

/**
 * 由薄记录骨架 + 宿主会话列表构建执行图：
 * lead/worker 为根，按 parentID 递归挂后代（多级、跨目录不限）；孤儿忽略；
 * 同一 session 不出两次（roots 预占 visited）。
 */
function buildTaskGraph(record, rows) {
  const list = Array.isArray(rows) ? rows : []
  const byId = new Map()
  const childrenByParent = new Map()
  for (const session of list) {
    if (!session || typeof session !== "object" || !session.id) continue
    if (!byId.has(session.id)) byId.set(session.id, session)
    const parentId = graphParentIdOf(session)
    if (parentId) {
      if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, [])
      childrenByParent.get(parentId).push(session)
    }
  }

  const leadId = String(record.leadSessionId || "")
  const workerList = (record.workers || []).filter((w) => w && w.sessionId)
  const visited = new Set()
  if (leadId) visited.add(leadId)
  for (const w of workerList) visited.add(w.sessionId)

  const buildChildren = (parentId, depth = 0) => {
    const out = []
    if (depth > 12) return out
    const kids = (childrenByParent.get(parentId) || []).slice().sort((a, b) => {
      const ta = graphTimeOf(a).created
      const tb = graphTimeOf(b).created
      return ta - tb || String(a.id).localeCompare(String(b.id))
    })
    for (const kid of kids) {
      if (!kid || !kid.id || visited.has(kid.id)) continue
      visited.add(kid.id)
      const node = graphNode(kid, { sessionId: kid.id, role: "subagent" })
      node.children = buildChildren(kid.id, depth + 1)
      out.push(node)
    }
    return out
  }

  const lead = graphNode(byId.get(leadId), { sessionId: leadId, role: "lead" })
  lead.children = buildChildren(leadId)

  const workers = workerList.map((worker) => {
    const node = graphNode(byId.get(worker.sessionId), {
      sessionId: worker.sessionId,
      role: "worker",
      title: worker.label ? String(worker.label) : undefined,
      directory: worker.directory || ""
    })
    node.label = worker.label || ""
    if (worker.project !== undefined) node.project = worker.project
    node.children = buildChildren(worker.sessionId)
    return node
  })

  return { lead, workers }
}

async function handleTaskGraph(url, req, res) {
  if (req.method !== "GET") {
    sendError(res, 405, "method-not-allowed", "GET /task-graph required")
    return
  }
  const taskId = String(url.searchParams.get("task") || "").trim()
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, "bad-task", taskId.slice(0, 120))
    return
  }
  const recordRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (recordRes.error === "not-found") {
    sendError(res, 404, "record-not-found", taskId)
    return
  }
  if (recordRes.error === "bad-id") {
    sendError(res, 400, "bad-task", taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, "record-unreadable", recordRes.error)
    return
  }
  const hostRes = await getHostSessions(false)
  const degraded = !(hostRes && hostRes.ok)
  const graph = buildTaskGraph(recordRes.record, hostRes && hostRes.ok ? hostRes.rows : [])
  sendJson(res, 200, {
    ok: true,
    taskId,
    generatedAt: Date.now(),
    degraded,
    ...(degraded ? { hostError: String((hostRes && hostRes.error) || "host-unavailable").slice(0, 120) } : {}),
    lead: graph.lead,
    workers: graph.workers
  })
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

  // 只读数据出口：薄记录（board/tasks）+ 现有 states 运行时；
  // 每次请求实时拼装，不落任何派生文件（旧 tasks.json/legacy 已删除，不再读取或返回 legacy 字段）。
  if (url.pathname === "/board" && req.method === "GET") {
    try {
      const view = makeBoardView({ tasksDir: BOARD_TASKS_DIR })
      // 按 board/order.json 排序：order 里存在的 id 按 order 顺序在前，其余按 id 升序追加；坏/缺文件忽略。
      try {
        const orderRes = readBoardOrder(BOARD_ORDER_FILE)
        if (orderRes && orderRes.ok && orderRes.ids.length) {
          const rank = new Map(orderRes.ids.map((id, index) => [id, index]))
          view.records.sort((a, b) => {
            const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER
            const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER
            if (ra !== rb) return ra - rb
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
          })
        }
      } catch {}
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
      // 看板管家白名单（只读，供面板头部看板管家入口）；文件缺失/损坏当 []，不影响 /board 200。
      let runtimeOperators = []
      let opRes = null
      try {
        opRes = readOperators()
        if (opRes && opRes.ok) runtimeOperators = opRes.operators.map((item) => item.sessionId)
      } catch {}
      const operatorIds = opRes && opRes.ok ? opRes.operators.map((item) => item.sessionId) : []
      // 负责人/成员未回答的 lead.digest 问题卡（宿主 metadata）与看板管家存活探测并行，避免宿主失联时两次 2s 超时串行。
      const [, probeRes] = await Promise.all([
        refreshPending(false, referenced).catch(() => {}),
        probeOperators(operatorIds, false).catch(() => ({ ok: false, live: [], stale: [], unknown: operatorIds, errors: {} }))
      ])
      const runtimePending = {}
      for (const id of referenced) {
        const pending = pendingQuestions.get(id)
        if (pending && pending.count > 0) {
          runtimePending[id] = { count: pending.count, titles: pending.titles, updatedAt: pending.updatedAt }
        }
      }
      runtime.pending = runtimePending
      runtime.operators = runtimeOperators
      // 存活判定：仅当白名单可读且每个条目都探测成功（无 unknown）才算 checked；未 checked 时保守不判失效。
      const operatorsChecked = Boolean(opRes && opRes.ok && probeRes && probeRes.ok)
      runtime.operatorsLive = operatorsChecked
        ? { checked: true, live: Array.isArray(probeRes.live) ? probeRes.live : [], stale: Array.isArray(probeRes.stale) ? probeRes.stale : [] }
        : { checked: false, live: [], stale: [] }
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

  // 受控写入入口：面板「新会话」按钮（任何会话可写，session 仅作审计，校验 expectRev，不写旧名册/旧文档）。
  if (url.pathname === "/task-worker") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-worker required")
      return
    }
    try {
      await handleTaskWorker(req, res)
    } catch (error) {
      log(`task-worker failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-worker-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：面板「管理链接」（任何会话可写，session 仅作审计，校验 expectRev，不写旧名册/旧文档）。
  if (url.pathname === "/task-links") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-links required")
      return
    }
    try {
      await handleTaskLinks(req, res)
    } catch (error) {
      log(`task-links failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-links-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：面板状态切换（任何会话可写，session 仅作审计，校验 expectRev，只改 status，不写旧名册/旧文档）。
  if (url.pathname === "/task-status") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-status required")
      return
    }
    try {
      await handleTaskStatus(req, res)
    } catch (error) {
      log(`task-status failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-status-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：面板看板管家入口一键新建并登记（任何会话可写，session 仅作审计；只清已确认失效条目再登记新会话）。
  if (url.pathname === "/operator-bootstrap") {
    if (req.method !== "POST") {
      log("operator-bootstrap fail code=method-not-allowed session=- by=-")
      sendError(res, 405, "method-not-allowed", "POST /operator-bootstrap required")
      return
    }
    try {
      await handleOperatorBootstrap(req, res)
    } catch (error) {
      log(`operator-bootstrap fail code=operator-bootstrap-failed session=- by=- detail=${String((error && error.message) || error).slice(0, 200)}`)
      if (!res.headersSent) sendError(res, 500, "operator-bootstrap-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：任务列表拖动排序（任何会话可写，session 仅作审计，写 board/order.json）。
  if (url.pathname === "/task-order") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-order required")
      return
    }
    try {
      await handleTaskOrder(req, res)
    } catch (error) {
      log(`task-order failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-order-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：成员行拖动排序（任何会话可写，session 仅作审计，只重排 workers[] 顺序，校验 expectRev）。
  if (url.pathname === "/task-workers-order") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-workers-order required")
      return
    }
    try {
      await handleTaskWorkersOrder(req, res)
    } catch (error) {
      log(`task-workers-order failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-workers-order-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：成员行重命名/项目/目录（任何会话可写，session 仅作审计，只改该 worker 的 label/project/directory，校验 expectRev）。
  if (url.pathname === "/task-worker-update") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-worker-update required")
      return
    }
    try {
      await handleTaskWorkerUpdate(req, res)
    } catch (error) {
      log(`task-worker-update failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-worker-update-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：成员行移出任务（任何会话可写，session 仅作审计，只摘掉 workers[] 登记，不删宿主会话）。
  if (url.pathname === "/task-worker-remove") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-worker-remove required")
      return
    }
    try {
      await handleTaskWorkerRemove(req, res)
    } catch (error) {
      log(`task-worker-remove failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-worker-remove-failed", String((error && error.message) || error))
    }
    return
  }

  // 受控写入入口：成员弹窗「设为负责人」（任何会话可写，session 仅作审计，校验 expectRev，把该成员升为负责人并从 workers[] 移除）。
  if (url.pathname === "/task-lead") {
    if (req.method !== "POST") {
      sendError(res, 405, "method-not-allowed", "POST /task-lead required")
      return
    }
    try {
      await handleTaskLead(req, res)
    } catch (error) {
      log(`task-lead failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-lead-failed", String((error && error.message) || error))
    }
    return
  }

  // 只读：任务执行图（薄记录骨架 + 宿主会话 parentID 后代；不改记录/不写文件/宿主失败降级 200）。
  if (url.pathname === "/task-graph") {
    try {
      await handleTaskGraph(url, req, res)
    } catch (error) {
      log(`task-graph failed ${String((error && error.stack) || error).slice(0, 800)}`)
      if (!res.headersSent) sendError(res, 500, "task-graph-failed", String((error && error.message) || error))
    }
    return
  }

  // Phase 2：以下旧写入口全部停用（返回 410，不落盘）；现役读投影为 /board、/states、/health、/task-graph，写仅受控 POST /task-worker、POST /task-links、POST /task-status、POST /task-order、POST /task-workers-order、POST /task-worker-update、POST /task-worker-remove、POST /operator-bootstrap、POST /task-lead。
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

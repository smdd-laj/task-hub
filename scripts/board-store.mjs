/**
 * board-store —— 任务看板薄记录（~/.task-hub/board/tasks/<id>.json）的数据层。
 *
 * 纯数据 + 原子写：CLI（bin/taskhub.mjs）与只读服务（service/main.js）共用同一套校验与合并逻辑，
 * 避免两处各写一份 schema。无锁（单一写者纪律 + tmp/rename + rev + 备份）。
 *
 * 记录 schema 见 deliverables/design-2026-12-22-任务看板重构方案-v3-仅面板.md §2.1。
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"

export const RECORD_VERSION = 1
export const MAX_RECORD_BYTES = 16 * 1024
export const RECORD_STATUSES = ["active", "blocked", "done", "dropped"]
export const RECORD_ID_RE = /^task-[a-z0-9-]+$/
// 修复(2026-12-31)：负责人/成员会话 id 同时接受 opencode（ses_xxx）与 DSH（session-<uuid>），
// 让 DSH 独立看板数据（TASKHUB_HOME 指向 ~/.dsh/taskhub-kanban）能记录 DSH 协调会话并支持跳转。
export const SESSION_ID_RE = /^(?:ses_[A-Za-z0-9]+|session-[A-Za-z0-9-]+)$/
export const SESSION_ID_HINT = "must match ^ses_[A-Za-z0-9]+$ (opencode) or ^session-[A-Za-z0-9-]+$ (DSH)"
export const DEFAULT_STATUS_LINE = "待负责人补写"
export const BOARD_ORDER_VERSION = 1
export const BOARD_ORDER_MAX = 500

const ALLOWED_RECORD_KEYS = new Set([
  "version",
  "id",
  "title",
  "goal",
  "acceptance",
  "constraints",
  "status",
  "statusLine",
  "leadSessionId",
  "workers",
  "links",
  "createdAt",
  "updatedAt",
  "rev"
])
const ALLOWED_WORKER_KEYS = new Set(["sessionId", "label", "project", "directory", "role"])
const ALLOWED_LINK_KEYS = new Set(["label", "href"])

function homeDir() {
  return process.env.USERPROFILE || os.homedir()
}

// 修复(2026-12-31)：数据根支持 TASKHUB_HOME 覆盖，DSH 侧指向 ~/.dsh/taskhub-kanban 与 opencode 的 ~/.task-hub 隔离。
export function taskHubHomeDir() {
  return process.env.TASKHUB_HOME || path.join(homeDir(), ".task-hub")
}
export const BOARD_TASKS_DIR = path.join(taskHubHomeDir(), "board", "tasks")
export const BOARD_BACKUP_DIR = path.join(taskHubHomeDir(), "board", "backup")

export class BoardStoreError extends Error {
  constructor(code, detail = "", extra = {}) {
    super(code + (detail ? ": " + detail : ""))
    this.name = "BoardStoreError"
    this.code = code
    this.detail = String(detail)
    Object.assign(this, extra)
  }
}

function isAbsolutePath(p) {
  return typeof p === "string" && /^([A-Za-z]:[\\/]|\/)/.test(p)
}

function isHttpOrRootPath(href) {
  if (typeof href !== "string" || !href) return false
  if (/^https?:\/\//i.test(href)) return true
  // 拒绝 // 与 /\ 两种协议相对/反斜线变体，只接受站内单斜线路径。
  return href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/\\")
}

function charLen(s) {
  return typeof s === "string" ? s.length : 0
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v)
}

/**
 * 严格校验一条记录。返回 [{field, message}]；空数组表示合法。
 * 未知字段（含 worker/link 内的未知字段）拒绝；不抛异常。
 */
export function validateRecord(obj) {
  const errors = []
  const add = (field, message) => errors.push({ field, message })
  if (!isPlainObject(obj)) {
    add("", "record must be an object")
    return errors
  }
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_RECORD_KEYS.has(key)) add(key, "unknown field")
  }
  if (obj.version !== RECORD_VERSION) add("version", "must be 1")
  if (typeof obj.id !== "string" || !RECORD_ID_RE.test(obj.id)) add("id", "must match ^task-[a-z0-9-]+$")

  const reqString = (field, min, max) => {
    const v = obj[field]
    if (typeof v !== "string") add(field, "must be a string")
    else if (v.trim().length < min) add(field, `must not be empty (min ${min})`)
    else if (charLen(v) > max) add(field, `length must be <= ${max}`)
  }
  reqString("title", 1, 200)
  reqString("goal", 1, 2000)
  reqString("acceptance", 1, 2000)
  reqString("statusLine", 1, 200)

  if (!RECORD_STATUSES.includes(obj.status)) add("status", "must be one of " + RECORD_STATUSES.join("/"))
  if (typeof obj.leadSessionId !== "string" || !SESSION_ID_RE.test(obj.leadSessionId)) {
    add("leadSessionId", SESSION_ID_HINT)
  }

  if (obj.constraints !== undefined) {
    if (!Array.isArray(obj.constraints)) add("constraints", "must be an array")
    else {
      if (obj.constraints.length > 20) add("constraints", "at most 20 items")
      obj.constraints.forEach((item, i) => {
        if (typeof item !== "string") add(`constraints[${i}]`, "must be a string")
        else if (!item.trim()) add(`constraints[${i}]`, "must not be empty")
        else if (charLen(item) > 300) add(`constraints[${i}]`, "length must be <= 300")
      })
    }
  }

  if (obj.workers !== undefined) {
    if (!Array.isArray(obj.workers)) add("workers", "must be an array")
    else if (obj.workers.length > 30) add("workers", "at most 30 items")
    else {
      const seen = new Set()
      obj.workers.forEach((w, i) => {
        const at = `workers[${i}]`
        if (!isPlainObject(w)) {
          add(at, "must be an object")
          return
        }
        for (const key of Object.keys(w)) if (!ALLOWED_WORKER_KEYS.has(key)) add(`${at}.${key}`, "unknown field")
        if (typeof w.sessionId !== "string" || !SESSION_ID_RE.test(w.sessionId)) {
          add(`${at}.sessionId`, SESSION_ID_HINT)
        } else {
          if (w.sessionId === obj.leadSessionId) add(`${at}.sessionId`, "must differ from leadSessionId")
          if (seen.has(w.sessionId)) add(`${at}.sessionId`, "duplicate worker sessionId")
          seen.add(w.sessionId)
        }
        if (w.label !== undefined && (typeof w.label !== "string" || charLen(w.label) > 120)) {
          add(`${at}.label`, "must be a string of length <= 120")
        }
        if (w.project !== undefined && (typeof w.project !== "string" || charLen(w.project) > 80)) {
          add(`${at}.project`, "must be a string of length <= 80")
        }
        if (w.directory !== undefined) {
          if (typeof w.directory !== "string" || charLen(w.directory) > 500) {
            add(`${at}.directory`, "must be a string of length <= 500")
          } else if (w.directory !== "" && !isAbsolutePath(w.directory)) {
            add(`${at}.directory`, "must be an absolute path")
          }
        }
        if (w.role !== undefined && w.role !== "main" && w.role !== "helper") {
          add(`${at}.role`, "must be main or helper")
        }
      })
    }
  }

  if (obj.links !== undefined) {
    if (!Array.isArray(obj.links)) add("links", "must be an array")
    else if (obj.links.length > 20) add("links", "at most 20 items")
    else {
      obj.links.forEach((l, i) => {
        const at = `links[${i}]`
        if (!isPlainObject(l)) {
          add(at, "must be an object")
          return
        }
        for (const key of Object.keys(l)) if (!ALLOWED_LINK_KEYS.has(key)) add(`${at}.${key}`, "unknown field")
        if (typeof l.label !== "string" || !l.label.trim() || charLen(l.label) > 80) {
          add(`${at}.label`, "must be a string of length 1..80")
        }
        if (typeof l.href !== "string" || !l.href || charLen(l.href) > 1000) {
          add(`${at}.href`, "must be a string of length 1..1000")
        } else if (!isHttpOrRootPath(l.href)) {
          add(`${at}.href`, "must be http(s):// or a single-/ site path")
        }
      })
    }
  }

  for (const field of ["createdAt", "updatedAt"]) {
    if (!Number.isInteger(obj[field]) || obj[field] <= 0) add(field, "must be a positive integer (ms)")
  }
  if (!Number.isInteger(obj.rev) || obj.rev < 1) add("rev", "must be an integer >= 1")

  try {
    const bytes = Buffer.byteLength(JSON.stringify(obj, null, 2) + "\n", "utf8")
    if (bytes > MAX_RECORD_BYTES) add("", `record exceeds ${MAX_RECORD_BYTES} bytes (${bytes})`)
  } catch (e) {
    add("", "record is not JSON serialisable")
  }
  return errors
}

export function assertValidRecord(obj) {
  const errors = validateRecord(obj)
  if (errors.length) {
    throw new BoardStoreError("invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "), { errors })
  }
  return obj
}

function parseRecordText(text, expectedId) {
  if (Buffer.byteLength(text, "utf8") > MAX_RECORD_BYTES + 1024 * 1024) return { record: null, error: "too-large" }
  let parsed
  try {
    parsed = JSON.parse(String(text).replace(/^\uFEFF/, ""))
  } catch (e) {
    return { record: null, error: "parse-failed: " + String((e && e.message) || e).slice(0, 160) }
  }
  const errors = validateRecord(parsed)
  if (errors.length) {
    return { record: null, error: "invalid: " + errors.map((e) => `${e.field}: ${e.message}`).join("; ").slice(0, 400) }
  }
  if (expectedId && parsed.id !== expectedId) {
    return { record: null, error: `id-mismatch: file ${expectedId} has ${parsed.id}` }
  }
  return { record: parsed, error: null }
}

/** 读单条记录。坏文件只报错，不删不改。返回 {record, error}。 */
export function readRecord(tasksDir, id) {
  if (typeof id !== "string" || !RECORD_ID_RE.test(id)) return { record: null, error: "bad-id" }
  const file = path.join(tasksDir, id + ".json")
  let text
  try {
    text = fs.readFileSync(file, "utf8")
  } catch (e) {
    if (e && e.code === "ENOENT") return { record: null, error: "not-found" }
    return { record: null, error: "read-failed: " + String((e && e.message) || e).slice(0, 160) }
  }
  if (Buffer.byteLength(text, "utf8") > MAX_RECORD_BYTES) return { record: null, error: "too-large" }
  return parseRecordText(text, id)
}

/** 列出目录下全部记录。坏文件不删不改，收进 errors（file 只文件名）。 */
export function listRecords(tasksDir) {
  const records = []
  const errors = []
  let entries = []
  try {
    entries = fs.readdirSync(tasksDir, { withFileTypes: true })
  } catch (e) {
    if (e && e.code === "ENOENT") return { records, errors }
    return { records, errors: [{ file: path.basename(tasksDir), error: "readdir-failed: " + String((e && e.message) || e).slice(0, 160) }] }
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue
    const id = entry.name.slice(0, -5)
    const res = readRecord(tasksDir, id)
    if (res.record) records.push(res.record)
    else errors.push({ file: entry.name, error: res.error })
  }
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  errors.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
  return { records, errors }
}

/**
 * 原子写单条记录：tmp 文件 + rename；更新前备份到 backupDir/<id>.bak；写后回读断言；无锁。
 * opts: { expectRev?, allowCreate? | create? }
 * - 不存在时只有 allowCreate/create 为真才创建（rev=1）；存在时必须旧文件合法，rev=旧+1，createdAt 保留。
 * - 任何错误路径都不改原文件、不残留 tmp。
 */
export function writeRecordAtomic(tasksDir, backupDir, record, opts = {}) {
  const allowCreate = Boolean(opts.allowCreate || opts.create)
  if (!isPlainObject(record)) throw new BoardStoreError("invalid-record", "record must be an object")
  const id = record.id
  if (typeof id !== "string" || !RECORD_ID_RE.test(id)) {
    throw new BoardStoreError("invalid-record", "id: must match ^task-[a-z0-9-]+$")
  }
  const file = path.join(tasksDir, id + ".json")
  fs.mkdirSync(tasksDir, { recursive: true })

  let rawText = null
  let exists = false
  try {
    rawText = fs.readFileSync(file, "utf8")
    exists = true
  } catch (e) {
    if (!e || e.code !== "ENOENT") {
      throw new BoardStoreError("read-failed", String((e && e.message) || e))
    }
  }

  let existing = null
  if (exists) {
    const parsed = parseRecordText(rawText, id)
    if (!parsed.record) throw new BoardStoreError("bad-existing", `${id}.json: ${parsed.error}`)
    existing = parsed.record
  } else if (!allowCreate) {
    throw new BoardStoreError("not-found", id)
  }

  if (existing && opts.expectRev !== undefined && opts.expectRev !== null) {
    const want = Number(opts.expectRev)
    if (!Number.isFinite(want) || want !== existing.rev) {
      throw new BoardStoreError("rev-conflict", `expected ${opts.expectRev}, found ${existing.rev}`)
    }
  }

  const now = Date.now()
  const next = { ...record }
  next.version = RECORD_VERSION
  next.id = id
  if (existing) {
    next.rev = existing.rev + 1
    next.createdAt = existing.createdAt
    next.updatedAt = now
  } else {
    next.rev = 1
    next.createdAt = Number.isInteger(record.createdAt) && record.createdAt > 0 ? record.createdAt : now
    next.updatedAt = now
  }

  const errors = validateRecord(next)
  if (errors.length) {
    throw new BoardStoreError("invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "), { errors })
  }
  const text = JSON.stringify(next, null, 2) + "\n"
  if (Buffer.byteLength(text, "utf8") > MAX_RECORD_BYTES) {
    throw new BoardStoreError("too-large", `${Buffer.byteLength(text, "utf8")} bytes > ${MAX_RECORD_BYTES}`)
  }

  const backupFile = path.join(backupDir, id + ".bak")
  if (existing) {
    try {
      fs.mkdirSync(backupDir, { recursive: true })
      fs.copyFileSync(file, backupFile)
    } catch (e) {
      throw new BoardStoreError("backup-failed", String((e && e.message) || e))
    }
  }

  const tmp = path.join(tasksDir, `${id}.json.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  try {
    fs.writeFileSync(tmp, text, "utf8")
    fs.renameSync(tmp, file)
  } catch (e) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    throw new BoardStoreError("write-failed", String((e && e.message) || e))
  }

  let back = null
  try {
    back = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch (e) {
    throw new BoardStoreError("verify-failed", "read-back failed: " + String((e && e.message) || e))
  }
  if (!back || back.id !== next.id || back.rev !== next.rev || back.leadSessionId !== next.leadSessionId) {
    throw new BoardStoreError("verify-failed", "read-back id/rev/leadSessionId mismatch")
  }
  if (!isDeepStrictEqual(back, next)) {
    throw new BoardStoreError("verify-failed", "read-back content mismatch")
  }
  return { record: back, backup: existing ? backupFile : null, created: !existing }
}

/* ---------------- board order（任务列表手动顺序，board/order.json） ---------------- */

/**
 * 只读任务顺序：形状 { version: 1, ids: string[] }。
 * 文件缺失视为空；坏 JSON/错形状返回 { ok:false, error, ids:[] }，不抛错；合法则过滤非字符串并去重。
 */
export function readBoardOrder(orderFile) {
  let raw = ""
  try {
    raw = fs.readFileSync(orderFile, "utf8")
  } catch (e) {
    if (e && e.code === "ENOENT") return { ok: true, ids: [] }
    return { ok: false, error: "read-failed: " + String((e && e.message) || e).slice(0, 160), ids: [] }
  }
  let data = null
  try {
    data = JSON.parse(String(raw).replace(/^\uFEFF/, ""))
  } catch (e) {
    return { ok: false, error: "bad-json: " + String((e && e.message) || e).slice(0, 160), ids: [] }
  }
  if (!isPlainObject(data) || data.version !== BOARD_ORDER_VERSION || !Array.isArray(data.ids)) {
    return { ok: false, error: "bad-shape: expected { version: 1, ids: string[] }", ids: [] }
  }
  const seen = new Set()
  const ids = []
  for (const id of data.ids) {
    if (typeof id !== "string" || !id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= BOARD_ORDER_MAX) break
  }
  return { ok: true, ids }
}

/**
 * 原子写任务顺序：规范化（仅字符串、去重、上限 500）→ tmp+rename → 回读校验。
 * 返回最终落盘的 ids；失败抛 BoardStoreError。
 */
export function writeBoardOrder(orderFile, ids) {
  const seen = new Set()
  const clean = []
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== "string" || !id || seen.has(id)) continue
    seen.add(id)
    clean.push(id)
    if (clean.length >= BOARD_ORDER_MAX) break
  }
  const text = JSON.stringify({ version: BOARD_ORDER_VERSION, ids: clean }, null, 2) + "\n"
  try {
    fs.mkdirSync(path.dirname(orderFile), { recursive: true })
  } catch (e) {
    throw new BoardStoreError("write-failed", String((e && e.message) || e))
  }
  const tmp = orderFile + ".tmp-" + process.pid + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8)
  try {
    fs.writeFileSync(tmp, text, "utf8")
    fs.renameSync(tmp, orderFile)
  } catch (e) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    throw new BoardStoreError("write-failed", String((e && e.message) || e))
  }
  let back = null
  try {
    back = JSON.parse(fs.readFileSync(orderFile, "utf8"))
  } catch (e) {
    throw new BoardStoreError("verify-failed", "read-back failed: " + String((e && e.message) || e))
  }
  if (!back || back.version !== BOARD_ORDER_VERSION || !Array.isArray(back.ids) || !isDeepStrictEqual(back.ids, clean)) {
    throw new BoardStoreError("verify-failed", "read-back order mismatch")
  }
  return clean
}

/**
 * 只读视图：records（board/tasks）+ errors。不写任何文件。
 */
export function makeBoardView({ tasksDir } = {}) {
  const { records, errors } = listRecords(tasksDir)
  return {
    version: RECORD_VERSION,
    generatedAt: Date.now(),
    records,
    errors
  }
}

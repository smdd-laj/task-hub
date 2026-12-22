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
export const SESSION_ID_RE = /^ses_[A-Za-z0-9]+$/
export const DEFAULT_STATUS_LINE = "待负责人补写"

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

export const BOARD_TASKS_DIR = path.join(homeDir(), ".task-hub", "board", "tasks")
export const BOARD_BACKUP_DIR = path.join(homeDir(), ".task-hub", "board", "backup")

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
    add("leadSessionId", "must match ^ses_[A-Za-z0-9]+$")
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
          add(`${at}.sessionId`, "must match ^ses_[A-Za-z0-9]+$")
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

/* ---------------- legacy tasks.json migration / export ---------------- */

function readLegacyJson(legacyPath) {
  let raw
  try {
    raw = fs.readFileSync(legacyPath, "utf8")
  } catch (e) {
    throw new BoardStoreError("legacy-unreadable", (e && e.code) || String((e && e.message) || e))
  }
  let parsed
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""))
  } catch (e) {
    throw new BoardStoreError("legacy-unreadable", "invalid JSON: " + String((e && e.message) || e).slice(0, 160))
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.tasks)) {
    throw new BoardStoreError("legacy-unreadable", "shape: expected { tasks: [] }")
  }
  return parsed
}

function normalizeLegacyStatus(raw) {
  return RECORD_STATUSES.includes(raw) ? raw : null
}

function buildWorkerFromMember(taskId, member, lead, seen, warnings) {
  const sid = typeof member.sessionId === "string" ? member.sessionId.trim() : ""
  if (!SESSION_ID_RE.test(sid)) {
    warnings.push({ taskId, code: "member-bad-session", detail: String(member.sessionId || "").slice(0, 80) })
    return null
  }
  if (sid === lead) return null
  if (seen.has(sid)) {
    warnings.push({ taskId, code: "member-duplicate-session", detail: sid })
    return null
  }
  seen.add(sid)
  const worker = { sessionId: sid }
  if (typeof member.title === "string" && member.title) worker.label = member.title
  if (typeof member.directory === "string" && member.directory.trim()) {
    const dir = member.directory.trim()
    if (isAbsolutePath(dir)) worker.directory = dir
    else warnings.push({ taskId, code: "member-relative-directory", detail: `${sid}: ${dir.slice(0, 120)}` })
  }
  if (member.role === "main" || member.role === "helper") worker.role = member.role
  return worker
}

/**
 * 从旧 tasks.json 迁移出薄记录（默认只迁 status==='active'）。
 * opts: { includeDropped=false, leadMap={}, dryRun=true, tasksDir?, backupDir?, onlyTask?, now? }
 * - dryRun=true 不写盘；dryRun=false 时用 writeRecordAtomic 写入（存在即跳过，幂等）。
 * - 返回 { dryRun, records, warnings, skipped, planned, written }。
 */
export function migrateFromLegacy(legacy, opts = {}) {
  const includeDropped = Boolean(opts.includeDropped)
  const leadMap = isPlainObject(opts.leadMap) ? opts.leadMap : {}
  const dryRun = opts.dryRun !== false
  const tasksDir = opts.tasksDir || null
  const backupDir = opts.backupDir || (tasksDir ? path.join(path.dirname(tasksDir), "backup") : null)
  const onlyTask = typeof opts.onlyTask === "string" ? opts.onlyTask.trim() : ""
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()

  if (!isPlainObject(legacy) || !Array.isArray(legacy.tasks)) {
    throw new BoardStoreError("legacy-unreadable", "shape: expected { tasks: [] }")
  }

  const records = []
  const warnings = []
  const skipped = []
  const planned = []
  const written = []

  for (const task of legacy.tasks) {
    if (!isPlainObject(task)) continue
    const id = typeof task.id === "string" ? task.id : ""
    if (onlyTask && id !== onlyTask) continue
    if (!RECORD_ID_RE.test(id)) {
      warnings.push({ taskId: String(id).slice(0, 80), code: "bad-id", detail: String(id).slice(0, 80) })
      skipped.push({ id: String(id), reason: "bad-id" })
      continue
    }

    let status = normalizeLegacyStatus(task.status)
    if (status === null) {
      if (!includeDropped) {
        skipped.push({ id, reason: "non-active", status: task.status === undefined ? "" : String(task.status) })
        continue
      }
      // 未知/缺失状态保守记为 dropped，不猜 active。
      warnings.push({ taskId: id, code: "unknown-status", detail: String(task.status === undefined ? "(missing)" : task.status).slice(0, 80) })
      status = "dropped"
    }
    if (status !== "active" && !includeDropped) {
      skipped.push({ id, reason: "non-active", status: String(task.status) })
      continue
    }

    if (tasksDir && fs.existsSync(path.join(tasksDir, id + ".json"))) {
      skipped.push({ id, reason: "exists" })
      continue
    }

    const mappedLead = leadMap[id] !== undefined && leadMap[id] !== null ? String(leadMap[id]).trim() : ""
    const legacyLead = typeof task.coordinator === "string" ? task.coordinator.trim() : ""
    const lead = mappedLead || legacyLead
    if (!lead) {
      warnings.push({ taskId: id, code: "lead-missing", detail: "coordinator empty and no --lead-map" })
      skipped.push({ id, reason: "lead-missing" })
      continue
    }
    if (!SESSION_ID_RE.test(lead)) {
      warnings.push({ taskId: id, code: "lead-invalid", detail: lead.slice(0, 80) })
      skipped.push({ id, reason: "lead-invalid" })
      continue
    }

    const title = typeof task.title === "string" ? task.title : ""
    const hasGoal = typeof task.goal === "string" && task.goal.trim().length > 0
    const goal = hasGoal ? task.goal : "旧记录未填 goal"
    if (!hasGoal) warnings.push({ taskId: id, code: "empty-goal", detail: "placeholder used" })
    const hasAcceptance = typeof task.acceptance === "string" && task.acceptance.trim().length > 0
    const acceptance = hasAcceptance ? task.acceptance : "旧记录未填 acceptance"
    if (!hasAcceptance) warnings.push({ taskId: id, code: "empty-acceptance", detail: "placeholder used" })

    const seen = new Set()
    const workers = []
    for (const member of Array.isArray(task.members) ? task.members : []) {
      if (!isPlainObject(member)) continue
      const msid = typeof member.sessionId === "string" ? member.sessionId.trim() : ""
      if (msid === lead && typeof member.directory === "string" && member.directory.trim() && !isAbsolutePath(member.directory.trim())) {
        warnings.push({ taskId: id, code: "member-relative-directory", detail: `${msid}: ${member.directory.trim().slice(0, 120)} (lead)` })
      }
      const worker = buildWorkerFromMember(id, member, lead, seen, warnings)
      if (worker) workers.push(worker)
    }

    const constraints = Array.isArray(task.constraints)
      ? task.constraints.filter((item) => typeof item === "string")
      : []

    const record = {
      version: RECORD_VERSION,
      id,
      title,
      goal,
      acceptance,
      constraints,
      status,
      statusLine: DEFAULT_STATUS_LINE,
      leadSessionId: lead,
      workers,
      links: [],
      createdAt: now,
      updatedAt: now,
      rev: 1
    }

    const errors = validateRecord(record)
    if (errors.length) {
      warnings.push({ taskId: id, code: "invalid-record", detail: errors.map((e) => `${e.field}: ${e.message}`).join("; ").slice(0, 400) })
      skipped.push({ id, reason: "invalid-record" })
      continue
    }

    records.push(record)
    planned.push(id)
    if (!dryRun && tasksDir) {
      try {
        const res = writeRecordAtomic(tasksDir, backupDir, record, { allowCreate: true })
        records[records.length - 1] = res.record
        written.push(id)
      } catch (e) {
        warnings.push({ taskId: id, code: "write-failed", detail: String((e && e.message) || e).slice(0, 300) })
        records.pop()
        planned.pop()
        skipped.push({ id, reason: "write-failed" })
      }
    }
  }

  return { dryRun, includeDropped, records, warnings, skipped, planned, written }
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value))
}

function projectRecordToLegacy(record, existing, now) {
  const existingMembers = existing && Array.isArray(existing.members) ? existing.members : []
  const bySession = new Map()
  for (const m of existingMembers) {
    if (isPlainObject(m) && typeof m.sessionId === "string" && !bySession.has(m.sessionId)) bySession.set(m.sessionId, m)
  }
  const lead = record.leadSessionId
  const leadOld = bySession.get(lead)
  const members = []
  if (leadOld) {
    members.push({
      ...leadOld,
      sessionId: lead,
      title: leadOld.title || `协调 · ${record.title}`,
      role: leadOld.role || "main"
    })
  } else {
    members.push({
      sessionId: lead,
      title: `协调 · ${record.title}`,
      directory: path.join(homeDir(), ".task-hub", "tasks", record.id),
      role: "main"
    })
  }
  for (const w of Array.isArray(record.workers) ? record.workers : []) {
    const old = bySession.get(w.sessionId)
    // 保留旧成员上的额外字段（alias/note 等），只覆盖记录里有的投影字段。
    const member = old ? { ...old, sessionId: w.sessionId } : { sessionId: w.sessionId }
    member.title = w.label || (old && old.title) || w.sessionId
    const dir = w.directory || (old && old.directory) || ""
    if (dir) member.directory = dir
    member.role = w.role || (old && old.role) || "helper"
    members.push(member)
  }
  return {
    ...(existing || {}),
    id: record.id,
    title: record.title,
    goal: record.goal,
    acceptance: record.acceptance,
    status: record.status,
    coordinator: lead,
    progressDir: (existing && existing.progressDir) || `~/.task-hub/tasks/${record.id}`,
    createdAt: (existing && existing.createdAt) || record.createdAt,
    updatedAt: now,
    members
  }
}

/**
 * 纯函数：把新记录投影回旧 tasks.json 形状，以现有 tasks.json 为底按 id upsert。
 * - 保留不在新记录里的旧任务与其全部旧字段（含未知字段）不删除。
 * - 不写盘；候选 JSON 返回在 merged 里。写盘请调用 writeLegacyExport(freshReadGuard)。
 */
export function exportLegacy(legacy, records, opts = {}) {
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  if (!isPlainObject(legacy) || !Array.isArray(legacy.tasks)) {
    throw new BoardStoreError("legacy-unreadable", "shape: expected { tasks: [] }")
  }
  if (!Array.isArray(records)) throw new BoardStoreError("bad-records", "records must be an array")

  const merged = deepClone(legacy)
  const updated = []
  const added = []
  const seen = new Set()
  for (const record of records) {
    const errors = validateRecord(record)
    if (errors.length) {
      throw new BoardStoreError("invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "), { errors })
    }
    if (seen.has(record.id)) continue
    seen.add(record.id)
    const idx = merged.tasks.findIndex((t) => isPlainObject(t) && t.id === record.id)
    if (idx >= 0) {
      merged.tasks[idx] = projectRecordToLegacy(record, merged.tasks[idx], now)
      updated.push(record.id)
    } else {
      merged.tasks.push(projectRecordToLegacy(record, null, now))
      added.push(record.id)
    }
  }
  const preserved = merged.tasks
    .filter((t) => isPlainObject(t) && !seen.has(t.id))
    .map((t) => t.id)
    .filter((id) => typeof id === "string")
  const summary = {
    legacyCount: legacy.tasks.length,
    recordCount: records.length,
    updated,
    added,
    preserved,
    total: merged.tasks.length
  }
  return { merged, summary }
}

/**
 * 写回旧 tasks.json：写前重新读现有文件并验证形状（拒绝坏/缺失文件），备份 tasks.json.bak-<ts>，
 * tmp/rename 原子写，写后回读验证 id 列表与条数。
 */
export function writeLegacyExport(legacyPath, merged, opts = {}) {
  const current = readLegacyJson(legacyPath)
  if (!isPlainObject(merged) || !Array.isArray(merged.tasks)) {
    throw new BoardStoreError("bad-merged", "shape: expected { tasks: [] }")
  }
  for (const t of merged.tasks) {
    if (!isPlainObject(t) || typeof t.id !== "string") throw new BoardStoreError("bad-merged", "task without string id")
  }
  // 只允许全量写：merged 必须覆盖当前文件里的全部旧任务 id（不允许删旧任务）。
  const currentIds = new Set(current.tasks.filter(isPlainObject).map((t) => t.id))
  const mergedIds = new Set(merged.tasks.map((t) => t.id))
  for (const id of currentIds) {
    if (!mergedIds.has(id)) throw new BoardStoreError("refuse-shrink", `task ${id} would be removed`)
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)
  let backupPath = legacyPath + ".bak-" + stamp
  if (fs.existsSync(backupPath)) backupPath += "-" + Date.now()
  try {
    fs.copyFileSync(legacyPath, backupPath)
  } catch (e) {
    throw new BoardStoreError("backup-failed", String((e && e.message) || e))
  }

  const tmp = legacyPath + ".tmp-" + process.pid + "-" + Date.now()
  try {
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2) + "\n", "utf8")
    fs.renameSync(tmp, legacyPath)
  } catch (e) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    throw new BoardStoreError("write-failed", String((e && e.message) || e))
  }

  let back
  try {
    back = JSON.parse(fs.readFileSync(legacyPath, "utf8").replace(/^\uFEFF/, ""))
  } catch (e) {
    throw new BoardStoreError("verify-failed", "read-back failed: " + String((e && e.message) || e))
  }
  const backIds = Array.isArray(back.tasks) ? back.tasks.map((t) => (isPlainObject(t) ? t.id : null)) : []
  const wantIds = merged.tasks.map((t) => t.id)
  if (JSON.stringify(backIds) !== JSON.stringify(wantIds)) {
    throw new BoardStoreError("verify-failed", "read-back task ids/count mismatch")
  }
  return { written: true, path: legacyPath, backup: backupPath, count: back.tasks.length }
}

/**
 * 只读视图：records（board/tasks）+ legacy（旧 tasks.json 的 id/title/status/goal 摘要）+ errors。
 * 不读 HEAD/buckets，不写任何文件。
 */
export function makeBoardView({ tasksDir, legacyPath }) {
  const { records, errors } = listRecords(tasksDir)
  const legacy = []
  const legacyErrors = []
  if (legacyPath) {
    try {
      const raw = fs.readFileSync(legacyPath, "utf8")
      let data = null
      let parseOk = false
      try {
        data = JSON.parse(raw.replace(/^\uFEFF/, ""))
        parseOk = true
      } catch (e) {
        legacyErrors.push({ file: path.basename(legacyPath), error: "parse-failed: " + String((e && e.message) || e).slice(0, 160) })
      }
      if (parseOk) {
        if (!isPlainObject(data) || !Array.isArray(data.tasks)) {
          legacyErrors.push({ file: path.basename(legacyPath), error: "shape: expected { tasks: [] }" })
        } else {
          for (const t of data.tasks) {
            if (!isPlainObject(t) || typeof t.id !== "string") continue
            legacy.push({
              id: t.id,
              title: typeof t.title === "string" ? t.title : "",
              status: typeof t.status === "string" ? t.status : "",
              goal: typeof t.goal === "string" ? t.goal : ""
            })
          }
        }
      }
    } catch (e) {
      if (!e || e.code !== "ENOENT") {
        legacyErrors.push({ file: path.basename(legacyPath), error: "read-failed: " + String((e && e.message) || e).slice(0, 160) })
      }
    }
  }
  return {
    version: RECORD_VERSION,
    generatedAt: Date.now(),
    records,
    legacy,
    errors: errors.concat(legacyErrors)
  }
}

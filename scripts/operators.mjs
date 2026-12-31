/**
 * 看板管家（operator）白名单：~/.task-hub/operators.json。
 *
 * 文件形状：{ "version": 1, "operators": [{ "sessionId": "ses_...", "label": "看板管家", "addedAt": 179... }] }
 * `operator-add/remove` 仅用户手动通过 CLI 维护（agent 不得自行登记）；面板看板管家入口自愈新建走 `/operator-bootstrap`（用户点击触发，只清已确认失效条目再登记新会话）；坏文件一律不放行。
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// 修复(2026-12-31)：白名单文件跟随 TASKHUB_HOME（DSH 侧隔离目录），未设置时仍是 ~/.task-hub/operators.json。
const HOME = process.env.USERPROFILE || os.homedir()
const TASKHUB_HOME = process.env.TASKHUB_HOME || path.join(HOME, ".task-hub")
export const OPERATORS_FILE = path.join(TASKHUB_HOME, "operators.json")
export const OPERATORS_MAX = 20
export const OPERATOR_SESSION_ID_RE = /^ses_[A-Za-z0-9]+$/
const DEFAULT_LABEL = "看板管家"

function emptyResult(over = {}) {
  return { ok: true, operators: [], error: "", ...over }
}

function validateEntries(list) {
  if (!Array.isArray(list)) return { ok: false, error: "bad-shape: operators must be an array", operators: [] }
  if (list.length > OPERATORS_MAX) return { ok: false, error: "bad-shape: too many operators", operators: [] }
  const seen = new Set()
  const operators = []
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "bad-shape: operator entry must be an object", operators: [] }
    }
    if (typeof item.sessionId !== "string" || !OPERATOR_SESSION_ID_RE.test(item.sessionId)) {
      return { ok: false, error: "bad-shape: invalid sessionId", operators: [] }
    }
    if (seen.has(item.sessionId)) {
      return { ok: false, error: "bad-shape: duplicate sessionId", operators: [] }
    }
    if (typeof item.label !== "string" || !item.label.trim() || item.label.length > 80) {
      return { ok: false, error: "bad-shape: invalid label", operators: [] }
    }
    if (!Number.isFinite(item.addedAt) || item.addedAt <= 0) {
      return { ok: false, error: "bad-shape: invalid addedAt", operators: [] }
    }
    seen.add(item.sessionId)
    operators.push({ sessionId: item.sessionId, label: item.label, addedAt: item.addedAt })
  }
  return { ok: true, error: "", operators }
}

/** 只读白名单；文件缺失视为空；坏 JSON / 错形状返回 { ok:false, error, operators:[] }，不抛错、不放行。 */
export function readOperators() {
  let raw = ""
  try {
    raw = fs.readFileSync(OPERATORS_FILE, "utf8")
  } catch (error) {
    if (error && error.code === "ENOENT") return emptyResult()
    return { ok: false, error: "read-failed: " + String((error && error.message) || error).slice(0, 160), operators: [] }
  }
  let data = null
  try {
    data = JSON.parse(String(raw).replace(/^\uFEFF/, ""))
  } catch (error) {
    return { ok: false, error: "bad-json: " + String((error && error.message) || error).slice(0, 160), operators: [] }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "bad-shape: root must be an object", operators: [] }
  }
  if (data.version !== 1) {
    return { ok: false, error: "bad-shape: version must be 1", operators: [] }
  }
  return validateEntries(data.operators)
}

/** 坏文件/非法 sessionId 一律 false。 */
export function isOperator(sessionId) {
  if (typeof sessionId !== "string" || !OPERATOR_SESSION_ID_RE.test(sessionId)) return false
  const res = readOperators()
  if (!res.ok) return false
  return res.operators.some((item) => item.sessionId === sessionId)
}

export function listOperators() {
  return readOperators()
}

function writeOperators(operators) {
  const file = OPERATORS_FILE
  const dir = path.dirname(file)
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const payload = JSON.stringify({ version: 1, operators }, null, 2) + "\n"
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, payload, "utf8")
    fs.renameSync(tmp, file)
    return { ok: true, error: "" }
  } catch (error) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch {}
    return { ok: false, error: "write-failed: " + String((error && error.message) || error).slice(0, 160) }
  }
}

/**
 * 添加/更新看板管家：重复 add 只更新 label 并保留 addedAt；sessionId 必须合法；label 默认「看板管家」1..80；上限 20。
 * 返回 { ok, added?, operator?, operators?, error?, detail? }。
 */
export function addOperator(sessionId, label) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : ""
  if (!sid || !OPERATOR_SESSION_ID_RE.test(sid)) {
    return { ok: false, error: "bad-session", detail: String(sessionId === undefined ? "" : sessionId).slice(0, 80), operators: [] }
  }
  let name = label === undefined || label === null ? "" : String(label).trim()
  if (!name) name = DEFAULT_LABEL
  if (name.length > 80) {
    return { ok: false, error: "bad-label", detail: "label must be 1..80 characters", operators: [] }
  }
  const current = readOperators()
  if (!current.ok) {
    return { ok: false, error: "operators-unreadable", detail: current.error, operators: [] }
  }
  const operators = current.operators.map((item) => ({ ...item }))
  const index = operators.findIndex((item) => item.sessionId === sid)
  let added = false
  let operator = null
  if (index >= 0) {
    operators[index] = { ...operators[index], label: name }
    operator = operators[index]
  } else {
    if (operators.length >= OPERATORS_MAX) {
      return { ok: false, error: "too-many-operators", detail: `at most ${OPERATORS_MAX} operators`, operators }
    }
    operator = { sessionId: sid, label: name, addedAt: Date.now() }
    operators.push(operator)
    added = true
  }
  const written = writeOperators(operators)
  if (!written.ok) return { ok: false, error: "write-failed", detail: written.error, operators: current.operators }
  return { ok: true, added, operator, operators }
}

/**
 * 清 stale + 登记看板管家一次原子写：只删 staleIds 内且当前存在的条目（并发 operator-add 的其它条目保留），
 * 清完再判上限 20；同 sid 只更新 label 并保留 addedAt；坏文件不覆盖。
 * 返回 { ok, added?, operator?, operators?, dropped, error?, detail? }。
 */
export function pruneAndAddOperator(sessionId, staleIds, label) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : ""
  if (!sid || !OPERATOR_SESSION_ID_RE.test(sid)) {
    return { ok: false, error: "bad-session", detail: String(sessionId === undefined ? "" : sessionId).slice(0, 80), operators: [], dropped: [] }
  }
  let name = label === undefined || label === null ? "" : String(label).trim()
  if (!name) name = DEFAULT_LABEL
  if (name.length > 80) {
    return { ok: false, error: "bad-label", detail: "label must be 1..80 characters", operators: [], dropped: [] }
  }
  const current = readOperators()
  if (!current.ok) {
    return { ok: false, error: "operators-unreadable", detail: current.error, operators: [], dropped: [] }
  }
  const stale = staleIds instanceof Set ? staleIds : new Set(Array.isArray(staleIds) ? staleIds : [])
  const dropped = []
  const operators = []
  for (const item of current.operators) {
    if (stale.has(item.sessionId)) {
      dropped.push(item.sessionId)
      continue
    }
    operators.push({ ...item })
  }
  const index = operators.findIndex((item) => item.sessionId === sid)
  let added = false
  let operator = null
  if (index >= 0) {
    operators[index] = { ...operators[index], label: name }
    operator = operators[index]
  } else {
    if (operators.length >= OPERATORS_MAX) {
      return { ok: false, error: "too-many-operators", detail: `at most ${OPERATORS_MAX} operators`, operators, dropped }
    }
    operator = { sessionId: sid, label: name, addedAt: Date.now() }
    operators.push(operator)
    added = true
  }
  const written = writeOperators(operators)
  if (!written.ok) return { ok: false, error: "write-failed", detail: written.error, operators: current.operators, dropped }
  return { ok: true, added, operator, operators, dropped }
}

/** 移除看板管家；不存在返回 removed:false（CLI 映射 operator-not-found）。 */
export function removeOperator(sessionId) {
  const sid = typeof sessionId === "string" ? sessionId.trim() : ""
  if (!sid || !OPERATOR_SESSION_ID_RE.test(sid)) {
    return { ok: false, error: "bad-session", detail: String(sessionId === undefined ? "" : sessionId).slice(0, 80), operators: [] }
  }
  const current = readOperators()
  if (!current.ok) {
    return { ok: false, error: "operators-unreadable", detail: current.error, operators: [] }
  }
  const index = current.operators.findIndex((item) => item.sessionId === sid)
  if (index < 0) return { ok: true, removed: false, operators: current.operators }
  const operators = current.operators.filter((item) => item.sessionId !== sid)
  const written = writeOperators(operators)
  if (!written.ok) return { ok: false, error: "write-failed", detail: written.error, operators: current.operators }
  return { ok: true, removed: true, operators }
}

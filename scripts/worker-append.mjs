/**
 * 薄记录追加 worker 的共享纯函数（CLI worker-add 与 service POST /task-worker 共用）。
 *
 * 规则：新 worker 不写 role；先用占位 sessionId 校验整条记录（不产生副作用），
 * 真正建完会话后再用实际 sessionId 校验并交给 writeRecordAtomic 原子落盘。
 */
import { validateRecord, SESSION_ID_RE } from "./board-store.mjs"

export function cloneJson(value) {
  return JSON.parse(JSON.stringify(value))
}

function workersOf(record) {
  return Array.isArray(record && record.workers) ? record.workers : []
}

export function uniquePlaceholderSessionId(record) {
  const workers = workersOf(record)
  let id = "ses_pendingWorkerAdd"
  while (!SESSION_ID_RE.test(id) || id === record.leadSessionId || workers.some((w) => w && w.sessionId === id)) {
    id += "X"
  }
  return id
}

export function isDuplicateWorker(record, sessionId) {
  if (sessionId === record.leadSessionId) return true
  return workersOf(record).some((w) => w && w.sessionId === sessionId)
}

/** 占位 sessionId + 新 worker 字段 → 追加后的候选记录与 validateRecord 错误列表。 */
export function pendingWorkerCandidate(record, workerFields) {
  const placeholder = uniquePlaceholderSessionId(record)
  const candidate = {
    ...cloneJson(record),
    workers: [...workersOf(record).map(cloneJson), { sessionId: placeholder, ...cloneJson(workerFields) }]
  }
  return { placeholder, candidate, errors: validateRecord(candidate) }
}

/** 实际 sessionId + 新 worker 字段 → 待写入的候选记录（updatedAt 更新、rev 交由 writeRecordAtomic 递增）。 */
export function appendWorkerCandidate(record, worker) {
  const candidate = {
    ...cloneJson(record),
    workers: [...workersOf(record).map(cloneJson), cloneJson(worker)],
    updatedAt: Date.now(),
    rev: record.rev
  }
  return { candidate, errors: validateRecord(candidate) }
}

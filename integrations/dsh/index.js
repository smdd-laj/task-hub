/**
 * dsh-taskhub —— Host 半侧。
 *
 * 把 Task Hub 的看板薄记录（~/.task-hub/board）接进 DSH：
 * - 只读：GET  /taskhub-kanban/board       实时聚合 tasks/*.json、order.json、operators.json；
 * - 受控写：POST /taskhub-kanban/task-status 只改一条记录的 status（带 expectRev 乐观锁）；
 *           POST /taskhub-kanban/task-order  只写任务手动顺序 order.json。
 * 设计口径：
 * - 数据真源与校验/原子写全部复用 task-hub 自己的 scripts/board-store.mjs（同一份 schema、rev 乐观锁、备份、回读）；
 * - 本插件不落第二套账本、不建会话、不碰 opencode；其余写入口（新会话 / 负责人 / 成员 / 链接等）仍由 taskhub CLI 负责；
 * - 路由挂在 DSH 已鉴权的 webServer 前缀下（宿主先过会话鉴权才会进到 handler），本文件只做字段白名单与状态码映射。
 */
import { readFile, readdir, appendFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import {
  readRecord,
  listRecords,
  writeRecordAtomic,
  validateRecord,
  writeBoardOrder,
  RECORD_ID_RE,
  RECORD_STATUSES,
  BOARD_ORDER_MAX,
} from '../../scripts/board-store.mjs'

export const name = 'dsh-taskhub'

/** Cordis 注入声明：不写 inject 直接取 ctx.webServer 会抛 "cannot get property without inject"。 */
export const inject = ['webServer']

const ROUTE_SEGMENT = '/taskhub-kanban'
const BOARD_PATH = ROUTE_SEGMENT + '/board'
const TASK_STATUS_PATH = ROUTE_SEGMENT + '/task-status'
const TASK_ORDER_PATH = ROUTE_SEGMENT + '/task-order'
const BODY_MAX = 16 * 1024
const STATUS_SET = new Set(RECORD_STATUSES)
const TASK_STATUS_FIELDS = new Set(['taskId', 'status', 'expectRev'])
const TASK_ORDER_FIELDS = new Set(['ids'])

/** Task Hub 数据根：与 task-hub 脚本保持一致，固定为 ~/.task-hub（可用 TASKHUB_HOME 覆盖，便于测试）。 */
function taskHubHome() {
  return process.env.TASKHUB_HOME || path.join(homedir(), '.task-hub')
}

/** 每次请求时现算目录，确保 TASKHUB_HOME 在运行期变更也能被测试/调用方感知。 */
function boardPaths() {
  const home = taskHubHome()
  const boardDir = path.join(home, 'board')
  return {
    home,
    boardDir,
    tasksDir: path.join(boardDir, 'tasks'),
    backupDir: path.join(boardDir, 'backup'),
    orderFile: path.join(boardDir, 'order.json'),
  }
}

async function readJsonFile(file) {
  const text = await readFile(file, 'utf8')
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

function asString(value) {
  return typeof value === 'string' ? value : ''
}

function asStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}

/** 只挑出看板需要的字段并做形状兜底，避免把坏记录或未知字段直接透传到浏览器。 */
function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) {
    throw new Error('missing task id')
  }
  const workers = Array.isArray(raw.workers)
    ? raw.workers
        .filter((w) => w && typeof w === 'object' && typeof w.sessionId === 'string')
        .map((w) => ({
          sessionId: w.sessionId,
          label: asString(w.label),
          project: asString(w.project),
          directory: asString(w.directory),
        }))
    : []
  const links = Array.isArray(raw.links)
    ? raw.links
        .filter((l) => l && typeof l === 'object' && typeof l.label === 'string' && typeof l.href === 'string')
        .map((l) => ({ label: l.label, href: l.href }))
    : []
  return {
    version: typeof raw.version === 'number' ? raw.version : 1,
    id: raw.id,
    title: asString(raw.title) || raw.id,
    goal: asString(raw.goal),
    acceptance: asString(raw.acceptance),
    constraints: asStringArray(raw.constraints),
    status: STATUS_SET.has(raw.status) ? raw.status : 'active',
    statusLine: asString(raw.statusLine),
    leadSessionId: asString(raw.leadSessionId),
    workers,
    links,
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    rev: typeof raw.rev === 'number' ? raw.rev : null,
  }
}

/** 读取整个看板快照；单条坏记录只记入 errors，不影响其它任务展示。 */
async function collectBoard() {
  const { home, boardDir, tasksDir } = boardPaths()
  const errors = []

  let fileNames = []
  try {
    fileNames = (await readdir(tasksDir)).filter((file) => file.endsWith('.json')).sort()
  } catch (error) {
    errors.push(`读取任务目录失败：${error?.code || error?.message || String(error)}`)
  }

  const tasks = []
  for (const fileName of fileNames) {
    try {
      tasks.push(normalizeTask(await readJsonFile(path.join(tasksDir, fileName))))
    } catch (error) {
      errors.push(`${fileName}：${error?.message || String(error)}`)
    }
  }

  let order = []
  try {
    const rawOrder = await readJsonFile(path.join(boardDir, 'order.json'))
    order = asStringArray(rawOrder?.ids)
  } catch (error) {
    if (error?.code !== 'ENOENT') errors.push(`order.json：${error?.message || String(error)}`)
  }

  let operators = []
  try {
    const rawOperators = await readJsonFile(path.join(home, 'operators.json'))
    operators = Array.isArray(rawOperators?.operators)
      ? rawOperators.operators
          .filter((o) => o && typeof o === 'object' && typeof o.sessionId === 'string')
          .map((o) => ({ sessionId: o.sessionId, label: asString(o.label) || '看板管家' }))
      : []
  } catch (error) {
    if (error?.code !== 'ENOENT') errors.push(`operators.json：${error?.message || String(error)}`)
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    home,
    tasks,
    order,
    operators,
    errors,
  }
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendError(res, statusCode, code, detail = '', extra = {}) {
  sendJson(res, statusCode, {
    ok: false,
    error: String(code || 'error'),
    detail: String(detail || '').slice(0, 600),
    ...extra,
  })
}

/** 写操作留痕：只追加到 ~/.task-hub/dsh-writes.log，失败不影响主流程，不记录请求正文以外的敏感内容。 */
async function audit(home, line) {
  try {
    await appendFile(path.join(home, 'dsh-writes.log'), `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    /* 审计落盘失败不阻断已经成功的写 */
  }
}

function readJsonBody(req, limit = BODY_MAX) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let done = false
    const settle = (fn, value) => {
      if (done) return
      done = true
      fn(value)
    }
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        const error = new Error('body too large')
        error.code = 'body-too-large'
        settle(reject, error)
        try {
          req.resume()
        } catch {
          /* 已断开 */
        }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => settle(resolve, Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => settle(reject, error))
    req.on('aborted', () => {
      const error = new Error('request aborted')
      error.code = 'aborted'
      settle(reject, error)
    })
    req.on('close', () => {
      if (!req.complete) {
        const error = new Error('request closed before completion')
        error.code = 'aborted'
        settle(reject, error)
      }
    })
  })
}

/**
 * 读取并校验 JSON 对象请求体；失败时已写回响应并返回 null。
 * 只接受 application/json，挡住浏览器跨站的简单表单/文本 POST（DSH 宿主鉴权之外的纵深防御）。
 */
async function readJsonObject(req, res) {
  const contentType = String(req.headers?.['content-type'] || '').toLowerCase()
  if (!contentType.startsWith('application/json')) {
    try {
      req.resume()
    } catch {
      /* 忽略 */
    }
    sendError(res, 415, 'unsupported-media-type', 'content-type must be application/json')
    return null
  }
  let raw = ''
  try {
    raw = await readJsonBody(req)
  } catch (error) {
    if (error?.code === 'body-too-large') {
      sendError(res, 413, 'body-too-large', `body exceeds ${BODY_MAX} bytes`)
      return null
    }
    sendError(res, 400, 'bad-body', String(error?.message || error))
    return null
  }
  let body = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    sendError(res, 400, 'bad-json', 'request body must be valid JSON')
    return null
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendError(res, 400, 'bad-body', 'request body must be a JSON object')
    return null
  }
  return body
}

/* ---------------- GET /board ---------------- */

async function handleBoard(req, res) {
  try {
    sendJson(res, 200, await collectBoard())
  } catch (error) {
    sendJson(res, 500, { error: 'board-read-failed', detail: error?.message || String(error) })
  }
}

/* ---------------- POST /task-status（只改 status，带 expectRev 乐观锁） ---------------- */

async function handleTaskStatus(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  for (const key of Object.keys(body)) {
    if (!TASK_STATUS_FIELDS.has(key)) {
      sendError(res, 400, 'unknown-field', key)
      return
    }
  }

  const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
  if (!taskId || !RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, 'bad-task', String(body.taskId === undefined ? '' : body.taskId).slice(0, 120))
    return
  }
  const status = typeof body.status === 'string' ? body.status.trim() : ''
  if (!STATUS_SET.has(status)) {
    sendError(res, 400, 'bad-status', `${String(body.status === undefined ? '' : body.status).slice(0, 40)}；只允许 ${RECORD_STATUSES.join('/')}`)
    return
  }
  if (body.expectRev === undefined || body.expectRev === null) {
    sendError(res, 400, 'missing-fields', 'expectRev is required')
    return
  }
  if (!Number.isInteger(body.expectRev)) {
    sendError(res, 400, 'bad-arg', 'expectRev must be an integer')
    return
  }

  const paths = boardPaths()
  const recordRes = readRecord(paths.tasksDir, taskId)
  if (recordRes.error === 'not-found') {
    sendError(res, 404, 'record-not-found', taskId)
    return
  }
  if (recordRes.error === 'bad-id') {
    sendError(res, 400, 'bad-task', taskId)
    return
  }
  if (recordRes.error) {
    sendError(res, 500, 'record-unreadable', recordRes.error)
    return
  }
  const existing = recordRes.record
  if (body.expectRev !== existing.rev) {
    sendError(res, 409, 'rev-conflict', `expected ${body.expectRev}, found ${existing.rev}`, { currentRev: existing.rev })
    return
  }

  // 只改 status：候选记录由现有记录派生，其余字段原样保留，再由 board-store 统一校验/递增 rev/备份/回读。
  const candidate = { ...existing, status }
  const errors = validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, 'invalid-record', errors.map((e) => `${e.field}: ${e.message}`).join('; '))
    return
  }

  let written = null
  try {
    written = writeRecordAtomic(paths.tasksDir, paths.backupDir, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error?.code ? String(error.code) : 'write-failed'
    const detail = error?.detail || error?.message || String(error)
    let extra = {}
    if (code === 'rev-conflict') {
      const latest = readRecord(paths.tasksDir, taskId)
      if (latest.record) extra = { currentRev: latest.record.rev }
    }
    sendError(res, code === 'rev-conflict' ? 409 : code === 'not-found' ? 404 : code === 'invalid-record' ? 400 : 500, code, detail, extra)
    return
  }

  await audit(paths.home, `task-status ok task=${taskId} status=${status} rev=${written.record.rev}`)
  sendJson(res, 200, {
    ok: true,
    status: written.record.status,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt },
  })
}

/* ---------------- POST /task-order（只写 board/order.json） ---------------- */

async function handleTaskOrder(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  for (const key of Object.keys(body)) {
    if (!TASK_ORDER_FIELDS.has(key)) {
      sendError(res, 400, 'unknown-field', key)
      return
    }
  }

  const ids = body.ids
  if (!Array.isArray(ids) || ids.length > BOARD_ORDER_MAX) {
    sendError(res, 400, 'invalid-order', `ids must be an array of at most ${BOARD_ORDER_MAX} task ids`)
    return
  }
  const seen = new Set()
  for (const id of ids) {
    if (typeof id !== 'string' || !RECORD_ID_RE.test(id) || seen.has(id)) {
      sendError(res, 400, 'invalid-order', 'ids must be unique task-<id> strings')
      return
    }
    seen.add(id)
  }

  const paths = boardPaths()
  const records = listRecords(paths.tasksDir).records
  // 规范化与 task-hub 服务一致：不存在的 id 忽略；现有记录中未列出的按 id 升序追加到末尾。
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
    writeBoardOrder(paths.orderFile, finalOrder)
  } catch (error) {
    const code = error?.code ? String(error.code) : 'write-failed'
    const detail = error?.detail || error?.message || String(error)
    sendError(res, 500, code, detail)
    return
  }

  await audit(paths.home, `task-order ok count=${finalOrder.length}`)
  sendJson(res, 200, { ok: true, order: finalOrder })
}

/* ---------------- 路由分发 ---------------- */

const ROUTES = {
  [BOARD_PATH]: { GET: handleBoard },
  [TASK_STATUS_PATH]: { POST: handleTaskStatus },
  [TASK_ORDER_PATH]: { POST: handleTaskOrder },
}

async function handleRequest(req, res) {
  let pathname = '/'
  try {
    pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  } catch {
    sendJson(res, 400, { error: 'bad-request' })
    return
  }
  const route = Object.prototype.hasOwnProperty.call(ROUTES, pathname) ? ROUTES[pathname] : null
  if (!route) {
    sendJson(res, 404, { error: 'not-found' })
    return
  }
  const method = String(req.method || 'GET').toUpperCase()
  const handler = Object.prototype.hasOwnProperty.call(route, method) ? route[method] : null
  if (!handler) {
    res.setHeader('allow', Object.keys(route).join(', '))
    sendJson(res, 405, { error: 'method-not-allowed', allow: Object.keys(route) })
    return
  }
  try {
    await handler(req, res)
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'request-failed', detail: error?.message || String(error) })
    }
  }
}

export function apply(ctx) {
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_SEGMENT,
      handler: handleRequest,
    }),
  )
}

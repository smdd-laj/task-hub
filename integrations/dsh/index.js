/**
 * dsh-taskhub —— Host 半侧。
 *
 * 把 Task Hub 的看板薄记录接进 DSH，数据与 opencode 完全隔离：
 * - 只读：GET  /taskhub-kanban/board       实时聚合 <dataDir>/board/tasks/*.json、order.json、operators.json；
 * - 受控写（全部带 expectRev 乐观锁、字段白名单、经 board-store 校验后原子写 + 备份）：
 *   POST /taskhub-kanban/task-status         只改 status；
 *   POST /taskhub-kanban/task-order          只写任务手动顺序 order.json；
 *   POST /taskhub-kanban/task-lead           成员升为负责人（同时从 workers 移除）；
 *   POST /taskhub-kanban/task-worker-update  只改一个成员的 label/project/directory；
 *   POST /taskhub-kanban/task-worker-remove  只从 workers[] 摘掉登记，不删会话；
 *   POST /taskhub-kanban/task-workers-order  只重排 workers 顺序；
 *   POST /taskhub-kanban/task-links          整体替换 links（≤20 条）；
 *   POST /taskhub-kanban/task-worker         把一个已有 DSH 会话登记为成员（不新建会话）。
 * - GET/POST /taskhub-kanban/config          读写 DSH 专属配置 ~/.dsh/taskhub-kanban.json（字段白名单 + 原子替换）。
 * 修复(2026-12-31)：DSH 与 opencode 不共享看板数据（两者没有任务接力）。配置独立落在 ~/.dsh/taskhub-kanban.json，
 * 其中 dataDir 默认 ~/.dsh/taskhub-kanban（可用 TASKHUB_DSH_HOME 覆盖配置目录，便于测试）；不再读写 ~/.task-hub。
 * 修复(2026-12-31)：board-store.mjs 改为按文件 mtime 动态 import——插件进程长驻，静态 import 会缓存旧校验规则，
 * 热重载后仍报「leadSessionId: must match ^ses_...」；另补齐 opencode 面板对应的成员/链接/负责人写入口。
 * 设计口径：
 * - 数据真源与校验/原子写全部复用 task-hub 自己的 scripts/board-store.mjs（同一份 schema、rev 乐观锁、备份、回读）；
 * - 本插件不落第二套账本、不建会话、不碰 opencode；写入口与 opencode 面板语义对齐，只是去掉了 operator/session 审计字段；
 * - 路由挂在 DSH 已鉴权的 webServer 前缀下（宿主先过会话鉴权才会进到 handler），本文件只做字段白名单与状态码映射。
 */
import { readFile, readdir, appendFile, writeFile, rename, mkdir, unlink, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-taskhub'

/** Cordis 注入声明：不写 inject 直接取 ctx.webServer 会抛 "cannot get property without inject"。 */
export const inject = ['webServer']

/**
 * 修复(2026-12-31)：插件进程是长驻 ESM，静态 import 会缓存 board-store.mjs 的旧版本（改完校验规则热重载后仍报旧错误）。
 * 这里按文件 mtime 动态加载：board-store.mjs 一变就换新的 query 串重新 import，未变则复用。
 */
const BOARD_STORE_URL = new URL('../../scripts/board-store.mjs', import.meta.url)
let boardStore = null
let boardStoreMtime = 0
async function loadBoardStore() {
  try {
    const info = await stat(fileURLToPath(BOARD_STORE_URL))
    if (!boardStore || info.mtimeMs !== boardStoreMtime) {
      boardStore = await import(`${BOARD_STORE_URL.href}?v=${encodeURIComponent(String(info.mtimeMs))}`)
      boardStoreMtime = info.mtimeMs
    }
  } catch (error) {
    if (!boardStore) throw error
  }
  return boardStore
}
let store = await loadBoardStore()

const ROUTE_SEGMENT = '/taskhub-kanban'
const BOARD_PATH = ROUTE_SEGMENT + '/board'
const TASK_STATUS_PATH = ROUTE_SEGMENT + '/task-status'
const TASK_ORDER_PATH = ROUTE_SEGMENT + '/task-order'
const TASK_LEAD_PATH = ROUTE_SEGMENT + '/task-lead'
const TASK_WORKER_UPDATE_PATH = ROUTE_SEGMENT + '/task-worker-update'
const TASK_WORKER_REMOVE_PATH = ROUTE_SEGMENT + '/task-worker-remove'
const TASK_WORKERS_ORDER_PATH = ROUTE_SEGMENT + '/task-workers-order'
const TASK_LINKS_PATH = ROUTE_SEGMENT + '/task-links'
const TASK_WORKER_PATH = ROUTE_SEGMENT + '/task-worker'
const BODY_MAX = 16 * 1024
const LINKS_BODY_MAX = 64 * 1024
const TASK_STATUS_FIELDS = new Set(['taskId', 'status', 'expectRev'])
const TASK_ORDER_FIELDS = new Set(['ids'])
const TASK_LEAD_FIELDS = new Set(['taskId', 'expectRev', 'leadSessionId'])
const TASK_WORKER_UPDATE_FIELDS = new Set(['taskId', 'expectRev', 'workerId', 'patch'])
const TASK_WORKER_REMOVE_FIELDS = new Set(['taskId', 'expectRev', 'workerId'])
const TASK_WORKERS_ORDER_FIELDS = new Set(['taskId', 'expectRev', 'workerIds'])
const TASK_LINKS_FIELDS = new Set(['taskId', 'expectRev', 'links'])
const TASK_WORKER_ADD_FIELDS = new Set(['taskId', 'expectRev', 'sessionId', 'label', 'project', 'directory'])
const WORKER_PATCH_KEYS = ['label', 'project', 'directory']
const WORKER_ABS_PATH_RE = /^([A-Za-z]:[\\/]|\/)/
const DSH_SESSION_ID_RE = /^session-[A-Za-z0-9-]+$/
const CONFIG_PATH = ROUTE_SEGMENT + '/config'
const CONFIG_FILE_NAME = 'taskhub-kanban.json'
const CONFIG_FIELDS = new Set(['dataDir', 'showDone', 'showDropped', 'collapseFinished', 'showMeta', 'layout', 'pollMs'])
const CONFIG_LAYOUTS = new Set(['auto', 'lanes', 'columns'])
const POLL_MIN = 5000
const POLL_MAX = 120000
/** DSH 配置根：~/.dsh（可用 TASKHUB_DSH_HOME 覆盖，便于测试）；配置文件与默认数据目录都在它下面。 */
function dshHome() {
  return process.env.TASKHUB_DSH_HOME || path.join(homedir(), '.dsh')
}

function configFilePath() {
  return path.join(dshHome(), CONFIG_FILE_NAME)
}

function defaultDataDir() {
  return path.join(dshHome(), 'taskhub-kanban')
}

/** 展开 ~ / ~/xxx；其它路径原样返回。 */
function expandHome(value) {
  const text = String(value || '').trim()
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return path.join(homedir(), text.slice(2))
  return text
}

/** 插件专属配置的默认值（dataDir 动态取当前 DSH 配置根）；前端 CONFIG_DEFAULTS 与此保持一致（测试会核对）。 */
function defaultConfig() {
  return {
    dataDir: defaultDataDir(),
    showDone: true,
    showDropped: true,
    collapseFinished: false,
    showMeta: true,
    layout: 'auto',
    pollMs: 15000,
  }
}

/** 每次请求时现读配置并算目录，确保配置/环境变量在运行期变更也能被测试/调用方感知。 */
async function boardPaths() {
  const stored = await readStoredConfig()
  const home = stored.config.dataDir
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
          role: asString(w.role),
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
    status: store.RECORD_STATUSES.includes(raw.status) ? raw.status : 'active',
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
  const { home, boardDir, tasksDir } = await boardPaths()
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
    configFile: configFilePath(),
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
async function readJsonObject(req, res, limit = BODY_MAX) {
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
    raw = await readJsonBody(req, limit)
  } catch (error) {
    if (error?.code === 'body-too-large') {
      sendError(res, 413, 'body-too-large', `body exceeds ${limit} bytes`)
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
  if (!taskId || !store.RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, 'bad-task', String(body.taskId === undefined ? '' : body.taskId).slice(0, 120))
    return
  }
  const status = typeof body.status === 'string' ? body.status.trim() : ''
  if (!store.RECORD_STATUSES.includes(status)) {
    sendError(res, 400, 'bad-status', `${String(body.status === undefined ? '' : body.status).slice(0, 40)}；只允许 ${store.RECORD_STATUSES.join('/')}`)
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

  const paths = await boardPaths()
  const recordRes = store.readRecord(paths.tasksDir, taskId)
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
  const errors = store.validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, 'invalid-record', errors.map((e) => `${e.field}: ${e.message}`).join('; '))
    return
  }

  let written = null
  try {
    written = store.writeRecordAtomic(paths.tasksDir, paths.backupDir, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error?.code ? String(error.code) : 'write-failed'
    const detail = error?.detail || error?.message || String(error)
    let extra = {}
    if (code === 'rev-conflict') {
      const latest = store.readRecord(paths.tasksDir, taskId)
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
  if (!Array.isArray(ids) || ids.length > store.BOARD_ORDER_MAX) {
    sendError(res, 400, 'invalid-order', `ids must be an array of at most ${store.BOARD_ORDER_MAX} task ids`)
    return
  }
  const seen = new Set()
  for (const id of ids) {
    if (typeof id !== 'string' || !store.RECORD_ID_RE.test(id) || seen.has(id)) {
      sendError(res, 400, 'invalid-order', 'ids must be unique task-<id> strings')
      return
    }
    seen.add(id)
  }

  const paths = await boardPaths()
  const records = store.listRecords(paths.tasksDir).records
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
    store.writeBoardOrder(paths.orderFile, finalOrder)
  } catch (error) {
    const code = error?.code ? String(error.code) : 'write-failed'
    const detail = error?.detail || error?.message || String(error)
    sendError(res, 500, code, detail)
    return
  }

  await audit(paths.home, `task-order ok count=${finalOrder.length}`)
  sendJson(res, 200, { ok: true, order: finalOrder })
}

/* ---------------- GET/POST /config（DSH 专属配置，落 ~/.dsh/taskhub-kanban.json） ---------------- */

/** 单字段校验：布尔/枚举/整数区间，任何非法值都明确拒绝而不是静默接受。 */
function validateConfigField(key, value) {
  if (key === 'dataDir') {
    if (typeof value !== 'string') return { ok: false, detail: 'must be a string' }
    const trimmed = value.trim()
    if (!trimmed || trimmed.length > 500 || trimmed.includes('\0')) return { ok: false, detail: 'must be a non-empty path' }
    if (!(path.isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\'))) {
      return { ok: false, detail: 'must be an absolute path or start with ~/' }
    }
    return { ok: true, value: trimmed }
  }
  if (key === 'showDone' || key === 'showDropped' || key === 'collapseFinished' || key === 'showMeta') {
    return typeof value === 'boolean' ? { ok: true, value } : { ok: false, detail: 'must be a boolean' }
  }
  if (key === 'layout') {
    return typeof value === 'string' && CONFIG_LAYOUTS.has(value)
      ? { ok: true, value }
      : { ok: false, detail: `must be one of ${[...CONFIG_LAYOUTS].join('/')}` }
  }
  if (key === 'pollMs') {
    return Number.isInteger(value) && value >= POLL_MIN && value <= POLL_MAX
      ? { ok: true, value }
      : { ok: false, detail: `must be an integer between ${POLL_MIN} and ${POLL_MAX}` }
  }
  return { ok: false, detail: 'unknown field' }
}

/** 读取磁盘配置并逐字段校验；非法或缺失的字段回退默认值，返回 { config, errors }。 */
async function readStoredConfig() {
  const errors = []
  let raw = null
  try {
    raw = await readJsonFile(configFilePath())
  } catch (error) {
    if (error?.code !== 'ENOENT') errors.push(`读取配置失败：${error?.message || String(error)}`)
  }
  const config = defaultConfig()
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of CONFIG_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(raw, key)) continue
      const check = validateConfigField(key, raw[key])
      if (check.ok) config[key] = check.value
      else errors.push(`配置项 ${key} 非法（${check.detail}），已使用默认值`)
    }
  } else if (raw !== null) {
    errors.push('配置文件不是 JSON 对象，已使用默认值')
  }
  config.dataDir = expandHome(config.dataDir)
  return { config, errors }
}

/** 首次安装时把默认配置写成真实文件，方便用户直接看到并编辑 ~/.dsh/taskhub-kanban.json；已存在不覆盖。 */
async function ensureConfigFile() {
  try {
    await mkdir(dshHome(), { recursive: true })
    await writeFile(configFilePath(), `${JSON.stringify(defaultConfig(), null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
  } catch {
    /* 已存在或不可写都不影响读取（readStoredConfig 会回退默认值并在 /config 里报错） */
  }
}

async function handleConfigGet(req, res) {
  try {
    const stored = await readStoredConfig()
    sendJson(res, 200, {
      ok: true,
      config: stored.config,
      defaults: defaultConfig(),
      file: configFilePath(),
      dataDir: stored.config.dataDir,
      errors: stored.errors,
    })
  } catch (error) {
    sendJson(res, 500, { ok: false, error: 'config-read-failed', detail: error?.message || String(error) })
  }
}

async function handleConfigPost(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  const patch = {}
  for (const key of Object.keys(body)) {
    if (!CONFIG_FIELDS.has(key)) {
      sendError(res, 400, 'unknown-field', key)
      return
    }
    const check = validateConfigField(key, body[key])
    if (!check.ok) {
      sendError(res, 400, 'invalid-config', `${key}: ${check.detail}`)
      return
    }
    patch[key] = check.value
  }
  if (Object.keys(patch).length === 0) {
    sendError(res, 400, 'empty-config', 'at least one config field is required')
    return
  }
  // 与磁盘现有配置合并后整体写入：允许前端只提交改动字段，也不丢其它字段。
  const stored = await readStoredConfig()
  const next = { ...stored.config, ...patch }
  next.dataDir = expandHome(next.dataDir)
  const home = dshHome()
  const target = configFilePath()
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    await mkdir(home, { recursive: true })
    await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    await rename(tmp, target)
  } catch (error) {
    try {
      await unlink(tmp)
    } catch {
      /* 临时文件可能不存在 */
    }
    sendError(res, 500, 'config-write-failed', error?.message || String(error))
    return
  }
  await audit(next.dataDir, `config ok dataDir=${next.dataDir} layout=${next.layout} pollMs=${next.pollMs} showDone=${next.showDone} showDropped=${next.showDropped} collapseFinished=${next.collapseFinished} showMeta=${next.showMeta}`)
  sendJson(res, 200, { ok: true, config: next, file: configFilePath() })
}

/* ---------------- 受控写公共步骤：字段白名单 + 记录读取 + expectRev 校验 + 原子提交 ---------------- */

/** 字段白名单校验；不通过时已写回响应并返回 false。 */
function checkFields(res, body, allowed) {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      sendError(res, 400, 'unknown-field', key)
      return false
    }
  }
  return true
}

function parseTaskId(res, value) {
  const taskId = typeof value === 'string' ? value.trim() : ''
  if (!taskId || !store.RECORD_ID_RE.test(taskId)) {
    sendError(res, 400, 'bad-task', String(value === undefined ? '' : value).slice(0, 120))
    return null
  }
  return taskId
}

function parseExpectRev(res, value) {
  if (value === undefined || value === null) {
    sendError(res, 400, 'missing-fields', 'expectRev is required')
    return null
  }
  if (!Number.isInteger(value)) {
    sendError(res, 400, 'bad-arg', 'expectRev must be an integer')
    return null
  }
  return value
}

/** 读取任务记录并核对 expectRev；失败返回 null（响应已写回）。 */
async function loadWritableRecord(res, taskId, expectRev) {
  const paths = await boardPaths()
  const recordRes = store.readRecord(paths.tasksDir, taskId)
  if (recordRes.error === 'not-found') {
    sendError(res, 404, 'record-not-found', taskId)
    return null
  }
  if (recordRes.error === 'bad-id') {
    sendError(res, 400, 'bad-task', taskId)
    return null
  }
  if (recordRes.error) {
    sendError(res, 500, 'record-unreadable', recordRes.error)
    return null
  }
  const existing = recordRes.record
  if (expectRev !== existing.rev) {
    sendError(res, 409, 'rev-conflict', `expected ${expectRev}, found ${existing.rev}`, { currentRev: existing.rev })
    return null
  }
  return { paths, existing }
}

/** 统一校验候选记录、原子写、错误映射；成功返回写后的结果，失败返回 null（响应已写回）。 */
function commitCandidate(res, paths, existing, candidate, invalidCode) {
  const errors = store.validateRecord(candidate)
  if (errors.length) {
    sendError(res, 400, invalidCode || 'invalid-record', errors.map((e) => `${e.field}: ${e.message}`).join('; '))
    return null
  }
  try {
    return store.writeRecordAtomic(paths.tasksDir, paths.backupDir, candidate, { expectRev: existing.rev })
  } catch (error) {
    const code = error?.code ? String(error.code) : 'write-failed'
    const detail = error?.detail || error?.message || String(error)
    let extra = {}
    if (code === 'rev-conflict') {
      const latest = store.readRecord(paths.tasksDir, candidate.id)
      if (latest.record) extra = { currentRev: latest.record.rev }
    }
    sendError(res, code === 'rev-conflict' ? 409 : code === 'not-found' ? 404 : code === 'invalid-record' ? 400 : 500, code, detail, extra)
    return null
  }
}

/** 校验 worker 的可选/必填字符串字段（label/project/directory），返回 null 表示已写回错误。 */
function parseWorkerFields(res, source, keys) {
  const fields = {}
  for (const key of keys) {
    if (source[key] === undefined) continue
    if (typeof source[key] !== 'string') {
      sendError(res, 400, 'invalid-patch', `${key}: must be a string`)
      return null
    }
    const value = source[key].trim()
    if (key === 'label') {
      if (!value || value.length > 120) {
        sendError(res, 400, 'invalid-patch', 'label: must be 1..120 characters')
        return null
      }
    } else if (key === 'project') {
      if (value.length > 80) {
        sendError(res, 400, 'invalid-patch', 'project: must be a string of length <= 80')
        return null
      }
    } else if (key === 'directory') {
      if (value.length > 500) {
        sendError(res, 400, 'invalid-patch', 'directory: must be a string of length <= 500')
        return null
      }
      // 空串表示清空；非空必须是绝对路径（不做路径存在性检查）。
      if (value && !WORKER_ABS_PATH_RE.test(value)) {
        sendError(res, 400, 'invalid-patch', 'directory: must be an absolute path')
        return null
      }
    }
    fields[key] = value
  }
  return fields
}

/* ---------------- POST /task-lead（成员升为负责人，同时从 workers 移除） ---------------- */

async function handleTaskLead(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  if (!checkFields(res, body, TASK_LEAD_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  const leadSessionId = typeof body.leadSessionId === 'string' ? body.leadSessionId.trim() : ''
  if (!leadSessionId || !store.SESSION_ID_RE.test(leadSessionId)) {
    sendError(res, 400, 'bad-session', leadSessionId.slice(0, 80) || 'leadSessionId is required')
    return
  }
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  if (leadSessionId === existing.leadSessionId) {
    sendError(res, 409, 'already-lead', leadSessionId)
    return
  }
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const promoted = workers.some((w) => w && w.sessionId === leadSessionId)
  const candidate = {
    ...existing,
    leadSessionId,
    ...(promoted ? { workers: workers.filter((w) => w.sessionId !== leadSessionId) } : {}),
  }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-record')
  if (!written) return
  await audit(paths.home, `task-lead ok task=${taskId} lead=${leadSessionId} promoted=${promoted} rev=${written.record.rev}`)
  sendJson(res, 200, {
    ok: true,
    taskId,
    rev: written.record.rev,
    leadSessionId: written.record.leadSessionId,
    promoted,
  })
}

/* ---------------- POST /task-worker-update（只改一个成员的 label/project/directory） ---------------- */

async function handleTaskWorkerUpdate(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  if (!checkFields(res, body, TASK_WORKER_UPDATE_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  if (body.workerId === undefined || body.workerId === null) {
    sendError(res, 400, 'missing-fields', 'workerId is required')
    return
  }
  const workerId = typeof body.workerId === 'string' ? body.workerId.trim() : ''
  if (!workerId) {
    sendError(res, 400, 'bad-arg', `workerId must be a non-empty string: ${String(body.workerId).slice(0, 80)}`)
    return
  }
  const patch = body.patch
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    sendError(res, 400, 'invalid-patch', 'patch must be an object')
    return
  }
  const keys = Object.keys(patch)
  if (!keys.length) {
    sendError(res, 400, 'invalid-patch', 'patch must not be empty')
    return
  }
  for (const key of keys) {
    if (!WORKER_PATCH_KEYS.includes(key)) {
      sendError(res, 400, 'invalid-patch', `unknown patch field: ${key}`)
      return
    }
  }
  const fields = parseWorkerFields(res, patch, keys)
  if (!fields) return
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const index = workers.findIndex((w) => w && w.sessionId === workerId)
  if (index < 0) {
    sendError(res, 404, 'worker-not-found', workerId)
    return
  }
  const candidate = { ...existing, workers: workers.map((worker, i) => (i === index ? { ...worker, ...fields } : worker)) }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-record')
  if (!written) return
  const saved = (written.record.workers || [])[index] || {}
  await audit(paths.home, `task-worker-update ok task=${taskId} worker=${workerId} rev=${written.record.rev}`)
  sendJson(res, 200, {
    ok: true,
    worker: {
      sessionId: String(saved.sessionId || workerId),
      label: String(saved.label || ''),
      project: String(saved.project || ''),
      directory: String(saved.directory || ''),
    },
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt },
  })
}

/* ---------------- POST /task-worker-remove（只从 workers[] 摘掉登记，不删会话） ---------------- */

async function handleTaskWorkerRemove(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  if (!checkFields(res, body, TASK_WORKER_REMOVE_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  if (body.workerId === undefined || body.workerId === null) {
    sendError(res, 400, 'missing-fields', 'workerId is required')
    return
  }
  const workerId = typeof body.workerId === 'string' ? body.workerId.trim() : ''
  if (!workerId) {
    sendError(res, 400, 'bad-arg', 'workerId must be a non-empty string')
    return
  }
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  if (workerId === existing.leadSessionId) {
    sendError(res, 400, 'cannot-remove-lead', workerId)
    return
  }
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  if (!workers.some((w) => w && w.sessionId === workerId)) {
    sendError(res, 404, 'worker-not-found', workerId)
    return
  }
  const candidate = { ...existing, workers: workers.filter((w) => w.sessionId !== workerId) }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-record')
  if (!written) return
  await audit(paths.home, `task-worker-remove ok task=${taskId} worker=${workerId} rev=${written.record.rev}`)
  sendJson(res, 200, { ok: true, removed: workerId, record: { rev: written.record.rev, updatedAt: written.record.updatedAt } })
}

/* ---------------- POST /task-workers-order（只重排 workers 顺序，不增删） ---------------- */

async function handleTaskWorkersOrder(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  if (!checkFields(res, body, TASK_WORKERS_ORDER_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  const workerIds = body.workerIds
  if (!Array.isArray(workerIds) || workerIds.length !== workers.length) {
    sendError(res, 400, 'invalid-workers', 'workerIds must list every current worker exactly once')
    return
  }
  const byId = new Map(workers.map((w) => [w.sessionId, w]))
  const seen = new Set()
  for (const id of workerIds) {
    if (typeof id !== 'string' || !byId.has(id) || seen.has(id)) {
      sendError(res, 400, 'invalid-workers', 'workerIds must be a permutation of current worker sessionIds')
      return
    }
    seen.add(id)
  }
  const candidate = { ...existing, workers: workerIds.map((id) => byId.get(id)) }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-record')
  if (!written) return
  await audit(paths.home, `task-workers-order ok task=${taskId} rev=${written.record.rev}`)
  sendJson(res, 200, { ok: true, record: { rev: written.record.rev, updatedAt: written.record.updatedAt } })
}

/* ---------------- POST /task-links（整体替换 links，最多 20 条） ---------------- */

async function handleTaskLinks(req, res) {
  const body = await readJsonObject(req, res, LINKS_BODY_MAX)
  if (!body) return
  if (!checkFields(res, body, TASK_LINKS_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  if (!Array.isArray(body.links)) {
    sendError(res, 400, 'invalid-links', 'links: must be an array')
    return
  }
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  const candidate = { ...existing, links: body.links }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-links')
  if (!written) return
  await audit(paths.home, `task-links ok task=${taskId} rev=${written.record.rev} count=${(written.record.links || []).length}`)
  sendJson(res, 200, {
    ok: true,
    links: written.record.links,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt },
  })
}

/* ---------------- POST /task-worker（把一个已有 DSH 会话登记为成员；不新建会话） ---------------- */

async function handleTaskWorkerAdd(req, res) {
  const body = await readJsonObject(req, res)
  if (!body) return
  if (!checkFields(res, body, TASK_WORKER_ADD_FIELDS)) return
  const taskId = parseTaskId(res, body.taskId)
  if (!taskId) return
  const expectRev = parseExpectRev(res, body.expectRev)
  if (expectRev === null) return
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
  if (!sessionId || !DSH_SESSION_ID_RE.test(sessionId)) {
    sendError(res, 400, 'bad-session', sessionId.slice(0, 80) || 'sessionId is required')
    return
  }
  const fields = parseWorkerFields(res, body, ['label', 'project', 'directory'])
  if (!fields) return
  const loaded = await loadWritableRecord(res, taskId, expectRev)
  if (!loaded) return
  const { paths, existing } = loaded
  const workers = Array.isArray(existing.workers) ? existing.workers : []
  if (sessionId === existing.leadSessionId) {
    sendError(res, 400, 'bad-arg', 'sessionId must differ from leadSessionId')
    return
  }
  if (workers.some((w) => w && w.sessionId === sessionId)) {
    sendError(res, 409, 'duplicate-worker', sessionId)
    return
  }
  const worker = { sessionId, role: 'helper', ...fields }
  const candidate = { ...existing, workers: [...workers, worker] }
  const written = commitCandidate(res, paths, existing, candidate, 'invalid-record')
  if (!written) return
  const list = written.record.workers || []
  const saved = list[list.length - 1] || worker
  await audit(paths.home, `task-worker-add ok task=${taskId} session=${sessionId} rev=${written.record.rev}`)
  sendJson(res, 200, {
    ok: true,
    worker: {
      sessionId: String(saved.sessionId || sessionId),
      label: String(saved.label || ''),
      project: String(saved.project || ''),
      directory: String(saved.directory || ''),
      role: String(saved.role || ''),
    },
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt },
  })
}

/* ---------------- 路由分发 ---------------- */

const ROUTES = {
  [BOARD_PATH]: { GET: handleBoard },
  [TASK_STATUS_PATH]: { POST: handleTaskStatus },
  [TASK_ORDER_PATH]: { POST: handleTaskOrder },
  [TASK_LEAD_PATH]: { POST: handleTaskLead },
  [TASK_WORKER_UPDATE_PATH]: { POST: handleTaskWorkerUpdate },
  [TASK_WORKER_REMOVE_PATH]: { POST: handleTaskWorkerRemove },
  [TASK_WORKERS_ORDER_PATH]: { POST: handleTaskWorkersOrder },
  [TASK_LINKS_PATH]: { POST: handleTaskLinks },
  [TASK_WORKER_PATH]: { POST: handleTaskWorkerAdd },
  [CONFIG_PATH]: { GET: handleConfigGet, POST: handleConfigPost },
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
    // 每次请求前按 mtime 刷新 board-store 模块，保证热更新校验规则后立即生效。
    store = await loadBoardStore()
    await handler(req, res)
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'request-failed', detail: error?.message || String(error) })
    }
  }
}

export function apply(ctx) {
  void ensureConfigFile()
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_SEGMENT,
      handler: handleRequest,
    }),
  )
}

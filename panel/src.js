import { connectHost } from "@openchamber/sdk"
import { applyHostReady } from "@openchamber/sdk/ui"
import {
  ensureLivePlaceholders,
  collectMemberIds,
  relevantSessions,
  mergeSessionSnapshots,
  buildLiveMap,
  graphStatusFromState,
  filterGraphTree,
  flattenGraphTree,
  graphStatusCounts,
  agentBadge,
  resolveProject,
  groupKeyFor,
  pickMemberDir,
  operatorEntryMode
} from "./logic.mjs"

const host = connectHost()
const el = (id) => document.getElementById(id)

const DEBOUNCE_MS = 100
const FALLBACK_MS = 30000

const DICT = {
  en: {
    tasks: "Tasks", refresh: "Refresh",
    search: "Search tasks", sort: "Sort", manual: "Manual", name: "Name", members: "Sessions",
    none: "No tasks yet", noMatch: "No matching tasks", pick: "Pick a task on the left",
    you: "You",
    running: "running", runningChild: "subagent", waiting: "waiting for answer", idle: "idle", statusWaiting: "waiting", statusRunning: "running", failed: "failed", unknown: "—",
    waitJumpHint: (list) => "Waiting for an answer — click to open the session:\n" + list,
    lastTurn: "last", done: "done", noFolder: "no folder",
    activeBadge: "Active",
    activeBadgeHint: (list) => "Active sessions \u2014 click to open:\n" + list,
    activePanelTitle: "Active sessions",
    close: "Close", copyDone: "Copied", copyShort: "Double-click to copy the full session id",
    hintJump: "Open the lead session this task points to",
    coord: "lead", coordGroup: "lead here",
    phase_active: "Active", phase_done: "Done", phase_dropped: "Dropped",
    phaseEmpty: "Nothing on this tab",
    statusBlocked: "Blocked",
    goal: "Goal", acceptance: "Acceptance", constraints: "Constraints", links: "Links",
    errors: "Errors",
    noPeers: "No session yet",
    newSession: "New session", newSessionTitle: "Session title",
    newSessionLabel: "Display name (optional)", newSessionAgent: "Agent",
    creating: "Creating", cancel: "Cancel",
    noDirectory: "This group has no absolute path to create in",
    sessionCreated: "Session created",
    orphanSession: "Session created but not saved to the record — copy the id and repair with record-set",
    copyId: "Copy id",
    open: "Open this session", gone: "Session not found",
    loading: "Loading", thisSession: "this session",
    manageLinks: "Edit links", addLink: "Add link", linkLabel: "Label", linkHref: "URL",
    linkLabelHint: "e.g. MR 123 (purpose · status)", linkHrefHint: "https://... or /path",
    removeLink: "Remove", save: "Save", saving: "Saving", linksSaved: "Links saved",
    linkEmpty: "No links yet",
    linkInvalid: "Each link needs a label (1..80 chars) and an http(s):// or single-/ URL (max 1000)",
    statusSaved: "Status updated",
    operatorEntry: "Board operator",
    operatorEntryTitle: "Open the board operator session",
    operatorCreate: "New board operator",
    operatorCreateTitle: "Create and register a board operator session",
    operatorCreating: "Creating board operator",
    operatorCreated: "Board operator session created",
    operatorOrphan: "Session created but not registered — run taskhub operator-add --session",
    operatorProbeHint: "Host session probe unavailable — refresh later to retry",
    dragWorker: "Drag to reorder within the group",
    workerMenu: "Edit member",
    workerModalTitle: "Edit member",
    workerRename: "Display name",
    workerEdit: "Project / folder",
    workerProjectLabel: "Project",
    workerDirLabel: "Folder",
    workerSetLead: "Set as lead",
    workerLeadSaved: "Member set as lead",
    workerRemove: "Remove from task",
    workerRemoveConfirm: "Confirm remove",
    workerRemoved: "Removed from task (session kept)",
    workerSaved: "Member updated",
    workerLabelInvalid: "Display name must be 1..120 chars",
    workerProjectInvalid: "Project must be at most 80 chars",
    workerDirInvalid: "Folder must be at most 500 chars",
    workerDirAbsolute: "Folder must be an absolute path",
    tabDetail: "Details", tabGraph: "Exec graph",
    graphOnlyRunning: "Running only", graphShowHistory: "Show history sessions",
    graphCount: (running, waiting) => `${running} running \u00b7 ${waiting} waiting`,
    graphLeadSession: "Lead session", graphLeadBadge: "Lead", graphOrchestrator: "orchestrator",
    graphRunning: "Running", graphWaiting: "Waiting", graphIdle: "Idle", graphDone: "Done", graphFailed: "Failed", graphUnknown: "Unknown",
    graphEmpty: "No assigned sessions/subagents",
    graphLoading: "Loading", graphLoadFailed: "Failed to load graph", graphRetry: "Retry",
    graphOpenHint: "double-click to open session",
    graphDegraded: "Host session list unavailable — showing record skeleton only"
  },
  zh: {
    tasks: "任务", refresh: "刷新",
    search: "搜索任务", sort: "排序", manual: "手动", name: "名称", members: "会话数",
    none: "还没有任务", noMatch: "没有匹配的任务", pick: "左边选一件任务",
    you: "你在里面",
    running: "运行中", runningChild: "子代理", waiting: "待回答", idle: "空闲", statusWaiting: "待回答", statusRunning: "运行中", failed: "失败", unknown: "—",
    waitJumpHint: (list) => "待回答 — 点击打开会话：\n" + list,
    lastTurn: "上轮", done: "完成", noFolder: "无目录",
    activeBadge: "活跃",
    activeBadgeHint: (list) => "活跃会话 — 点击打开：\n" + list,
    activePanelTitle: "活跃会话",
    close: "关闭", copyDone: "路径已复制", copyShort: "双击复制完整会话 id",
    hintJump: "切到这件任务设定的负责人会话，不带提示词",
    coord: "负责人", coordGroup: "负责人所在",
    phase_active: "进行中", phase_done: "已完成", phase_dropped: "已废弃",
    phaseEmpty: "这个页签里还没有任务",
    statusBlocked: "阻塞",
    goal: "目标", acceptance: "验收", constraints: "约束", links: "链接",
    errors: "错误",
    noPeers: "还没有协作方",
    newSession: "新会话", newSessionTitle: "会话标题",
    newSessionLabel: "显示名（可选，缺省同标题）", newSessionAgent: "代理",
    creating: "创建中", cancel: "取消",
    noDirectory: "这一组拿不到绝对路径，不能建会话",
    sessionCreated: "已建会话",
    orphanSession: "会话已建但记录未写，请复制 id 后用 record-set 补救",
    copyId: "复制 id",
    open: "打开这个会话", gone: "会话不存在",
    loading: "读取中", thisSession: "本会话",
    manageLinks: "管理链接", addLink: "添加链接", linkLabel: "显示文案", linkHref: "链接地址",
    linkLabelHint: "如 MR 123（用途·状态）", linkHrefHint: "https://... 或 /路径",
    removeLink: "删除", save: "保存", saving: "保存中", linksSaved: "链接已保存",
    linkEmpty: "还没有链接",
    linkInvalid: "每条链接需要 1..80 字文案和 http(s):// 或单 / 链接地址（≤1000）",
    statusSaved: "状态已更新",
    operatorEntry: "看板管家",
    operatorEntryTitle: "打开看板管家会话",
    operatorCreate: "新建看板管家",
    operatorCreateTitle: "新建并登记看板管家会话",
    operatorCreating: "正在新建看板管家",
    operatorCreated: "已新建看板管家会话",
    operatorOrphan: "会话已建但未登记白名单，请手动 taskhub operator-add --session",
    operatorProbeHint: "宿主会话探测不可用，稍后刷新重试",
    dragWorker: "拖动调整组内顺序",
    workerMenu: "编辑成员",
    workerModalTitle: "编辑成员",
    workerRename: "显示名",
    workerEdit: "项目 / 目录",
    workerProjectLabel: "项目",
    workerDirLabel: "目录",
    workerSetLead: "设为负责人",
    workerLeadSaved: "已设为负责人",
    workerRemove: "移出任务",
    workerRemoveConfirm: "确认移出",
    workerRemoved: "已移出任务（会话保留）",
    workerSaved: "成员已更新",
    workerLabelInvalid: "显示名需 1..120 字",
    workerProjectInvalid: "项目最多 80 字",
    workerDirInvalid: "目录最多 500 字",
    workerDirAbsolute: "目录须为绝对路径（盘符或 / 开头）",
    tabDetail: "详情", tabGraph: "执行图",
    graphOnlyRunning: "仅执行中", graphShowHistory: "显示历史会话",
    graphCount: (running, waiting) => `${running} 执行中 \u00b7 ${waiting} 等待`,
    graphLeadSession: "负责人会话", graphLeadBadge: "负责人", graphOrchestrator: "编排",
    graphRunning: "执行中", graphWaiting: "等待回答", graphIdle: "空闲", graphDone: "已完成", graphFailed: "失败", graphUnknown: "未知",
    graphEmpty: "暂无归属会话/子代理",
    graphLoading: "加载中", graphLoadFailed: "加载失败", graphRetry: "重试",
    graphOpenHint: "双击打开会话",
    graphDegraded: "宿主会话列表不可用，仅显示记录骨架"
  }
}

const S = {
  ids: [], tasks: new Map(),
  selected: null, query: "", sort: "manual", phase: "active",
  me: "", loc: "en",
  live: new Map(), busy: new Set(), service: new Map(), since: new Map(),
  pending: new Map(), operators: new Set(),
  operatorHealth: { checked: false, live: [], stale: [] }, operatorBusy: false,
  stateNodes: [], groupNodes: [],
  expanded: new Set(),
  projects: [], collapsedProjects: new Set(),
  errors: [], loadError: "", loading: false,
  boardAt: 0, reloadTimer: 0, fallbackTimer: 0, ticker: 0,
  infoOpen: new Set(),
  newFor: "", newTitle: "", newLabel: "", newAgent: "分档开发主代理",
  newBusy: false, newError: "", newCreated: null,
  linksEditFor: "", linksDraft: [], linksBusy: false, linksError: "",
  statusBusy: false,
  workerMenuFor: "", workerMenuTaskId: "", workerLabel: "", workerProject: "", workerDirectory: "",
  workerError: "", workerRemoveConfirm: false, workerBusy: false,
  dragTaskId: null, dragId: null, dragGroupKey: null,
  detailTab: "detail",
  graph: { taskId: "", loading: false, error: "", at: 0, data: null },
  graphClosed: new Set(), graphOnlyRunning: false, graphShowHistory: false, graphSelected: "", graphSeq: 0,
  subscribed: new Set(), mounted: false
}

const t = (key) => (DICT[S.loc] && DICT[S.loc][key]) || DICT.en[key] || key

function fmtElapsed(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return total + "s"
  const m = Math.floor(total / 60)
  const s = total % 60
  return m + "m" + (s ? s + "s" : "")
}

function toast(message, kind) {
  const node = el("toast")
  if (!node) return
  node.textContent = String(message || "")
  node.className = "toast show " + (kind || "")
  clearTimeout(S.toastTimer)
  S.toastTimer = setTimeout(() => {
    node.className = "toast " + (kind || "")
  }, 2200)
}

/* ---------------- board data（唯一数据源：service GET /board） ---------------- */

function taskOfRecord(record) {
  const members = []
  if (record.leadSessionId) {
    members.push({ sessionId: record.leadSessionId, title: "", alias: "", directory: "", role: "main", isLead: true })
  }
  for (const worker of record.workers || []) {
    if (!worker || !worker.sessionId) continue
    members.push({
      sessionId: worker.sessionId,
      title: worker.label || "",
      alias: worker.label || "",
      directory: worker.directory || "",
      role: worker.role || "",
      project: worker.project || ""
    })
  }
  return {
    id: record.id,
    title: record.title || record.id,
    goal: record.goal || "",
    acceptance: record.acceptance || "",
    constraints: Array.isArray(record.constraints) ? record.constraints : [],
    status: record.status || "active",
    statusLine: record.statusLine || "",
    coordinator: record.leadSessionId || "",
    members,
    links: Array.isArray(record.links) ? record.links : [],
    updatedAt: Number(record.updatedAt) || 0,
    rev: Number(record.rev) || 0
  }
}

async function fetchBoard(refresh) {
  if (typeof host.serviceRequest !== "function") throw new Error("no-service-api")
  const req = { method: "GET", path: "/board" }
  if (refresh) req.query = { refresh: "1" }
  const res = await host.serviceRequest(req)
  const text = typeof res?.body === "string" ? res.body : ""
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res || res.status < 200 || res.status >= 300 || !data || typeof data !== "object") {
    const detail = data && data.error ? String(data.error.detail || data.error.error || data.error) : "status " + (res && res.status)
    throw new Error(detail)
  }
  return data
}

async function loadBoard(refresh) {
  S.loading = true
  try {
    const data = await fetchBoard(refresh)
    const records = Array.isArray(data.records) ? data.records : []
    const tasks = records.map(taskOfRecord)
    S.ids = tasks.map((task) => task.id)
    S.tasks = new Map(tasks.map((task) => [task.id, task]))
    // 折叠小节的展开状态按任务记：已不存在的任务（删除/改名）留下的键清掉，避免旧任务 id 长占内存。
    for (const key of [...S.infoOpen]) {
      const taskId = key.split("\u0000")[0]
      if (!S.tasks.has(taskId)) S.infoOpen.delete(key)
    }
    // 项目折叠状态同理按当前成员解析出的项目键清理，已消失的项目不留键。
    const liveProjectKeys = new Set()
    for (const task of S.tasks.values()) {
      for (const member of task.members || []) {
        const live = S.live.get(member.sessionId)
        liveProjectKeys.add(resolveProject(pickMemberDir(live && live.directory, member.directory), S.projects).key || "")
      }
    }
    for (const key of [...S.collapsedProjects]) {
      if (!liveProjectKeys.has(key)) S.collapsedProjects.delete(key)
    }
    S.errors = Array.isArray(data.errors) ? data.errors : []
    S.boardAt = Number(data.generatedAt) || Date.now()
    const runtime = data.runtime && typeof data.runtime === "object" ? data.runtime : {}
    S.service = new Map()
    for (const [id, state] of Object.entries(runtime.states || {})) {
      S.service.set(id, {
        running: Boolean(state && state.running),
        lastMs: Number(state && state.lastMs) || 0,
        since: Number(state && state.since) || 0,
        updatedAt: Number(state && state.updatedAt) || 0
      })
    }
    S.pending = new Map()
    for (const [id, item] of Object.entries(runtime.pending || {})) {
      const count = Number(item && item.count) || 0
      if (count <= 0) continue
      S.pending.set(id, {
        count,
        titles: Array.isArray(item && item.titles) ? item.titles.map((v) => String(v)) : [],
        updatedAt: Number(item && item.updatedAt) || 0
      })
    }
    S.operators = new Set(
      Array.isArray(runtime.operators) ? runtime.operators.filter((id) => typeof id === "string") : []
    )
    const liveInfo = runtime.operatorsLive && typeof runtime.operatorsLive === "object" ? runtime.operatorsLive : null
    if (liveInfo && liveInfo.checked === true) {
      S.operatorHealth = {
        checked: true,
        live: Array.isArray(liveInfo.live) ? liveInfo.live.filter((id) => typeof id === "string") : [],
        stale: Array.isArray(liveInfo.stale) ? liveInfo.stale.filter((id) => typeof id === "string") : []
      }
    } else {
      S.operatorHealth = { checked: false, live: [], stale: [] }
    }
    S.loadError = ""
  } catch (error) {
    S.loadError = String((error && error.message) || error || "ERR")
  }
  S.loading = false
  updateOperatorEntry()
  // 新 task-create 建出的 lead 可能还没进 listSessions：先补 unknown 占位，避免显示「会话不存在」且按钮禁用。
  ensureLivePlaceholders(S.live, [...S.tasks.values()])
  const list = visibleTasks()
  if (S.selected && !list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null
  render()
}

/* ---------------- sessions（onSessions 推送 + listSessions 兜底） ---------------- */

function recomputeBusy() {
  const busy = new Set()
  for (const [id, info] of S.live) {
    if (info.activity !== "running" && info.activity !== "retrying") continue
    let cursor = info.parentId
    let guard = 0
    while (cursor && S.live.has(cursor) && guard < 20) {
      busy.add(cursor)
      cursor = S.live.get(cursor).parentId
      guard += 1
    }
  }
  S.busy = busy
}

function mergeSessions(sessions, projectDirectory) {
  mergeSessionSnapshots(S.live, sessions, projectDirectory)
  recomputeBusy()
}

function subscribeProject(projectId, projectDirectory) {
  if (S.subscribed.has(projectId) || typeof host.onSessions !== "function") return
  S.subscribed.add(projectId)
  try {
    const ret = host.onSessions(projectId, (snap) => {
      if (!snap || !Array.isArray(snap.sessions)) return
      // 只处理与当前任务成员相关的会话（成员本身 + parentId 链上的后代）；无关项目快照直接忽略，不触发重取。
      // 单事件只见同项目快照，跨项目后代链由 30 秒全量校准（合并全项目后过滤）兜底补齐。
      const sessions = relevantSessions(snap.sessions, collectMemberIds([...S.tasks.values()]))
      if (!sessions.length) return
      mergeSessions(sessions, projectDirectory)
      scheduleDebouncedReload()
    })
    if (ret && typeof ret.catch === "function") ret.catch(() => S.subscribed.delete(projectId))
  } catch {
    S.subscribed.delete(projectId)
  }
}

async function refreshHost() {
  const snapshot = await host.listProjects().catch(() => null)
  const projects = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : []
  // 详情按宿主项目分组：存 path 供最长前缀匹配，按路径长度降序省掉每次解析重排；未取到项目一律空表（回落目录名）。
  S.projects = projects
    .filter((project) => project && project.id && project.directory)
    .map((project) => ({ id: String(project.id), path: String(project.directory), label: String(project.name || "") }))
    .sort((a, b) => b.path.length - a.path.length)
  const snapshots = []
  for (const project of projects) {
    if (!project || !project.id) continue
    const snap = await host.listSessions(project.id).catch(() => null)
    snapshots.push({
      directory: project.directory || "",
      sessions: snap && Array.isArray(snap.sessions) ? snap.sessions : []
    })
    subscribeProject(project.id, project.directory || "")
  }
  const tasks = [...S.tasks.values()]
  // 从空表重建：旧快照里已消失/归档的会话不再残留；跨项目 parentId 后代链合并后再过滤。
  S.live = buildLiveMap(snapshots, collectMemberIds(tasks), tasks)
  recomputeBusy()
  render()
}

function scheduleDebouncedReload() {
  if (S.reloadTimer) return
  S.reloadTimer = setTimeout(() => {
    S.reloadTimer = 0
    // 事件路径只重取 /board（并在 loadBoard 内补占位+局部全量重绘），不做全项目 listSessions。
    void loadBoard(false)
  }, DEBOUNCE_MS)
}

/* ---------------- state priority（waiting > running > running-child > done/idle） ---------------- */

function liveOf(member) {
  return S.live.get(member.sessionId) || null
}

/** 负责人/成员未回答的 lead.digest 问题卡（来自 service runtime.pending）。 */
function pendingOf(member) {
  const item = S.pending.get(member.sessionId)
  return item && item.count > 0 ? item : null
}

function stateOf(member) {
  // 待回答优先级最高：有未回答的 lead.digest 问题卡直接算 waiting。
  if (pendingOf(member)) return "waiting"
  const live = liveOf(member)
  if (live && (live.activity === "waiting-permission" || live.activity === "waiting-question")) return "waiting"
  const busyChild = S.busy.has(member.sessionId)
  const svc = S.service.get(member.sessionId)
  if (svc && !svc.running && live && (live.activity === "running" || live.activity === "retrying")) {
    if (svc.updatedAt && Date.now() - svc.updatedAt < 20000) {
      if (busyChild) return "running-child"
      return svc.lastMs ? "done" : "idle"
    }
  }
  if (live && (live.activity === "running" || live.activity === "retrying")) return "running"
  if (svc) {
    if (svc.running) return "running"
    if (busyChild) return "running-child"
    if (svc.lastMs) return "done"
    return "idle"
  }
  if (!live) return "unknown"
  if (live.activity === "idle") {
    if (busyChild) return "running-child"
    return "idle"
  }
  return "unknown"
}

function taskStatus(task) {
  let waiting = 0
  let running = 0
  const waiters = []
  for (const member of task.members || []) {
    const live = liveOf(member)
    const pending = pendingOf(member)
    if (pending || (live && (live.activity === "waiting-permission" || live.activity === "waiting-question"))) {
      waiting++
      waiters.push(member)
      continue
    }
    if (stateOf(member) === "running" || stateOf(member) === "running-child") running++
  }
  if (waiting) return { kind: "wait", waiting, running, waiters }
  if (running) return { kind: "run", waiting, running, waiters }
  return { kind: "idle", waiting, running, waiters }
}

function activeMembers(task) {
  const list = []
  for (const member of task.members || []) {
    const state = stateOf(member)
    if (state !== "running" && state !== "running-child") continue
    // 修复(2026-12-23)：负责人（coordinator/lead）处于 running/running-child 时也计入活跃。
    list.push(member)
  }
  return list
}

function memberLabel(member) {
  const live = liveOf(member)
  return String(member.alias || (live && live.title) || member.title || member.sessionId.slice(-6))
}

function lastMsOf(member) {
  const svc = S.service.get(member.sessionId)
  if (svc && svc.lastMs) return svc.lastMs
  return 0
}

const STATE_ICON = { done: "\u2713", failed: "\u2715", waiting: "\u25d4", idle: "\u00b7", unknown: "\u2014" }

function renderState(node, member) {
  const state = stateOf(member)
  const elapsed = elapsedOf(member, state)
  node.dataset.state = state
  node.replaceChildren()
  const icon = document.createElement("span")
  icon.className = "state-icon"
  if (state === "running" || state === "running-child") {
    const spin = document.createElement("span")
    spin.className = "spin"
    icon.appendChild(spin)
  } else {
    icon.textContent = STATE_ICON[state] || STATE_ICON.unknown
  }
  const text = document.createElement("span")
  text.className = "state-time"
  if (state === "running" || state === "running-child") {
    text.textContent = elapsed > 0 ? fmtElapsed(elapsed) : ""
  } else if (state === "done") {
    const ms = lastMsOf(member)
    text.textContent = ms ? t("lastTurn") + " " + fmtElapsed(ms) : t("done")
  } else if (state === "idle") {
    text.textContent = t("idle")
  } else if (state === "waiting") {
    text.textContent = t("waiting")
  } else {
    text.textContent = ""
  }
  node.append(icon, text)
}

function elapsedOf(member, state) {
  const running = state === "running" || state === "running-child"
  if (!running) {
    S.since.delete(member.sessionId)
    return 0
  }
  const svc = S.service.get(member.sessionId)
  if (svc && svc.since) return Math.max(0, Date.now() - svc.since)
  if (!S.since.has(member.sessionId)) S.since.set(member.sessionId, Date.now())
  return Date.now() - S.since.get(member.sessionId)
}

function tickStates() {
  for (const item of S.stateNodes) renderState(item.el, item.member)
  for (const item of S.groupNodes) paintGroupState(item.el, item.list)
  paintTaskDots()
}

function paintTaskDots() {
  const box = el("list")
  if (!box) return
  for (const item of box.querySelectorAll(".item[data-task]")) {
    const task = S.tasks.get(item.dataset.task)
    const dot = item.querySelector(".dot")
    if (!task || !dot) continue
    const status = taskStatus(task)
    dot.className = "dot " + status.kind
    dot.title =
      status.kind === "wait"
        ? t("statusWaiting") + " " + status.waiting
        : status.kind === "run"
          ? t("statusRunning") + " " + status.running
          : t("idle")
  }
}

/* ---------------- phases / tabs / search / sort ---------------- */

function taskPhase(task) {
  return task && (task.status === "done" || task.status === "dropped") ? task.status : "active"
}

function phaseCount(phase) {
  return S.ids.map((id) => S.tasks.get(id)).filter((task) => task && taskPhase(task) === phase).length
}

function renderTabs() {
  const box = el("tabs")
  if (!box) return
  box.replaceChildren()
  for (const phase of ["active", "done", "dropped"]) {
    const tab = document.createElement("button")
    tab.type = "button"
    tab.className = "tab" + ((S.phase || "active") === phase ? " on" : "")
    tab.textContent = t("phase_" + phase) + " " + phaseCount(phase)
    tab.onclick = () => {
      S.phase = phase
      const list = visibleTasks()
      if (!list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null
      render()
    }
    box.appendChild(tab)
  }
}

function taskSearchText(task) {
  const parts = [task.id, task.title, task.statusLine, task.coordinator]
  for (const member of task.members || []) parts.push(member.sessionId, member.title, member.alias, member.project)
  return parts.filter(Boolean).join(" ").toLowerCase()
}

function visibleTasks() {
  const text = S.query.trim().toLowerCase()
  let list = S.ids.map((id) => S.tasks.get(id)).filter(Boolean)
  list = list.filter((task) => taskPhase(task) === (S.phase || "active"))
  if (text) list = list.filter((task) => taskSearchText(task).includes(text))
  if (S.sort === "name") list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")))
  if (S.sort === "members") list.sort((a, b) => (b.members || []).length - (a.members || []).length)
  return list
}

function currentTask() {
  const list = visibleTasks()
  return list.find((task) => task.id === S.selected) || list[0] || null
}

/* ---------------- actions ---------------- */

async function gotoSession(sessionId) {
  try {
    await host.openSession(sessionId)
  } catch (error) {
    if (String((error && error.code) || "") !== "NO_SESSION") throw error
    let warmed = false
    try {
      const projects = await host.listProjects()
      const projectList = Array.isArray(projects) ? projects : (projects && projects.projects) || []
      for (const project of projectList) {
        const snapshot = await host.listSessions(project.id)
        const sessionList = Array.isArray(snapshot) ? snapshot : (snapshot && snapshot.sessions) || []
        if (sessionList.some((session) => session.id === sessionId)) {
          warmed = true
          break
        }
      }
    } catch {}
    if (!warmed) throw error
    await host.openSession(sessionId)
  }
}

function isMine(task) {
  return Boolean(S.me) && (task.members || []).some((member) => member.sessionId === S.me)
}

function button(label, variant, onClick, hint) {
  const b = document.createElement("button")
  b.type = "button"
  b.className = "btn " + (variant || "")
  b.textContent = label
  b.onclick = onClick
  if (hint) b.title = hint
  return b
}

function openActivePanel(task, members) {
  const mask = document.createElement("div")
  mask.className = "reader-mask"
  const box = document.createElement("div")
  box.className = "reader"
  box.style.width = "min(560px, 92vw)"
  const head = document.createElement("div")
  head.className = "reader-head"
  const title = document.createElement("span")
  title.className = "reader-name"
  title.textContent = t("activePanelTitle") + " \u00b7 " + (task.title || task.id)
  head.appendChild(title)
  const body = document.createElement("div")
  body.className = "reader-body"
  const note = document.createElement("div")
  note.className = "reader-note"
  note.style.display = "flex"
  note.style.gap = "8px"
  note.style.justifyContent = "flex-end"
  const closePanel = () => {
    mask.remove()
    document.removeEventListener("keydown", onKey)
  }
  members.forEach((member, i) => {
    const line = document.createElement("div")
    line.style.display = "flex"
    line.style.alignItems = "center"
    line.style.gap = "8px"
    line.style.cursor = "pointer"
    if (i > 0) line.style.marginTop = "6px"
    const name = document.createElement("span")
    name.style.flex = "1"
    name.style.minWidth = "0"
    name.textContent = memberLabel(member)
    const state = document.createElement("span")
    state.className = "tag"
    state.textContent = stateOf(member) === "running-child" ? t("runningChild") : t("statusRunning")
    line.append(name, state)
    line.onclick = (event) => {
      event.stopPropagation()
      closePanel()
      void gotoSession(member.sessionId).catch((error) => toast(String((error && error.code) || "ERR"), "error"))
    }
    body.appendChild(line)
  })
  note.appendChild(button(t("close"), "", closePanel))
  box.append(head, body, note)
  mask.appendChild(box)
  document.body.appendChild(mask)
  mask.onclick = (event) => {
    if (event.target === mask) closePanel()
  }
  const onKey = (event) => {
    if (event.key === "Escape") closePanel()
  }
  document.addEventListener("keydown", onKey)
}

/* ---------------- render ---------------- */

function renderList() {
  const box = el("list")
  if (!box) return
  const scroll = box.scrollTop
  box.replaceChildren()
  const list = visibleTasks()
  if (!list.length) {
    const empty = document.createElement("div")
    empty.className = "empty"
    empty.textContent = S.query ? t("noMatch") : t("phaseEmpty")
    box.appendChild(empty)
    box.scrollTop = scroll
    return
  }
  for (const task of list) {
    const item = document.createElement("div")
    item.className = "item" + (task === currentTask() ? " on" : "")
    item.dataset.task = task.id
    item.setAttribute("role", "button")
    item.tabIndex = 0
    item.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        item.click()
      }
    })
    if (isMine(task)) item.classList.add("mine")
    const status = taskStatus(task)
    const dot = document.createElement("span")
    dot.className = "dot " + status.kind
    dot.title =
      status.kind === "wait"
        ? t("statusWaiting") + " " + status.waiting
        : status.kind === "run"
          ? t("statusRunning") + " " + status.running
          : t("idle")
    item.appendChild(dot)

    const col = document.createElement("span")
    col.className = "item-col"
    const name = document.createElement("span")
    name.className = "item-name" + (task.coordinator ? " link" : "")
    name.textContent = task.title || task.id
    if (task.coordinator) name.title = t("hintJump")
    name.onclick = (event) => {
      event.stopPropagation()
      S.selected = task.id
      render()
      if (!task.coordinator) {
        toast(t("open") + "?", "error")
        return
      }
      void gotoSession(task.coordinator).catch((error) => toast(String((error && error.code) || "ERR"), "error"))
    }
    const idTag = document.createElement("span")
    idTag.className = "item-id"
    idTag.textContent = task.id
    col.appendChild(name)
    col.appendChild(idTag)
    if (task.statusLine) {
      const line = document.createElement("span")
      line.className = "statusline"
      line.textContent = task.statusLine
      line.title = task.statusLine
      col.appendChild(line)
    }
    item.appendChild(col)

    if (status.kind === "wait") {
      const waitTag = document.createElement("span")
      waitTag.className = "tag wait clickable"
      waitTag.textContent = status.waiting > 1 ? t("statusWaiting") + " " + status.waiting : t("statusWaiting")
      const lines = (status.waiters || []).map((member) => {
        const name = memberLabel(member)
        const pending = pendingOf(member)
        if (pending && pending.titles && pending.titles.length) return "\u00b7 " + name + " \u2014 " + pending.titles.join(" / ")
        return "\u00b7 " + name
      })
      waitTag.title = lines.length ? t("waitJumpHint")(lines.join("\n")) : t("statusWaiting")
      if (lines.length) {
        waitTag.setAttribute("role", "button")
        waitTag.tabIndex = 0
        const go = (event) => {
          event.stopPropagation()
          const ids = (status.waiters || []).map((m) => m.sessionId)
          const target = ids.find((id) => id === task.coordinator) || ids[0]
          if (!target) return
          void gotoSession(target).catch((error) => toast(String((error && error.code) || "ERR"), "error"))
        }
        waitTag.onclick = go
        waitTag.onkeydown = (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault()
            go(event)
          }
        }
      }
      item.appendChild(waitTag)
    }

    if (task.status === "blocked") {
      const blockedTag = document.createElement("span")
      blockedTag.className = "tag bad"
      blockedTag.textContent = t("statusBlocked")
      item.appendChild(blockedTag)
    }

    const active = activeMembers(task)
    if (active.length) {
      const activeTag = document.createElement("span")
      activeTag.className = "tag clickable"
      activeTag.textContent = t("activeBadge")
      activeTag.title = t("activeBadgeHint")(active.map((m) => "\u00b7 " + memberLabel(m)).join("\n"))
      activeTag.setAttribute("role", "button")
      activeTag.tabIndex = 0
      activeTag.style.cursor = "pointer"
      const go = (event) => {
        event.stopPropagation()
        if (active.length === 1) {
          void gotoSession(active[0].sessionId).catch((error) => toast(String((error && error.code) || "ERR"), "error"))
          return
        }
        openActivePanel(task, active)
      }
      activeTag.onclick = go
      activeTag.onkeydown = (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          go(event)
        }
      }
      item.appendChild(activeTag)
    }

    item.onclick = () => {
      S.selected = task.id
      render()
    }
    // 任务列表整项拖动排序：手动排序（S.sort === "manual"）时可拖；名称/成员排序下不提供拖动，避免顺序被隐式改写。
    if (S.sort === "manual") {
      item.draggable = true
      item.addEventListener("dragstart", (event) => {
        S.dragTaskId = task.id
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
      })
      item.addEventListener("dragend", () => {
        S.dragTaskId = null
        for (const node of box.querySelectorAll(".drop-target")) node.classList.remove("drop-target")
      })
      item.addEventListener("dragover", (event) => {
        if (!S.dragTaskId || S.dragTaskId === task.id) return
        event.preventDefault()
        item.classList.add("drop-target")
      })
      item.addEventListener("dragleave", () => item.classList.remove("drop-target"))
      item.addEventListener("drop", (event) => {
        event.preventDefault()
        item.classList.remove("drop-target")
        const from = S.dragTaskId
        S.dragTaskId = null
        if (S.sort !== "manual" || !from || from === task.id) return
        void reorderTasks(from, task.id)
      })
    }
    box.appendChild(item)
  }
  box.scrollTop = scroll
}

function memberRow(task, member, groupKey) {
  const row = document.createElement("div")
  row.className = "row"
  // 成员行拖动排序：非负责人成员给 ⋮⋮ 手柄；只在同一分组内生效。
  const isLeadMember = Boolean(member.isLead) || task.coordinator === member.sessionId
  if (!isLeadMember) {
    const handle = document.createElement("span")
    handle.className = "handle"
    handle.textContent = "\u22ee\u22ee"
    handle.draggable = true
    handle.title = t("dragWorker")
    handle.addEventListener("dragstart", (event) => {
      S.dragId = member.sessionId
      S.dragGroupKey = groupKey
      row.classList.add("dragging")
      try {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", member.sessionId)
      } catch {}
    })
    handle.addEventListener("dragend", () => {
      S.dragId = null
      S.dragGroupKey = null
      row.classList.remove("dragging")
      const detail = el("detail")
      if (detail) for (const node of detail.querySelectorAll(".drop-target")) node.classList.remove("drop-target")
    })
    row.addEventListener("dragover", (event) => {
      if (!S.dragId || S.dragId === member.sessionId) return
      if (S.dragGroupKey !== groupKey) return
      event.preventDefault()
      row.classList.add("drop-target")
    })
    row.addEventListener("dragleave", () => row.classList.remove("drop-target"))
    row.addEventListener("drop", (event) => {
      event.preventDefault()
      row.classList.remove("drop-target")
      const from = S.dragId || (event.dataTransfer && event.dataTransfer.getData("text/plain"))
      const fromGroup = S.dragGroupKey
      S.dragId = null
      S.dragGroupKey = null
      if (!from || from === member.sessionId) return
      if (fromGroup !== groupKey) return
      void reorderWorkers(task, from, member.sessionId)
    })
    row.appendChild(handle)
  }
  const info = document.createElement("span")
  info.className = "row-info"
  const title = document.createElement("span")
  title.className = "row-name"

  const live = liveOf(member)
  const nameBtn = document.createElement("button")
  nameBtn.type = "button"
  nameBtn.className = "link"
  nameBtn.textContent = member.alias || (live && live.title) || member.title || member.sessionId.slice(-6)
  if (!live) {
    nameBtn.disabled = true
    nameBtn.title = t("gone")
  } else {
    nameBtn.title = t("open")
    nameBtn.onclick = async () => {
      try {
        await gotoSession(member.sessionId)
      } catch (error) {
        toast(String((error && error.code) || "ERR"), "error")
      }
    }
  }
  title.appendChild(nameBtn)
  if (task.coordinator === member.sessionId) {
    const tag = document.createElement("span")
    tag.className = "tag coord"
    tag.textContent = t("coord")
    title.appendChild(tag)
  }
  if (member.project) {
    const tag = document.createElement("span")
    tag.className = "tag"
    tag.textContent = member.project
    title.appendChild(tag)
  }
  if (member.sessionId === S.me) {
    const tag = document.createElement("span")
    tag.className = "tag"
    tag.textContent = t("thisSession")
    title.appendChild(tag)
  }
  if (!live) {
    const tag = document.createElement("span")
    tag.className = "tag bad"
    tag.textContent = t("gone")
    title.appendChild(tag)
  }

  const sub = document.createElement("span")
  sub.className = "row-sub"
  const dirSource = (live && live.directory) || member.directory || ""
  const dir = dirSource ? dirSource.split(/[\\/]/).filter(Boolean).pop() : ""
  if (dir) {
    sub.appendChild(document.createTextNode(dir))
    sub.appendChild(document.createTextNode(" \u00b7 "))
  }
  const code = document.createElement("span")
  code.className = "sid"
  code.textContent = member.sessionId.slice(-6)
  code.title = t("copyShort")
  code.ondblclick = async (event) => {
    event.stopPropagation()
    event.preventDefault()
    if (typeof host.writeClipboard !== "function") return
    try {
      await host.writeClipboard(member.sessionId)
      toast(t("copyDone"), "success")
    } catch (error) {
      toast(String((error && error.code) || "ERR"), "error")
    }
  }
  sub.appendChild(code)
  info.append(title, sub)

  const state = document.createElement("span")
  state.className = "state"
  renderState(state, member)
  S.stateNodes.push({ el: state, member })

  row.append(info, state)
  // 成员行「⋯」：非负责人成员给重命名/编辑/移出入口（负责人是任务锚点，只能由任务状态/记录改，不能移出）。
  if (!isLeadMember) {
    const more = button("\u22ef", "tiny", () => toggleWorkerMenu(task, member), t("workerMenu"))
    more.setAttribute("aria-label", t("workerMenu"))
    more.disabled = S.workerBusy
    row.appendChild(more)
  }
  const wrap = document.createElement("div")
  wrap.className = "member"
  wrap.appendChild(row)
  if (S.workerMenuFor === member.sessionId && !isLeadMember) wrap.appendChild(workerModal(task, member))
  return wrap
}

/* ---------------- member modal（显示名/项目/目录 + 保存/取消 + 设为负责人 + 移出，POST /task-worker-update、/task-lead、/task-worker-remove） ---------------- */

function resetWorkerMenu() {
  S.workerMenuFor = ""
  S.workerMenuTaskId = ""
  S.workerLabel = ""
  S.workerProject = ""
  S.workerDirectory = ""
  S.workerError = ""
  S.workerRemoveConfirm = false
}

function toggleWorkerMenu(task, member) {
  if (S.workerBusy) return
  // 同一时刻只开一个成员弹窗；再点同一个则关闭。
  if (S.workerMenuFor === member.sessionId) {
    resetWorkerMenu()
    renderDetail()
    return
  }
  resetWorkerMenu()
  S.workerMenuFor = member.sessionId
  S.workerMenuTaskId = task.id
  S.workerLabel = String(member.alias || member.title || "")
  S.workerProject = String(member.project || "")
  S.workerDirectory = String(member.directory || "")
  renderDetail()
}

function closeWorkerModal() {
  if (S.workerBusy) return
  resetWorkerMenu()
  renderDetail()
}

function workerModal(task, member) {
  const backdrop = document.createElement("div")
  backdrop.className = "modal-backdrop"
  backdrop.addEventListener("click", (event) => {
    if (event.target !== backdrop || S.workerBusy) return
    resetWorkerMenu()
    renderDetail()
  })
  const modal = document.createElement("div")
  modal.className = "modal worker-modal"
  modal.setAttribute("role", "dialog")
  modal.setAttribute("aria-modal", "true")

  const title = document.createElement("div")
  title.className = "modal-title"
  title.textContent = t("workerModalTitle")
  const sub = document.createElement("div")
  sub.className = "modal-sub"
  const displayName = String(member.alias || member.title || member.sessionId || "")
  sub.textContent = displayName + " \u00b7 " + String(member.sessionId || "").slice(-6)
  modal.append(title, sub)

  const field = (label, value, placeholder, onInput) => {
    const row = document.createElement("label")
    row.className = "modal-field"
    const cap = document.createElement("span")
    cap.textContent = label
    const input = document.createElement("input")
    input.type = "text"
    input.className = "rename"
    input.placeholder = placeholder
    input.value = value
    input.disabled = S.workerBusy
    input.oninput = () => onInput(input.value)
    row.append(cap, input)
    return row
  }

  const labelField = field(t("workerRename"), S.workerLabel, t("workerRename"), (value) => {
    S.workerLabel = value
  })
  const projectField = field(t("workerProjectLabel"), S.workerProject, t("workerProjectLabel"), (value) => {
    S.workerProject = value
  })
  const dirField = field(t("workerDirLabel"), S.workerDirectory, t("workerDirLabel"), (value) => {
    S.workerDirectory = value
  })
  modal.append(labelField, projectField, dirField)

  if (S.workerError) {
    const err = document.createElement("div")
    err.className = "orphan modal-error"
    err.textContent = S.workerError
    modal.appendChild(err)
  }

  // 保存：三个字段一次提交（label 必填；project/directory 可清空，校验沿用 submitWorkerUpdate）。
  const actions = document.createElement("div")
  actions.className = "modal-actions"
  const save = button(S.workerBusy ? t("saving") : t("save"), "primary", () =>
    void submitWorkerUpdate(task, member, { label: S.workerLabel, project: S.workerProject, directory: S.workerDirectory })
  )
  save.disabled = S.workerBusy
  const cancel = button(t("cancel"), "", closeWorkerModal)
  cancel.disabled = S.workerBusy
  actions.append(save, cancel)

  // 次级操作：设为负责人（POST /task-lead，把成员升为负责人并从 workers 移除）+ 移出任务（两步确认）。
  const dangerRow = document.createElement("div")
  dangerRow.className = "modal-danger"
  const setLead = button(S.workerBusy ? t("saving") : t("workerSetLead"), "accent", () => void submitWorkerSetLead(task, member))
  setLead.disabled = S.workerBusy
  const remove = button(S.workerRemoveConfirm ? t("workerRemoveConfirm") : t("workerRemove"), "danger", () =>
    void submitWorkerRemove(task, member)
  )
  remove.disabled = S.workerBusy
  const spacer = document.createElement("span")
  spacer.className = "modal-spacer"
  dangerRow.append(setLead, spacer, remove)
  if (S.workerRemoveConfirm) {
    const keep = button(t("cancel"), "", () => {
      if (S.workerBusy) return
      S.workerRemoveConfirm = false
      renderDetail()
    })
    keep.disabled = S.workerBusy
    dangerRow.appendChild(keep)
  }
  modal.append(actions, dangerRow)
  backdrop.appendChild(modal)
  return backdrop
}

async function submitWorkerUpdate(task, member, patch) {
  if (S.workerBusy) return
  const body = {}
  if (patch.label !== undefined) {
    const label = String(patch.label || "").trim()
    if (!label || label.length > 120) {
      S.workerError = t("workerLabelInvalid")
      renderDetail()
      return
    }
    body.label = label
  }
  if (patch.project !== undefined) {
    const project = String(patch.project || "").trim()
    if (project.length > 80) {
      S.workerError = t("workerProjectInvalid")
      renderDetail()
      return
    }
    body.project = project
  }
  if (patch.directory !== undefined) {
    const directory = String(patch.directory || "").trim()
    if (directory.length > 500) {
      S.workerError = t("workerDirInvalid")
      renderDetail()
      return
    }
    // 空串表示清空；非空必须是绝对路径（与服务端 / 记录 schema 同判据，不做存在性检查）。
    if (directory && !/^([A-Za-z]:[\\/]|\/)/.test(directory)) {
      S.workerError = t("workerDirAbsolute")
      renderDetail()
      return
    }
    body.directory = directory
  }
  S.workerBusy = true
  S.workerError = ""
  renderDetail()

  const result = await postWorkerAction("/task-worker-update", {
    taskId: task.id,
    session: S.me,
    expectRev: task.rev,
    workerId: member.sessionId,
    patch: body
  })
  S.workerBusy = false
  if (result.code) {
    // 记录已被别人改过/成员已不存在：先刷新 /board 让 rev 与成员列表回到真值，再提示；保留输入。
    if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
      await loadBoard(false)
    }
    S.workerError = result.code + (result.detail ? " \u00b7 " + result.detail : "")
    toast(S.workerError, "error")
    renderDetail()
    return
  }
  resetWorkerMenu()
  toast(t("workerSaved"), "success")
  await loadBoard(false)
}

async function submitWorkerRemove(task, member) {
  if (S.workerBusy) return
  if (!S.workerRemoveConfirm) {
    S.workerRemoveConfirm = true
    S.workerError = ""
    renderDetail()
    return
  }
  S.workerBusy = true
  S.workerError = ""
  renderDetail()

  const result = await postWorkerAction("/task-worker-remove", {
    taskId: task.id,
    session: S.me,
    expectRev: task.rev,
    workerId: member.sessionId
  })
  S.workerBusy = false
  if (result.code) {
    if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
      await loadBoard(false)
    }
    S.workerError = result.code + (result.detail ? " \u00b7 " + result.detail : "")
    toast(S.workerError, "error")
    renderDetail()
    return
  }
  resetWorkerMenu()
  toast(t("workerRemoved"), "success")
  await loadBoard(false)
}

/** 成员弹窗「设为负责人」：POST /task-lead 把该成员升为负责人（服务端同步从 workers[] 移除）；成功关闭弹窗并刷新 /board。 */
async function submitWorkerSetLead(task, member) {
  if (S.workerBusy) return
  S.workerBusy = true
  S.workerError = ""
  renderDetail()
  const result = await postWorkerAction("/task-lead", {
    taskId: task.id,
    session: S.me,
    expectRev: task.rev,
    leadSessionId: member.sessionId
  })
  S.workerBusy = false
  if (result.code) {
    // rev-conflict/记录或成员已变：先刷新 /board 回到真值再提示并保留弹窗；already-lead/operator-cannot-be-lead 直接提示。
    if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
      await loadBoard(false)
    }
    S.workerError = result.code + (result.detail ? " \u00b7 " + result.detail : "")
    toast(S.workerError, "error")
    renderDetail()
    return
  }
  resetWorkerMenu()
  toast(t("workerLeadSaved"), "success")
  await loadBoard(false)
}

/** 三个成员写入口共用：POST 服务、解析 {ok,error,detail}，网络异常折算成 code。 */
async function postWorkerAction(path, payload) {
  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({ method: "POST", path, body: JSON.stringify(payload) })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }
  return { code, detail }
}

/**
 * 成员按「项目 → worktree/分支」两级分组：先解析目录归属项目，组键用归一化完整目录路径，
 * 避免不同项目下同名 worktree 目录共用展开/新建/拖动状态。
 */
function groupMembers(members) {
  const groups = new Map()
  for (const member of members) {
    const live = liveOf(member)
    // 宿主对 worktree 常给短名：优先用绝对目录（与 groupDirectory 同规则），避免归到假项目、键退化成短名。
    const dir = pickMemberDir(live && live.directory, member.directory)
    const project = resolveProject(dir, S.projects)
    const { key, label } = groupKeyFor(dir, project.key)
    if (!groups.has(key)) groups.set(key, { key, label: label || t("noFolder"), project, list: [] })
    groups.get(key).list.push(member)
  }
  return groups
}

/** 项目标题行：显示项目名与会话数，点击折叠该项目下所有 worktree/分支组（状态按项目 key 记）。 */
function projectHeader(bucket) {
  const row = document.createElement("button")
  row.type = "button"
  row.className = "project-group"
  const collapsed = S.collapsedProjects.has(bucket.key)
  row.setAttribute("aria-expanded", collapsed ? "false" : "true")
  const caret = document.createElement("span")
  caret.className = "project-caret"
  caret.textContent = collapsed ? "\u25b8" : "\u25be"
  const name = document.createElement("span")
  name.className = "project-name"
  name.textContent = bucket.label
  const count = document.createElement("span")
  count.className = "project-count"
  count.textContent = String(bucket.entries.reduce((sum, entry) => sum + entry.list.length, 0))
  row.append(caret, name, count)
  row.onclick = () => {
    if (S.collapsedProjects.has(bucket.key)) S.collapsedProjects.delete(bucket.key)
    else S.collapsedProjects.add(bucket.key)
    renderDetail()
  }
  return row
}

function groupState(list) {
  const states = list.map((member) => stateOf(member))
  if (states.includes("running") || states.includes("running-child")) return "running"
  if (states.includes("waiting")) return "waiting"
  if (states.includes("failed")) return "failed"
  if (states.every((s) => s === "done")) return "done"
  if (states.every((s) => s === "idle" || s === "done")) return "idle"
  return "unknown"
}

function paintGroupState(node, list) {
  const value = groupState(list)
  node.dataset.state = value
  node.replaceChildren()
  const icon = document.createElement("span")
  icon.className = "state-icon"
  if (value === "running" || value === "running-child") {
    const spin = document.createElement("span")
    spin.className = "spin"
    icon.appendChild(spin)
  } else {
    icon.textContent = STATE_ICON[value] || STATE_ICON.unknown
  }
  const text = document.createElement("span")
  text.className = "state-time"
  text.textContent = value === "running" || value === "running-child" ? t("running") : t(value) || ""
  node.append(icon, text)
}

function newSessionKey(task, key) {
  return task.id + "\u0000" + key
}

/** 组内成员的绝对目录；宿主对 worktree 会给短名或 unknown，只有唯一绝对路径才敢用来建会话。 */
function groupDirectory(list) {
  const dirs = []
  let opaque = 0
  for (const member of list) {
    const live = liveOf(member)
    const liveDir = String((live && live.directory) || "")
    const stored = String(member.directory || "")
    const dir = liveDir || stored
    if (/^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("/")) {
      if (!dirs.includes(dir)) dirs.push(dir)
      continue
    }
    if (/^[A-Za-z]:[\\/]/.test(stored) || stored.startsWith("/")) {
      if (!dirs.includes(stored)) dirs.push(stored)
      continue
    }
    // 会话还在、但宿主只给了短名（worktree 目录常见）：这一组的真实路径无法确定。
    if (live && liveDir) opaque++
  }
  return dirs.length === 1 && opaque === 0 ? dirs[0] : ""
}

function newSessionEditor(task, key, list, dir) {
  const box = document.createElement("div")
  box.className = "menu new-session"
  if (S.newCreated) {
    const note = document.createElement("div")
    note.className = "orphan"
    note.textContent =
      t("orphanSession") + " · " + (S.newCreated.code ? S.newCreated.code + " · " : "") +
      S.newCreated.sessionId + (S.newCreated.directory ? " · " + S.newCreated.directory : "")
    const copy = button(t("copyId"), "accent", async () => {
      if (typeof host.writeClipboard !== "function") return
      try {
        await host.writeClipboard(S.newCreated.sessionId)
        toast(t("copyDone"), "success")
      } catch (error) {
        toast(String((error && error.code) || "ERR"), "error")
      }
    })
    const close = button(t("cancel"), "", () => {
      if (S.newBusy) return
      S.newCreated = null
      S.newError = ""
      S.newFor = ""
      renderDetail()
    })
    box.append(note, copy, close)
    return box
  }

  const titleInput = document.createElement("input")
  titleInput.type = "text"
  titleInput.className = "rename"
  titleInput.placeholder = t("newSessionTitle")
  titleInput.value = S.newTitle
  titleInput.oninput = () => {
    S.newTitle = titleInput.value
  }
  const labelInput = document.createElement("input")
  labelInput.type = "text"
  labelInput.className = "rename"
  labelInput.placeholder = t("newSessionLabel")
  labelInput.value = S.newLabel
  labelInput.oninput = () => {
    S.newLabel = labelInput.value
  }
  const agentSelect = document.createElement("select")
  agentSelect.className = "rename"
  agentSelect.title = t("newSessionAgent")
  const agentChoices = ["分档开发主代理", "信箱调度", "值班调度"]
  for (const agent of agentChoices) {
    const option = document.createElement("option")
    option.value = agent
    option.textContent = agent
    agentSelect.appendChild(option)
  }
  if (!agentChoices.includes(S.newAgent)) S.newAgent = "分档开发主代理"
  agentSelect.value = S.newAgent
  agentSelect.onchange = () => {
    S.newAgent = agentSelect.value
  }
  const create = button(S.newBusy ? t("creating") : t("newSession"), "primary", () => void submitNewSession(task, key, list, dir))
  create.disabled = S.newBusy
  const cancel = button(t("cancel"), "", () => {
    if (S.newBusy) return
    S.newFor = ""
    S.newError = ""
    renderDetail()
  })
  cancel.disabled = S.newBusy
  if (S.newError) {
    const err = document.createElement("div")
    err.className = "orphan"
    err.textContent = S.newError
    box.appendChild(err)
  }
  box.append(titleInput, labelInput, agentSelect, create, cancel)
  setTimeout(() => {
    try {
      titleInput.focus()
    } catch {}
  }, 0)
  return box
}

async function submitNewSession(task, key, list, dir) {
  if (S.newBusy) return
  const directory = dir || groupDirectory(list)
  if (!directory) {
    toast(t("noDirectory"), "error")
    return
  }
  const title = String(S.newTitle || "").trim() || `${task.id} · ${t("newSession")}`
  const label = String(S.newLabel || "").trim()
  const agent = S.newAgent || "分档开发主代理"
  S.newBusy = true
  S.newError = ""
  renderDetail()

  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/task-worker",
      body: JSON.stringify({
        taskId: task.id,
        session: S.me,
        title,
        directory,
        agent,
        ...(label ? { label } : {}),
        expectRev: task.rev
      })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true || !data.sessionId) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }

  if (!code) {
    const sessionId = String(data.sessionId)
    S.newBusy = false
    S.newFor = ""
    S.newTitle = ""
    S.newLabel = ""
    S.newAgent = "分档开发主代理"
    S.newError = ""
    S.newCreated = null
    toast(t("sessionCreated"), "success")
    await loadBoard(false)
    try {
      await gotoSession(sessionId)
    } catch (error) {
      toast(String((error && error.code) || (error && error.message) || "ERR"), "error")
    }
    return
  }

  S.newBusy = false
  S.newCreated = null
  // 修复(2026-12-23)：duplicate-session 并未新建会话（只是 id 已存在），按普通错误提示，不走 orphan 补救提示。
  if (data && data.sessionId && code !== "duplicate-session") {
    S.newCreated = {
      sessionId: String(data.sessionId),
      directory: String(data.directory || directory),
      code
    }
    S.newError = ""
  } else {
    S.newError = code + (detail ? " · " + detail : "")
  }
  const message = S.newCreated ? t("orphanSession") + " · " + S.newCreated.sessionId : S.newError
  toast(message, "error")
  renderDetail()
}

function groupHeader(task, group, hasCoord) {
  const key = group.key
  const row = document.createElement("div")
  row.className = "group" + (hasCoord ? " coord" : "")
  const open = S.expanded.has(key)
  const caret = document.createElement("span")
  caret.className = "caret"
  caret.textContent = open ? "\u25be" : "\u25b8"
  const name = document.createElement("span")
  name.className = "group-name"
  name.textContent = group.label
  if (hasCoord) {
    const tag = document.createElement("span")
    tag.className = "tag coord"
    tag.textContent = t("coordGroup")
    name.appendChild(tag)
  }
  const state = document.createElement("span")
  state.className = "state"
  paintGroupState(state, group.list)
  S.groupNodes.push({ el: state, list: group.list })
  const toggle = document.createElement("button")
  toggle.type = "button"
  toggle.className = "group-toggle"
  toggle.append(caret, name, state)
  toggle.onclick = () => {
    if (S.expanded.has(key)) S.expanded.delete(key)
    else S.expanded.add(key)
    if (S.newFor === newSessionKey(task, key)) S.newFor = ""
    renderDetail()
  }

  const dir = groupDirectory(group.list)
  const canCreate = Boolean(dir)
  const add = document.createElement("button")
  add.type = "button"
  add.className = "btn accent group-add"
  add.textContent = "+"
  add.title = !dir ? t("noDirectory") : t("newSession")
  add.setAttribute("aria-label", add.title)
  add.disabled = !canCreate
  add.onclick = (event) => {
    event.stopPropagation()
    if (!canCreate) {
      toast(add.title, "error")
      return
    }
    if (S.newBusy) return
    if (S.newCreated) {
      toast(t("orphanSession"), "error")
      return
    }
    const nk = newSessionKey(task, key)
    if (S.newFor === nk) {
      S.newFor = ""
      S.newError = ""
      renderDetail()
      return
    }
    S.newFor = nk
    S.newTitle = `${task.id} · ${t("newSession")}`
    S.newLabel = ""
    S.newAgent = "分档开发主代理"
    S.newError = ""
    S.newCreated = null
    S.expanded.add(key)
    renderDetail()
  }
  row.append(toggle, add)
  return row
}

/**
 * 详情区「目标 / 验收 / 约束」小节：默认收起，标题行右侧给首行摘要（超 ~40 字截断），点击标题行展开。
 * 展开状态按任务记在 S.infoOpen（`task.id + "\u0000" + key`），切任务/切会话不清；statusLine 不受影响仍常显。
 */
function infoBlock(label, text, key, task = currentTask()) {
  const openKey = task && key ? task.id + "\u0000" + key : ""
  const open = Boolean(openKey) && S.infoOpen.has(openKey)
  const box = document.createElement("div")
  box.className = "ledger collapsible" + (open ? " open" : "")
  const head = document.createElement("button")
  head.type = "button"
  head.className = "ledger-head"
  head.setAttribute("aria-expanded", open ? "true" : "false")
  const caret = document.createElement("span")
  caret.className = "ledger-caret"
  caret.textContent = open ? "\u25be" : "\u25b8"
  const title = document.createElement("span")
  title.className = "dirs-label"
  title.textContent = label
  const summaryText = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || ""
  const summary = document.createElement("span")
  summary.className = "ledger-summary"
  summary.textContent = summaryText.length > 40 ? summaryText.slice(0, 40).trimEnd() + "\u2026" : summaryText
  summary.title = summaryText
  head.append(caret, title, summary)
  head.onclick = () => {
    if (!openKey) return
    if (S.infoOpen.has(openKey)) S.infoOpen.delete(openKey)
    else S.infoOpen.add(openKey)
    renderDetail()
  }
  box.appendChild(head)
  // 默认收起不渲染正文（约束可能是多行长文），展开才挂 .info-body。
  if (open) {
    const body = document.createElement("div")
    body.className = "info-body"
    body.textContent = text
    box.appendChild(body)
  }
  return box
}

/** 保留：panel-static 切片锚点与旧调用点；入口判定已改用 operatorEntryMode。 */
/** 面板头部固定入口（二态）：有存活看板管家时跳转；没有时「新建看板管家」；探测不可用时回落白名单首项并附提示。 */
function operatorSessionId() {
  if (!(S.operators instanceof Set)) return ""
  for (const id of S.operators) {
    if (typeof id === "string" && id) return id
  }
  return ""
}

function updateOperatorEntry() {
  const btn = el("operator-entry")
  if (!btn) return
  const mode = operatorEntryMode(S.operators, S.operatorHealth)
  const checked = Boolean(S.operatorHealth && S.operatorHealth.checked === true)
  const hint = " · " + t("operatorProbeHint")
  btn.hidden = false
  if (mode.mode === "jump") {
    const openSession = () => {
      void gotoSession(mode.sessionId).catch((error) => toast(String((error && error.code) || "ERR"), "error"))
    }
    btn.textContent = t("operatorEntry")
    if (checked) {
      btn.title = t("operatorEntryTitle")
      btn.setAttribute("aria-label", t("operatorEntryTitle"))
    } else {
      btn.title = t("operatorEntryTitle") + hint
      btn.setAttribute("aria-label", t("operatorEntryTitle") + hint)
    }
    btn.disabled = false
    btn.onclick = openSession
    return
  }
  btn.textContent = t("operatorCreate")
  if (checked) {
    btn.title = t("operatorCreateTitle")
    btn.setAttribute("aria-label", t("operatorCreateTitle"))
  } else {
    btn.title = t("operatorCreateTitle") + hint
    btn.setAttribute("aria-label", t("operatorCreateTitle") + hint)
  }
  btn.disabled = S.operatorBusy
  btn.onclick = () => void submitOperatorBootstrap()
}

async function submitOperatorBootstrap() {
  if (S.operatorBusy) return
  S.operatorBusy = true
  updateOperatorEntry()
  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/operator-bootstrap",
      body: JSON.stringify({ session: S.me })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }
  try {
    if (!code) {
      const sessionId = String(data.sessionId || "")
      toast(t("operatorCreated"), "success")
      // 先跳新会话再刷新 /board：避免滞后的 /board 立刻把入口改回「新建」。
      void gotoSession(sessionId).catch((error) => toast(String((error && error.code) || (error && error.message) || "ERR"), "error"))
      await loadBoard(false)
      return
    }
    if (code === "operator-exists" && data && data.sessionId) {
      const sessionId = String(data.sessionId)
      await loadBoard(false)
      void gotoSession(sessionId).catch((error) => toast(String((error && error.code) || (error && error.message) || "ERR"), "error"))
      return
    }
    let message = code + (detail ? " · " + detail : "")
    if (data && data.sessionId) message += " · " + t("operatorOrphan") + " " + String(data.sessionId)
    toast(message, "error")
  } finally {
    S.operatorBusy = false
    updateOperatorEntry()
  }
}

function validLinkHref(href) {
  const value = String(href || "")
  return /^https?:\/\//i.test(value) || (value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\"))
}

function startLinksEdit(task) {
  if (S.linksBusy) return
  // 不同任务的旧草稿直接丢弃，草稿只服务当前 task.id。
  if (S.linksEditFor && S.linksEditFor !== task.id) {
    S.linksDraft = []
    S.linksError = ""
  }
  S.linksEditFor = task.id
  S.linksDraft = (task.links || []).map((link) => ({
    label: String((link && link.label) || ""),
    href: String((link && link.href) || "")
  }))
  S.linksError = ""
  renderDetail()
}

function linksEditor(task) {
  const box = document.createElement("div")
  box.className = "task-links-editor"
  S.linksDraft.forEach((item, index) => {
    const row = document.createElement("div")
    row.className = "task-link-row"
    const labelInput = document.createElement("input")
    labelInput.type = "text"
    labelInput.className = "rename"
    labelInput.placeholder = t("linkLabelHint")
    labelInput.title = t("linkLabel")
    labelInput.value = item.label
    labelInput.disabled = S.linksBusy
    labelInput.oninput = () => {
      S.linksDraft[index].label = labelInput.value
    }
    const hrefInput = document.createElement("input")
    hrefInput.type = "text"
    hrefInput.className = "rename"
    hrefInput.placeholder = t("linkHrefHint")
    hrefInput.title = t("linkHref")
    hrefInput.value = item.href
    hrefInput.disabled = S.linksBusy
    hrefInput.oninput = () => {
      S.linksDraft[index].href = hrefInput.value
    }
    const remove = button(t("removeLink"), "danger", () => {
      if (S.linksBusy) return
      S.linksDraft.splice(index, 1)
      renderDetail()
    })
    remove.disabled = S.linksBusy
    row.append(labelInput, hrefInput, remove)
    box.appendChild(row)
  })
  const actions = document.createElement("div")
  actions.className = "task-links-actions"
  const add = button(t("addLink"), "", () => {
    if (S.linksBusy) return
    S.linksDraft.push({ label: "", href: "" })
    renderDetail()
  })
  add.disabled = S.linksBusy
  const save = button(S.linksBusy ? t("saving") : t("save"), "primary", () => void submitLinks(task))
  save.disabled = S.linksBusy
  const cancel = button(t("cancel"), "", () => {
    if (S.linksBusy) return
    S.linksEditFor = ""
    S.linksDraft = []
    S.linksError = ""
    renderDetail()
  })
  cancel.disabled = S.linksBusy
  actions.append(add, save, cancel)
  if (S.linksError) {
    const err = document.createElement("div")
    err.className = "orphan"
    err.textContent = S.linksError
    box.appendChild(err)
  }
  box.appendChild(actions)
  return box
}

async function submitLinks(task) {
  if (S.linksBusy) return
  const cleaned = []
  for (const item of S.linksDraft) {
    const label = String((item && item.label) || "").trim()
    const href = String((item && item.href) || "").trim()
    if (!label || label.length > 80 || !href || href.length > 1000 || !validLinkHref(href)) {
      S.linksError = t("linkInvalid")
      renderDetail()
      return
    }
    cleaned.push({ label, href })
  }
  if (cleaned.length > 20) {
    S.linksError = t("linkInvalid")
    renderDetail()
    return
  }
  S.linksBusy = true
  S.linksError = ""
  renderDetail()

  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/task-links",
      body: JSON.stringify({
        taskId: task.id,
        session: S.me,
        links: cleaned,
        expectRev: task.rev
      })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }

  S.linksBusy = false
  if (!code) {
    S.linksEditFor = ""
    S.linksDraft = []
    S.linksError = ""
    toast(t("linksSaved"), "success")
    await loadBoard(false)
    return
  }
  S.linksError = code + (detail ? " · " + detail : "")
  toast(S.linksError, "error")
  renderDetail()
}

/* ---------------- status switch（面板四态按钮，POST /task-status） ---------------- */

const STATUS_OPTIONS = ["active", "blocked", "done", "dropped"]

function statusLabel(status) {
  return status === "blocked" ? t("statusBlocked") : t("phase_" + status)
}

async function submitStatus(task, status) {
  if (S.statusBusy) return
  if (task.status === status) return
  S.statusBusy = true
  renderDetail()

  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/task-status",
      body: JSON.stringify({
        taskId: task.id,
        session: S.me,
        expectRev: task.rev,
        status
      })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }

  S.statusBusy = false
  if (code) {
    // 修复(2026-12-23)：rev 冲突/记录已不存在时先刷新 /board 让 task.rev 与列表更新，再提示并重绘。
    if (code === "rev-conflict" || code === "record-not-found") await loadBoard(false)
    toast(code + (detail ? " · " + detail : ""), "error")
    renderDetail()
    return
  }
  toast(t("statusSaved") + " · " + statusLabel(status), "success")
  // 刷新 /board：任务按新 status 移到对应页签（不在当前页签时选中会由 loadBoard 纠正）。
  await loadBoard(false)
}

/* ---------------- drag reorder（任务列表 / 成员行，POST /task-order、/task-workers-order） ---------------- */

async function reorderTasks(fromId, toId) {
  const from = S.ids.indexOf(fromId)
  const to = S.ids.indexOf(toId)
  if (from < 0 || to < 0 || from === to) return
  const beforeIds = S.ids.slice()
  S.ids.splice(from, 1)
  S.ids.splice(to, 0, fromId)
  render()

  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/task-order",
      body: JSON.stringify({ session: S.me, ids: S.ids.slice() })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }

  if (code) {
    S.ids = beforeIds
    toast(code + (detail ? " · " + detail : ""), "error")
    render()
    return
  }
  await loadBoard(false)
}

async function reorderWorkers(task, fromId, toId) {
  if (!fromId || !toId || fromId === toId) return
  const workerIds = (task.members || [])
    .filter((m) => m && m.sessionId && m.sessionId !== task.coordinator && !m.isLead)
    .map((m) => m.sessionId)
  const from = workerIds.indexOf(fromId)
  const to = workerIds.indexOf(toId)
  if (from < 0 || to < 0 || from === to) return
  workerIds.splice(from, 1)
  workerIds.splice(to, 0, fromId)

  let res = null
  let data = null
  let code = ""
  let detail = ""
  try {
    res = await host.serviceRequest({
      method: "POST",
      path: "/task-workers-order",
      body: JSON.stringify({ taskId: task.id, session: S.me, expectRev: task.rev, workerIds })
    })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
      const err = data && data.error
      code = typeof err === "string" ? err : (err && (err.code || err.error)) || "ERR"
      detail = data && data.detail ? String(data.detail) : ""
    }
  } catch (error) {
    code = String((error && error.code) || (error && error.message) || "ERR")
  }

  if (code) {
    // 修复(2026-12-23)：rev 冲突/记录已不存在时先刷新 /board 让 task.rev 与成员列表更新，再提示。
    if (code === "rev-conflict" || code === "record-not-found") await loadBoard(false)
    toast(code + (detail ? " · " + detail : ""), "error")
    return
  }
  await loadBoard(false)
}

/* ---------------- task graph（执行图 tab） ---------------- */

function graphOpenSession(sessionId) {
  void gotoSession(sessionId).catch((error) =>
    toast(String((error && error.code) || (error && error.message) || "ERR"), "error")
  )
}

function graphNodeStatus(node) {
  if (!node) return "unknown"
  // 修复(2026-12-23)：执行图状态与详情同源（stateOf：pending/live/service/busy），再按节点角色决定是否用 outcome 回退。
  const state = stateOf({ sessionId: node.sessionId })
  return graphStatusFromState(node, state, node.role)
}

function graphStatusKey(status) {
  if (status === "run") return "graphRunning"
  if (status === "wait") return "graphWaiting"
  if (status === "done") return "graphDone"
  if (status === "failed") return "graphFailed"
  if (status === "unknown") return "graphUnknown"
  return "graphIdle"
}

async function loadTaskGraph(task, force = false) {
  if (!task || !task.id) return
  if (typeof host.serviceRequest !== "function") {
    S.graph = { taskId: task.id, loading: false, error: "no-service-api", at: 0, data: null }
    if (S.detailTab === "graph") renderDetail()
    return
  }
  const same = S.graph.taskId === task.id
  if (!force && same && (S.graph.loading || S.graph.data)) return
  const seq = ++S.graphSeq
  S.graph = {
    taskId: task.id,
    loading: true,
    error: "",
    at: same ? S.graph.at : 0,
    data: same ? S.graph.data : null
  }
  if (S.detailTab === "graph") renderDetail()
  let res = null
  let data = null
  let err = ""
  try {
    res = await host.serviceRequest({ method: "GET", path: "/task-graph", query: { task: task.id } })
    const text = typeof res?.body === "string" ? res.body : ""
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true || !data.lead) {
      const raw = data && data.error
      const detail = data && data.detail ? String(data.detail) : ""
      const code = typeof raw === "string" ? raw : (raw && (raw.code || raw.error)) || "status " + (res && res.status)
      err = code + (detail ? " \u00b7 " + detail : "")
    }
  } catch (error) {
    err = String((error && error.code) || (error && error.message) || "ERR")
  }
  const cur = currentTask()
  if (!cur || cur.id !== task.id) return
  // 修复(2026-12-23)：并发刷新按请求序号写回，慢响应不覆盖新响应。
  if (seq !== S.graphSeq) return
  S.graph = {
    taskId: task.id,
    loading: false,
    error: err,
    at: err ? 0 : Date.now(),
    data: err ? (same ? S.graph.data : null) : data
  }
  if (S.detailTab === "graph") renderDetail()
}

function renderTaskGraph(box, task) {
  const wrap = document.createElement("div")
  wrap.className = "graph"
  const g = S.graph && S.graph.taskId === task.id ? S.graph : null
  const data = g && g.data ? g.data : null

  const bar = document.createElement("div")
  bar.className = "graph-bar"
  const mkCheck = (label, checked, onChange) => {
    const lab = document.createElement("label")
    lab.className = "graph-check"
    const input = document.createElement("input")
    input.type = "checkbox"
    input.checked = Boolean(checked)
    input.onchange = () => {
      onChange(Boolean(input.checked))
      renderDetail()
    }
    const span = document.createElement("span")
    span.textContent = label
    lab.append(input, span)
    return lab
  }
  bar.append(
    mkCheck(t("graphOnlyRunning"), S.graphOnlyRunning, (value) => {
      S.graphOnlyRunning = value
    }),
    mkCheck(t("graphShowHistory"), S.graphShowHistory, (value) => {
      S.graphShowHistory = value
    })
  )
  const countEl = document.createElement("span")
  countEl.className = "graph-count"
  bar.appendChild(countEl)
  wrap.appendChild(bar)

  const now = Date.now()
  const statusOf = (node) => graphNodeStatus(node)
  const treeOpts = { statusOf, now, onlyRunning: S.graphOnlyRunning, showHistory: S.graphShowHistory }
  let dataReady = false
  let groups = []
  let leadVisible = false
  let leadRows = []
  const visibleRows = []
  if (data && data.lead) {
    dataReady = true
    const lead = data.lead
    const leadStatus = statusOf(lead)
    leadRows = flattenGraphTree(filterGraphTree(lead.children || [], treeOpts))
    // 仅执行中：只要 lead 自身或其后代有 run/wait 就保留祖先链，不能把运行中节点藏掉。
    leadVisible = !S.graphOnlyRunning || leadStatus === "run" || leadStatus === "wait" || leadRows.length > 0
    const workersData = Array.isArray(data.workers) ? data.workers : []
    for (const worker of workersData) {
      const workerStatus = statusOf(worker)
      const rows = flattenGraphTree(filterGraphTree(worker.children || [], treeOpts))
      // 修复(2026-12-23)：薄记录 workers[] 默认永远显示（历史 24h 规则只作用于子代理行，不再整组隐藏/加 .hist）。
      // 仅执行中：分组头自身 run/wait 或存在可见子行（祖先链）就保留。
      const visible = S.graphOnlyRunning
        ? workerStatus === "run" || workerStatus === "wait" || rows.length > 0
        : true
      if (!visible) continue
      const collapsed = S.graphClosed.has(worker.sessionId)
      const hiddenCounts = collapsed ? graphStatusCounts(rows) : { running: 0, waiting: 0 }
      groups.push({ worker, workerStatus, rows, collapsed, hiddenCounts })
      if (!collapsed) for (const row of rows) visibleRows.push(row)
    }
    for (const row of leadRows) visibleRows.push(row)
  }
  // 顶部计数只统计实际可见（未折叠）的行；折叠组内的 run/wait 由分组头小徽标提示。
  const counts = graphStatusCounts(visibleRows)
  countEl.textContent = t("graphCount")(counts.running, counts.waiting)

  if (!g) {
    const loading = document.createElement("div")
    loading.className = "graph-empty"
    loading.textContent = t("graphLoading")
    wrap.appendChild(loading)
    box.appendChild(wrap)
    return
  }
  if (g.error && !data) {
    const err = document.createElement("div")
    err.className = "graph-error"
    err.textContent = t("graphLoadFailed") + ": " + g.error
    wrap.appendChild(err)
    wrap.appendChild(button(t("graphRetry"), "accent", () => void loadTaskGraph(task, true)))
    box.appendChild(wrap)
    return
  }
  if (!dataReady) {
    const empty = document.createElement("div")
    empty.className = "graph-empty"
    empty.textContent = data && data.lead ? t("graphEmpty") : t("graphLoading")
    wrap.appendChild(empty)
    box.appendChild(wrap)
    return
  }
  if (data.degraded) {
    const deg = document.createElement("div")
    deg.className = "graph-degraded"
    deg.textContent = t("graphDegraded")
    wrap.appendChild(deg)
  }
  if (g.error) {
    const err = document.createElement("div")
    err.className = "graph-error"
    err.textContent = t("graphLoadFailed") + ": " + g.error
    err.appendChild(button(t("graphRetry"), "accent", () => void loadTaskGraph(task, true)))
    wrap.appendChild(err)
  }

  const tree = document.createElement("div")
  tree.className = "graph-tree"
  const makeDot = (status) => {
    const dot = document.createElement("span")
    dot.className = "graph-dot"
    dot.dataset.state = status
    dot.setAttribute("aria-hidden", "true")
    return dot
  }
  const makeStatus = (status) => {
    const st = document.createElement("span")
    st.className = "graph-status"
    st.dataset.state = status
    st.textContent = t(graphStatusKey(status))
    return st
  }
  const renderSubRows = (container, rows) => {
    for (const row of rows) {
      const node = row.node
      const rowEl = document.createElement("div")
      rowEl.className =
        "graph-row" +
        (row.history ? " hist" : "") +
        (row.ancestorOnly ? " ancestor" : "") +
        (S.graphSelected === node.sessionId ? " selected" : "")
      rowEl.dataset.session = node.sessionId
      if (row.depth > 0) rowEl.style.marginInlineStart = row.depth * 12 + "px"
      rowEl.title = [node.agent, node.model, node.directory, node.sessionId, t("graphOpenHint")]
        .filter(Boolean)
        .join(" \u00b7 ")
      const title = document.createElement("span")
      title.className = "graph-row-title"
      title.textContent = node.title || node.agent || node.sessionId
      const badge = document.createElement("span")
      badge.className = "graph-badge"
      badge.textContent = agentBadge(node.agent)
      rowEl.append(makeDot(row.status), title, badge, makeStatus(row.status))
      rowEl.onclick = () => {
        S.graphSelected = node.sessionId
        for (const el of box.querySelectorAll(".graph-row.selected")) el.classList.remove("selected")
        rowEl.classList.add("selected")
      }
      rowEl.ondblclick = (event) => {
        event.preventDefault()
        graphOpenSession(node.sessionId)
      }
      container.appendChild(rowEl)
    }
  }

  if (leadVisible) {
    const lead = data.lead
    const leadStatus = statusOf(lead)
    const card = document.createElement("div")
    card.className = "graph-lead"
    card.title = [lead.agent, lead.model, lead.directory, t("graphOpenHint")].filter(Boolean).join(" \u00b7 ")
    const text = document.createElement("span")
    text.className = "graph-lead-title"
    text.textContent = t("graphLeadSession")
    const badge = document.createElement("span")
    badge.className = "graph-badge lead"
    badge.textContent = t("graphLeadBadge")
    card.append(makeDot(leadStatus), text, badge, makeStatus(leadStatus))
    card.ondblclick = (event) => {
      event.preventDefault()
      graphOpenSession(lead.sessionId)
    }
    tree.appendChild(card)
    if (leadRows.length) {
      const leadRowsEl = document.createElement("div")
      leadRowsEl.className = "graph-children graph-lead-children"
      renderSubRows(leadRowsEl, leadRows)
      tree.appendChild(leadRowsEl)
    }
  }

  if (groups.length) {
    const stem = document.createElement("div")
    stem.className = "graph-stem"
    tree.appendChild(stem)
    const groupsEl = document.createElement("div")
    groupsEl.className = "graph-groups"
    for (const group of groups) {
      const worker = group.worker
      const groupEl = document.createElement("div")
      groupEl.className = "graph-group"
      const head = document.createElement("div")
      head.className = "graph-group-head"
      head.title = [worker.project, worker.directory, worker.model, t("graphOpenHint")].filter(Boolean).join(" \u00b7 ")
      const caret = document.createElement("span")
      caret.className = "graph-caret"
      caret.textContent = group.collapsed ? "\u25b8" : "\u25be"
      const name = document.createElement("span")
      name.className = "graph-group-name"
      name.textContent = worker.title || worker.label || worker.sessionId
      const badge = document.createElement("span")
      badge.className = "graph-badge"
      badge.textContent = t("graphOrchestrator")
      head.append(caret, makeDot(group.workerStatus), name, badge)
      // 折叠组内有 run/wait 子行时在分组头给活跃提示，保证运行中/等待不会因折叠被藏起来。
      if (group.collapsed && (group.hiddenCounts.running > 0 || group.hiddenCounts.waiting > 0)) {
        const parts = []
        if (group.hiddenCounts.running > 0) parts.push(t("graphRunning") + " " + group.hiddenCounts.running)
        if (group.hiddenCounts.waiting > 0) parts.push(t("graphWaiting") + " " + group.hiddenCounts.waiting)
        const hint = document.createElement("span")
        hint.className = "graph-group-active" + (group.hiddenCounts.running === 0 ? " wait" : "")
        hint.textContent = parts.join(" \u00b7 ")
        head.appendChild(hint)
      }
      head.appendChild(makeStatus(group.workerStatus))
      let clickTimer = 0
      head.onclick = () => {
        clearTimeout(clickTimer)
        clickTimer = setTimeout(() => {
          if (S.graphClosed.has(worker.sessionId)) S.graphClosed.delete(worker.sessionId)
          else S.graphClosed.add(worker.sessionId)
          renderDetail()
        }, 220)
      }
      head.ondblclick = (event) => {
        clearTimeout(clickTimer)
        event.preventDefault()
        graphOpenSession(worker.sessionId)
      }
      groupEl.appendChild(head)
      if (!group.collapsed && group.rows.length) {
        const rowsEl = document.createElement("div")
        rowsEl.className = "graph-children"
        renderSubRows(rowsEl, group.rows)
        groupEl.appendChild(rowsEl)
      }
      groupsEl.appendChild(groupEl)
    }
    tree.appendChild(groupsEl)
  }
  if (!groups.length && !leadRows.length) {
    const empty = document.createElement("div")
    empty.className = "graph-empty"
    empty.textContent = t("graphEmpty")
    tree.appendChild(empty)
  }
  wrap.appendChild(tree)
  box.appendChild(wrap)
}

function renderDetail() {
  const box = el("detail")
  if (!box) return
  const scroll = box.scrollTop
  box.replaceChildren()
  S.stateNodes = []
  S.groupNodes = []

  if (S.loadError) {
    const err = document.createElement("div")
    err.className = "warn"
    err.textContent = t("errors") + ": " + S.loadError
    box.appendChild(err)
  }
  if (S.errors.length) {
    const errBox = document.createElement("div")
    errBox.className = "warn"
    errBox.textContent = t("errors") + " (" + S.errors.length + ")"
    for (const row of S.errors) {
      const line = document.createElement("div")
      line.className = "row-sub"
      line.textContent = (row.file || "?") + ": " + (row.error || "")
      errBox.appendChild(line)
    }
    box.appendChild(errBox)
  }

  const task = currentTask()
  if (!task) {
    const empty = document.createElement("div")
    empty.className = "empty"
    empty.textContent = S.ids.length ? t("pick") : t("none")
    box.appendChild(empty)
    box.scrollTop = scroll
    return
  }
  // 修复(2026-12-23)：链接编辑态只对当前任务生效；切到别的任务时清掉上一个任务的草稿与错误。
  if (S.linksEditFor && S.linksEditFor !== task.id) {
    S.linksEditFor = ""
    S.linksDraft = []
    S.linksError = ""
  }
  // 成员菜单同理只对打开它的那条成员行生效：切到别的任务时收起（不动 workerBusy 进行中状态）。
  if (S.workerMenuFor && S.workerMenuTaskId !== task.id) resetWorkerMenu()

  const head = document.createElement("div")
  head.className = "head"
  const name = document.createElement("span")
  name.className = "head-name"
  name.textContent = task.title || task.id
  head.appendChild(name)
  const idBadge = document.createElement("span")
  idBadge.className = "tag id"
  idBadge.textContent = task.id
  head.appendChild(idBadge)
  const phaseTag = document.createElement("span")
  phaseTag.className = "tag"
  phaseTag.textContent = task.status === "blocked" ? t("statusBlocked") : t("phase_" + taskPhase(task))
  head.appendChild(phaseTag)
  // 手动切状态：任何会话可用（四态按钮，当前状态高亮），S.statusBusy 防连点。
  const statusBar = document.createElement("span")
  statusBar.className = "status-bar"
  for (const choice of STATUS_OPTIONS) {
    const statusBtn = button(statusLabel(choice), "tiny" + (task.status === choice ? " active" : ""), () => void submitStatus(task, choice))
    statusBtn.dataset.status = choice
    statusBtn.disabled = S.statusBusy
    statusBar.appendChild(statusBtn)
  }
  head.appendChild(statusBar)
  if (isMine(task)) {
    const tag = document.createElement("span")
    tag.className = "tag"
    tag.textContent = t("you")
    head.appendChild(tag)
  }
  box.appendChild(head)

  const detailTabs = document.createElement("div")
  detailTabs.className = "detail-tabs"
  const makeDetailTab = (id, label) => {
    const tab = document.createElement("button")
    tab.type = "button"
    tab.className = "detail-tab" + (S.detailTab === id ? " active" : "")
    tab.textContent = label
    tab.onclick = () => {
      if (S.detailTab === id) return
      S.detailTab = id
      if (id === "graph" && (S.graph.taskId !== task.id || !S.graph.data)) void loadTaskGraph(task)
      renderDetail()
    }
    return tab
  }
  detailTabs.append(makeDetailTab("detail", t("tabDetail")), makeDetailTab("graph", t("tabGraph")))
  box.appendChild(detailTabs)

  if (S.detailTab === "graph") {
    if (S.graph.taskId !== task.id) {
      // 执行图 tab 下切任务：异步拉新任务的图（避免在本次 renderDetail 中同步重入）。
      setTimeout(() => {
        const cur = currentTask()
        if (cur && cur.id === task.id && S.detailTab === "graph") void loadTaskGraph(cur)
      }, 0)
    }
    renderTaskGraph(box, task)
    box.scrollTop = scroll
    return
  }

  if (task.statusLine) {
    const line = document.createElement("div")
    line.className = "statusline"
    line.textContent = task.statusLine
    box.appendChild(line)
  }

  if (task.goal) box.appendChild(infoBlock(t("goal"), task.goal, "goal", task))
  if (task.acceptance) box.appendChild(infoBlock(t("acceptance"), task.acceptance, "acceptance", task))
  if (task.constraints.length) box.appendChild(infoBlock(t("constraints"), task.constraints.map((c) => "\u00b7 " + c).join("\n"), "constraints", task))

  const members = task.members || []
  if (!members.length) {
    const warn = document.createElement("div")
    warn.className = "warn"
    warn.textContent = t("noPeers") || ""
    box.appendChild(warn)
  } else {
    const groups = groupMembers(members)
    const entries = [...groups.values()].map((group) => {
      const hasCoord = Boolean(task.coordinator) && group.list.some((m) => m.sessionId === task.coordinator)
      const st = groupState(group.list)
      const rank = hasCoord ? 0 : st === "running" || st === "running-child" ? 1 : st === "waiting" ? 2 : st === "failed" ? 3 : st === "done" ? 4 : 5
      return { ...group, hasCoord, rank }
    })
    entries.sort((a, b) => a.rank - b.rank)
    // 先按项目分桶（桶顺序沿用组排序：有负责人的项目在前），再逐项目渲染标题行 + worktree/分支组。
    const buckets = new Map()
    for (const entry of entries) {
      const projectKey = entry.project.key || ""
      if (!buckets.has(projectKey)) buckets.set(projectKey, { key: projectKey, label: entry.project.label || t("noFolder"), entries: [] })
      buckets.get(projectKey).entries.push(entry)
    }
    for (const bucket of buckets.values()) {
      box.appendChild(projectHeader(bucket))
      if (S.collapsedProjects.has(bucket.key)) continue
      for (const entry of bucket.entries) {
        const ordered = [...entry.list].sort((a, b) => (b.sessionId === task.coordinator ? 1 : 0) - (a.sessionId === task.coordinator ? 1 : 0))
        box.appendChild(groupHeader(task, entry, entry.hasCoord))
        if (S.newFor === newSessionKey(task, entry.key)) {
          box.appendChild(newSessionEditor(task, entry.key, entry.list, groupDirectory(entry.list)))
        }
        if (!S.expanded.has(entry.key)) continue
        const grid = document.createElement("div")
        grid.className = "members"
        for (const member of ordered) grid.appendChild(memberRow(task, member, entry.key))
        box.appendChild(grid)
      }
    }
  }

  // 链接区常显：任何会话都可管理（session 仅作审计）。
  const section = document.createElement("section")
  section.className = "task-links"
  const linksHead = document.createElement("div")
  linksHead.className = "task-links-head"
  const heading = document.createElement("div")
  heading.className = "task-links-title"
  heading.textContent = t("links")
  linksHead.appendChild(heading)
  if (S.linksEditFor !== task.id) {
    linksHead.appendChild(button(t("manageLinks"), "accent", () => startLinksEdit(task)))
  }
  section.appendChild(linksHead)
  if (S.linksEditFor === task.id) {
    section.appendChild(linksEditor(task))
  } else if (task.links.length) {
    const list = document.createElement("div")
    list.className = "task-links-list"
    for (const link of task.links) {
      const href = String((link && link.href) || "")
      if (!validLinkHref(href)) continue
      const a = document.createElement("a")
      a.className = "task-link"
      a.href = href
      a.target = "_blank"
      a.rel = "noopener noreferrer"
      a.title = href
      const icon = document.createElement("span")
      icon.className = "task-link-icon"
      icon.setAttribute("aria-hidden", "true")
      icon.textContent = "↗"
      const text = document.createElement("span")
      text.className = "task-link-label"
      text.textContent = link.label || href
      a.append(icon, text)
      a.onclick = (event) => {
        if (typeof host.openUrl === "function") {
          event.preventDefault()
          void Promise.resolve(host.openUrl(href)).catch(() => {})
        }
      }
      list.appendChild(a)
    }
    section.appendChild(list)
  } else {
    const empty = document.createElement("div")
    empty.className = "task-links-empty"
    empty.textContent = t("linkEmpty")
    section.appendChild(empty)
  }
  box.appendChild(section)
  box.scrollTop = scroll
}

function render() {
  renderTabs()
  renderList()
  renderDetail()
  tickStates()
}

/**
 * 当前会话切换（宿主 onSession）：S.me 只来自 onReady 的话切会话后会过期，
 * 导致「本会话」标签与当前会话标记误判。空/相同 id 直接忽略，不同则更新并重绘。
 */
function syncCurrentSession(session) {
  const id = session && typeof session.id === "string" ? session.id : ""
  if (!id || id === S.me) return
  S.me = id
  // 修复(2026-12-23)：切会话后旧会话里打开的新会话/链接编辑器与草稿失效，清掉非请求态字段（不碰 busy 进行中状态）。
  S.newFor = ""
  S.newTitle = ""
  S.newLabel = ""
  S.newError = ""
  S.newCreated = null
  S.linksEditFor = ""
  S.linksDraft = []
  S.linksError = ""
  S.workerMenuFor = ""
  S.workerMenuTaskId = ""
  S.workerLabel = ""
  S.workerProject = ""
  S.workerDirectory = ""
  S.workerError = ""
  S.workerRemoveConfirm = false
  S.dragTaskId = null
  S.dragId = null
  S.dragGroupKey = null
  // 未 mounted 时由 onReady 流程稍后渲染；仅 S.me 变化，/board 数据无需重取（不会引起循环）。
  if (S.mounted) render()
}

host.onReady((ctx) => {
  applyHostReady(ctx, document.documentElement)
  document.documentElement.dataset.theme = ctx.theme.mode
  S.loc = String(ctx.locale || "en").toLowerCase().startsWith("zh") ? "zh" : "en"
  if (ctx.session && ctx.session.id) S.me = ctx.session.id

  const setText = (id, text) => {
    const node = el(id)
    if (node) node.textContent = text
  }
  setText("app-title", t("tasks"))
  setText("refresh", t("refresh"))
  setText("sort-label", t("sort"))
  updateOperatorEntry()
  const sortEl = el("sort")
  if (sortEl) {
    if (sortEl.options[0]) sortEl.options[0].textContent = t("manual")
    if (sortEl.options[1]) sortEl.options[1].textContent = t("name")
    if (sortEl.options[2]) sortEl.options[2].textContent = t("members")
  }
  const searchEl = el("search")
  if (searchEl) searchEl.placeholder = t("search")

  if (S.mounted) return
  S.mounted = true

  // 成员弹窗 Esc 关闭：workerBusy 进行中不生效（与取消/遮罩同口径）。
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !S.workerMenuFor || S.workerBusy) return
    resetWorkerMenu()
    renderDetail()
  })

  if (!S.ticker) S.ticker = setInterval(tickStates, 1000)

  const refreshEl = el("refresh")
  if (refreshEl) {
    refreshEl.onclick = () => {
      void loadBoard(true).then(() => {
        const cur = currentTask()
        if (S.detailTab === "graph" && cur) void loadTaskGraph(cur, true)
        setTimeout(() => {
          void loadBoard(false)
            .then(() => refreshHost())
            .then(() => {
              const now = currentTask()
              if (S.detailTab === "graph" && now) void loadTaskGraph(now, true)
            })
        }, 800)
      })
    }
  }
  const toggle = el("search-toggle")
  if (toggle) {
    toggle.onclick = () => {
      const top = document.querySelector(".top")
      if (!top) return
      top.classList.toggle("search-open")
      if (top.classList.contains("search-open") && searchEl) searchEl.focus()
    }
  }
  if (searchEl) {
    searchEl.oninput = (event) => {
      S.query = event.target.value
      const list = visibleTasks()
      if (S.selected && !list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null
      render()
    }
  }
  if (sortEl) {
    sortEl.onchange = (event) => {
      S.sort = event.target.value
      render()
    }
  }

  const boot = async () => {
    await loadBoard(false)
    await refreshHost()
    render()
  }
  void boot()

  if (!S.fallbackTimer) {
    // 兜底：onSessions 丢快照时每 30 秒重取 /board（含 runtime.pending）再 listSessions 校一次会话状态。
    S.fallbackTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return
      void (async () => {
        await loadBoard(false)
        await refreshHost()
        const cur = currentTask()
        if (S.detailTab === "graph" && cur) await loadTaskGraph(cur, true)
      })()
    }, FALLBACK_MS)
  }
})

// 订阅当前会话切换；订阅时宿主若已 ready 会立即回调一次（幂等：与 onReady 已设的 S.me 相同则忽略）。
if (typeof host.onSession === "function") host.onSession(syncCurrentSession)

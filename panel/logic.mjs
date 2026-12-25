/**
 * 面板纯逻辑（浏览器打包与 node --test 共用，无 DOM/SDK 依赖）：
 * 成员占位、按成员过滤会话快照、执行图树过滤。
 */

/** 为 tasks 成员里缺少会话快照的会话补一条 unknown 占位，避免新 lead 未进 listSessions 时显示「会话不存在」。 */
export function ensureLivePlaceholders(live, tasks) {
  for (const task of tasks || []) {
    for (const member of (task && task.members) || []) {
      if (!member || !member.sessionId || live.has(member.sessionId)) continue
      live.set(member.sessionId, {
        activity: "unknown",
        title: member.alias || member.title || "",
        directory: member.directory || "",
        parentId: null
      })
    }
  }
  return live
}

export function collectMemberIds(tasks) {
  const ids = new Set()
  for (const task of tasks || []) {
    for (const member of (task && task.members) || []) {
      if (member && member.sessionId) ids.add(member.sessionId)
    }
  }
  return ids
}

/** 只保留与当前任务成员相关的会话：成员本身，以及 parentId 链能追到成员的后代（running-child 需要）。 */
export function relevantSessions(sessions, memberIds) {
  const list = Array.isArray(sessions) ? sessions : []
  const members = memberIds instanceof Set ? memberIds : new Set(memberIds || [])
  if (!members.size) return []
  const byId = new Map()
  for (const session of list) if (session && session.id) byId.set(session.id, session)
  const keep = new Set()
  for (const session of list) {
    if (!session || !session.id) continue
    if (members.has(session.id)) {
      keep.add(session.id)
      continue
    }
    let cursor = session.parentId
    let guard = 0
    while (cursor && guard < 20) {
      if (members.has(cursor)) {
        keep.add(session.id)
        break
      }
      const parent = byId.get(cursor)
      cursor = parent ? parent.parentId : null
      guard += 1
    }
  }
  return list.filter((session) => session && session.id && (keep.has(session.id) || (session.parentId && keep.has(session.parentId))))
}

export function mergeSessionSnapshots(target, sessions, projectDirectory) {
  for (const session of sessions || []) {
    if (!session || !session.id) continue
    target.set(session.id, {
      activity: session.activity || "unknown",
      title: session.title || "",
      directory: session.directory || projectDirectory || "",
      parentId: session.parentId || null
    })
  }
  return target
}

/**
 * 用本轮各项目 listSessions 快照从空表重建 live：
 * 先合并全部项目快照再按成员+parentId 链过滤（支持跨项目后代），最后补成员占位。
 * 旧快照里已消失/归档的会话不会残留。
 */
export function buildLiveMap(projectSnapshots, memberIds, tasks) {
  const combined = []
  for (const snap of projectSnapshots || []) {
    const projectDirectory = (snap && snap.directory) || ""
    const sessions = snap && Array.isArray(snap.sessions) ? snap.sessions : []
    for (const session of sessions) {
      if (!session || !session.id) continue
      combined.push({ ...session, directory: session.directory || projectDirectory })
    }
  }
  const next = new Map()
  mergeSessionSnapshots(next, relevantSessions(combined, memberIds), "")
  ensureLivePlaceholders(next, tasks)
  return next
}

/* ---------------- project / group pure logic（详情「项目 → worktree/分支 → 会话」两级分组） ---------------- */

/** 归一化目录用于比较：`/` 统一成 `\`、去尾分隔符、小写（Windows 路径不区分大小写）。 */
export function normalizeDir(dir) {
  return String(dir || "")
    .trim()
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
    .toLowerCase()
}

function lastSegment(path) {
  return String(path || "").split(/[\\/]/).filter(Boolean).pop() || ""
}

/** 宿主项目名形如「标题 · task-xxxxxxx」：只剥掉尾部 ` · task-<id>` 后缀（标题本身可能含 `·`）；剥不出就原样显示。 */
export function projectTitle(label) {
  const raw = String(label || "").trim()
  const stripped = raw.replace(/\s*\u00b7\s*task-[A-Za-z0-9-]+\s*$/, "").trim()
  return stripped || raw
}

/**
 * 成员所在目录：宿主对 worktree 常给短名，不能让它盖掉记录里的绝对目录；
 * 绝对路径优先（live 绝对 → 记录绝对），都没有才回落 live || stored。
 */
export function pickMemberDir(liveDir, stored) {
  const live = String(liveDir || "").trim()
  const storedDir = String(stored || "").trim()
  const isAbs = (dir) => /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("/")
  if (isAbs(live)) return live
  if (isAbs(storedDir)) return storedDir
  return live || storedDir
}

/**
 * 会话目录归属哪个宿主项目：
 * - 归一化后比较（大小写/分隔符不敏感）；worktree 目录 `<base>--worktrees\<name>` 按 `<base>` 归到它所属的仓库；
 * - 在 projects（[{path,label}]）里取最长前缀命中，返回 { key, label }（key = 归一化项目目录，供分组与折叠状态）；
 * - 未命中回落到候选目录本身，label 取其最后一段（保留原大小写）。
 */
export function resolveProject(directory, projects) {
  const raw = String(directory || "")
    .trim()
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
  if (!raw) return { key: "", label: "" }
  const wt = /^(.*)--worktrees\\[^\\]+$/i.exec(raw)
  const baseRaw = wt ? wt[1] : raw
  const base = baseRaw.toLowerCase()
  let best = null
  for (const project of projects || []) {
    const path = normalizeDir(project && project.path)
    if (!path) continue
    if (base !== path && !base.startsWith(path + "\\")) continue
    if (!best || path.length > best.path.length) best = { path, label: project && project.label }
  }
  if (best) return { key: best.path, label: projectTitle(best.label) || lastSegment(baseRaw) }
  return { key: base, label: lastSegment(baseRaw) }
}

/**
 * 详情分组的键与显示名：
 * - 有绝对目录用归一化完整路径做 key（不同项目下同名 worktree 目录不再撞键），label 取目录最后一段；
 * - 空 / 宿主短名无法唯一标识，key 加项目前缀兜底，label 为空时由调用方回落「无目录」。
 */
export function groupKeyFor(directory, projectKey) {
  const raw = String(directory || "").trim()
  const norm = normalizeDir(raw)
  if (/^[a-z]:\\/.test(norm) || norm.startsWith("\\")) return { key: norm, label: lastSegment(raw) }
  return { key: String(projectKey || "") + "\u0000" + lastSegment(raw), label: lastSegment(raw) }
}

/* ---------------- task-graph pure logic（执行图 tab 共用，无 DOM/SDK 依赖） ---------------- */

export const GRAPH_HISTORY_MS = 24 * 60 * 60 * 1000

/**
 * 图节点状态归一：run|wait|idle|done|failed。
 * 宿主 live activity 优先（running/retrying→run；waiting-*→wait；idle→idle）；
 * 未回答 lead 问题卡（pending）按 wait；无 live（或 activity 未知）时按 outcome 回退，最后 idle。
 */
export function graphStatus(node, live, pending = false) {
  if (pending) return "wait"
  const outcome = String((node && node.outcome) || "").trim().toLowerCase()
  // 修复(2026-12-23)：宿主 live 对已完成/失败子代理也常给 idle，idle 时须先按 outcome 映射 done/failed。
  const outcomeStatus = outcome
    ? /^(succeeded|success|completed|complete|done|ok)$/.test(outcome)
      ? "done"
      : "failed"
    : ""
  const activity = live && live.activity
  if (activity === "running" || activity === "retrying") return "run"
  if (activity === "waiting-question" || activity === "waiting-permission") return "wait"
  if (activity === "idle") return outcomeStatus || "idle"
  if (outcomeStatus) return outcomeStatus
  return "idle"
}

/**
 * 执行图节点状态（以 stateOf 结果为主，与详情同源）：run|wait|idle|done|failed|unknown。
 * - waiting→wait；running/running-child→run；done→done（outcome 明确失败可 failed）；
 * - lead/worker（薄记录成员）以 stateOf 为准，不被 outcome 覆盖（idle→idle，unknown→unknown）；
 * - subagent：stateOf 给 wait/run 时用 wait/run；否则（idle/unknown/done）按 outcome 回退
 *   succeeded→done、其它非空终止态→failed，无 outcome 时 idle/unknown。
 */
export function graphStatusFromState(node, state, role) {
  const outcome = String((node && node.outcome) || "").trim().toLowerCase()
  const outcomeFailed = Boolean(outcome) && !/^(succeeded|success|completed|complete|done|ok)$/.test(outcome)
  const outcomeDone = Boolean(outcome) && !outcomeFailed
  if (state === "waiting") return "wait"
  if (state === "running" || state === "running-child") return "run"
  if (role === "subagent") {
    if (state === "done") return outcomeFailed ? "failed" : "done"
    if (state === "idle") return outcomeFailed ? "failed" : outcomeDone ? "done" : "idle"
    if (state === "unknown") return outcomeFailed ? "failed" : outcomeDone ? "done" : "unknown"
    return "idle"
  }
  // lead / worker：与详情 stateOf 保持一致
  if (state === "done") return outcomeFailed ? "failed" : "done"
  if (state === "idle") return "idle"
  if (state === "unknown") return "unknown"
  return "idle"
}

/**
 * 历史判定（24h）：运行中/等待中永不算历史；outcome 为空（未完成）显示；
 * 已终止（outcome 非空）且 time.updated 超过 24h 算历史；无时间信息按可见处理。
 */
export function isGraphHistory(node, status, now = Date.now(), historyMs = GRAPH_HISTORY_MS) {
  if (status === "run" || status === "wait") return false
  if (!node || !node.outcome) return false
  const updated = Number(node.time && node.time.updated) || 0
  if (!updated) return false
  return now - updated > historyMs
}

/**
 * 按「仅执行中 / 显示历史会话」过滤子会话树（保留祖先链语义）：
 * - onlyRunning：仅 run/wait 节点自身保留；后代命中时保留祖先（ancestorOnly）；
 * - showHistory=false：历史节点隐藏（后代仍可见时保留祖先）。
 * 返回 [{ node, status, history, children, ancestorOnly? }]。
 */
export function filterGraphTree(nodes, opts = {}) {
  const { statusOf, now = Date.now(), onlyRunning = false, showHistory = false, historyMs = GRAPH_HISTORY_MS } = opts
  const walk = (list) => {
    const out = []
    for (const node of list || []) {
      if (!node) continue
      const status = typeof statusOf === "function" ? statusOf(node) : graphStatus(node, null, false)
      const children = walk(node.children || [])
      const selfMatches = !onlyRunning || status === "run" || status === "wait"
      const history = isGraphHistory(node, status, now, historyMs)
      const selfVisible = selfMatches && (showHistory || !history)
      if (selfVisible) {
        out.push({ node, status, history, children })
      } else if (children.length) {
        out.push({ node, status, history, children, ancestorOnly: true })
      }
    }
    return out
  }
  return walk(nodes)
}

/** 把过滤后的树扁平成按深度排序的行（DFS 先序）。 */
export function flattenGraphTree(tree, depth = 0, out = []) {
  for (const item of tree || []) {
    out.push({ ...item, depth })
    if (item.children && item.children.length) flattenGraphTree(item.children, depth + 1, out)
  }
  return out
}

/** 子代理级状态计数（执行中/等待回答）。 */
export function graphStatusCounts(items) {
  let running = 0
  let waiting = 0
  for (const item of items || []) {
    if (!item) continue
    if (item.status === "run") running++
    else if (item.status === "wait") waiting++
  }
  return { running, waiting }
}

/**
 * 看板管家入口二态：
 * - operators 兼容 Set/Array，取首个非空 string 为 first（未 checked 时的回落目标，等价旧 operatorSessionId）；
 * - health.checked===true：live 首个非空 string → jump，无则 create（跳过排前的 stale）；
 * - 未 checked：first 有值 → jump(first)，否则 create。
 */
function firstNonEmptyId(list) {
  if (!(Array.isArray(list) || list instanceof Set)) return ""
  for (const id of list) {
    if (typeof id === "string" && id) return id
  }
  return ""
}

export function operatorEntryMode(operators, health) {
  const first = firstNonEmptyId(operators)
  if (health && health.checked === true) {
    const live = firstNonEmptyId(health.live)
    return live ? { mode: "jump", sessionId: live } : { mode: "create" }
  }
  return first ? { mode: "jump", sessionId: first } : { mode: "create" }
}

/** 子会话角色短徽标：scout/designer/reviewer/implementer… 未知回退 agent 原值。 */
export function agentBadge(agent) {
  const raw = String(agent || "").trim()
  if (!raw) return "agent"
  const lower = raw.toLowerCase()
  if (lower.includes("scout")) return "scout"
  if (lower.includes("designer")) return "designer"
  if (lower.includes("reviewer")) return "reviewer"
  if (lower.includes("implementer")) return "implementer"
  if (lower.includes("tester") || lower.includes("qa") || raw.includes("测试")) return "tester"
  if (lower.includes("explore")) return "explore"
  if (lower.includes("operator")) return "operator"
  if (lower.includes("builder")) return "builder"
  if (lower.includes("planner") || raw.includes("方案")) return "planner"
  return raw
}

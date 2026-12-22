/**
 * 面板纯逻辑（浏览器打包与 node --test 共用，无 DOM/SDK 依赖）：
 * 成员占位、按成员过滤会话快照、legacy 去重。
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

/** 历史任务仅保留未迁移的（已在薄记录里的 id 不重复出现在历史折叠里）。 */
export function filterLegacy(legacy, recordIds) {
  const ids = recordIds instanceof Set ? recordIds : new Set(recordIds || [])
  return (Array.isArray(legacy) ? legacy : []).filter((row) => row && typeof row.id === "string" && !ids.has(row.id))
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

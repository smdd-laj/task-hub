import test from "node:test"
import assert from "node:assert/strict"
import {
  ensureLivePlaceholders,
  collectMemberIds,
  relevantSessions,
  mergeSessionSnapshots,
  buildLiveMap,
  filterLegacy
} from "../panel/logic.mjs"

test("ensureLivePlaceholders adds unknown placeholder for missing members only", () => {
  const live = new Map([["ses_existing", { activity: "running", title: "旧会话", directory: "D:\\work", parentId: null }]])
  const tasks = [
    {
      id: "task-a",
      members: [
        { sessionId: "ses_existing", title: "t", directory: "D:\\x" },
        { sessionId: "ses_newlead", alias: "", title: "", directory: "" },
        { sessionId: "ses_newworker", alias: "工人", directory: "D:\\work\\proj" }
      ]
    }
  ]
  ensureLivePlaceholders(live, tasks)
  assert.equal(live.get("ses_existing").activity, "running")
  assert.deepEqual(live.get("ses_newlead"), { activity: "unknown", title: "", directory: "", parentId: null })
  assert.deepEqual(live.get("ses_newworker"), { activity: "unknown", title: "工人", directory: "D:\\work\\proj", parentId: null })
})

test("relevantSessions keeps members and their descendant chain, drops unrelated sessions", () => {
  const memberIds = collectMemberIds([
    { members: [{ sessionId: "ses_lead" }, { sessionId: "ses_worker" }] }
  ])
  const sessions = [
    { id: "ses_lead", activity: "idle", parentId: null },
    { id: "ses_child1", activity: "running", parentId: "ses_lead" },
    { id: "ses_grandchild", activity: "running", parentId: "ses_child1" },
    { id: "ses_other", activity: "running", parentId: null },
    { id: "ses_other_child", activity: "running", parentId: "ses_other" }
  ]
  const kept = relevantSessions(sessions, memberIds).map((s) => s.id).sort()
  assert.deepEqual(kept, ["ses_child1", "ses_grandchild", "ses_lead"])
  assert.deepEqual(relevantSessions(sessions, new Set()), [])
})

test("mergeSessionSnapshots writes normalized session shape without mutating unrelated entries", () => {
  const target = new Map([["ses_a", { activity: "idle", title: "a", directory: "d", parentId: null }]])
  mergeSessionSnapshots(target, [{ id: "ses_b", activity: "running", parentId: "ses_a" }], "C:\\proj")
  assert.deepEqual(target.get("ses_b"), { activity: "running", title: "", directory: "C:\\proj", parentId: "ses_a" })
  assert.equal(target.get("ses_a").activity, "idle")
})

test("buildLiveMap rebuilds from empty map: drops stale sessions, keeps cross-project descendant chain, adds placeholders", () => {
  const tasks = [
    {
      id: "task-a",
      members: [
        { sessionId: "ses_lead", title: "lead", directory: "" },
        { sessionId: "ses_worker_missing", alias: "缺快照工人", directory: "D:\\work\\w" }
      ]
    }
  ]
  const memberIds = collectMemberIds(tasks)
  const snapshots = [
    {
      directory: "C:\\projA",
      sessions: [
        { id: "ses_lead", activity: "running", parentId: null },
        { id: "ses_otherA", activity: "running", parentId: null }
      ]
    },
    {
      directory: "C:\\projB",
      sessions: [{ id: "ses_child", activity: "running", parentId: "ses_lead" }]
    },
    {
      directory: "C:\\projC",
      sessions: [{ id: "ses_grandchild", activity: "running", parentId: "ses_child" }]
    }
  ]
  const live = buildLiveMap(snapshots, memberIds, tasks)
  // 旧快照（如已归档会话）不在本轮结果里 → 不残留
  assert.equal(live.has("ses_stale"), false)
  // 无关会话被过滤
  assert.equal(live.has("ses_otherA"), false)
  // 成员 + 跨项目后代链保留，目录用所属项目补齐
  assert.equal(live.get("ses_lead").activity, "running")
  assert.equal(live.get("ses_child").directory, "C:\\projB")
  assert.equal(live.get("ses_grandchild").directory, "C:\\projC")
  assert.equal(live.get("ses_grandchild").parentId, "ses_child")
  // 缺快照成员补 unknown 占位
  assert.deepEqual(live.get("ses_worker_missing"), {
    activity: "unknown",
    title: "缺快照工人",
    directory: "D:\\work\\w",
    parentId: null
  })
})

test("filterLegacy hides ids already present in board records", () => {
  const legacy = [
    { id: "task-rcesyd", title: "已迁移", status: "active", goal: "g" },
    { id: "task-old1", title: "旧一", status: "dropped", goal: "g" },
    { id: "task-yszmld", title: "已迁移2", status: "active", goal: "g" }
  ]
  const out = filterLegacy(legacy, new Set(["task-rcesyd", "task-yszmld"]))
  assert.deepEqual(out.map((r) => r.id), ["task-old1"])
  assert.deepEqual(filterLegacy(null, new Set()), [])
  assert.deepEqual(filterLegacy([{ title: "no-id" }], new Set()), [])
})

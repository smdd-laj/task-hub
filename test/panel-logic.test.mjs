import test from "node:test"
import assert from "node:assert/strict"
import {
  ensureLivePlaceholders,
  collectMemberIds,
  relevantSessions,
  mergeSessionSnapshots,
  buildLiveMap,
  normalizeDir,
  projectTitle,
  resolveProject,
  groupKeyFor,
  pickMemberDir,
  operatorEntryMode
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

test("normalizeDir unifies separators, trailing slash and case", () => {
  assert.equal(normalizeDir("D:/Work/Jonglfow-Micro/"), "d:\\work\\jonglfow-micro")
  assert.equal(normalizeDir("\\\\server\\share\\x\\"), "\\\\server\\share\\x")
  assert.equal(normalizeDir(""), "")
  assert.equal(normalizeDir(null), "")
})

test("projectTitle strips only a trailing ` · task-<id>` suffix, keeping middle dots inside the title", () => {
  assert.equal(projectTitle("\u5fae\u670d\u52a1 \u00b7 task-yszmld"), "\u5fae\u670d\u52a1")
  assert.equal(projectTitle("A \u00b7 B \u00b7 task-abc"), "A \u00b7 B")
  assert.equal(projectTitle("A \u00b7 B"), "A \u00b7 B")
  assert.equal(projectTitle("just a name"), "just a name")
  assert.equal(projectTitle(""), "")
})

test("pickMemberDir prefers absolute paths over host short names so groups keep the repo and full-path key", () => {
  // 宿主对 worktree 常只给短名：记录里的绝对目录优先，避免把成员挂到假项目 w1
  assert.equal(pickMemberDir("w1", "D:\\work\\jonglfow-micro--worktrees\\w1"), "D:\\work\\jonglfow-micro--worktrees\\w1")
  assert.equal(pickMemberDir("D:\\work\\a", "D:\\work\\b"), "D:\\work\\a")
  assert.equal(pickMemberDir("w1", "w2"), "w1")
  assert.equal(pickMemberDir("", "D:\\work\\x"), "D:\\work\\x")
  assert.equal(pickMemberDir(null, null), "")
  const projects = [{ path: "D:\\work\\jonglfow-micro", label: "\u5fae\u670d\u52a1 \u00b7 task-abc" }]
  const dir = pickMemberDir("w1", "D:\\work\\jonglfow-micro--worktrees\\w1")
  const project = resolveProject(dir, projects)
  assert.deepEqual(project, { key: "d:\\work\\jonglfow-micro", label: "\u5fae\u670d\u52a1" })
  assert.deepEqual(groupKeyFor(dir, project.key), { key: "d:\\work\\jonglfow-micro--worktrees\\w1", label: "w1" })
})

test("resolveProject maps worktree dirs to their repo, matches longest prefix, falls back to last segment", () => {
  const projects = [
    { id: "p1", path: "D:\\work\\jonglfow-micro", label: "\u5fae\u670d\u52a1 \u00b7 task-yszmld" },
    { id: "p2", path: "D:\\work", label: "\u5de5\u4f5c\u533a" },
    { id: "p3", path: "d:\\work\\jonglfow-micro--worktrees", label: "worktrees" }
  ]
  // worktree 目录按 --worktrees 归到仓库，label 取「·」前标题
  assert.deepEqual(resolveProject("D:\\work\\jonglfow-micro--worktrees\\dividend-readmodel", projects), {
    key: "d:\\work\\jonglfow-micro",
    label: "\u5fae\u670d\u52a1"
  })
  // 大小写 / 分隔符不敏感，子目录仍归到项目
  assert.equal(resolveProject("d:/WORK/JONGLFOW-MICRO/sub", projects).key, "d:\\work\\jonglfow-micro")
  // 最长前缀：没有更具体的项目时回到上层目录
  assert.equal(resolveProject("D:\\work\\other\\x", projects).key, "d:\\work")
  // 未命中回落候选目录，label 用最后一段（保留原大小写）
  assert.deepEqual(resolveProject("E:\\elsewhere\\Thing", projects), { key: "e:\\elsewhere\\thing", label: "Thing" })
  assert.deepEqual(resolveProject("", projects), { key: "", label: "" })
  assert.deepEqual(resolveProject("D:\\work\\x", []), { key: "d:\\work\\x", label: "x" })
})

test("operatorEntryMode picks live[0] when checked, falls back to first when unchecked, else create (Set/Array)", () => {
  // checked + live（stale 排前也跳过）
  assert.deepEqual(operatorEntryMode(["ses_stale", "ses_live", "ses_live2"], { checked: true, live: ["ses_live", "ses_live2"], stale: ["ses_stale"] }), { mode: "jump", sessionId: "ses_live" })
  // checked + 空 → create（即使白名单有 stale 条目）
  assert.deepEqual(operatorEntryMode(["ses_stale"], { checked: true, live: [], stale: ["ses_stale"] }), { mode: "create" })
  // 未 checked + 有白名单 → 回落首个（等价旧 operatorSessionId）
  assert.deepEqual(operatorEntryMode(["ses_first", "ses_second"], { checked: false, live: [], stale: [] }), { mode: "jump", sessionId: "ses_first" })
  // 未 checked + 空白名单 → create
  assert.deepEqual(operatorEntryMode([], { checked: false, live: [], stale: [] }), { mode: "create" })
  // Set 入参与空值容错
  assert.deepEqual(operatorEntryMode(new Set(["", null, "ses_set"]), { checked: false, live: [], stale: [] }), { mode: "jump", sessionId: "ses_set" })
  assert.deepEqual(operatorEntryMode(new Set(["ses_set"]), { checked: true, live: new Set(["ses_ok"]), stale: [] }), { mode: "jump", sessionId: "ses_ok" })
  assert.deepEqual(operatorEntryMode(new Set(), null), { mode: "create" })
})

test("groupKeyFor keys groups by full normalized path and scopes non-absolute dirs by project", () => {
  const a = groupKeyFor("D:\\work\\a--worktrees\\same", "d:\\work\\a")
  const b = groupKeyFor("D:\\work\\b--worktrees\\same", "d:\\work\\b")
  assert.deepEqual(a, { key: "d:\\work\\a--worktrees\\same", label: "same" })
  assert.notEqual(a.key, b.key)
  assert.deepEqual(groupKeyFor("", "d:\\work\\a"), { key: "d:\\work\\a\u0000", label: "" })
  assert.deepEqual(groupKeyFor("slug", "d:\\work\\a"), { key: "d:\\work\\a\u0000slug", label: "slug" })
})

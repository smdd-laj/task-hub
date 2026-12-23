import test from "node:test"
import assert from "node:assert/strict"
import {
  GRAPH_HISTORY_MS,
  graphStatus,
  graphStatusFromState,
  isGraphHistory,
  filterGraphTree,
  flattenGraphTree,
  graphStatusCounts,
  agentBadge
} from "../panel/logic.mjs"

const NOW = 1700000000000

function node(id, over = {}) {
  return { sessionId: id, title: id, agent: "general", outcome: null, time: { created: NOW, updated: NOW }, ...over }
}

test("graphStatus: live activity first, pending wait, outcome fallback", () => {
  assert.equal(graphStatus(node("a"), { activity: "running" }), "run")
  assert.equal(graphStatus(node("a"), { activity: "retrying" }), "run")
  assert.equal(graphStatus(node("a"), { activity: "waiting-question" }), "wait")
  assert.equal(graphStatus(node("a"), { activity: "waiting-permission" }), "wait")
  assert.equal(graphStatus(node("a"), { activity: "idle" }), "idle")
  assert.equal(graphStatus(node("a"), { activity: "unknown" }), "idle")
  // 宿主 live 对已完成/失败子代理也常给 idle：idle 时先按 outcome 映射
  assert.equal(graphStatus(node("a", { outcome: "failed" }), { activity: "idle" }), "failed")
  assert.equal(graphStatus(node("a", { outcome: "succeeded" }), { activity: "idle" }), "done")
  assert.equal(graphStatus(node("a", { outcome: "timeout" }), { activity: "idle" }), "failed")
  assert.equal(graphStatus(node("a"), null, true), "wait")
  assert.equal(graphStatus(node("a", { outcome: "succeeded" }), null), "done")
  assert.equal(graphStatus(node("a", { outcome: "completed" }), null), "done")
  assert.equal(graphStatus(node("a", { outcome: "failed" }), null), "failed")
  assert.equal(graphStatus(node("a", { outcome: "cancelled" }), null), "failed")
  assert.equal(graphStatus(node("a"), null), "idle")
})

test("graphStatusFromState: lead/worker follow stateOf; subagents fall back to outcome", () => {
  // worker：stateOf 为准，不被 outcome 覆盖（与详情一致）
  assert.equal(graphStatusFromState(node("w", { outcome: "succeeded" }), "running", "worker"), "run")
  assert.equal(graphStatusFromState(node("w", { outcome: "succeeded" }), "idle", "worker"), "idle")
  assert.equal(graphStatusFromState(node("w", { outcome: "succeeded" }), "waiting", "worker"), "wait")
  assert.equal(graphStatusFromState(node("w", { outcome: "succeeded" }), "done", "worker"), "done")
  assert.equal(graphStatusFromState(node("w", { outcome: "failed" }), "done", "worker"), "failed")
  assert.equal(graphStatusFromState(node("l", { outcome: "succeeded" }), "running-child", "lead"), "run")
  assert.equal(graphStatusFromState(node("l"), "unknown", "lead"), "unknown")

  // subagent：stateOf 给 wait/run 时用 wait/run；idle/unknown 再按 outcome 回退
  assert.equal(graphStatusFromState(node("s", { outcome: "succeeded" }), "idle", "subagent"), "done")
  assert.equal(graphStatusFromState(node("s", { outcome: "failed" }), "idle", "subagent"), "failed")
  assert.equal(graphStatusFromState(node("s"), "idle", "subagent"), "idle")
  assert.equal(graphStatusFromState(node("s", { outcome: "succeeded" }), "unknown", "subagent"), "done")
  assert.equal(graphStatusFromState(node("s"), "unknown", "subagent"), "unknown")
  assert.equal(graphStatusFromState(node("s", { outcome: "succeeded" }), "waiting", "subagent"), "wait")
  assert.equal(graphStatusFromState(node("s", { outcome: "failed" }), "running", "subagent"), "run")
  assert.equal(graphStatusFromState(node("s", { outcome: "failed" }), "done", "subagent"), "failed")
})

test("isGraphHistory: 24h rule with missing time treated as visible", () => {
  const old = NOW - GRAPH_HISTORY_MS - 1000
  const recent = NOW - 60 * 1000
  assert.equal(isGraphHistory(node("a", { outcome: "succeeded", time: { updated: old } }), "done", NOW), true)
  assert.equal(isGraphHistory(node("a", { outcome: "failed", time: { updated: old } }), "failed", NOW), true)
  assert.equal(isGraphHistory(node("a", { outcome: "succeeded", time: { updated: recent } }), "done", NOW), false)
  assert.equal(isGraphHistory(node("a", { outcome: "succeeded", time: { updated: 0 } }), "done", NOW), false)
  assert.equal(isGraphHistory(node("a", { outcome: null, time: { updated: old } }), "idle", NOW), false)
  // running/waiting never history
  assert.equal(isGraphHistory(node("a", { outcome: "succeeded", time: { updated: old } }), "run", NOW), false)
  assert.equal(isGraphHistory(node("a", { outcome: "succeeded", time: { updated: old } }), "wait", NOW), false)
})

test("filterGraphTree: onlyRunning keeps active rows and ancestor chain; history hidden unless showHistory", () => {
  const old = NOW - GRAPH_HISTORY_MS - 1000
  const tree = [
    node("g1", {
      children: [
        node("s1", { children: [node("s1a")] }),
        node("s2", { children: [node("s2a")] })
      ]
    }),
    node("g2", { children: [node("s3", { outcome: "succeeded", time: { updated: old } })] })
  ]
  const statuses = {
    g1: "run",
    s1: "idle",
    s1a: "run",
    s2: "wait",
    s2a: "idle",
    g2: "idle",
    s3: "done"
  }
  const statusOf = (n) => statuses[n.sessionId] || "idle"

  // 仅执行中：s1 通过后代 s1a 保留（ancestorOnly），s2 wait 保留，s2a 隐藏；g2 无可见后代隐藏
  const onlyRun = filterGraphTree(tree, { statusOf, now: NOW, onlyRunning: true })
  assert.equal(onlyRun.length, 1)
  assert.equal(onlyRun[0].node.sessionId, "g1")
  const g1Kids = onlyRun[0].children
  assert.equal(g1Kids.length, 2)
  assert.equal(g1Kids[0].node.sessionId, "s1")
  assert.equal(g1Kids[0].ancestorOnly, true)
  assert.deepEqual(g1Kids[0].children.map((c) => c.node.sessionId), ["s1a"])
  assert.equal(g1Kids[1].node.sessionId, "s2")
  assert.deepEqual(g1Kids[1].children, [])

  const flat = flattenGraphTree(onlyRun)
  assert.deepEqual(flat.map((r) => [r.node.sessionId, r.depth]), [["g1", 0], ["s1", 1], ["s1a", 2], ["s2", 1]])
  assert.deepEqual(graphStatusCounts(flat.filter((r) => r.depth > 0)), { running: 1, waiting: 1 })

  // 历史：s3 超过 24h 隐藏；勾选 showHistory 后可见
  const noHist = filterGraphTree(tree, { statusOf, now: NOW, onlyRunning: false, showHistory: false })
  const noHistFlat = flattenGraphTree(noHist).map((r) => r.node.sessionId)
  assert.equal(noHistFlat.includes("s3"), false)
  assert.equal(noHistFlat.includes("s1"), true)
  const withHist = filterGraphTree(tree, { statusOf, now: NOW, onlyRunning: false, showHistory: true })
  const withHistFlat = flattenGraphTree(withHist)
  const s3Row = withHistFlat.find((r) => r.node.sessionId === "s3")
  assert.ok(s3Row)
  assert.equal(s3Row.history, true)
})

test("agentBadge maps known agents to short badges and falls back to raw value", () => {
  assert.equal(agentBadge("code-scout"), "scout")
  assert.equal(agentBadge("solution-designer"), "designer")
  assert.equal(agentBadge("code-reviewer"), "reviewer")
  assert.equal(agentBadge("design-reviewer"), "reviewer")
  assert.equal(agentBadge("implementer"), "implementer")
  assert.equal(agentBadge("general"), "general")
  assert.equal(agentBadge("custom-agent"), "custom-agent")
  assert.equal(agentBadge(""), "agent")
})

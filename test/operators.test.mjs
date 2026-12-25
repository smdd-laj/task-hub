import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "bin", "taskhub.mjs")
const OPERATORS_MODULE = pathToFileURL(path.join(ROOT, "scripts", "operators.mjs")).href

function tmpDir(t, prefix = "taskhub-op-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function parseOut(stdout) {
  try {
    return JSON.parse(stdout)
  } catch {
    return null
  }
}

function runCli(home, args) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, USERPROFILE: home, HOME: home }
  })
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: parseOut(res.stdout) }
}

function isOperatorInHome(home, sessionId) {
  const res = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `import { isOperator } from ${JSON.stringify(OPERATORS_MODULE)}; process.stdout.write(String(isOperator(${JSON.stringify(sessionId)})))`],
    { encoding: "utf8", env: { ...process.env, USERPROFILE: home, HOME: home } }
  )
  return res.stdout.trim()
}

test("operator CLI: missing file is empty; add/list/dedupe/remove with atomic write", (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })

  const empty = runCli(home, ["operator-list"])
  assert.equal(empty.status, 0, empty.stdout + empty.stderr)
  assert.deepEqual(empty.json.operators, [])
  assert.equal(fs.existsSync(path.join(taskHub, "operators.json")), false)

  const added = runCli(home, ["operator-add", "--session", "ses_op1", "--label", "管家A"])
  assert.equal(added.status, 0, added.stdout + added.stderr)
  assert.equal(added.json.added, true)
  assert.equal(added.json.operator.sessionId, "ses_op1")
  assert.equal(added.json.operator.label, "管家A")
  assert.ok(Number.isInteger(added.json.operator.addedAt) && added.json.operator.addedAt > 0)
  const file = path.join(taskHub, "operators.json")
  const raw = JSON.parse(fs.readFileSync(file, "utf8"))
  assert.equal(raw.version, 1)
  assert.equal(raw.operators.length, 1)
  assert.equal(raw.operators[0].sessionId, "ses_op1")
  // 原子写：不留 tmp 文件
  assert.deepEqual(fs.readdirSync(taskHub).filter((name) => name.includes(".tmp-")), [])

  const second = runCli(home, ["operator-add", "--session", "ses_op2"])
  assert.equal(second.status, 0, second.stdout + second.stderr)
  assert.equal(second.json.operator.label, "看板管家")

  const firstAt = added.json.operator.addedAt
  const dedupe = runCli(home, ["operator-add", "--session", "ses_op1", "--label", "管家B"])
  assert.equal(dedupe.status, 0, dedupe.stdout + dedupe.stderr)
  assert.equal(dedupe.json.added, false)
  assert.equal(dedupe.json.operator.label, "管家B")
  assert.equal(dedupe.json.operator.addedAt, firstAt)
  assert.equal(dedupe.json.operators.length, 2)

  const listed = runCli(home, ["operator-list"])
  assert.equal(listed.status, 0)
  assert.deepEqual(listed.json.operators.map((o) => o.sessionId), ["ses_op1", "ses_op2"])

  const removed = runCli(home, ["operator-remove", "--session", "ses_op1"])
  assert.equal(removed.status, 0, removed.stdout + removed.stderr)
  assert.equal(removed.json.removed, true)
  assert.deepEqual(removed.json.operators.map((o) => o.sessionId), ["ses_op2"])
  const missing = runCli(home, ["operator-remove", "--session", "ses_op1"])
  assert.notEqual(missing.status, 0)
  assert.equal(missing.json.error, "operator-not-found")
})

test("operator CLI: validation, limit 20 and bad files reject without allowing", (t) => {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })

  const noSession = runCli(home, ["operator-add"])
  assert.notEqual(noSession.status, 0)
  assert.equal(noSession.json.error, "missing-fields")
  const badSession = runCli(home, ["operator-add", "--session", "bad-session"])
  assert.notEqual(badSession.status, 0)
  assert.equal(badSession.json.error, "bad-session")
  const badLabel = runCli(home, ["operator-add", "--session", "ses_op1", "--label", "x".repeat(81)])
  assert.notEqual(badLabel.status, 0)
  assert.equal(badLabel.json.error, "bad-label")

  // 上限 20（直接写满 20 条再 add 第 21 条）
  const file = path.join(taskHub, "operators.json")
  const full = {
    version: 1,
    operators: Array.from({ length: 20 }, (_, i) => ({ sessionId: "ses_m" + i, label: "管家" + i, addedAt: 1700000000000 + i }))
  }
  fs.writeFileSync(file, JSON.stringify(full, null, 2) + "\n")
  const over = runCli(home, ["operator-add", "--session", "ses_over"])
  assert.notEqual(over.status, 0)
  assert.equal(over.json.error, "too-many-operators")
  // 已存在项更新 label 不受上限影响
  const update = runCli(home, ["operator-add", "--session", "ses_m0", "--label", "更新"])
  assert.equal(update.status, 0, update.stdout + update.stderr)
  assert.equal(update.json.added, false)

  const before = fs.readFileSync(file, "utf8")
  assert.equal(isOperatorInHome(home, "ses_m0"), "true")
  assert.equal(isOperatorInHome(home, "ses_stranger"), "false")
  assert.ok(before.includes("更新"))

  // 坏 JSON：读错误、不放行、add 拒绝且不覆盖
  fs.writeFileSync(file, "{bad")
  const badList = runCli(home, ["operator-list"])
  assert.notEqual(badList.status, 0)
  assert.equal(badList.json.error, "operators-unreadable")
  const badAdd = runCli(home, ["operator-add", "--session", "ses_new"])
  assert.notEqual(badAdd.status, 0)
  assert.equal(badAdd.json.error, "operators-unreadable")
  assert.equal(fs.readFileSync(file, "utf8"), "{bad")
  assert.equal(isOperatorInHome(home, "ses_m0"), "false")

  // 错形状（operators 非数组 / 版本错 / 条目非法）
  for (const payload of [
    JSON.stringify({ version: 1, operators: "x" }),
    JSON.stringify({ version: 2, operators: [] }),
    JSON.stringify({ version: 1, operators: [{ sessionId: "bad", label: "x", addedAt: 1 }] }),
    JSON.stringify({ version: 1, operators: [{ sessionId: "ses_a", label: "x", addedAt: 1 }, { sessionId: "ses_a", label: "y", addedAt: 2 }] }),
    JSON.stringify({ version: 1, operators: Array.from({ length: 21 }, (_, i) => ({ sessionId: "ses_over" + i, label: "管家" + i, addedAt: 1700000000000 + i })) })
  ]) {
    fs.writeFileSync(file, payload)
    const res = runCli(home, ["operator-list"])
    assert.notEqual(res.status, 0, payload)
    assert.equal(res.json.error, "operators-unreadable", payload)
    assert.equal(isOperatorInHome(home, "ses_a"), "false", payload)
    assert.equal(isOperatorInHome(home, "ses_over0"), "false", payload)
  }
})

function runPrune(home, sessionId, staleIds, label) {
  const code = `import { pruneAndAddOperator } from ${JSON.stringify(OPERATORS_MODULE)}; process.stdout.write(JSON.stringify(pruneAndAddOperator(${JSON.stringify(sessionId)}, ${JSON.stringify(staleIds)}, ${JSON.stringify(label)})))`
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: { ...process.env, USERPROFILE: home, HOME: home }
  })
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: parseOut(res.stdout) }
}

test("pruneAndAddOperator removes only listed stale entries, keeps concurrent others, updates label, enforces limit after prune", (t) => {
  const home = tmpDir(t, "taskhub-op-prune-")
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const file = path.join(taskHub, "operators.json")
  const seed = (ops) => fs.writeFileSync(file, JSON.stringify({ version: 1, operators: ops }, null, 2) + "\n")
  const entry = (sid, label = "管家", addedAt = 1700000000000) => ({ sessionId: sid, label, addedAt })

  // 只删 staleIds 内且当前存在的条目；未列条目（模拟并发 operator-add）保留，顺序不变
  seed([entry("ses_a"), entry("ses_b", "B", 1700000000001), entry("ses_c", "C", 1700000000002)])
  const pruned = runPrune(home, "ses_new", ["ses_a", "ses_missing"], "看板管家")
  assert.equal(pruned.status, 0, pruned.stderr)
  assert.equal(pruned.json.ok, true)
  assert.equal(pruned.json.added, true)
  assert.deepEqual(pruned.json.dropped, ["ses_a"])
  assert.deepEqual(pruned.json.operators.map((o) => o.sessionId), ["ses_b", "ses_c", "ses_new"])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).operators.map((o) => o.sessionId), ["ses_b", "ses_c", "ses_new"])
  assert.equal(pruned.json.operator.label, "看板管家")

  // 同 sid 仅改 label 并保留 addedAt；顺带清 stale
  seed([entry("ses_keep", "旧名", 1700000000123), entry("ses_stale", "S", 1700000000001)])
  const updated = runPrune(home, "ses_keep", ["ses_stale"], "新名")
  assert.equal(updated.status, 0, updated.stderr)
  assert.equal(updated.json.ok, true)
  assert.equal(updated.json.added, false)
  assert.equal(updated.json.operator.label, "新名")
  assert.equal(updated.json.operator.addedAt, 1700000000123)
  assert.deepEqual(updated.json.dropped, ["ses_stale"])
  assert.deepEqual(updated.json.operators.map((o) => o.sessionId), ["ses_keep"])

  // 清完再判 20 上限：20 条时清 1 条后可加第 20 条；未清且满 20 则拒绝
  const full = Array.from({ length: 20 }, (_, i) => entry("ses_m" + i, "管家" + i, 1700000000000 + i))
  seed(full)
  const afterPrune = runPrune(home, "ses_new20", ["ses_m0"], "看板管家")
  assert.equal(afterPrune.status, 0, afterPrune.stderr)
  assert.equal(afterPrune.json.ok, true)
  assert.deepEqual(afterPrune.json.dropped, ["ses_m0"])
  assert.equal(afterPrune.json.operators.length, 20)
  assert.ok(afterPrune.json.operators.some((o) => o.sessionId === "ses_new20"))
  const before = fs.readFileSync(file, "utf8")
  const over = runPrune(home, "ses_over20", [], "看板管家")
  assert.equal(over.status, 0, over.stderr)
  assert.equal(over.json.ok, false)
  assert.equal(over.json.error, "too-many-operators")
  assert.equal(fs.readFileSync(file, "utf8"), before)

  // 坏文件不覆盖
  fs.writeFileSync(file, "{bad")
  const bad = runPrune(home, "ses_new", ["ses_a"], "看板管家")
  assert.equal(bad.status, 0, bad.stderr)
  assert.equal(bad.json.ok, false)
  assert.equal(bad.json.error, "operators-unreadable")
  assert.equal(fs.readFileSync(file, "utf8"), "{bad")
})

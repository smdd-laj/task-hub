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

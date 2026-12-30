import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "bin", "taskhub.mjs")

function tmpDir(t, prefix = "taskhub-leadset-") {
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

function setup(t) {
  const home = tmpDir(t)
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  const record = {
    version: 1,
    id: "task-lead1",
    title: "Lead swap",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadOld",
    workers: [{ sessionId: "ses_w1", label: "工人", project: "p", directory: "C:\\work\\w1" }],
    links: [{ label: "MR 1", href: "https://example.com/mr/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 3
  }
  const recordPath = path.join(boardTasks, "task-lead1.json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  const ledgerPath = path.join(taskHub, "operators.json")
  fs.writeFileSync(
    ledgerPath,
    JSON.stringify({ version: 1, operators: [{ sessionId: "ses_opLead", label: "看板管家", addedAt: 1700000000000 }] }, null, 2) + "\n"
  )
  return { home, taskHub, boardTasks, recordPath, recordText, record, backupDir: path.join(taskHub, "board", "backup"), backupFile: path.join(taskHub, "board", "backup", "task-lead1.bak"), ledgerPath }
}

test("lead-set swaps leadSessionId only: rev+1, updatedAt bumped, backup + read-back, workers untouched", (t) => {
  const fx = setup(t)
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_leadNew", "--expect-rev", "3"])
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.task, "task-lead1")
  assert.equal(res.json.rev, 4)
  assert.equal(res.json.leadSessionId, "ses_leadNew")
  assert.equal(res.json.by, "ses_leadNew")
  assert.equal(res.json.backup, fx.backupFile)
  assert.equal(res.json.record.leadSessionId, "ses_leadNew")

  const afterText = fs.readFileSync(fx.recordPath, "utf8")
  const after = JSON.parse(afterText)
  assert.equal(after.leadSessionId, "ses_leadNew")
  assert.equal(after.rev, 4)
  assert.ok(after.updatedAt > fx.record.updatedAt, "updatedAt should change")
  // 其余字段逐项不变（旧负责人不自动进 workers）
  assert.equal(after.version, fx.record.version)
  assert.equal(after.id, fx.record.id)
  assert.equal(after.title, fx.record.title)
  assert.equal(after.goal, fx.record.goal)
  assert.equal(after.acceptance, fx.record.acceptance)
  assert.deepEqual(after.constraints, fx.record.constraints)
  assert.equal(after.status, fx.record.status)
  assert.equal(after.statusLine, fx.record.statusLine)
  assert.deepEqual(after.workers, fx.record.workers)
  assert.deepEqual(after.links, fx.record.links)
  assert.equal(after.createdAt, fx.record.createdAt)
  assert.deepEqual(res.json.record, after)
  assert.equal(fs.readFileSync(fx.backupFile, "utf8"), fx.recordText)
})

test("lead-set rejects already-lead without touching the record", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_leadOld"])
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "already-lead")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("lead-set rejects a session already in workers[] without writing", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_w1"])
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "lead-is-worker")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("lead-set rejects a board operator as new lead (operator-cannot-be-lead) without writing", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_opLead"])
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "operator-cannot-be-lead")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("lead-set validation errors: bad-session, missing --task, record not found", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")

  const badSession = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "bad"])
  assert.notEqual(badSession.status, 0)
  assert.equal(badSession.json.error, "bad-session")

  const badRev = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_leadNew", "--expect-rev", "abc"])
  assert.notEqual(badRev.status, 0)
  assert.equal(badRev.json.error, "bad-arg")

  const noValue = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session"])
  assert.notEqual(noValue.status, 0)
  assert.equal(noValue.json.error, "missing-fields")

  const noTask = runCli(fx.home, ["lead-set", "--session", "ses_leadNew"])
  assert.notEqual(noTask.status, 0)
  assert.equal(noTask.json.error, "missing-fields")

  const missing = runCli(fx.home, ["lead-set", "--task", "task-nope", "--session", "ses_leadNew"])
  assert.notEqual(missing.status, 0)
  assert.equal(missing.json.error, "record-not-found")

  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("lead-set --expect-rev mismatch fails with rev-conflict and no write", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_leadNew", "--expect-rev", "2"])
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "rev-conflict")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("lead-set --dry-run prints the plan without writing", (t) => {
  const fx = setup(t)
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["lead-set", "--task", "task-lead1", "--session", "ses_leadNew", "--dry-run"])
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.equal(res.json.dryRun, true)
  assert.equal(res.json.task, "task-lead1")
  assert.equal(res.json.rev, 4)
  assert.equal(res.json.leadSessionId, "ses_leadNew")
  assert.equal(res.json.record.leadSessionId, "ses_leadNew")
  assert.equal(res.json.record.rev, 4)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)
  assert.equal(fs.existsSync(fx.backupFile), false)
})

test("record-set still cannot change leadSessionId (lead-immutable); help lists lead-set", (t) => {
  const fx = setup(t)
  const patch = path.join(fx.home, "patch-lead.json")
  fs.writeFileSync(patch, JSON.stringify({ leadSessionId: "ses_leadNew" }))
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const res = runCli(fx.home, ["record-set", "--task", "task-lead1", "--session", "ses_any", "--json", patch])
  assert.notEqual(res.status, 0)
  assert.equal(res.json.error, "lead-immutable")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  const help = runCli(fx.home, ["help"])
  assert.equal(help.status, 0, help.stderr)
  assert.ok(help.stdout.includes("taskhub lead-set --task <id> --session <新负责人 ses>"))
  assert.ok(help.stdout.includes("--session 是新负责人"))
})

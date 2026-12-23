import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "bin", "taskhub.mjs")

function tmpDir(t, prefix = "taskhub-opcli-") {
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
    id: "task-op1",
    title: "Operator CLI",
    goal: "g",
    acceptance: "a",
    constraints: ["c1"],
    status: "active",
    statusLine: "推进中",
    leadSessionId: "ses_leadR",
    workers: [{ sessionId: "ses_w1", label: "工人", project: "p", directory: "C:\\work\\w1" }],
    links: [{ label: "MR 1", href: "https://example.com/mr/1" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1
  }
  const recordPath = path.join(boardTasks, "task-op1.json")
  const recordText = JSON.stringify(record, null, 2) + "\n"
  fs.writeFileSync(recordPath, recordText)
  fs.writeFileSync(path.join(taskHub, "operators.json"), JSON.stringify({
    version: 1,
    operators: [{ sessionId: "ses_opR", label: "看板管家", addedAt: 1700000000000 }]
  }, null, 2) + "\n")
  return { home, taskHub, boardTasks, recordPath, recordText, backupDir: path.join(taskHub, "board", "backup") }
}

test("record-set allows operator (whitelist) to update any record; stranger rejected; lead unchanged", (t) => {
  const fx = setup(t)

  const op = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_opR", "--line", "operator 更新", "--expect-rev", "1"])
  assert.equal(op.status, 0, op.stdout + op.stderr)
  assert.equal(op.json.by, "operator")
  assert.equal(op.json.rev, 2)
  const afterOp = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(afterOp.statusLine, "operator 更新")
  assert.equal(afterOp.leadSessionId, "ses_leadR")
  assert.equal(afterOp.title, "Operator CLI")
  assert.equal(afterOp.workers.length, 1)
  assert.equal(afterOp.links.length, 1)
  assert.deepEqual(afterOp.constraints, ["c1"])
  assert.equal(fs.readFileSync(path.join(fx.backupDir, "task-op1.bak"), "utf8"), fx.recordText)
  const afterOpText = fs.readFileSync(fx.recordPath, "utf8")

  const stranger = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_stranger", "--line", "x"])
  assert.notEqual(stranger.status, 0)
  assert.equal(stranger.json.error, "not-lead")
  assert.ok(stranger.json.detail.includes("看板管家"), stranger.json.detail)
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), afterOpText)

  const lead = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_leadR", "--line", "lead 更新", "--expect-rev", "2"])
  assert.equal(lead.status, 0, lead.stdout + lead.stderr)
  assert.equal(lead.json.by, "lead")
  assert.equal(lead.json.rev, 3)

  const conflict = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_opR", "--line", "x", "--expect-rev", "2"])
  assert.notEqual(conflict.status, 0)
  assert.equal(conflict.json.error, "rev-conflict")
})

test("record-set operator cannot change leadSessionId (--json update or --create)", (t) => {
  const fx = setup(t)
  const patch = path.join(fx.home, "patch-lead.json")
  fs.writeFileSync(patch, JSON.stringify({ leadSessionId: "ses_evil" }))
  const before = fs.readFileSync(fx.recordPath, "utf8")
  const badUpdate = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_opR", "--json", patch])
  assert.notEqual(badUpdate.status, 0)
  assert.equal(badUpdate.json.error, "lead-mismatch")
  assert.equal(fs.readFileSync(fx.recordPath, "utf8"), before)

  const patch2 = path.join(fx.home, "patch-create.json")
  fs.writeFileSync(patch2, JSON.stringify({ leadSessionId: "ses_other", title: "新", goal: "g", acceptance: "a" }))
  const badCreate = runCli(fx.home, ["record-set", "--task", "task-opnew", "--create", "--session", "ses_opR", "--json", patch2])
  assert.notEqual(badCreate.status, 0)
  assert.equal(badCreate.json.error, "lead-mismatch")
  assert.equal(fs.existsSync(path.join(fx.boardTasks, "task-opnew.json")), false)

  // operator 更新其它字段（links）正常
  const patch3 = path.join(fx.home, "patch-links.json")
  fs.writeFileSync(patch3, JSON.stringify({ links: [{ label: "新链接", href: "https://example.com/new" }] }))
  const okLinks = runCli(fx.home, ["record-set", "--task", "task-op1", "--session", "ses_opR", "--json", patch3, "--expect-rev", "1"])
  assert.equal(okLinks.status, 0, okLinks.stdout + okLinks.stderr)
  assert.equal(okLinks.json.by, "operator")
  assert.equal(okLinks.json.rev, 2)
  const rec = JSON.parse(fs.readFileSync(fx.recordPath, "utf8"))
  assert.equal(rec.leadSessionId, "ses_leadR")
  assert.deepEqual(rec.links, [{ label: "新链接", href: "https://example.com/new" }])
})

test("record-set --create rejects board operator as lead; plain lead creation still works", (t) => {
  const fx = setup(t)

  const opCreate = runCli(fx.home, ["record-set", "--task", "task-opcreate", "--create", "--session", "ses_opR", "--line", "x"])
  assert.notEqual(opCreate.status, 0)
  assert.equal(opCreate.json.error, "lead-mismatch")
  assert.ok(opCreate.json.detail.includes("看板管家不能作为 lead 创建记录"), opCreate.json.detail)
  assert.equal(fs.existsSync(path.join(fx.boardTasks, "task-opcreate.json")), false)

  const leadCreate = runCli(fx.home, ["record-set", "--task", "task-leadnew", "--create", "--session", "ses_leadR", "--title", "新任务", "--goal", "g", "--accept", "a"])
  assert.equal(leadCreate.status, 0, leadCreate.stdout + leadCreate.stderr)
  assert.equal(leadCreate.json.by, "lead")
  assert.equal(leadCreate.json.rev, 1)
  const created = JSON.parse(fs.readFileSync(path.join(fx.boardTasks, "task-leadnew.json"), "utf8"))
  assert.equal(created.leadSessionId, "ses_leadR")
})

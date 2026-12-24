import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import {
  validateRecord,
  readRecord,
  listRecords,
  writeRecordAtomic,
  makeBoardView,
  readBoardOrder,
  writeBoardOrder,
  MAX_RECORD_BYTES
} from "../scripts/board-store.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const CLI = path.join(ROOT, "bin", "taskhub.mjs")

function tmpDir(t, prefix = "taskhub-board-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function validRecord(over = {}) {
  return {
    version: 1,
    id: "task-abcd",
    title: "测试任务",
    goal: "目标",
    acceptance: "验收",
    constraints: [],
    status: "active",
    statusLine: "正在推进",
    leadSessionId: "ses_lead1",
    workers: [{ sessionId: "ses_w1", label: "w1", project: "proj", directory: "C:\\work\\proj", role: "main" }],
    links: [{ label: "文档", href: "https://example.com/doc" }],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    rev: 1,
    ...over
  }
}

test("validateRecord accepts a valid record and rejects schema violations", () => {
  assert.deepEqual(validateRecord(validRecord()), [])

  const unknown = validRecord({ extra: 1 })
  assert.ok(validateRecord(unknown).some((e) => e.field === "extra"))

  const badStatus = validRecord({ status: "paused" })
  assert.ok(validateRecord(badStatus).some((e) => e.field === "status"))

  const badId = validRecord({ id: "TASK-bad" })
  assert.ok(validateRecord(badId).some((e) => e.field === "id"))

  const badLead = validRecord({ leadSessionId: "ses_ok", workers: [{ sessionId: "ses_ok" }] })
  assert.ok(validateRecord(badLead).some((e) => /workers\[0\]\.sessionId/.test(e.field) && /leadSessionId/.test(e.message)))

  const dupWorker = validRecord({
    workers: [{ sessionId: "ses_w1" }, { sessionId: "ses_w1" }]
  })
  assert.ok(validateRecord(dupWorker).some((e) => /duplicate/.test(e.message)))

  const tooManyWorkers = validRecord({
    workers: Array.from({ length: 31 }, (_, i) => ({ sessionId: `ses_w${i}` }))
  })
  assert.ok(validateRecord(tooManyWorkers).some((e) => e.field === "workers"))

  const schemeRelative = validRecord({ links: [{ label: "x", href: "//evil.example" }] })
  assert.ok(validateRecord(schemeRelative).some((e) => /links\[0\]\.href/.test(e.field)))

  const jsLink = validRecord({ links: [{ label: "x", href: "javascript:alert(1)" }] })
  assert.ok(validateRecord(jsLink).some((e) => /links\[0\]\.href/.test(e.field)))

  const rootLink = validRecord({ links: [{ label: "x", href: "/board/#task-1" }] })
  assert.deepEqual(validateRecord(rootLink), [])

  const backslashLink = validRecord({ links: [{ label: "x", href: "/\\evil.example" }] })
  assert.ok(validateRecord(backslashLink).some((e) => /links\[0\]\.href/.test(e.field)))

  const unknownWorkerField = validRecord({ workers: [{ sessionId: "ses_w1", alias: "x" }] })
  assert.ok(validateRecord(unknownWorkerField).some((e) => e.field === "workers[0].alias"))

  const unknownLinkField = validRecord({ links: [{ label: "x", href: "https://a.b", note: "n" }] })
  assert.ok(validateRecord(unknownLinkField).some((e) => e.field === "links[0].note"))

  const relativeDir = validRecord({ workers: [{ sessionId: "ses_w1", directory: "HUAWEI" }] })
  assert.ok(validateRecord(relativeDir).some((e) => /workers\[0\]\.directory/.test(e.field)))

  const emptyDir = validRecord({ workers: [{ sessionId: "ses_w1", directory: "" }] })
  assert.deepEqual(validateRecord(emptyDir), [])

  const hugeLinks = validRecord({
    links: Array.from({ length: 20 }, (_, i) => ({ label: "l" + i, href: "/" + "a".repeat(900) }))
  })
  const hugeErrors = validateRecord(hugeLinks)
  assert.ok(hugeErrors.some((e) => /exceeds/.test(e.message)))
  assert.ok(Buffer.byteLength(JSON.stringify(hugeLinks, null, 2), "utf8") > MAX_RECORD_BYTES)

  const emptyTitle = validRecord({ title: "   " })
  assert.ok(validateRecord(emptyTitle).some((e) => e.field === "title"))
})

test("listRecords/readRecord keep bad files untouched and report basename errors", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "tasks")
  fs.mkdirSync(tasksDir, { recursive: true })
  const good = validRecord({ id: "task-good" })
  fs.writeFileSync(path.join(tasksDir, "task-good.json"), JSON.stringify(good, null, 2) + "\n")
  const badRaw = "{ not json"
  fs.writeFileSync(path.join(tasksDir, "task-bad.json"), badRaw)
  const invalidRaw = JSON.stringify(validRecord({ id: "task-inv", status: "weird" }))
  fs.writeFileSync(path.join(tasksDir, "task-inv.json"), invalidRaw)
  fs.writeFileSync(path.join(tasksDir, "task-good.json.tmp-123"), "tmp")

  const listed = listRecords(tasksDir)
  assert.deepEqual(listed.records.map((r) => r.id), ["task-good"])
  assert.equal(listed.errors.length, 2)
  assert.deepEqual(listed.errors.map((e) => e.file).sort(), ["task-bad.json", "task-inv.json"])
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-bad.json"), "utf8"), badRaw)
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-inv.json"), "utf8"), invalidRaw)

  assert.equal(readRecord(tasksDir, "task-good").record.id, "task-good")
  assert.equal(readRecord(tasksDir, "task-good").error, null)
  assert.equal(readRecord(tasksDir, "task-missing").error, "not-found")
  assert.ok(readRecord(tasksDir, "task-bad").error.startsWith("parse-failed"))
  assert.deepEqual(listRecords(path.join(dir, "nope")), { records: [], errors: [] })
})

test("writeRecordAtomic: create/update/backup/rev/cleanup and error paths", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "tasks")
  const backupDir = path.join(dir, "backup")
  const rec = validRecord({ id: "task-atom", createdAt: 1700000000000, updatedAt: 1700000000000, rev: 1 })

  // 不存在且不允许创建 → not-found，且不建任何文件
  assert.throws(() => writeRecordAtomic(tasksDir, backupDir, rec, {}), (e) => e.code === "not-found")
  assert.equal(fs.existsSync(path.join(tasksDir, "task-atom.json")), false)

  // 创建
  const created = writeRecordAtomic(tasksDir, backupDir, rec, { allowCreate: true })
  assert.equal(created.created, true)
  assert.equal(created.record.rev, 1)
  assert.equal(created.record.createdAt, 1700000000000)
  assert.equal(created.backup, null)
  assert.deepEqual(created.record, JSON.parse(fs.readFileSync(path.join(tasksDir, "task-atom.json"), "utf8")))
  const dirFiles = fs.readdirSync(tasksDir)
  assert.deepEqual(dirFiles, ["task-atom.json"])

  // 更新：rev+1、createdAt 保留、备份上一版、updatedAt 刷新
  const updatedPayload = { ...created.record, statusLine: "第二次写", rev: 999, updatedAt: 1 }
  const updated = writeRecordAtomic(tasksDir, backupDir, updatedPayload, { expectRev: 1 })
  assert.equal(updated.created, false)
  assert.equal(updated.record.rev, 2)
  assert.equal(updated.record.createdAt, 1700000000000)
  assert.equal(updated.record.statusLine, "第二次写")
  assert.ok(updated.record.updatedAt >= 1700000000000)
  assert.ok(fs.existsSync(path.join(backupDir, "task-atom.bak")))
  assert.equal(JSON.parse(fs.readFileSync(path.join(backupDir, "task-atom.bak"), "utf8")).rev, 1)
  assert.deepEqual(fs.readdirSync(tasksDir), ["task-atom.json"])
  assert.equal(fs.readdirSync(backupDir).some((f) => f.endsWith(".lock")), false)

  // expectRev 冲突：原文件不变
  const before = fs.readFileSync(path.join(tasksDir, "task-atom.json"), "utf8")
  assert.throws(() => writeRecordAtomic(tasksDir, backupDir, updated.record, { expectRev: 1 }), (e) => e.code === "rev-conflict")
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-atom.json"), "utf8"), before)

  // 坏记录内容（校验失败）：原文件不变、无 tmp 残留
  assert.throws(
    () => writeRecordAtomic(tasksDir, backupDir, { ...updated.record, status: "bad" }, { expectRev: 2 }),
    (e) => e.code === "invalid-record"
  )
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-atom.json"), "utf8"), before)
  assert.deepEqual(fs.readdirSync(tasksDir), ["task-atom.json"])

  // 坏旧文件：拒绝覆盖，原文件不变
  const brokenPath = path.join(tasksDir, "task-broken.json")
  fs.writeFileSync(brokenPath, "{broken")
  const badRec = validRecord({ id: "task-broken" })
  assert.throws(() => writeRecordAtomic(tasksDir, backupDir, badRec, { allowCreate: true }), (e) => e.code === "bad-existing")
  assert.equal(fs.readFileSync(brokenPath, "utf8"), "{broken")
})

test("makeBoardView: records + errors, read-only, no legacy field", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "board", "tasks")
  fs.mkdirSync(tasksDir, { recursive: true })
  fs.writeFileSync(path.join(tasksDir, "task-ok.json"), JSON.stringify(validRecord({ id: "task-ok" }), null, 2) + "\n")
  fs.writeFileSync(path.join(tasksDir, "task-bad.json"), "{oops")
  const beforeTasks = fs.readdirSync(tasksDir).sort()

  const view = makeBoardView({ tasksDir })
  assert.equal(view.version, 1)
  assert.equal(typeof view.generatedAt, "number")
  assert.deepEqual(view.records.map((r) => r.id), ["task-ok"])
  assert.equal(view.errors.length, 1)
  assert.equal(view.errors[0].file, "task-bad.json")
  assert.equal("legacy" in view, false)
  assert.equal("legacyErrors" in view, false)

  // 不删、不改、不新建
  assert.deepEqual(fs.readdirSync(tasksDir).sort(), beforeTasks)
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-bad.json"), "utf8"), "{oops")

  // 缺目录时为空视图
  const emptyView = makeBoardView({ tasksDir: path.join(dir, "none") })
  assert.deepEqual(emptyView.records, [])
  assert.deepEqual(emptyView.errors, [])
  assert.equal("legacy" in emptyView, false)
})

/* ---------------- CLI（临时 USERPROFILE，绝不碰真实 ~/.task-hub） ---------------- */

function runCli(home, args) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, USERPROFILE: home, HOME: home }
  })
  let json = null
  try {
    json = JSON.parse(res.stdout)
  } catch {}
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json }
}

/* ---------------- 评审补充回归用例 ---------------- */

test("validateRecord: nested unknown fields, backslash links, 16KB limit", () => {
  assert.ok(
    validateRecord(validRecord({ workers: [{ sessionId: "ses_w1", alias: "x" }] })).some((e) => e.field === "workers[0].alias")
  )
  assert.ok(
    validateRecord(validRecord({ links: [{ label: "x", href: "https://a.b", note: "n" }] })).some((e) => e.field === "links[0].note")
  )
  assert.ok(
    validateRecord(validRecord({ links: [{ label: "x", href: "/\\evil.example" }] })).some((e) => e.field === "links[0].href")
  )
  // 刚好在 16KB 内的记录可通过；再加一条就超限被拒
  const base = validRecord({ links: [] })
  const filler = "a".repeat(990)
  let links = []
  while (links.length < 20) {
    const trial = [...links, { label: "l", href: "/" + filler }]
    const bytes = Buffer.byteLength(JSON.stringify({ ...base, links: trial }, null, 2) + "\n", "utf8")
    if (bytes > MAX_RECORD_BYTES) break
    links = trial
  }
  assert.ok(links.length > 0 && links.length < 20)
  assert.deepEqual(validateRecord({ ...base, links }), [])
  const tooBig = [...links, { label: "l", href: "/" + filler }]
  assert.ok(validateRecord({ ...base, links: tooBig }).some((e) => /exceeds/.test(e.message)))
})

test("makeBoardView: missing tasks dir is empty and never reads tasks.json", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "board", "tasks")
  fs.mkdirSync(tasksDir, { recursive: true })
  fs.writeFileSync(path.join(tasksDir, "task-ok.json"), JSON.stringify(validRecord({ id: "task-ok" }), null, 2) + "\n")
  fs.writeFileSync(path.join(dir, "tasks.json"), "{bad legacy")
  const view = makeBoardView({ tasksDir })
  assert.deepEqual(view.records.map((r) => r.id), ["task-ok"])
  assert.deepEqual(view.errors, [])
  assert.equal("legacy" in view, false)
  const noDir = makeBoardView({ tasksDir: path.join(dir, "missing-tasks") })
  assert.deepEqual(noDir.records, [])
  assert.deepEqual(noDir.errors, [])
  assert.equal("legacy" in noDir, false)
})

test("CLI record-set guards: --create needs --session; --json cannot change identity/managed/unknown fields", (t) => {
  const home = tmpDir(t, "taskhub-cli-guards-")
  const tasksDir = path.join(home, ".task-hub", "board", "tasks")
  fs.mkdirSync(tasksDir, { recursive: true })
  const seed = validRecord({ id: "task-g1", leadSessionId: "ses_leadG", rev: 1 })
  fs.writeFileSync(path.join(tasksDir, "task-g1.json"), JSON.stringify(seed, null, 2) + "\n")
  const seedRaw = fs.readFileSync(path.join(tasksDir, "task-g1.json"), "utf8")

  // create 不传 --session → 拒
  const noSession = runCli(home, ["record-set", "--task", "task-c1", "--create", "--title", "t", "--goal", "g", "--accept", "a"])
  assert.notEqual(noSession.status, 0)
  assert.equal(noSession.json.error, "missing-fields")
  assert.equal(fs.existsSync(path.join(tasksDir, "task-c1.json")), false)

  // create 仅 --json.leadSessionId 无 --session → 仍拒
  const leadOnly = path.join(home, "lead-only.json")
  fs.writeFileSync(leadOnly, JSON.stringify({ title: "t", goal: "g", acceptance: "a", leadSessionId: "ses_other" }))
  const only = runCli(home, ["record-set", "--task", "task-c2", "--create", "--json", leadOnly])
  assert.equal(only.json.error, "missing-fields")
  assert.equal(fs.existsSync(path.join(tasksDir, "task-c2.json")), false)

  // create 的 --json.leadSessionId 与 --session 不一致 → lead-mismatch
  const mismatch = runCli(home, ["record-set", "--task", "task-c3", "--session", "ses_mine", "--create", "--json", leadOnly])
  assert.equal(mismatch.json.error, "lead-mismatch")

  // create 一致则成功
  const same = path.join(home, "lead-same.json")
  fs.writeFileSync(same, JSON.stringify({ title: "t", goal: "g", acceptance: "a", leadSessionId: "ses_mine" }))
  const okCreate = runCli(home, ["record-set", "--task", "task-c4", "--session", "ses_mine", "--create", "--json", same])
  assert.equal(okCreate.status, 0)
  assert.equal(okCreate.json.rev, 1)

  // 更新路径 --json 试图改 lead/rev/createdAt/updatedAt/id/未知字段 → 全部拒绝且原文件不变
  for (const [name, patch, expectError] of [
    ["lead", { leadSessionId: "ses_hijack" }, "lead-mismatch"],
    ["rev", { rev: 99 }, "managed-field"],
    ["createdAt", { createdAt: 123 }, "managed-field"],
    ["updatedAt", { updatedAt: 123 }, "managed-field"],
    ["id", { id: "task-other" }, "id-mismatch"],
    ["unknown", { extraField: 1 }, "invalid-record"]
  ]) {
    const patchPath = path.join(home, `guard-${name}.json`)
    fs.writeFileSync(patchPath, JSON.stringify(patch))
    const res = runCli(home, ["record-set", "--task", "task-g1", "--session", "ses_leadG", "--json", patchPath])
    assert.notEqual(res.status, 0, `patch ${name}`)
    assert.equal(res.json.error, expectError, `patch ${name}`)
    assert.equal(fs.readFileSync(path.join(tasksDir, "task-g1.json"), "utf8"), seedRaw, `patch ${name} must not write`)
  }
})

test("CLI record-*: set/show/list on temp HOME", (t) => {
  const home = tmpDir(t, "taskhub-cli-home-")
  const taskHub = path.join(home, ".task-hub")
  const boardTasks = path.join(taskHub, "board", "tasks")
  fs.mkdirSync(boardTasks, { recursive: true })
  const seed = validRecord({ id: "task-act1", leadSessionId: "ses_lead1", rev: 1 })
  fs.writeFileSync(path.join(boardTasks, "task-act1.json"), JSON.stringify(seed, null, 2) + "\n")

  // record-list / record-show
  const list = runCli(home, ["record-list", "--status", "active"])
  assert.equal(list.status, 0)
  assert.equal(list.json.records.length, 1)
  assert.equal(list.json.records[0].id, "task-act1")
  const listBad = runCli(home, ["record-list", "--status", "bogus"])
  assert.notEqual(listBad.status, 0)
  const show = runCli(home, ["record-show", "--task", "task-act1"])
  assert.equal(show.status, 0)
  assert.equal(show.json.record.rev, 1)
  assert.notEqual(runCli(home, ["record-show", "--task", "task-missing"]).status, 0)

  // 非 lead 更新被拒
  const wrongLead = runCli(home, [
    "record-set",
    "--task",
    "task-act1",
    "--session",
    "ses_other",
    "--line",
    "偷改"
  ])
  assert.notEqual(wrongLead.status, 0)
  assert.equal(wrongLead.json.error, "not-lead")

  // 正确 lead 更新：rev+1 + 备份
  const okSet = runCli(home, [
    "record-set",
    "--task",
    "task-act1",
    "--session",
    "ses_lead1",
    "--line",
    "新进展",
    "--expect-rev",
    "1"
  ])
  assert.equal(okSet.status, 0)
  assert.equal(okSet.json.rev, 2)
  assert.equal(okSet.json.record.statusLine, "新进展")
  assert.ok(fs.existsSync(path.join(taskHub, "board", "backup", "task-act1.bak")))

  // expect-rev 冲突
  const conflict = runCli(home, [
    "record-set",
    "--task",
    "task-act1",
    "--session",
    "ses_lead1",
    "--line",
    "冲突",
    "--expect-rev",
    "1"
  ])
  assert.notEqual(conflict.status, 0)
  assert.equal(conflict.json.error, "rev-conflict")
  assert.equal(JSON.parse(fs.readFileSync(path.join(taskHub, "board", "tasks", "task-act1.json"), "utf8")).rev, 2)

  // 创建新记录：--create，无需已有文件
  const createWithout = runCli(home, ["record-set", "--task", "task-newp1", "--session", "ses_leadp", "--line", "x"])
  assert.notEqual(createWithout.status, 0)
  const created = runCli(home, [
    "record-set",
    "--task",
    "task-newp1",
    "--session",
    "ses_leadp",
    "--create",
    "--title",
    "新面板任务",
    "--goal",
    "g",
    "--accept",
    "a",
    "--workers-json",
    JSON.stringify([{ sessionId: "ses_wp1", label: "工人一" }])
  ])
  assert.equal(created.status, 0)
  assert.equal(created.json.rev, 1)
  assert.equal(created.json.record.statusLine, "待负责人补写")
  assert.equal(created.json.record.status, "active")

  // --create 必须给 --session（leadSessionId 只能来自 --session）；--json.leadSessionId 不一致拒
  const createNoSession = runCli(home, [
    "record-set",
    "--task",
    "task-nosess",
    "--create",
    "--title",
    "t",
    "--goal",
    "g",
    "--accept",
    "a"
  ])
  assert.notEqual(createNoSession.status, 0)
  assert.equal(createNoSession.json.error, "missing-fields")
  assert.equal(fs.existsSync(path.join(taskHub, "board", "tasks", "task-nosess.json")), false)

  const leadJson = path.join(home, "lead.json")
  fs.writeFileSync(leadJson, JSON.stringify({ title: "t", goal: "g", acceptance: "a", leadSessionId: "ses_other" }))
  const leadMismatch = runCli(home, [
    "record-set",
    "--task",
    "task-leadm",
    "--session",
    "ses_leadx",
    "--create",
    "--json",
    leadJson
  ])
  assert.notEqual(leadMismatch.status, 0)
  assert.equal(leadMismatch.json.error, "lead-mismatch")
  const leadJsonOnly = runCli(home, ["record-set", "--task", "task-leadonly", "--create", "--json", leadJson])
  assert.notEqual(leadJsonOnly.status, 0)
  assert.equal(leadJsonOnly.json.error, "missing-fields")
  assert.equal(fs.existsSync(path.join(taskHub, "board", "tasks", "task-leadonly.json")), false)

  // 更新路径 --json 试图改 leadSessionId / rev / createdAt / updatedAt / id / 未知顶层字段均被拒，记录不变
  for (const [name, patch, expectError] of [
    ["lead", { leadSessionId: "ses_hijack" }, "lead-mismatch"],
    ["rev", { rev: 99 }, "managed-field"],
    ["createdAt", { createdAt: 123 }, "managed-field"],
    ["updatedAt", { updatedAt: 123 }, "managed-field"],
    ["id", { id: "task-other" }, "id-mismatch"],
    ["unknown", { extraField: 1 }, "invalid-record"]
  ]) {
    const patchPath = path.join(home, `patch-${name}.json`)
    fs.writeFileSync(patchPath, JSON.stringify(patch))
    const res = runCli(home, [
      "record-set",
      "--task",
      "task-newp1",
      "--session",
      "ses_leadp",
      "--json",
      patchPath
    ])
    assert.notEqual(res.status, 0, `patch ${name} should be rejected`)
    assert.equal(res.json.error, expectError, `patch ${name}`)
  }
  const untouched = JSON.parse(fs.readFileSync(path.join(taskHub, "board", "tasks", "task-newp1.json"), "utf8"))
  assert.equal(untouched.rev, 1)
  assert.equal(untouched.leadSessionId, "ses_leadp")

  // --create 已存在被拒
  const createAgain = runCli(home, [
    "record-set",
    "--task",
    "task-newp1",
    "--session",
    "ses_leadp",
    "--create"
  ])
  assert.notEqual(createAgain.status, 0)
  assert.equal(createAgain.json.error, "record-exists")

  // --json 文件 + --dry-run
  const patchFile = path.join(home, "patch.json")
  fs.writeFileSync(patchFile, JSON.stringify({ status: "done", statusLine: "完成", links: [{ label: "pr", href: "https://example.com/pr" }] }))
  const drySet = runCli(home, [
    "record-set",
    "--task",
    "task-newp1",
    "--session",
    "ses_leadp",
    "--json",
    patchFile,
    "--dry-run"
  ])
  assert.equal(drySet.status, 0)
  assert.equal(drySet.json.dryRun, true)
  assert.equal(drySet.json.rev, 2)
  assert.equal(JSON.parse(fs.readFileSync(path.join(taskHub, "board", "tasks", "task-newp1.json"), "utf8")).rev, 1)

  // 创建带超出 16KB 链接 → invalid-record
  const huge = runCli(home, [
    "record-set",
    "--task",
    "task-huge1",
    "--session",
    "ses_leadh",
    "--create",
    "--title",
    "t",
    "--goal",
    "g",
    "--accept",
    "a",
    "--links-json",
    JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ label: "l" + i, href: "/" + "a".repeat(900) })))
  ])
  assert.notEqual(huge.status, 0)
  assert.equal(huge.json.error, "invalid-record")
  assert.equal(fs.existsSync(path.join(taskHub, "board", "tasks", "task-huge1.json")), false)
})

test("readBoardOrder/writeBoardOrder: missing/empty, corrupt shape, dedupe, normalize, atomic write", (t) => {
  const dir = tmpDir(t)
  const orderFile = path.join(dir, "board", "order.json")

  // 缺失 → 空，不报错、不建文件
  assert.deepEqual(readBoardOrder(orderFile), { ok: true, ids: [] })
  assert.equal(fs.existsSync(orderFile), false)

  // 坏 JSON / 错形状 → ok:false 不抛错
  fs.mkdirSync(path.dirname(orderFile), { recursive: true })
  fs.writeFileSync(orderFile, "{bad")
  const badJson = readBoardOrder(orderFile)
  assert.equal(badJson.ok, false)
  assert.ok(badJson.error.startsWith("bad-json"))
  assert.deepEqual(badJson.ids, [])
  for (const raw of ["null", "[]", "0", '""', JSON.stringify({ version: 2, ids: [] }), JSON.stringify({ version: 1, ids: "x" })]) {
    fs.writeFileSync(orderFile, raw)
    const res = readBoardOrder(orderFile)
    assert.equal(res.ok, false, raw)
    assert.ok(res.error.startsWith("bad-shape"), raw)
    assert.deepEqual(res.ids, [])
  }

  // 合法：过滤非字符串/空串并去重
  fs.writeFileSync(
    orderFile,
    JSON.stringify({ version: 1, ids: ["task-b", 5, "", "task-a", "task-b", null, "task-c"] })
  )
  assert.deepEqual(readBoardOrder(orderFile), { ok: true, ids: ["task-b", "task-a", "task-c"] })

  // 原子写：规范化（去重、非字符串丢弃、上限 500），回读校验，无 tmp 残留
  const written = writeBoardOrder(orderFile, ["task-x", 1, "", "task-y", "task-x"])
  assert.deepEqual(written, ["task-x", "task-y"])
  assert.deepEqual(JSON.parse(fs.readFileSync(orderFile, "utf8")), { version: 1, ids: ["task-x", "task-y"] })
  assert.deepEqual(fs.readdirSync(path.dirname(orderFile)).filter((n) => n.includes(".tmp-")), [])
  assert.deepEqual(readBoardOrder(orderFile).ids, ["task-x", "task-y"])

  // 上限 500
  const many = Array.from({ length: 510 }, (_, i) => "task-" + i)
  const capped = writeBoardOrder(orderFile, many)
  assert.equal(capped.length, 500)
  assert.equal(capped[0], "task-0")
  assert.equal(capped[499], "task-499")

  // 目录不存在时自动建目录；非数组输入按空处理
  const nested = path.join(dir, "nested", "deeper", "order.json")
  assert.deepEqual(writeBoardOrder(nested, null), [])
  assert.deepEqual(readBoardOrder(nested), { ok: true, ids: [] })
})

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
  migrateFromLegacy,
  exportLegacy,
  writeLegacyExport,
  makeBoardView,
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

function legacyTasks() {
  return {
    version: 1,
    extraRoot: "keep-me",
    tasks: [
      {
        id: "task-act1",
        title: "活跃一",
        goal: "g1",
        acceptance: "a1",
        progressDir: "~/.task-hub/tasks/task-act1",
        createdAt: 1000,
        updatedAt: 2000,
        status: "active",
        coordinator: "ses_lead1",
        custom: { keep: true },
        board: { repos: [{ key: "repo" }] },
        members: [
          { sessionId: "ses_lead1", title: "协调 · 活跃一", directory: "C:\\Users\\X\\.task-hub\\tasks\\task-act1", role: "main" },
          { sessionId: "ses_w1", title: "微服务", directory: "D:\\work\\micro", role: "main", alias: "ws-alias" },
          { sessionId: "ses_rel", title: "相对目录", directory: "HUAWEI" },
          { sessionId: "ses_w1", title: "重复", directory: "D:\\work\\dup", role: "helper" }
        ]
      },
      {
        id: "task-drop1",
        title: "已丢弃",
        goal: "g2",
        acceptance: "a2",
        status: "dropped",
        coordinator: "ses_lead2",
        members: [{ sessionId: "ses_lead2", title: "协调", directory: "C:\\x", role: "main" }]
      },
      {
        id: "task-done1",
        title: "已完成",
        goal: "g3",
        acceptance: "a3",
        status: "done",
        coordinator: "ses_lead3",
        members: []
      },
      {
        id: "task-nostatus",
        title: "无状态",
        goal: "g4",
        acceptance: "a4",
        coordinator: "ses_lead4",
        members: []
      }
    ]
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

test("migrateFromLegacy: dry-run, active-only, warnings, idempotency, lead-map, include-dropped", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "board", "tasks")
  const backupDir = path.join(dir, "board", "backup")
  const legacy = legacyTasks()

  // dry-run 不写盘
  const dry = migrateFromLegacy(legacy, { tasksDir, backupDir, dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.deepEqual(dry.planned, ["task-act1"])
  assert.equal(dry.records.length, 1)
  assert.equal(fs.existsSync(tasksDir), false)
  const rec = dry.records[0]
  assert.equal(rec.id, "task-act1")
  assert.equal(rec.statusLine, "待负责人补写")
  assert.equal(rec.leadSessionId, "ses_lead1")
  assert.equal(rec.workers.length, 2)
  assert.deepEqual(rec.workers.map((w) => w.sessionId), ["ses_w1", "ses_rel"])
  assert.equal(rec.workers[0].directory, "D:\\work\\micro")
  assert.equal(rec.workers[0].role, "main")
  assert.equal(rec.workers[1].directory, undefined)
  assert.ok(dry.warnings.some((w) => w.taskId === "task-act1" && w.code === "member-relative-directory"))
  assert.ok(dry.warnings.some((w) => w.code === "member-duplicate-session"))
  assert.ok(dry.skipped.some((s) => s.id === "task-drop1" && s.reason === "non-active"))
  assert.ok(dry.skipped.some((s) => s.id === "task-done1"))
  assert.equal(dry.records.some((r) => r.id === "task-drop1"), false)
  assert.deepEqual(validateRecord(rec), [])

  // lead-map 覆盖
  const mapped = migrateFromLegacy(legacy, {
    tasksDir,
    dryRun: true,
    onlyTask: "task-act1",
    leadMap: { "task-act1": "ses_overrideled" }
  })
  assert.equal(mapped.records[0].leadSessionId, "ses_overrideled")
  assert.deepEqual(mapped.records[0].workers.map((w) => w.sessionId), ["ses_lead1", "ses_w1", "ses_rel"])

  // 真写
  const real = migrateFromLegacy(legacy, { tasksDir, backupDir, dryRun: false })
  assert.deepEqual(real.written, ["task-act1"])
  assert.equal(fs.existsSync(path.join(tasksDir, "task-act1.json")), true)
  assert.equal(real.records[0].rev, 1)

  // 幂等：二次运行 skipped exists
  const again = migrateFromLegacy(legacy, { tasksDir, backupDir, dryRun: false })
  assert.deepEqual(again.written, [])
  assert.deepEqual(again.planned, [])
  assert.ok(again.skipped.some((s) => s.id === "task-act1" && s.reason === "exists"))

  // lead 自身成员是相对目录时也告警（不迁为 worker）
  const leadRel = migrateFromLegacy(
    {
      tasks: [
        {
          id: "task-lr1",
          title: "t",
          goal: "g",
          acceptance: "a",
          status: "active",
          coordinator: "ses_leadlr",
          members: [{ sessionId: "ses_leadlr", directory: "rel-dir", role: "main" }]
        }
      ]
    },
    { dryRun: true }
  )
  assert.equal(leadRel.records[0].workers.length, 0)
  assert.ok(leadRel.warnings.some((w) => w.taskId === "task-lr1" && w.code === "member-relative-directory"))

  // includeDropped：dropped/done 保留原状态，未知状态保守记 dropped 并告警
  const all = migrateFromLegacy(legacy, { tasksDir, backupDir, dryRun: true, includeDropped: true })
  const byId = Object.fromEntries(all.records.map((r) => [r.id, r]))
  assert.equal(byId["task-drop1"].status, "dropped")
  assert.equal(byId["task-done1"].status, "done")
  assert.equal(byId["task-nostatus"].status, "dropped")
  assert.ok(all.warnings.some((w) => w.taskId === "task-nostatus" && w.code === "unknown-status"))
})

test("exportLegacy: upsert preserves dropped tasks and unknown fields; write guard + backup", (t) => {
  const dir = tmpDir(t)
  const legacy = legacyTasks()
  const legacyPath = path.join(dir, "tasks.json")
  fs.writeFileSync(legacyPath, JSON.stringify(legacy, null, 2) + "\n")

  const updatedRecord = validRecord({
    id: "task-act1",
    title: "活跃一（新）",
    status: "blocked",
    statusLine: "卡住",
    leadSessionId: "ses_lead1",
    workers: [
      { sessionId: "ses_w2", label: "新工人", directory: "D:\\work\\new", role: "helper" },
      { sessionId: "ses_w1", label: "微服务", role: "main" }
    ]
  })
  const newRecord = validRecord({
    id: "task-new1",
    title: "新任务",
    status: "active",
    leadSessionId: "ses_lead9",
    workers: [{ sessionId: "ses_worker9", label: "九号", directory: "D:\\work\\nine" }]
  })

  const { merged, summary } = exportLegacy(legacy, [updatedRecord, newRecord], { now: 1700000001234 })
  assert.deepEqual(summary.updated, ["task-act1"])
  assert.deepEqual(summary.added, ["task-new1"])
  assert.deepEqual(summary.preserved.sort(), ["task-done1", "task-drop1", "task-nostatus"])
  assert.equal(summary.total, 5)
  assert.equal(merged.extraRoot, "keep-me")

  const dropped = merged.tasks.find((t) => t.id === "task-drop1")
  assert.deepEqual(dropped, legacy.tasks.find((t) => t.id === "task-drop1"))
  const act = merged.tasks.find((t) => t.id === "task-act1")
  assert.equal(act.title, "活跃一（新）")
  assert.equal(act.status, "blocked")
  assert.equal(act.coordinator, "ses_lead1")
  assert.deepEqual(act.custom, { keep: true })
  assert.deepEqual(act.board, { repos: [{ key: "repo" }] })
  assert.equal(act.progressDir, "~/.task-hub/tasks/task-act1")
  assert.equal(act.createdAt, 1000)
  assert.equal(act.updatedAt, 1700000001234)
  assert.deepEqual(act.members.map((m) => m.sessionId), ["ses_lead1", "ses_w2", "ses_w1"])
  assert.equal(act.members[0].directory, legacy.tasks[0].members[0].directory)
  assert.equal(act.members[2].directory, "D:\\work\\micro")
  assert.equal(act.members[2].alias, "ws-alias")
  const added = merged.tasks.find((t) => t.id === "task-new1")
  assert.equal(added.coordinator, "ses_lead9")
  assert.equal(added.members[0].role, "main")
  assert.equal(added.members.length, 2)

  // 纯函数不写盘
  assert.equal(fs.readFileSync(legacyPath, "utf8"), JSON.stringify(legacy, null, 2) + "\n")

  // --write 语义：备份 + 原子写 + 保留全部旧任务
  const written = writeLegacyExport(legacyPath, merged)
  assert.equal(written.written, true)
  assert.equal(written.count, 5)
  assert.ok(fs.existsSync(written.backup))
  assert.equal(JSON.parse(fs.readFileSync(written.backup, "utf8")).tasks.length, 4)
  const onDisk = JSON.parse(fs.readFileSync(legacyPath, "utf8"))
  assert.equal(onDisk.tasks.length, 5)
  assert.deepEqual(onDisk.tasks.map((t) => t.id).sort(), merged.tasks.map((t) => t.id).sort())
  assert.equal(onDisk.extraRoot, "keep-me")

  // 拒绝缩表（merged 丢失旧任务）
  const shrink = { version: 1, tasks: merged.tasks.filter((t) => t.id !== "task-drop1") }
  assert.throws(() => writeLegacyExport(legacyPath, shrink), (e) => e.code === "refuse-shrink")

  // tasks.json 损坏/缺失直接拒写
  const brokenPath = path.join(dir, "broken.json")
  fs.writeFileSync(brokenPath, "{broken")
  assert.throws(() => writeLegacyExport(brokenPath, merged), (e) => e.code === "legacy-unreadable")
  assert.equal(fs.readFileSync(brokenPath, "utf8"), "{broken")
  assert.throws(() => writeLegacyExport(path.join(dir, "missing.json"), merged), (e) => e.code === "legacy-unreadable")
  assert.equal(fs.existsSync(path.join(dir, "missing.json")), false)
  const badShape = path.join(dir, "shape.json")
  fs.writeFileSync(badShape, JSON.stringify({ tasks: "no" }))
  assert.throws(() => writeLegacyExport(badShape, merged), (e) => e.code === "legacy-unreadable")
  assert.equal(fs.readFileSync(badShape, "utf8"), JSON.stringify({ tasks: "no" }))

  // 坏记录（不合法薄记录）拒绝导出
  assert.throws(() => exportLegacy(legacy, [{ ...newRecord, status: "nope" }]), (e) => e.code === "invalid-record")
})

test("makeBoardView: records + legacy summary + errors, read-only", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "board", "tasks")
  const legacyPath = path.join(dir, "tasks.json")
  fs.mkdirSync(tasksDir, { recursive: true })
  fs.writeFileSync(path.join(tasksDir, "task-ok.json"), JSON.stringify(validRecord({ id: "task-ok" }), null, 2) + "\n")
  fs.writeFileSync(path.join(tasksDir, "task-bad.json"), "{oops")
  fs.writeFileSync(legacyPath, JSON.stringify(legacyTasks(), null, 2) + "\n")
  const beforeTasks = fs.readdirSync(tasksDir).sort()
  const beforeLegacy = fs.readFileSync(legacyPath, "utf8")

  const view = makeBoardView({ tasksDir, legacyPath })
  assert.equal(view.version, 1)
  assert.equal(typeof view.generatedAt, "number")
  assert.deepEqual(view.records.map((r) => r.id), ["task-ok"])
  assert.equal(view.errors.length, 1)
  assert.equal(view.errors[0].file, "task-bad.json")
  assert.equal(view.legacy.length, 4)
  assert.deepEqual(Object.keys(view.legacy[0]).sort(), ["goal", "id", "status", "title"])
  assert.equal(view.legacy.find((t) => t.id === "task-act1").goal, "g1")

  // 不删、不改、不新建
  assert.deepEqual(fs.readdirSync(tasksDir).sort(), beforeTasks)
  assert.equal(fs.readFileSync(legacyPath, "utf8"), beforeLegacy)
  assert.equal(fs.readFileSync(path.join(tasksDir, "task-bad.json"), "utf8"), "{oops")

  // falsy 合法 JSON（null/false/0/""）也必须报 shape 错误，不能静默当空
  for (const raw of ["null", "false", "0", '""']) {
    const badLegacy = path.join(dir, "falsy.json")
    fs.writeFileSync(badLegacy, raw)
    const falsyView = makeBoardView({ tasksDir, legacyPath: badLegacy })
    assert.equal(falsyView.legacy.length, 0)
    const legacyErr = falsyView.errors.find((e) => e.file === "falsy.json")
    assert.ok(legacyErr && /shape/.test(legacyErr.error), `falsy raw=${raw}`)
    assert.equal(falsyView.errors.some((e) => e.file === "task-bad.json"), true)
  }

  // 缺失 legacy 时不报错，legacy 为空
  const emptyView = makeBoardView({ tasksDir: path.join(dir, "none"), legacyPath: path.join(dir, "missing.json") })
  assert.deepEqual(emptyView.records, [])
  assert.deepEqual(emptyView.legacy, [])
  assert.deepEqual(emptyView.errors, [])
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

test("makeBoardView: falsy legacy JSON is reported, missing tasks dir is empty", (t) => {
  const dir = tmpDir(t)
  const tasksDir = path.join(dir, "board", "tasks")
  fs.mkdirSync(tasksDir, { recursive: true })
  fs.writeFileSync(path.join(tasksDir, "task-ok.json"), JSON.stringify(validRecord({ id: "task-ok" }), null, 2) + "\n")
  for (const raw of ["null", "false", "0", '""']) {
    const legacyPath = path.join(dir, "tasks.json")
    fs.writeFileSync(legacyPath, raw)
    const view = makeBoardView({ tasksDir, legacyPath })
    assert.deepEqual(view.legacy, [])
    assert.ok(view.errors.some((e) => e.file === "tasks.json" && /shape/.test(e.error)), `raw=${raw}`)
    assert.equal(view.errors.some((e) => /parse-failed/.test(e.error)), false, `raw=${raw}`)
  }
  const noDir = makeBoardView({ tasksDir: path.join(dir, "missing-tasks"), legacyPath: path.join(dir, "tasks.json") })
  assert.deepEqual(noDir.records, [])
  assert.ok(noDir.errors.some((e) => e.file === "tasks.json"))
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

test("CLI record-*: set/show/list/migrate/export-legacy on temp HOME", (t) => {
  const home = tmpDir(t, "taskhub-cli-home-")
  const taskHub = path.join(home, ".task-hub")
  fs.mkdirSync(taskHub, { recursive: true })
  const legacyPath = path.join(taskHub, "tasks.json")
  fs.writeFileSync(legacyPath, JSON.stringify(legacyTasks(), null, 2) + "\n")
  const legacySha = fs.readFileSync(legacyPath, "utf8")

  // dry-run migration 不写盘、不改 tasks.json
  const migDry = runCli(home, ["record-migrate", "--all", "--dry-run"])
  assert.equal(migDry.status, 0)
  assert.equal(migDry.json.dryRun, true)
  assert.deepEqual(migDry.json.planned, ["task-act1"])
  assert.equal(fs.existsSync(path.join(taskHub, "board", "tasks", "task-act1.json")), false)
  assert.equal(fs.readFileSync(legacyPath, "utf8"), legacySha)

  // 真迁移
  const mig = runCli(home, ["record-migrate", "--all"])
  assert.equal(mig.status, 0)
  assert.deepEqual(mig.json.written, ["task-act1"])
  assert.equal(fs.existsSync(path.join(taskHub, "board", "tasks", "task-act1.json")), true)
  assert.equal(fs.readFileSync(legacyPath, "utf8"), legacySha)

  // 幂等二次：skipped exists
  const migAgain = runCli(home, ["record-migrate", "--all"])
  assert.equal(migAgain.status, 0)
  assert.deepEqual(migAgain.json.written, [])
  assert.ok(migAgain.json.skipped.some((s) => s.id === "task-act1" && s.reason === "exists"))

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

  // export-legacy 默认输出候选 JSON（不写旧 tasks.json）
  const exported = runCli(home, ["record-export-legacy", "--all"])
  assert.equal(exported.status, 0)
  assert.ok(exported.json.merged)
  assert.equal(exported.json.merged.tasks.length, 5)
  assert.equal(fs.readFileSync(legacyPath, "utf8"), legacySha)
  assert.equal(exported.json.summary.updated.includes("task-act1"), true)
  assert.equal(exported.json.summary.added.includes("task-newp1"), true)
  const kept = exported.json.merged.tasks.find((t) => t.id === "task-drop1")
  assert.equal(kept.status, "dropped")

  // --write 仅允许 --all
  const writeOne = runCli(home, ["record-export-legacy", "--task", "task-act1", "--write"])
  assert.notEqual(writeOne.status, 0)
  assert.equal(writeOne.json.error, "write-requires-all")
  assert.equal(fs.readFileSync(legacyPath, "utf8"), legacySha)

  // --out 写候选文件
  const outFile = path.join(home, "out", "candidate.json")
  const outRes = runCli(home, ["record-export-legacy", "--all", "--out", outFile])
  assert.equal(outRes.status, 0)
  assert.equal(JSON.parse(fs.readFileSync(outFile, "utf8")).tasks.length, 5)
  assert.equal(fs.readFileSync(legacyPath, "utf8"), legacySha)

  // --write 全量写：备份旧 tasks.json，保留 dropped，回读
  const writeAll = runCli(home, ["record-export-legacy", "--all", "--write"])
  assert.equal(writeAll.status, 0)
  assert.equal(writeAll.json.write.written, true)
  assert.ok(fs.existsSync(writeAll.json.write.backup))
  assert.equal(JSON.parse(fs.readFileSync(writeAll.json.write.backup, "utf8")).tasks.length, 4)
  const afterWrite = JSON.parse(fs.readFileSync(legacyPath, "utf8"))
  assert.equal(afterWrite.tasks.length, 5)
  assert.equal(afterWrite.tasks.find((t) => t.id === "task-drop1").status, "dropped")
  assert.equal(afterWrite.tasks.find((t) => t.id === "task-act1").statusLine, undefined)

  // 坏 tasks.json 拒写
  fs.writeFileSync(legacyPath, "{broken")
  const writeBroken = runCli(home, ["record-export-legacy", "--all", "--write"])
  assert.notEqual(writeBroken.status, 0)
  assert.equal(writeBroken.json.error, "legacy-unreadable")
  assert.equal(fs.readFileSync(legacyPath, "utf8"), "{broken")
})

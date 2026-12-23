#!/usr/bin/env node
/**
 * taskhub —— 任务协作板的受控命令通道。
 *
 * 给「信箱调度」这类协调会话用：它跑不了普通 shell，只能跑本命令，
 * 用有限动作完成「建任务 / 建 worktree / 建会话 / 加成员」。
 *
 * 所有输出都是 JSON（一行或多行），失败时 exit 1 并给 {error, detail}。
 * 本命令永远不删除任何东西。
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { overviewTask, checkTask } from "../scripts/board-gen.mjs"
import {
  readRecord,
  listRecords,
  writeRecordAtomic,
  validateRecord,
  migrateFromLegacy,
  exportLegacy,
  writeLegacyExport,
  RECORD_STATUSES,
  RECORD_ID_RE,
  SESSION_ID_RE,
  DEFAULT_STATUS_LINE
} from "../scripts/board-store.mjs"
import { AGENTS, createSession } from "../scripts/create-session.mjs"
import { pendingWorkerCandidate, appendWorkerCandidate, isDuplicateWorker } from "../scripts/worker-append.mjs"
import { OPERATORS_FILE, readOperators, isOperator, addOperator, removeOperator } from "../scripts/operators.mjs"

const HOME = process.env.USERPROFILE || os.homedir()
const TASKS_ROOT = path.join(HOME, ".task-hub", "tasks")
const TASKS_FILE = path.join(HOME, ".task-hub", "tasks.json")
const BOARD_TASKS_DIR = path.join(HOME, ".task-hub", "board", "tasks")
const BOARD_BACKUP_DIR = path.join(HOME, ".task-hub", "board", "backup")
const REPOS_FILE = path.join(HOME, ".task-hub", "repos.json")
const SETTINGS_FILE = path.join(HOME, ".config", "openchamber", "settings.json")

const argv = process.argv.slice(2)
const cmd = argv[0] || "help"
const flags = parseFlags(argv.slice(1))

function parseFlags(args) {
  const out = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (!a.startsWith("--")) continue
    const key = a.slice(2)
    const next = args[i + 1]
    if (next === undefined || next.startsWith("--")) out[key] = true
    else {
      out[key] = next
      i++
    }
  }
  return out
}

function fail(error, detail = "") {
  process.stdout.write(JSON.stringify({ error, detail: String(detail).slice(0, 600) }) + "\n")
  process.exit(1)
}

/** 写权限：记录负责人（leadSessionId）或看板管家（operator 白名单）。 */
function canManageTask(record, session) {
  if (!record || !session) return false
  return session === record.leadSessionId || isOperator(session)
}

function byOf(record, session) {
  return record && session === record.leadSessionId ? "lead" : "operator"
}

function ok(data) {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n")
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
  } catch {
    return fallback
  }
}

function writeJson(file, data) {
  const tmp = file + ".tmp-" + process.pid
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8")
  fs.renameSync(tmp, file)
}

function expandHome(p) {
  if (!p) return ""
  return String(p).replace(/^~/, HOME).replace(/\//g, "\\")
}

function projectIdFor(dir) {
  const norm = String(dir).replace(/\\/g, "/")
  return "path_" + Buffer.from(norm, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function registerProject(dir, label) {
  const settings = readJson(SETTINGS_FILE, null)
  if (!settings) return { error: "settings-unreadable" }
  const id = projectIdFor(dir)
  const projects = Array.isArray(settings.projects) ? settings.projects : []
  if (projects.some((p) => p.id === id || p.path === dir)) return { id, added: false }
  const now = Date.now()
  projects.push({
    id,
    path: dir,
    label,
    icon: "folder",
    color: "type",
    defaultAgent: "信箱调度",
    addedAt: now,
    lastOpenedAt: now,
    iconBackground: null,
    sidebarCollapsed: false
  })
  settings.projects = projects
  writeJson(SETTINGS_FILE, settings)
  return { id, added: true }
}

function run(cmdPath, args, opts = {}) {
  const res = spawnSync(cmdPath, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: opts.timeout || 30000,
    cwd: opts.cwd,
    shell: false
  })
  return {
    ok: res.status === 0,
    status: res.status,
    out: String(res.stdout || ""),
    err: String(res.stderr || ""),
    message: res.error ? String(res.error.message) : ""
  }
}

function git(args, cwd, timeout = 120000) {
  return run("git", args, { cwd, timeout })
}

function loadTasks() {
  const data = readJson(TASKS_FILE, null)
  if (!data || !Array.isArray(data.tasks)) fail("tasks-unreadable", TASKS_FILE)
  return data
}

function findTask(data, id) {
  const task = data.tasks.find((t) => t.id === id)
  if (!task) fail("task-not-found", id)
  return task
}

function loadRepos() {
  const data = readJson(REPOS_FILE, null)
  if (!data || !Array.isArray(data.repos)) fail("repos-unreadable", REPOS_FILE)
  return data
}

function resolveRepo(alias) {
  if (/^[A-Za-z]:[\\/]/.test(alias)) {
    return { alias: path.basename(alias), path: path.normalize(alias), base: "master" }
  }
  const repos = loadRepos().repos
  const hit = repos.find((r) => r.alias === alias)
  if (!hit) fail("repo-unknown", alias + "；可用：" + repos.map((r) => r.alias).join(", "))
  return hit
}

function isGitRoot(dir) {
  if (!fs.existsSync(dir)) return false
  const out = git(["rev-parse", "--show-toplevel"], dir, 15000)
  if (!out.ok) return false
  const top = out.out.trim().replace(/\//g, "\\")
  return path.normalize(top).toLowerCase() === path.normalize(dir).toLowerCase()
}

function worktreePathFor(repoPath, name, style) {
  if (style === "dot") return path.join(repoPath, ".worktrees", name)
  return path.join(path.dirname(repoPath), path.basename(repoPath) + "--worktrees", name)
}

function validBranch(branch) {
  if (!/^(feature|hotfix)\/[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(branch)) return false
  return true
}

/**
 * worktree-create / worker-add 共用的校验与规划核心：解析仓库、校验分支/base、
 * 落点与已存在分支，并做只读 fetch/rev-parse（dry-run 也会走到这里）。
 */
function prepareWorktree(repoArg, branch, baseFlag, opts = {}) {
  if (!validBranch(branch)) fail("bad-branch", "只允许 feature/<slug> 或 hotfix/<slug>，ASCII，≤60 字符")

  const repo = resolveRepo(repoArg)
  const repoPath = path.normalize(expandHome(repo.path))
  if (!isGitRoot(repoPath)) fail("repo-not-git-root", repoPath)

  const base = String(baseFlag || repo.base || "master").trim()
  const name = branch.split("/").slice(1).join("-")
  const wtPath = worktreePathFor(repoPath, name, repo.worktreeStyle)
  if (fs.existsSync(wtPath)) fail("path-exists", wtPath)

  let fetchNote = ""
  if (opts.skipFetch) {
    // worker-add --dry-run 不联网：baseRef 以本地已知 refs 为准（真跑仍照旧 fetch）。
    fetchNote = "dry-run: fetch skipped; baseRef uses local refs"
  } else {
    const fetched = git(["fetch", "origin", "--prune"], repoPath, 60000)
    if (!fetched.ok) fetchNote = "fetch-failed: " + (fetched.err || fetched.message).slice(0, 160)
  }

  const branchExists = git(["rev-parse", "--verify", "refs/heads/" + branch], repoPath, 15000)
  if (branchExists.ok) fail("branch-exists", branch)
  const originBase = "origin/" + base
  const hasOrigin = git(["rev-parse", "--verify", originBase], repoPath, 15000).ok
  const baseRef = hasOrigin ? originBase : base
  const baseCheck = git(["rev-parse", "--verify", baseRef], repoPath, 15000)
  if (!baseCheck.ok) fail("base-unknown", baseRef)

  return {
    repo,
    repoName: repo.alias || path.basename(repoPath),
    repoPath,
    name,
    wtPath,
    branch,
    baseRef,
    baseSha: (baseCheck.out || "").trim(),
    fetchNote
  }
}

/** 真正执行 git worktree add 并取短 HEAD（worker-add / worktree-create 共用）。 */
function addWorktree(plan) {
  const added = git(["worktree", "add", "-b", plan.branch, plan.wtPath, plan.baseRef], plan.repoPath, 900000)
  if (!added.ok) fail("worktree-failed", (added.err || added.message || added.out).slice(0, 600))
  const head = git(["rev-parse", "--short", "HEAD"], plan.wtPath, 15000)
  return { head: (head.out || "").trim() }
}

/* ---------------- commands ---------------- */

function cmdRepoList() {
  const repos = loadRepos().repos
  ok({
    repos: repos.map((r) => ({
      alias: r.alias,
      path: r.path,
      base: r.base || "master",
      exists: fs.existsSync(r.path),
      git: isGitRoot(r.path)
    }))
  })
}

async function cmdTaskCreate() {
  const title = String(flags.title || "").trim()
  const goal = String(flags.goal || "").trim()
  const acceptRaw = flags.accept !== undefined ? flags.accept : flags.acceptance
  const accept = String(acceptRaw === undefined || acceptRaw === true ? "" : acceptRaw).trim()
  if (!title || !goal || !accept) fail("missing-fields", "--title --goal --accept 都要给")
  let constraints = []
  if (flags["constraints-json"] !== undefined) {
    if (flags["constraints-json"] === true) fail("missing-fields", "--constraints-json 需要 JSON 数组")
    try {
      constraints = JSON.parse(String(flags["constraints-json"]))
    } catch (e) {
      fail("bad-json", "--constraints-json: " + String((e && e.message) || e).slice(0, 160))
    }
    if (!Array.isArray(constraints)) fail("bad-json", "--constraints-json 必须是 JSON 数组")
  }

  // --lead-session：复用已有编排会话当负责人（不新建会话、不注册空任务项目、不探测会话存在性）。
  let reusedLeadSession = ""
  if (flags["lead-session"] !== undefined) {
    if (flags["lead-session"] === true) fail("missing-fields", "--lead-session 需要已存在的会话 id")
    reusedLeadSession = String(flags["lead-session"]).trim()
    if (!reusedLeadSession) fail("missing-fields", "--lead-session 需要已存在的会话 id")
    if (!SESSION_ID_RE.test(reusedLeadSession)) fail("bad-session", reusedLeadSession)
    if (flags.agent !== undefined) fail("bad-arg", "复用已有会话（--lead-session）时不能同时指定 --agent")
  }

  let id = ""
  const legacyData = readJson(TASKS_FILE, null)
  const legacyTasks = legacyData && Array.isArray(legacyData.tasks) ? legacyData.tasks : []
  const legacyIds = new Set(legacyTasks.map((t) => t && t.id).filter(Boolean))
  for (let n = 0; n < 1000; n++) {
    const candidate = "task-" + (Date.now() + n).toString(36).slice(-6)
    if (legacyIds.has(candidate)) continue
    if (fs.existsSync(path.join(BOARD_TASKS_DIR, candidate + ".json"))) continue
    if (fs.existsSync(path.join(TASKS_ROOT, candidate))) continue
    id = candidate
    break
  }
  if (!id) fail("id-failed", "无法生成唯一 task id")

  const custom = flags.dir ? expandHome(String(flags.dir)) : ""
  const dir = custom || path.join(TASKS_ROOT, id)
  const rootNorm = path.resolve(TASKS_ROOT).toLowerCase()
  const dirNorm = path.resolve(dir).toLowerCase()
  if (dirNorm !== rootNorm && !dirNorm.startsWith(rootNorm + path.sep)) {
    fail("bad-dir", "任务目录必须在 " + TASKS_ROOT + " 下")
  }
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail("dir-not-empty", dir)
  const agent = reusedLeadSession ? "" : String(flags.agent || "信箱调度").trim()
  if (!reusedLeadSession && !AGENTS.has(agent)) fail("bad-agent", "只允许：" + [...AGENTS].join(" / "))

  const plan = {
    id,
    dir,
    title,
    goal,
    acceptance: accept,
    constraints,
    agent,
    reusedLead: Boolean(reusedLeadSession),
    status: "active",
    statusLine: DEFAULT_STATUS_LINE,
    leadSessionId: reusedLeadSession || null,
    workers: [],
    links: []
  }
  if (flags["dry-run"]) return ok({ dryRun: true, ...plan })

  // 先用占位 lead 校验除会话外的全部字段：非法参数不建目录、不建会话、不写记录。
  const now = Date.now()
  const provisional = {
    version: 1,
    id,
    title,
    goal,
    acceptance: accept,
    constraints,
    status: "active",
    statusLine: DEFAULT_STATUS_LINE,
    leadSessionId: reusedLeadSession || "ses_pending",
    workers: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    rev: 1
  }
  const preErrors = validateRecord(provisional)
  if (preErrors.length) fail("invalid-record", preErrors.map((e) => `${e.field}: ${e.message}`).join("; "))

  // Phase 2 新任务只建最小任务目录 + 薄记录：不创建 HEAD/SUMMARY/progress/RUNBOOK 等任何旧文档。
  let createdDir = false
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
    createdDir = true
  }
  const cleanupDir = () => {
    if (!createdDir) return
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
    } catch {}
  }

  let sess
  let project
  if (reusedLeadSession) {
    sess = { sessionId: reusedLeadSession, via: "" }
    project = { id: "", error: "" }
  } else {
    const sessionTitle = "负责人 · " + title
    sess = await createSession(dir, sessionTitle, agent)
    if (!sess || !sess.sessionId) {
      cleanupDir()
      fail((sess && sess.error) || "create-failed", (sess && sess.detail) || "lead session creation failed; no record written")
    }
    project = registerProject(dir, title + " · " + id)
  }

  const record = { ...provisional, leadSessionId: sess.sessionId, createdAt: now, updatedAt: now, rev: 1 }
  let written
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, record, { allowCreate: true })
  } catch (e) {
    cleanupDir()
    boardFail("write-failed", e)
  }

  ok({
    id,
    dir,
    projectId: project.id || "",
    projectError: project.error || "",
    coordinator: sess.sessionId,
    leadSessionId: sess.sessionId,
    reusedLead: Boolean(reusedLeadSession),
    via: sess.via || (reusedLeadSession ? "" : "cli"),
    rev: written.record.rev,
    record: written.record
  })
}

function cmdDeprecated() {
  fail(
    "deprecated",
    cmd +
      " 已在 Phase 2 停用：不再写 tasks.json、不生成看板。任务元信息改走 taskhub record-set（负责人或看板管家写），迁移/回滚用 record-migrate / record-export-legacy。"
  )
}

function cmdWorktreeCreate() {
  const taskId = String(flags.task || "").trim()
  const repoArg = String(flags.repo || "").trim()
  const branch = String(flags.branch || "").trim()
  if (!repoArg || !branch) fail("missing-fields", "--repo --branch 都要给")

  // 修复(2026-12-16)：长期 worktree（test / develop / release）已取消，合并改在主检出临时 detached。
  if (flags["long-lived"]) {
    fail("long-lived-removed", "长期 worktree 已取消（2026-12-16）：合 test/develop/release 请在仓库主检出临时 git switch --detach origin/<branch>，合并 push 后 git switch master|main 切回；不再新建长期 worktree")
  }

  const wt = prepareWorktree(repoArg, branch, flags.base)
  const plan = { task: taskId, repo: wt.repoName, path: wt.wtPath, branch: wt.branch, baseRef: wt.baseRef, baseSha: wt.baseSha, fetchNote: wt.fetchNote }
  if (flags["dry-run"]) return ok({ dryRun: true, ...plan })

  const { head } = addWorktree(wt)
  // Phase 2：worktree-create 只建 git worktree，不再记账、不写 tasks.json / 薄记录。
  ok({
    task: taskId,
    repo: wt.repoName,
    path: wt.wtPath,
    branch: wt.branch,
    baseRef: wt.baseRef,
    head,
    recorded: "",
    fetchNote: wt.fetchNote
  })
}

async function cmdSessionCreate() {
  const dir = path.normalize(expandHome(String(flags.dir || "")))
  const title = String(flags.title || "").trim()
  const agent = String(flags.agent || "分档开发主代理").trim()
  if (!dir || !path.isAbsolute(dir)) fail("bad-dir", "必须是绝对路径")
  if (!fs.existsSync(dir)) fail("dir-missing", dir)
  if (!title) fail("missing-title", "--title 必填")
  if (!AGENTS.has(agent)) fail("bad-agent", "只允许：" + [...AGENTS].join(" / "))
  const res = await createSession(dir, title, agent)
  if (res.error) fail(res.error, res.detail)
  ok({ sessionId: res.sessionId, directory: dir, title, agent, via: res.via || "cli" })
}

/**
 * worker-add：给现有薄记录新增一个 worker，一条命令完成「建 worktree → 建会话 → 追加 workers[]」。
 * 参数与副作用边界见 help；任何前置校验失败都不建目录/不建会话/不写记录。
 */
async function cmdWorkerAdd() {
  const req = (name, desc) => {
    if (flags[name] === undefined) fail("missing-fields", `worker-add 需要 --${name} ${desc}`)
    if (flags[name] === true) fail("missing-fields", `--${name} 需要值`)
    const value = String(flags[name]).trim()
    if (!value) fail("missing-fields", `worker-add 需要 --${name} ${desc}`)
    return value
  }
  const opt = (name) => {
    if (flags[name] === undefined) return undefined
    if (flags[name] === true) fail("missing-fields", `--${name} 需要值`)
    return String(flags[name]).trim()
  }

  const taskId = req("task", "<id>")
  if (!RECORD_ID_RE.test(taskId)) fail("bad-task", taskId)
  const session = req("session", "<ses_lead>")
  if (!SESSION_ID_RE.test(session)) fail("bad-session", session)
  const repoArg = req("repo", "<alias|abs>")
  const branch = req("branch", "feature/<slug>")
  const baseFlag = opt("base") || ""

  const res = readRecord(BOARD_TASKS_DIR, taskId)
  if (res.error === "not-found") fail("record-not-found", taskId)
  if (res.error === "bad-id") fail("bad-task", taskId)
  if (res.error) fail("record-unreadable", res.error)
  const existing = res.record
  if (!canManageTask(existing, session)) {
    fail("lead-mismatch", `--session ${session} != leadSessionId ${existing.leadSessionId}（也不是看板管家）`)
  }

  let expectRev
  if (flags["expect-rev"] !== undefined) {
    if (flags["expect-rev"] === true) fail("missing-fields", "--expect-rev 需要整数")
    expectRev = Number(flags["expect-rev"])
    if (!Number.isInteger(expectRev)) fail("bad-arg", "--expect-rev 必须是整数")
    if (expectRev !== existing.rev) fail("rev-conflict", `expected ${expectRev}, found ${existing.rev}`)
  }

  const agentRaw = opt("agent")
  const agent = agentRaw === undefined ? "分档开发主代理" : agentRaw
  if (!agent) fail("missing-fields", "--agent 需要值")
  if (!AGENTS.has(agent)) fail("bad-agent", "只允许：" + [...AGENTS].join(" / "))

  const labelFlag = opt("label")
  if (labelFlag !== undefined && !labelFlag) fail("missing-fields", "--label 不能为空")
  const project = opt("project")
  if (project !== undefined && !project) fail("missing-fields", "--project 不能为空")
  const titleFlag = opt("title")
  if (titleFlag !== undefined && !titleFlag) fail("missing-fields", "--title 不能为空")

  // 先做不依赖 repo 的占位记录校验（label/project/workers 上限/记录大小），避免非法参数触发 git 操作。
  const pendingDir = path.resolve(TASKS_ROOT, "__worker-add-pending__")
  const prePending = pendingWorkerCandidate(existing, {
    label: labelFlag !== undefined ? labelFlag : "worker",
    ...(project !== undefined ? { project } : {}),
    directory: pendingDir
  })
  if (prePending.errors.length) fail("invalid-record", prePending.errors.map((e) => `${e.field}: ${e.message}`).join("; "))

  // prepareWorktree 复用 worktree-create 的校验/规划：分支、仓库、base、落点已存在、分支已存在、base 未知。
  // dry-run 跳过 fetch（不联网）；真跑与 worktree-create 相同照旧 fetch。
  const wt = prepareWorktree(repoArg, branch, baseFlag || undefined, { skipFetch: Boolean(flags["dry-run"]) })
  const label = labelFlag || `${wt.repoName} · ${wt.branch}`
  const sessionTitle = titleFlag || `${taskId} · ${label || branch}`
  const workerFields = { label, ...(project !== undefined ? { project } : {}), directory: wt.wtPath }

  const realPending = pendingWorkerCandidate(existing, workerFields)
  if (realPending.errors.length) fail("invalid-record", realPending.errors.map((e) => `${e.field}: ${e.message}`).join("; "))

  if (flags["dry-run"]) {
    return ok({
      dryRun: true,
      task: taskId,
      repo: wt.repoName,
      worktree: { path: wt.wtPath, branch: wt.branch, baseRef: wt.baseRef, baseSha: wt.baseSha, fetchNote: wt.fetchNote },
      session: { title: sessionTitle, agent },
      worker: workerFields,
      rev: existing.rev + 1
    })
  }

  const { head } = addWorktree(wt)

  const sess = await createSession(wt.wtPath, sessionTitle, agent)
  if (!sess || !sess.sessionId || sess.error) {
    const reason = sess
      ? `${sess.error || "create-failed"}: ${sess.detail || "session creation failed"}`
      : "create-failed: session creation failed"
    fail("session-create-failed", `worktree=${wt.wtPath}; ${reason}`)
  }
  const sid = String(sess.sessionId)
  if (!SESSION_ID_RE.test(sid)) {
    fail("session-create-failed", `worktree=${wt.wtPath}; invalid session id: ${sid.slice(0, 80)}`)
  }
  if (isDuplicateWorker(existing, sid)) {
    fail("duplicate-session", `sessionId=${sid}; worktree=${wt.wtPath}; 该会话已存在于本任务`)
  }

  const worker = { sessionId: sid, ...workerFields }
  const built = appendWorkerCandidate(existing, worker)
  if (built.errors.length) {
    fail(
      "invalid-record",
      built.errors.map((e) => `${e.field}: ${e.message}`).join("; ") + `; sessionId=${sid}; worktree=${wt.wtPath}`
    )
  }

  let written
  try {
    written = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, built.candidate, { expectRev: existing.rev })
  } catch (e) {
    const code = e && e.code && BOARD_STORE_CODES.has(e.code) ? e.code : "write-failed"
    fail(code, `sessionId=${sid}; worktree=${wt.wtPath}; ${(e && (e.detail || e.message)) || e}`)
  }

  ok({
    task: taskId,
    worktree: { path: wt.wtPath, branch: wt.branch, baseRef: wt.baseRef, head },
    worker,
    record: { rev: written.record.rev, updatedAt: written.record.updatedAt },
    session: { agent, via: sess.via || "cli" },
    by: byOf(existing, session)
  })
}

function cmdTaskShow() {
  const data = loadTasks()
  const task = findTask(data, String(flags.task || "").trim())
  ok({ task })
}

function cmdOverview() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "overview 需要 --task <id>")
  const data = loadTasks()
  const task = findTask(data, taskId)
  ok(overviewTask(task))
}

function legacyRosterSummary() {
  const exists = fs.existsSync(TASKS_FILE)
  if (!exists) return { path: TASKS_FILE, count: 0, tasks: [], error: "" }
  const data = readJson(TASKS_FILE, null)
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.tasks)) {
    return { path: TASKS_FILE, count: 0, tasks: [], error: "legacy-unreadable" }
  }
  const tasks = data.tasks
    .filter((t) => t && typeof t === "object" && typeof t.id === "string")
    .map((t) => ({
      id: t.id,
      title: typeof t.title === "string" ? t.title : "",
      status: typeof t.status === "string" ? t.status : "",
      coordinator: typeof t.coordinator === "string" ? t.coordinator : ""
    }))
  return { path: TASKS_FILE, count: data.tasks.length, tasks, error: "" }
}

function cmdList() {
  const listed = listRecords(BOARD_TASKS_DIR)
  let records = listed.records
  if (flags.active) records = records.filter((r) => r.status === "active")
  const legacy = legacyRosterSummary()
  ok({
    source: "board/tasks",
    activeOnly: Boolean(flags.active),
    count: records.length,
    records,
    errors: listed.errors,
    legacy: legacy.tasks,
    legacyError: legacy.error
  })
}

function cmdCheck() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "check 需要 --task <id>")
  const data = loadTasks()
  const task = findTask(data, taskId)
  ok(checkTask(task))
}

function cmdDoctor() {
  const listed = listRecords(BOARD_TASKS_DIR)
  const legacy = legacyRosterSummary()
  const known = new Set(listed.records.map((r) => r.id))
  for (const t of legacy.tasks) known.add(t.id)
  const orphanDirs = []
  try {
    for (const entry of fs.readdirSync(TASKS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (entry.name === "_backup") continue
      if (RECORD_ID_RE.test(entry.name) && !known.has(entry.name)) orphanDirs.push(entry.name)
    }
  } catch {}
  orphanDirs.sort()
  ok({
    tasksDir: BOARD_TASKS_DIR,
    backupDir: BOARD_BACKUP_DIR,
    records: listed.records.length,
    active: listed.records.filter((r) => r.status === "active").length,
    recordErrors: listed.errors,
    legacy: { path: TASKS_FILE, count: legacy.count, error: legacy.error },
    orphanDirs,
    ok: listed.errors.length === 0 && !legacy.error
  })
}

function readLegacyTasks() {
  let raw = ""
  try {
    raw = fs.readFileSync(TASKS_FILE, "utf8")
  } catch (e) {
    fail("legacy-unreadable", TASKS_FILE + ": " + ((e && e.code) || (e && e.message) || e))
  }
  let data = null
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ""))
  } catch (e) {
    fail("legacy-unreadable", "invalid JSON: " + String((e && e.message) || e).slice(0, 200))
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.tasks)) {
    fail("legacy-unreadable", "shape: expected { tasks: [] }")
  }
  return data
}

const BOARD_STORE_CODES = new Set([
  "invalid-record",
  "not-found",
  "bad-existing",
  "rev-conflict",
  "read-failed",
  "backup-failed",
  "write-failed",
  "verify-failed",
  "too-large",
  "legacy-unreadable",
  "bad-records",
  "bad-merged",
  "refuse-shrink"
])

function boardFail(prefix, error) {
  if (error && error.code && BOARD_STORE_CODES.has(error.code)) {
    fail(error.code, error.detail || error.message || "")
  }
  const sysCode = error && error.code ? `${error.code}: ` : ""
  fail(prefix, (sysCode + String((error && error.message) || error)).slice(0, 600))
}

function jsonArrayFlag(name) {
  const raw = flags[name]
  if (raw === undefined) return undefined
  if (raw === true) fail("missing-fields", "--" + name + " 需要 JSON 数组")
  let value = null
  try {
    value = JSON.parse(String(raw))
  } catch (e) {
    fail("bad-json", "--" + name + ": " + String((e && e.message) || e).slice(0, 200))
  }
  if (!Array.isArray(value)) fail("bad-json", "--" + name + " 必须是 JSON 数组")
  return value
}

function parseLeadMapFlag() {
  const raw = flags["lead-map"]
  const map = {}
  if (raw === undefined) return map
  if (raw === true) fail("missing-fields", "--lead-map 需要 task=ses 列表")
  for (const part of String(raw).split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf("=")
    if (at <= 0) fail("bad-lead-map", "格式 task-<id>=<ses_x>：" + part.slice(0, 120))
    const id = part.slice(0, at).trim()
    const ses = part.slice(at + 1).trim()
    if (!RECORD_ID_RE.test(id) || !SESSION_ID_RE.test(ses)) fail("bad-lead-map", part.slice(0, 120))
    map[id] = ses
  }
  return map
}

function cmdRecordList() {
  const listed = listRecords(BOARD_TASKS_DIR)
  let records = listed.records
  if (flags.status !== undefined) {
    const status = flags.status === true ? "" : String(flags.status)
    if (!RECORD_STATUSES.includes(status)) fail("bad-status", status + "；可选：" + RECORD_STATUSES.join("/"))
    records = records.filter((r) => r.status === status)
  }
  ok({ tasksDir: BOARD_TASKS_DIR, count: records.length, records, errors: listed.errors })
}

function cmdRecordShow() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "record-show 需要 --task <id>")
  const res = readRecord(BOARD_TASKS_DIR, taskId)
  if (res.error === "not-found") fail("record-not-found", taskId)
  if (res.error === "bad-id") fail("bad-task", taskId)
  if (res.error) fail("record-unreadable", res.error)
  ok({ record: res.record })
}

function cmdRecordSet() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "record-set 需要 --task <id>")
  if (!RECORD_ID_RE.test(taskId)) fail("bad-task", taskId)
  const create = Boolean(flags.create)
  const dryRun = Boolean(flags["dry-run"])
  const session = flags.session !== undefined && flags.session !== true ? String(flags.session).trim() : ""
  if (flags.session === true) fail("missing-fields", "--session 需要会话 id")

  const existingRes = readRecord(BOARD_TASKS_DIR, taskId)
  if (existingRes.error && existingRes.error !== "not-found") fail("record-unreadable", existingRes.error)
  const existing = existingRes.record
  if (create && existing) fail("record-exists", taskId + "（已存在；更新请去掉 --create）")
  if (!create && !existing) fail("record-not-found", taskId + "（新记录请加 --create）")

  if (session && !SESSION_ID_RE.test(session)) fail("bad-session", session)
  if (!create) {
    if (!session) fail("missing-fields", "更新记录必须给 --session <ses_lead>")
    if (!canManageTask(existing, session)) {
      fail("not-lead", "该记录 leadSessionId 不是 " + session + "（也不是看板管家）")
    }
  }

  const base = existing
    ? JSON.parse(JSON.stringify(existing))
    : {
        version: 1,
        id: taskId,
        constraints: [],
        status: "active",
        statusLine: DEFAULT_STATUS_LINE,
        workers: [],
        links: []
      }

  if (flags.json !== undefined) {
    if (flags.json === true) fail("missing-fields", "--json 需要文件路径")
    const file = path.resolve(String(flags.json))
    let raw = ""
    try {
      raw = fs.readFileSync(file, "utf8")
    } catch (e) {
      fail("json-unreadable", file + ": " + ((e && e.code) || (e && e.message) || e))
    }
    let patch = null
    try {
      patch = JSON.parse(raw.replace(/^\uFEFF/, ""))
    } catch (e) {
      fail("bad-json", file + ": " + String((e && e.message) || e).slice(0, 200))
    }
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) fail("bad-json", "--json 文件必须是对象")
    if (patch.id !== undefined && patch.id !== taskId) fail("id-mismatch", `--json id ${patch.id} != --task ${taskId}`)
    if (patch.version !== undefined && patch.version !== 1) fail("managed-field", "--json 不能改 version（固定 1）")
    for (const field of ["rev", "createdAt", "updatedAt"]) {
      if (patch[field] === undefined) continue
      if (!existing || patch[field] !== existing[field]) fail("managed-field", `--json 不能改 ${field}`)
    }
    for (const managed of ["version", "id", "rev", "createdAt", "updatedAt"]) delete patch[managed]
    Object.assign(base, patch)
  }

  const applyStr = (flagName, field, alias) => {
    const raw = flags[flagName] !== undefined ? flags[flagName] : alias ? flags[alias] : undefined
    if (raw === undefined) return
    if (raw === true) fail("missing-fields", "--" + flagName + " 需要值")
    base[field] = String(raw)
  }
  applyStr("status", "status")
  applyStr("line", "statusLine")
  applyStr("title", "title")
  applyStr("goal", "goal")
  applyStr("accept", "acceptance", "acceptance")

  const constraints = jsonArrayFlag("constraints-json")
  if (constraints !== undefined) base.constraints = constraints
  const workers = jsonArrayFlag("workers-json")
  if (workers !== undefined) base.workers = workers
  const links = jsonArrayFlag("links-json")
  if (links !== undefined) base.links = links

  let expectRev
  if (flags["expect-rev"] !== undefined) {
    if (flags["expect-rev"] === true) fail("missing-fields", "--expect-rev 需要整数")
    expectRev = Number(flags["expect-rev"])
    if (!Number.isInteger(expectRev)) fail("bad-arg", "--expect-rev 必须是整数")
  }

  if (create) {
    if (!session) fail("missing-fields", "--create 必须给 --session <ses_lead>（leadSessionId 只能来自 --session）")
    if (isOperator(session)) {
      fail("lead-mismatch", "看板管家不能作为 lead 创建记录，建任务请用 task-create")
    }
    if (base.leadSessionId && base.leadSessionId !== session) {
      fail("lead-mismatch", `--session ${session} != --json leadSessionId ${base.leadSessionId}`)
    }
    base.leadSessionId = session
    if (!SESSION_ID_RE.test(String(base.leadSessionId || ""))) fail("bad-session", String(base.leadSessionId || ""))
    if (expectRev !== undefined && expectRev !== 0 && expectRev !== 1) fail("rev-conflict", `new record rev is 1, got --expect-rev ${expectRev}`)
    base.version = 1
    base.id = taskId
    base.createdAt = Number.isFinite(base.createdAt) ? base.createdAt : Date.now()
    base.updatedAt = base.createdAt
    base.rev = 1
  } else {
    if (base.leadSessionId !== existing.leadSessionId) fail("lead-mismatch", "record-set 不允许改 leadSessionId")
    if (expectRev !== undefined && expectRev !== existing.rev) fail("rev-conflict", `expected ${expectRev}, found ${existing.rev}`)
    base.version = 1
    base.id = taskId
    base.createdAt = existing.createdAt
    base.updatedAt = Date.now()
    base.rev = existing.rev
  }

  const errors = validateRecord(base)
  if (errors.length) fail("invalid-record", errors.map((e) => `${e.field}: ${e.message}`).join("; "))

  if (dryRun) {
    const preview = { ...base, rev: create ? 1 : existing.rev + 1, updatedAt: Date.now() }
    return ok({ dryRun: true, task: taskId, rev: preview.rev, record: preview, by: create ? "lead" : byOf(existing, session) })
  }

  try {
    const res = writeRecordAtomic(BOARD_TASKS_DIR, BOARD_BACKUP_DIR, base, {
      // 更新路径始终带上读时的 rev，防止与 --json/flag 合并期间被别的写者覆盖。
      expectRev: create ? undefined : existing.rev,
      allowCreate: create
    })
    ok({
      task: taskId,
      rev: res.record.rev,
      created: res.created,
      backup: res.backup || "",
      record: res.record,
      by: create ? "lead" : byOf(existing, session)
    })
  } catch (e) {
    boardFail("write-failed", e)
  }
}

function cmdRecordMigrate() {
  const taskId = String(flags.task || "").trim()
  if (!taskId && !flags.all) fail("missing-fields", "record-migrate 需要 --task <id> 或 --all")
  if (taskId && flags.all) fail("bad-arg", "--task 与 --all 只能给一个")
  const legacy = readLegacyTasks()
  if (taskId && !legacy.tasks.some((t) => t && t.id === taskId)) fail("legacy-task-not-found", taskId)
  const leadMap = parseLeadMapFlag()
  const dryRun = Boolean(flags["dry-run"])
  let result
  try {
    result = migrateFromLegacy(legacy, {
      includeDropped: Boolean(flags["include-dropped"]),
      leadMap,
      dryRun,
      tasksDir: BOARD_TASKS_DIR,
      backupDir: BOARD_BACKUP_DIR,
      onlyTask: taskId
    })
  } catch (e) {
    boardFail("migrate-failed", e)
  }
  ok({
    dryRun: result.dryRun,
    includeDropped: result.includeDropped,
    tasksDir: BOARD_TASKS_DIR,
    planned: result.planned,
    written: result.written,
    skipped: result.skipped,
    warnings: result.warnings,
    records: result.records
  })
}

function cmdRecordExportLegacy() {
  const taskId = String(flags.task || "").trim()
  if (!taskId && !flags.all) fail("missing-fields", "record-export-legacy 需要 --task <id> 或 --all")
  if (taskId && flags.all) fail("bad-arg", "--task 与 --all 只能给一个")
  const write = Boolean(flags.write)
  if (write && !flags.all) fail("write-requires-all", "--write 只允许配合 --all（以 tasks.json 为底按 id upsert，不删旧任务）")
  const legacy = readLegacyTasks()
  const listed = listRecords(BOARD_TASKS_DIR)
  if (taskId && !listed.records.some((r) => r.id === taskId)) fail("record-not-found", taskId)
  const selected = taskId ? listed.records.filter((r) => r.id === taskId) : listed.records
  let result
  try {
    result = exportLegacy(legacy, selected)
  } catch (e) {
    boardFail("export-failed", e)
  }

  let outPath = ""
  if (flags.out !== undefined) {
    if (flags.out === true) fail("missing-fields", "--out 需要文件路径")
    outPath = path.resolve(String(flags.out))
    let tmp = ""
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true })
      tmp = outPath + ".tmp-" + process.pid
      fs.writeFileSync(tmp, JSON.stringify(result.merged, null, 2) + "\n", "utf8")
      fs.renameSync(tmp, outPath)
    } catch (e) {
      if (tmp) {
        try {
          fs.unlinkSync(tmp)
        } catch {}
      }
      fail("write-failed", String((e && e.message) || e))
    }
  }

  let writeResult = null
  if (write) {
    try {
      writeResult = writeLegacyExport(TASKS_FILE, result.merged)
    } catch (e) {
      boardFail("write-failed", e)
    }
  }

  const payload = { summary: result.summary, errors: listed.errors, out: outPath }
  if (writeResult) payload.write = writeResult
  if (!write && !outPath) payload.merged = result.merged
  ok(payload)
}

function cmdOperatorList() {
  const res = readOperators()
  if (!res.ok) fail("operators-unreadable", res.error)
  ok({ operators: res.operators })
}

function cmdOperatorAdd() {
  if (flags.session === undefined || flags.session === true || !String(flags.session).trim()) {
    fail("missing-fields", "operator-add 需要 --session <ses>")
  }
  const session = String(flags.session).trim()
  let label
  if (flags.label !== undefined) {
    if (flags.label === true) fail("missing-fields", "--label 需要值")
    label = String(flags.label).trim()
    if (!label) fail("missing-fields", "--label 不能为空")
  }
  const res = addOperator(session, label)
  if (!res.ok) fail(res.error || "operator-add-failed", res.detail || res.error)
  ok({ ok: true, added: res.added, operator: res.operator, operators: res.operators })
}

function cmdOperatorRemove() {
  if (flags.session === undefined || flags.session === true || !String(flags.session).trim()) {
    fail("missing-fields", "operator-remove 需要 --session <ses>")
  }
  const session = String(flags.session).trim()
  const res = removeOperator(session)
  if (!res.ok) fail(res.error || "operator-remove-failed", res.detail || res.error)
  if (!res.removed) fail("operator-not-found", session)
  ok({ ok: true, removed: true, operators: res.operators })
}

function help() {
  const lines = [
    "taskhub — 任务协作板受控命令（给负责人会话用；负责人可由独立协调会话或编排会话兼任）",
    "",
    "  taskhub repo-list",
    "  taskhub task-create --title <t> --goal <g> --accept <a> [--constraints-json JSON] [--dir <abs>] [--lead-session <已存在 ses>] [--agent 信箱调度|分档开发主代理|值班调度] [--dry-run]   # 建最小任务目录 + 写首版薄记录；默认注册项目 + 建 lead 会话（负责人 · <t>）；给 --lead-session 则复用已有会话当负责人（不再新建会话、不注册空任务项目，仅校验 ses 格式不探测存在性，不可与 --agent 同给）",
    "  taskhub worktree-create --repo <alias|abs> --branch feature/<slug> [--base master] [--task <id>] [--dry-run]   # 只建 git worktree，不写名册/记录",
    "  taskhub worker-add --task <id> --session <ses_lead|ses_operator> --repo <alias|abs> --branch feature/<slug> [--base <branch>] [--title <t>] [--agent 分档开发主代理|信箱调度|值班调度] [--label <s>] [--project <s>] [--expect-rev N] [--dry-run]   # 一条龙：建 worktree + 建 worker 会话 + 追加薄记录 workers（负责人或看板管家；rev+1；不写 tasks.json/旧文档）",
    "  taskhub session-create --dir <abs> --title <t> [--agent 分档开发主代理|信箱调度|值班调度]",
    "  taskhub task-show --task <id>   # 只读：旧 tasks.json 单条",
    "  taskhub list [--active]   # 只读：薄记录 + 旧 tasks.json 摘要",
    "  taskhub check --task <id>   # 只读：旧名册任务的 git 状态核对",
    "  taskhub doctor   # 只读：薄记录/legacy/孤儿任务目录体检",
    "  taskhub overview --task <id>   # 只读：旧名册任务按仓视图",
    "  taskhub board-add | repo-record | member-add | coordinator | board-gen   # 已停用（Phase 2 deprecated，非 0 退出，不写 tasks.json/不生成看板）",
    "  taskhub record-list [--status active|blocked|done|dropped]   # 只读：列出 board/tasks 薄记录（坏文件只报错不删）",
    "  taskhub record-show --task <id>   # 只读：看单条薄记录",
    "  taskhub record-set --task <id> --session <ses_lead> [--json <file>] [--status X] [--line S] [--title S] [--goal S] [--accept S] [--constraints-json JSON] [--workers-json JSON] [--links-json JSON] [--expect-rev N] [--create] [--dry-run]   # 负责人或看板管家（operator）写一条薄记录（原子写/备份/rev+1；创建需 --create 且必须给 --session）",
    "  taskhub operator-list   # 只读：列出看板管家白名单（~/.task-hub/operators.json）",
    "  taskhub operator-add --session <ses> [--label <s>]   # 提权命令，仅用户手动执行；agent 不得自行登记",
    "  taskhub operator-remove --session <ses>   # 提权命令，仅用户手动执行；agent 不得自行登记",
    "  taskhub record-migrate --task <id> | --all [--include-dropped] [--lead-map task=ses,...] [--dry-run]   # 从旧 tasks.json 迁薄记录（默认只迁 active，幂等；不给 --dry-run 才真写）",
    "  taskhub record-export-legacy --task <id> | --all [--out <file>] [--write]   # 把薄记录投影回旧 tasks.json 候选；--write 仅 --all，写前备份",
    "",
    "worktree 落点：D:\\work\\<repo>--worktrees\\<名字>。",
    "Phase 2：tasks.json 只读 legacy；真源为 ~/.task-hub/board/tasks/<id>.json（负责人或看板管家经 record-set 写）。",
    "提权命令（operator-add/remove）仅用户手动执行；agent 不得自行登记。看板管家白名单文件：" + OPERATORS_FILE,
    "长期 worktree（--long-lived）已取消（2026-12-16）：合 test/develop/release 请在仓库主检出临时 git switch --detach origin/<branch>，合完切回主分支。"
  ]
  process.stdout.write(lines.join("\n") + "\n")
}

const table = {
  "repo-list": cmdRepoList,
  "task-create": cmdTaskCreate,
  "board-add": cmdDeprecated,
  "worktree-create": cmdWorktreeCreate,
  "worker-add": cmdWorkerAdd,
  "repo-record": cmdDeprecated,
  "session-create": cmdSessionCreate,
  "member-add": cmdDeprecated,
  "coordinator": cmdDeprecated,
  "task-show": cmdTaskShow,
  "list": cmdList,
  "check": cmdCheck,
  "doctor": cmdDoctor,
  "overview": cmdOverview,
  "board-gen": cmdDeprecated,
  "record-list": cmdRecordList,
  "record-show": cmdRecordShow,
  "record-set": cmdRecordSet,
  "record-migrate": cmdRecordMigrate,
  "record-export-legacy": cmdRecordExportLegacy,
  "operator-list": cmdOperatorList,
  "operator-add": cmdOperatorAdd,
  "operator-remove": cmdOperatorRemove,
}

if (cmd === "help" || cmd === "--help" || cmd === "-h") help()
else if (table[cmd]) {
  // 修复(2026-12-07)：createSession 改成异步（CLI 失败要回退 HTTP），这里必须 await，
  // 否则 ok() 拿到的是 Promise，输出会变成 {}。
  try {
    await table[cmd]()
  } catch (error) {
    fail("command-failed", String((error && error.stack) || error))
  }
} else fail("unknown-command", `${cmd}；运行 taskhub help 查看可用命令（含 worker-add / record-* / operator-* / task-create）`)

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
import { runBoardGen, overviewTask, listTasks, checkTask, doctor } from "../scripts/board-gen.mjs"

const HOME = process.env.USERPROFILE || os.homedir()
const TASKS_ROOT = path.join(HOME, ".task-hub", "tasks")
const TASKS_FILE = path.join(HOME, ".task-hub", "tasks.json")
const REPOS_FILE = path.join(HOME, ".task-hub", "repos.json")
const SETTINGS_FILE = path.join(HOME, ".config", "openchamber", "settings.json")
const AGENTS = new Set(["信箱调度", "分档开发主代理", "值班调度"])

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

function findOpencode() {
  const known = path.join(
    HOME,
    "AppData", "Local", "Programs", "@openchamberelectron", "resources", "opencode-cli", "opencode.exe"
  )
  if (fs.existsSync(known)) return known
  const dirs = String(process.env.PATH || "").split(";")
  for (const d of dirs) {
    for (const name of ["opencode.exe", "opencode.cmd", "opencode"]) {
      const p = path.join(d, name)
      if (fs.existsSync(p)) return p
    }
  }
  // 修复(2026-12-07)：以前这里返回字符串 "opencode"，shell:false 下必然 spawnSync ENOENT，
  // 报错只剩一句「create-failed」，看不出是缺 CLI。现在显式返回 null，交调用方决定走 HTTP。
  return null
}

const OPENCODE = findOpencode()

// OpenChamber 自己监听的本机端口，来自 settings.json。内置的 OpenCode 只跑 server、
// 不提供 `opencode api` 子命令，所以没有 CLI 时改走它的 HTTP API。
function desktopPort() {
  const settings = readJson(SETTINGS_FILE, null)
  const port = Number(settings && settings.desktopLocalPort)
  return Number.isFinite(port) && port > 0 ? port : 0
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

async function httpCreateSession(directory, title, agent) {
  const port = desktopPort()
  if (!port) return { error: "no-port", detail: "settings.json 里没有 desktopLocalPort，且本机没有 opencode CLI" }
  const url = `http://127.0.0.1:${port}/api/session`
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, location: { directory }, agent })
    })
    const text = await res.text()
    if (!res.ok) return { error: "create-failed", detail: `HTTP ${res.status} ${text}`.slice(0, 400) }
    const data = JSON.parse(text)
    const id = String((data.data || data).id || "")
    if (!/^ses_[A-Za-z0-9]+$/.test(id)) return { error: "create-failed", detail: "no session id" }
    return { sessionId: id, via: "http" }
  } catch (error) {
    return { error: "create-failed", detail: `HTTP ${url}: ${String((error && error.message) || error)}`.slice(0, 400) }
  }
}

async function createSession(directory, title, agent) {
  if (!AGENTS.has(agent)) return { error: "bad-agent", detail: agent }
  if (OPENCODE) {
    const payload = JSON.stringify({ title, location: { directory }, agent })
    const out = run(OPENCODE, ["api", "POST", "/api/session", "-d", payload], { timeout: 60000 })
    if (out.ok) {
      try {
        const data = JSON.parse(out.out)
        const id = String((data.data || data).id || "")
        if (/^ses_[A-Za-z0-9]+$/.test(id)) return { sessionId: id, via: "cli" }
      } catch {}
      return { error: "create-failed", detail: out.out.slice(0, 400) }
    }
    // CLI 存在但失败（如内置 server 不支持 api 子命令）时，不直接判死，回退 HTTP 再试一次。
  }
  return httpCreateSession(directory, title, agent)
}

function loadTasks() {
  const data = readJson(TASKS_FILE, null)
  if (!data || !Array.isArray(data.tasks)) fail("tasks-unreadable", TASKS_FILE)
  return data
}

function saveTasks(data) {
  const backup = TASKS_FILE + ".bak-taskhub"
  try {
    fs.copyFileSync(TASKS_FILE, backup)
  } catch {}
  writeJson(TASKS_FILE, data)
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

function gitignoreHasWorktrees(repoPath) {
  // 2026-11-13：新 worktree 默认不再进仓内 .worktrees。函数保留，当前建路径不调用。
  for (const name of [".gitignore"]) {
    const p = path.join(repoPath, name)
    if (!fs.existsSync(p)) continue
    const text = fs.readFileSync(p, "utf8")
    if (/^\/?\.worktrees\/?\s*$/m.test(text)) return true
  }
  return false
}

function worktreePathFor(repoPath, name, style) {
  if (style === "dot") return path.join(repoPath, ".worktrees", name)
  return path.join(path.dirname(repoPath), path.basename(repoPath) + "--worktrees", name)
}

function validBranch(branch) {
  if (!/^(feature|hotfix)\/[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(branch)) return false
  return true
}

function posixPath(value) {
  return String(value || "").replace(/\\/g, "/")
}

/** 与面板「加项目」同一套：仓库条 + 主检出（root/base），执行基线先空着。不建 worktree。 */
function makeBoardEntry(repo) {
  const root = path.normalize(repo.path)
  const base = repo.base || "master"
  return {
    key: repo.alias,
    name: repo.label || repo.alias,
    root: posixPath(root),
    base,
    baseline: {
      branch: "未指定",
      path: "",
      note: "这件任务还没有指定基线",
      purpose: "这件任务的基线还没定。新分支从这里拉，做完合回这里。"
    },
    parallels: []
  }
}

function baselineFromFlags(repo, flags) {
  const branch = String(flags.baseline || "").trim()
  if (!branch) return null
  // 执行基线可以是已经存在的 fix/ 分支；新建分支仍只走 feature/ 或 hotfix/。
  if (!validBranch(branch) && !/^fix\/[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(branch)) {
    fail("bad-branch", "执行基线只允许 feature/<slug>、hotfix/<slug>，或已有的 fix/<slug>")
  }
  let slotPath = ""
  if (flags["baseline-path"]) {
    slotPath = path.normalize(expandHome(String(flags["baseline-path"])))
    if (!path.isAbsolute(slotPath)) fail("bad-path", slotPath)
    if (!fs.existsSync(slotPath)) fail("path-missing", slotPath)
  } else {
    const slug = branch.split("/").slice(1).join("-")
    const guess = worktreePathFor(path.normalize(repo.path), slug)
    if (fs.existsSync(guess)) slotPath = guess
  }
  return {
    branch,
    path: posixPath(slotPath),
    note: slotPath ? "" : "分支已指定，目录还没建。不会自动创建。",
    purpose: "这件任务的基线。新分支从这里拉，做完合回这里。"
  }
}

function attachBoard(task, aliases, flags) {
  if (!task.board || typeof task.board !== "object") task.board = { repos: [] }
  if (!Array.isArray(task.board.repos)) task.board.repos = []
  const added = []
  const updated = []
  const skipped = []
  for (const alias of aliases) {
    const repo = resolveRepo(alias)
    const baseline = baselineFromFlags(repo, flags)
    const existing = task.board.repos.find((row) => row.key === repo.alias)
    if (existing) {
      if (baseline && (!existing.baseline || !existing.baseline.branch || existing.baseline.branch === "未指定")) {
        existing.baseline = baseline
        if (baseline.path) {
          existing.parallels = (existing.parallels || []).filter((row) => posixPath(row.path).toLowerCase() !== baseline.path.toLowerCase())
        }
        updated.push(repo.alias)
      } else skipped.push(repo.alias)
      continue
    }
    const entry = makeBoardEntry(repo)
    if (baseline) entry.baseline = baseline
    task.board.repos.push(entry)
    added.push(repo.alias)
  }
  return { added, updated, skipped }
}

/** 把已建/已 recorder 的执行 worktree 写进 board.repos 唯一账本（2026-12-16 合并 task.repos）。 */
function recordWorktree(task, repo, row) {
  if (!task.board || typeof task.board !== "object") task.board = { repos: [] }
  if (!Array.isArray(task.board.repos)) task.board.repos = []
  const alias = repo.alias || path.basename(repo.path || "")
  let entry = task.board.repos.find((item) => item.key === alias)
  if (!entry) {
    entry = makeBoardEntry({ alias, label: repo.label, path: repo.path, base: repo.base })
    task.board.repos.push(entry)
  }
  entry.root = entry.root || posixPath(path.normalize(repo.path || ""))
  entry.base = entry.base || repo.base || "master"
  const rowPath = posixPath(path.normalize(String(row.path || "")))
  const eq = (a, b) => posixPath(a).toLowerCase() === posixPath(b).toLowerCase()
  const declared = Boolean(entry.baseline && entry.baseline.branch && entry.baseline.branch !== "未指定")
  if (!declared) {
    entry.baseline = {
      branch: row.branch,
      path: rowPath,
      note: "",
      purpose: "这件任务的基线。新分支从这里拉，做完合回这里。"
    }
    entry.parallels = (entry.parallels || []).filter((item) => !eq(item.path, rowPath))
    return { entry, kind: "baseline" }
  }
  if (eq(entry.baseline.path, rowPath) || entry.baseline.branch === row.branch) {
    if (!entry.baseline.path) entry.baseline.path = rowPath
    entry.parallels = (entry.parallels || []).filter((item) => !eq(item.path, rowPath))
    return { entry, kind: "baseline-updated" }
  }
  entry.parallels = Array.isArray(entry.parallels) ? entry.parallels : []
  const at = entry.parallels.findIndex((item) => eq(item.path, rowPath))
  const item = {
    path: rowPath,
    branch: row.branch,
    base: row.base || "",
    purpose: (at >= 0 && entry.parallels[at].purpose) || "并行工作区，与基线平级，无隶属关系。"
  }
  if (at >= 0) entry.parallels[at] = item
  else entry.parallels.push(item)
  return { entry, kind: "parallel" }
}

function taskDirOf(task) {
  return expandHome(task.progressDir)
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
  const accept = String(flags.accept || "").trim()
  if (!title || !goal || !accept) fail("missing-fields", "--title --goal --accept 都要给")

  let id = "task-" + Date.now().toString(36).slice(-6)
  const data = loadTasks()
  while (data.tasks.some((t) => t.id === id)) id = "task-" + (Date.now() + 1).toString(36).slice(-6)

  const custom = flags.dir ? expandHome(String(flags.dir)) : ""
  const dir = custom || path.join(TASKS_ROOT, id)
  if (!path.normalize(dir).toLowerCase().startsWith(path.normalize(TASKS_ROOT).toLowerCase())) {
    fail("bad-dir", "任务目录必须在 " + TASKS_ROOT + " 下")
  }
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) fail("dir-not-empty", dir)

  const plan = { id, dir, title, goal, accept, coordinator: null }
  if (flags["dry-run"]) return ok({ dryRun: true, ...plan })

  fs.mkdirSync(path.join(dir, "progress"), { recursive: true })
  fs.mkdirSync(path.join(dir, "deliverables"), { recursive: true })
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true })

  const head = [
    "# " + title + " \u00b7 \u5f53\u524d\u72b6\u6001",
    "",
    "> \u6bcf\u8f6e\u8986\u76d6\u5199\uff0c\u4e0d\u8ffd\u52a0\u3002",
    "",
    "## \u72b6\u6001",
    "",
    "## \u6b63\u5728\u505a",
    "",
    "## \u5361\u5728\u54ea",
    "",
    "## \u4e0b\u4e00\u6b65",
    "",
    "## \u51fa\u5904"
  ].join("\n") + "\n"
  fs.writeFileSync(path.join(dir, "HEAD.md"), head, "utf8")
  fs.writeFileSync(path.join(dir, "SUMMARY.md"), "# " + title + " \u00b7 \u6c47\u603b\n\n\u53ea\u5199\u5df2\u5b9a\u7ed3\u8bba\u3002\n\n", "utf8")

  const project = registerProject(dir, title + " \u00b7 " + id)

  const coordTitle = "\u534f\u8c03 \u00b7 " + title
  const coord = await createSession(dir, coordTitle, "信箱调度")

  const now = Date.now()
  const task = {
    id,
    title,
    goal,
    acceptance: accept,
    progressDir: "~/.task-hub/tasks/" + id,
    createdAt: now,
    updatedAt: now,
    members: coord.sessionId
      ? [{ sessionId: coord.sessionId, title: coordTitle, directory: dir, role: "main" }]
      : [],
    coordinator: coord.sessionId || ""
  }
  const aliases = String(flags.repos || "").split(",").map((item) => item.trim()).filter(Boolean)
  const board = aliases.length ? attachBoard(task, aliases, flags) : { added: [], updated: [], skipped: [] }
  data.tasks.push(task)
  saveTasks(data)

  ok({
    id,
    dir,
    projectId: project.id || "",
    coordinator: coord.sessionId || "",
    coordinatorError: coord.error || "",
    repos: board
  })
}

function cmdBoardAdd() {
  const taskId = String(flags.task || "").trim()
  const aliases = String(flags.repo || "").split(",").map((item) => item.trim()).filter(Boolean)
  if (!taskId || !aliases.length) fail("missing-fields", "--task --repo 都要给，repo 可以逗号分隔")
  const data = loadTasks()
  const task = findTask(data, taskId)
  const board = attachBoard(task, aliases, flags)
  if (flags["dry-run"]) return ok({ dryRun: true, task: taskId, ...board })
  task.updatedAt = Date.now()
  saveTasks(data)
  ok({ task: taskId, ...board })
}

function cmdWorktreeCreate() {
  const taskId = String(flags.task || "").trim()
  const repoArg = String(flags.repo || "").trim()
  const branch = String(flags.branch || "").trim()
  if (!repoArg || !branch) fail("missing-fields", "--repo --branch 都要给（绑任务时再加 --task）")

  // 修复(2026-12-16)：长期 worktree（test / develop / release）已取消，合并改在主检出临时 detached。
  if (flags["long-lived"]) {
    fail("long-lived-removed", "长期 worktree 已取消（2026-12-16）：合 test/develop/release 请在仓库主检出临时 git switch --detach origin/<branch>，合并 push 后 git switch master|main 切回；不再新建长期 worktree")
  }
  if (!taskId) fail("missing-fields", "绑任务的 worktree 必须给 --task")
  if (!validBranch(branch)) fail("bad-branch", "只允许 feature/<slug> 或 hotfix/<slug>，ASCII，≤60 字符")

  const data = loadTasks()
  const task = findTask(data, taskId)
  const repo = resolveRepo(repoArg)
  const repoPath = path.normalize(expandHome(repo.path))
  if (!isGitRoot(repoPath)) fail("repo-not-git-root", repoPath)

  const base = String(flags.base || repo.base || "master").trim()
  const name = branch.split("/").slice(1).join("-")
  const wtPath = worktreePathFor(repoPath, name, repo.worktreeStyle)
  if (fs.existsSync(wtPath)) fail("path-exists", wtPath)

  let fetchNote = ""
  const fetched = git(["fetch", "origin", "--prune"], repoPath, 60000)
  if (!fetched.ok) fetchNote = "fetch-failed: " + (fetched.err || fetched.message).slice(0, 160)

  const branchExists = git(["rev-parse", "--verify", "refs/heads/" + branch], repoPath, 15000)
  if (branchExists.ok) fail("branch-exists", branch)
  const originBase = "origin/" + base
  const hasOrigin = git(["rev-parse", "--verify", originBase], repoPath, 15000).ok
  const baseRef = hasOrigin ? originBase : base
  const baseCheck = git(["rev-parse", "--verify", baseRef], repoPath, 15000)
  if (!baseCheck.ok) fail("base-unknown", baseRef)
  const addArgs = ["worktree", "add", "-b", branch, wtPath, baseRef]

  const baseSha = (git(["rev-parse", "--verify", baseRef], repoPath, 15000).out || "").trim()
  const plan = { task: taskId, repo: repo.alias || path.basename(repoPath), path: wtPath, branch, baseRef, baseSha, fetchNote }
  if (flags["dry-run"]) return ok({ dryRun: true, ...plan })

  const added = git(addArgs, repoPath, 900000)
  if (!added.ok) fail("worktree-failed", (added.err || added.message || added.out).slice(0, 600))

  const head = git(["rev-parse", "--short", "HEAD"], wtPath, 15000)
  let recorded = ""
  if (!flags["no-record"]) {
    recorded = recordWorktree(task, { alias: repo.alias || path.basename(repoPath), label: repo.label, path: repoPath, base: repo.base || base }, { branch, path: wtPath, base }).kind
    task.updatedAt = Date.now()
    saveTasks(data)
  }

  ok({ task: taskId, repo: repo.alias || path.basename(repoPath), path: wtPath, branch, baseRef, head: head.out.trim(), recorded, fetchNote })
}

function cmdRepoRecord() {
  const taskId = String(flags.task || "").trim()
  const repoArg = String(flags.repo || "").trim()
  const wtPath = path.normalize(expandHome(String(flags.path || "")))
  const branch = String(flags.branch || "").trim()
  const base = String(flags.base || "master").trim()
  if (!taskId || !repoArg || !wtPath || !branch) fail("missing-fields", "--task --repo --path --branch 都要给")
  if (!path.isAbsolute(wtPath)) fail("bad-path", wtPath)
  if (!fs.existsSync(wtPath)) fail("path-missing", wtPath)
  if (!validBranch(branch)) fail("bad-branch", branch)
  if (flags["dry-run"]) return ok({ dryRun: true, task: taskId, repo: repoArg, path: wtPath, branch, base })

  const data = loadTasks()
  const task = findTask(data, taskId)
  const repo = resolveRepo(repoArg)
  const { entry, kind } = recordWorktree(task, { alias: repo.alias || repoArg, label: repo.label, path: repo.path, base: repo.base || base }, { branch, path: wtPath, base })
  task.updatedAt = Date.now()
  saveTasks(data)
  ok({ task: taskId, repo: repoArg, path: wtPath, branch, base, recorded: kind, count: (entry.parallels || []).length })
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

function cmdMemberAdd() {
  const taskId = String(flags.task || "").trim()
  const sessionId = String(flags.session || "").trim()
  const title = String(flags.title || "").trim()
  const role = String(flags.role || "helper").trim()
  if (!taskId || !sessionId || !title) fail("missing-fields", "--task --session --title 都要给")
  if (!/^ses_[A-Za-z0-9]+$/.test(sessionId)) fail("bad-session", sessionId)
  if (!["main", "helper"].includes(role)) fail("bad-role", "main 或 helper")
  const data = loadTasks()
  const task = findTask(data, taskId)
  task.members = Array.isArray(task.members) ? task.members : []
  if (task.members.some((m) => m.sessionId === sessionId)) fail("already-member", sessionId)
  const dirRaw = flags.dir ? String(flags.dir) : (task.progressDir || "~/.task-hub/tasks/" + taskId)
  const dir = path.normalize(expandHome(dirRaw))
  if (!path.isAbsolute(dir)) fail("bad-dir", "--dir 必须是绝对路径：" + dirRaw)
  task.members.push({
    sessionId,
    title,
    directory: dir,
    role
  })
  task.updatedAt = Date.now()
  saveTasks(data)
  ok({ task: taskId, sessionId, role, members: task.members.length })
}

function cmdCoordinator() {
  // 修复(2026-12-07)：以前没有任何命令能写 coordinator 字段，建任务失败后只能手改 tasks.json。
  const taskId = String(flags.task || "").trim()
  const sessionId = String(flags.session || "").trim()
  const clear = flags.none === true || flags.clear === true
  if (!taskId) fail("missing-fields", "--task 必填")
  if (!clear && !/^ses_[A-Za-z0-9]+$/.test(sessionId)) fail("bad-session", sessionId || "(空；清空请用 --none)")
  const data = loadTasks()
  const task = findTask(data, taskId)
  if (clear) {
    task.coordinator = ""
    task.updatedAt = Date.now()
    saveTasks(data)
    ok({ task: taskId, coordinator: "" })
    return
  }
  task.coordinator = sessionId
  // 协调会话必须同时是成员，否则巡检时看不到它自己，面板也不显示「协调」标签。
  task.members = Array.isArray(task.members) ? task.members : []
  if (!task.members.some((m) => m.sessionId === sessionId)) {
    const title = String(flags.title || "").trim() || "协调 · " + (task.title || taskId)
    const dirRaw = flags.dir ? String(flags.dir) : (task.progressDir || "~/.task-hub/tasks/" + taskId)
    const dir = path.normalize(expandHome(dirRaw))
    if (!path.isAbsolute(dir)) fail("bad-dir", "--dir 必须是绝对路径：" + dirRaw)
    task.members.push({
      sessionId,
      title,
      directory: dir,
      role: "main"
    })
  }
  task.updatedAt = Date.now()
  saveTasks(data)
  ok({ task: taskId, coordinator: sessionId, members: task.members.length })
}

function cmdTaskShow() {
  const data = loadTasks()
  const task = findTask(data, String(flags.task || "").trim())
  ok({ task })
}

function cmdBoardGen() {
  const opts = {
    task: String(flags.task || "").trim(),
    all: Boolean(flags.all),
    site: flags.site ? String(flags.site) : "",
    dryRun: Boolean(flags["dry-run"])
  }
  if (!opts.task && !opts.all) fail("missing-fields", "board-gen 需要 --task <id> 或 --all")
  try {
    ok(runBoardGen(opts))
  } catch (e) {
    fail("board-gen-failed", String((e && e.message) || e))
  }
}

function cmdOverview() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "overview 需要 --task <id>")
  const data = loadTasks()
  const task = findTask(data, taskId)
  ok(overviewTask(task))
}

function cmdList() {
  ok(listTasks({ active: Boolean(flags.active) }))
}

function cmdCheck() {
  const taskId = String(flags.task || "").trim()
  if (!taskId) fail("missing-fields", "check 需要 --task <id>")
  const data = loadTasks()
  const task = findTask(data, taskId)
  ok(checkTask(task))
}

function cmdDoctor() {
  ok(doctor())
}

function help() {
  const lines = [
    "taskhub — 任务协作板受控命令（给协调会话用）",
    "",
    "  taskhub repo-list",
    "  taskhub task-create --title <t> --goal <g> --accept <a> [--repos a,b] [--baseline feature/<slug>] [--dry-run]",
    "  taskhub board-add --task <id> --repo <alias>[,alias] [--baseline feature/<slug>] [--baseline-path <abs>] [--dry-run]",
    "  taskhub worktree-create --task <id> --repo <alias> --branch feature/<slug> [--base master] [--no-record] [--dry-run]",
    "  taskhub repo-record --task <id> --repo <alias> --path <abs> --branch feature/<slug> [--base master] [--dry-run]",
    "  taskhub session-create --dir <abs> --title <t> [--agent 分档开发主代理|信箱调度|值班调度]",
    "  taskhub member-add --task <id> --session <ses_x> --title <t> [--role main|helper] [--dir <abs>]",
    "  taskhub coordinator --task <id> --session <ses_x> [--title <t>] [--dir <abs>] | --none   # 设定/清空协调会话（自动补进成员）",
    "  taskhub task-show --task <id>",
    "  taskhub list [--active]   # 只读：任务摘要（id/title/status/coordinator/成员数/updatedAt/progressDir）",
    "  taskhub check --task <id>   # 只读：核对仓库主检出/基线/并行 git 状态与成员归属",
    "  taskhub doctor   # 只读：全局体检（预算/孤儿目录/悬空路径/baseline/成员/脏 buckets 等）",
    "  taskhub overview --task <id>   # 只读：按仓看 root/基线/并行/挂着会话与未归属会话",
    "  taskhub board-gen --task <id> | --all [--dry-run] [--site DIR]   # 从账本生成 board-data.js（页面唯一数据源）、兼容 status.js 与 panel-data tasks 行；不写任务页 HTML，--task 需已有 board-data.js（缺失先 --all）",
    "",
    "worktree 落点：D:\\work\\<repo>--worktrees\\<名字>。board-add 只写目录，不建 worktree。",
    "长期 worktree（--long-lived）已取消（2026-12-16）：合 test/develop/release 请在仓库主检出临时 git switch --detach origin/<branch>，合完切回主分支。"
  ]
  process.stdout.write(lines.join("\n") + "\n")
}

const table = {
  "repo-list": cmdRepoList,
  "task-create": cmdTaskCreate,
  "board-add": cmdBoardAdd,
  "worktree-create": cmdWorktreeCreate,
  "repo-record": cmdRepoRecord,
  "session-create": cmdSessionCreate,
  "member-add": cmdMemberAdd,
  "coordinator": cmdCoordinator,
  "task-show": cmdTaskShow,
  "list": cmdList,
  "check": cmdCheck,
  "doctor": cmdDoctor,
  "overview": cmdOverview,
  "board-gen": cmdBoardGen,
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
} else fail("unknown-command", cmd)

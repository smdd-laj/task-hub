import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")

const LEGACY_DOC_RE =
  /HEAD\.md|SUMMARY\.md|RUNBOOK\.md|DECISIONS\.md|progress\/|buckets\.json|patrol\.json|state\/dispatch|tasks\.json|\/tasks\/save|\/schedules|panel-timing|让协调收拢|超预算|网页看板|webBoard/

const ROLE_UI_RE =
  /主线|辅助|未标|roleMain|roleHelper|roleNone|overCap|role-main|role-helper|role-none|超过三个|over 3/

const NEW_SESSION_FORBIDDEN_RE = /newSessionRole|firstMessage|initialMessage|初始消息|首条消息/

test("manifest: version 2.0.0, sessions + service only (no prompt/filesystem)", () => {
  const pkg = JSON.parse(read("package.json"))
  assert.equal(pkg.version, "2.0.0")
  const contributes = pkg.openchamber.contributes
  assert.deepEqual(contributes.capabilities, ["sessions"])
  assert.equal("filesystem" in contributes, false)
  assert.equal(contributes.service.entry, "service/main.js")
  assert.ok(Array.isArray(contributes.service.permissions.exec))
})

test("panel/index.html keeps the classic UI shell (tabs, search, sort, refresh) and drops write/doc UI", () => {
  const html = read("panel/index.html")
  assert.equal(LEGACY_DOC_RE.test(html), false)
  for (const id of ["tabs", "search", "sort", "refresh", "list", "detail", "toast"]) {
    assert.ok(html.includes(`id="${id}"`), "kept element id=" + id)
  }
  for (const id of ["form", "picker", "new", "auto", "needsonly", "f-title", "p-list"]) {
    assert.equal(html.includes(`id="${id}"`), false, "removed element id=" + id)
  }
  // 原面板的视觉样式类仍在（不是新极简皮肤）
  for (const marker of ["--accent", ".dot.run", ".tag.wait", ".tab", ".item-col", ".group", '.state[data-state="running"]']) {
    assert.ok(html.includes(marker), "kept style " + marker)
  }
  assert.ok(html.includes('src="main.js"'))
})

test("panel/src.js keeps old UI interactions on top of GET /board without legacy docs/writes", () => {
  const src = read("panel/src.js")
  const check = spawnSync(process.execPath, ["--check", path.join(ROOT, "panel", "src.js")], { encoding: "utf8" })
  assert.equal(check.status, 0, check.stderr)

  // 新数据层/实时
  for (const marker of ["/board", "host.serviceRequest", "onSessions", "listSessions", "scheduleDebouncedReload", "stateOf", "running-child"]) {
    assert.ok(src.includes(marker), "src.js should contain " + marker)
  }
  // 保留的旧 UI/交互
  for (const marker of [
    "phase_active",
    "phase_done",
    "phase_dropped",
    "renderTabs",
    "activeBadge",
    "activeMembers",
    "openActivePanel",
    "activePanelTitle",
    "gotoSession",
    "openSession",
    "renderList",
    "renderDetail",
    "memberRow",
    "groupHeader",
    "legacy"
  ]) {
    assert.ok(src.includes(marker), "src.js should keep old UI marker " + marker)
  }
  // 旧文案/状态显示
  for (const text of ["进行中", "已完成", "已废弃", "活跃", "活跃会话", "运行中", "子代理", "待回答", "空闲", "上轮"]) {
    assert.ok(src.includes(text), "src.js should keep old wording " + text)
  }
  // 成员标签/提示词恢复旧文案（协调，不是自造的负责人）
  for (const text of ['coord: "协调"', 'coordGroup: "协调所在"', "切到这件任务设定的协调会话，不带提示词", 'coord: "coordinator"', 'coordGroup: "coordinator here"', "noPeers:"]) {
    assert.ok(src.includes(text), "src.js should restore old wording " + text)
  }
  assert.equal(src.includes("负责人所在"), false)

  // 实时策略静态守护：事件路径只重取 /board，不做全项目 refreshHost；loadBoard/refreshHost 有占位与渲染
  const debounced = src.slice(src.indexOf("function scheduleDebouncedReload"), src.indexOf("/* ---------------- state priority"))
  assert.ok(debounced.includes("loadBoard(false)"), "debounced reload should fetch /board")
  assert.equal(debounced.includes("refreshHost"), false, "debounced reload must not call refreshHost")
  const subscribe = src.slice(src.indexOf("function subscribeProject"), src.indexOf("async function refreshHost"))
  assert.ok(subscribe.includes("relevantSessions"), "onSessions path should filter to relevant sessions")
  assert.ok(subscribe.includes("scheduleDebouncedReload"))
  assert.equal(subscribe.includes("refreshHost"), false, "onSessions callback must not call refreshHost")
  const emptyGuard = subscribe.indexOf("if (!sessions.length) return")
  assert.ok(emptyGuard > 0, "empty filtered onSessions snapshot must return early")
  assert.ok(emptyGuard < subscribe.indexOf("scheduleDebouncedReload"), "empty snapshot must not schedule reload")
  const loadBoardSrc = src.slice(src.indexOf("async function loadBoard"), src.indexOf("/* ---------------- sessions"))
  assert.ok(loadBoardSrc.includes("ensureLivePlaceholders"))
  assert.ok(loadBoardSrc.includes("filterLegacy"))
  assert.ok(loadBoardSrc.includes("render()"))
  const refreshHostSrc = src.slice(src.indexOf("async function refreshHost"), src.indexOf("function scheduleDebouncedReload"))
  assert.ok(refreshHostSrc.includes("buildLiveMap"), "refreshHost should rebuild live from empty map via buildLiveMap")
  assert.equal(/new Map\(S\.live\)/.test(refreshHostSrc), false, "refreshHost must not clone stale live map")
  assert.ok(/render\(\)/.test(refreshHostSrc), "refreshHost should repaint after rebuilding sessions")
  // 不想要的内容已删除
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(/host\.(?:readFile|writeFile|compose|storage|ensureFolder)\b/.test(src), false)
  assert.equal(/进度目录|复制路径|超预算|让协调收拢/.test(src), false)
  assert.ok(/DEBOUNCE_MS\s*=\s*100/.test(src), "debounce should be <=120ms")
})

test("panel/main.js built bundle keeps old UI strings/interactions and has no legacy refs", () => {
  const main = read("panel/main.js")
  for (const marker of ["/board", "onSessions", "openSession", "openActivePanel", "renderTabs", "gotoSession", "activeMembers", "activeBadge", "phase_active", "phase_done", "phase_dropped", "activePanelTitle", "statusWaiting"]) {
    assert.ok(main.includes(marker), "main.js should contain " + marker)
  }
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(/host\.(?:readFile|writeFile|compose|storage)\b/.test(main), false)
  assert.equal(main.includes("patrolPrompt"), false)
  assert.equal(main.includes("settlePrompt"), false)
})

test("panel drops legacy member role labels and group role counts (2026-12-22)", () => {
  for (const rel of ["panel/src.js", "panel/main.js", "panel/index.html"]) {
    assert.equal(ROLE_UI_RE.test(read(rel)), false, rel + " still contains legacy role UI")
  }
})

test("panel restores lead-only new session UI via POST /task-worker without role/prompt/legacy UI", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of [
    "newSessionEditor",
    "newSessionKey",
    "groupDirectory",
    "submitNewSession",
    "/task-worker",
    'method: "POST"',
    "newSessionTitle",
    "newSessionLabel",
    "newSessionAgent",
    "leadOnly",
    "orphanSession",
    "noDirectory"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain new-session marker " + marker)
  }
  for (const marker of ["/task-worker", "newSessionEditor", "submitNewSession", "service-request", "isGuestRequestPath"]) {
    assert.ok(main.includes(marker), "main.js should contain new-session marker " + marker)
  }
  for (const text of ["新会话", "仅负责人会话可新建", "会话已建但记录未写", "创建中", "取消"]) {
    assert.ok(src.includes(text), "src.js should contain new-session wording " + text)
  }
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false, "src.js must not restore role/initial-message UI")
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(main), false, "main.js must not restore role/initial-message UI")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  // 仅能解析绝对目录且当前会话是任务 lead 时可用；提交带当前 record.rev
  assert.ok(/S\.me === task\.coordinator/.test(src), "new-session button must check leadSessionId")
  assert.ok(/expectRev:\s*task\.rev/.test(src), "submit should send expectRev from record.rev")
  // duplicate-session 不显示“会话已建但记录未写”，按普通错误提示
  assert.ok(/code !== "duplicate-session"/.test(src), "duplicate-session must not use orphan created hint")
  assert.ok(/data\.sessionId && code !== "duplicate-session"/.test(src), "orphan hint only for real created session")
})

test("panel renders task links as standalone rows with task-link classes", () => {
  const src = read("panel/src.js")
  const html = read("panel/index.html")
  const main = read("panel/main.js")
  for (const marker of [
    "task-links",
    "task-links-title",
    "task-links-list",
    "task-link",
    "task-link-icon",
    "task-link-label",
    "↗",
    "a.title = href",
    'heading.textContent = t("links")'
  ]) {
    assert.ok(src.includes(marker), "src.js should contain task-links marker " + marker)
  }
  assert.equal(src.includes('a.className = "file click"'), false, "task links must not reuse old file chip class")
  for (const marker of [
    ".task-links",
    ".task-links-title",
    ".task-links-list",
    ".task-link",
    ".task-link:hover",
    ".task-link:focus-visible",
    ".task-link-icon",
    ".task-link-label"
  ]) {
    assert.ok(html.includes(marker), "index.html should contain task-links style " + marker)
  }
  for (const marker of ["task-links", "task-link"]) {
    assert.ok(main.includes(marker), "main.js should contain task-links marker " + marker)
  }
  assert.ok(main.includes("↗") || main.includes("\\u2197"), "main.js should contain external link icon")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
})

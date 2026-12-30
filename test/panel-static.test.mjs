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
    "groupHeader"
  ]) {
    assert.ok(src.includes(marker), "src.js should keep old UI marker " + marker)
  }
  // 旧文案/状态显示
  for (const text of ["进行中", "已完成", "已废弃", "活跃", "活跃会话", "运行中", "子代理", "待回答", "空闲", "上轮"]) {
    assert.ok(src.includes(text), "src.js should keep old wording " + text)
  }
  // 面板现役文案统一为“负责人”（不再用旧“协调”字样）
  for (const text of ['coord: "负责人"', 'coordGroup: "负责人所在"', "切到这件任务设定的负责人会话，不带提示词", 'coord: "lead"', 'coordGroup: "lead here"', "noPeers:"]) {
    assert.ok(src.includes(text), "src.js should use lead wording " + text)
  }
  for (const old of [
    'coord: "协调"',
    'coordGroup: "协调所在"',
    "协调会话，不带提示词",
    'coord: "coordinator"',
    'coordGroup: "coordinator here"',
    "Open the coordinator session this task points to",
    "Open the coordinator session that this task points to"
  ]) {
    assert.equal(src.includes(old), false, "src.js should drop old coordinator wording " + old)
  }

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
  assert.equal(loadBoardSrc.includes("filterLegacy"), false, "loadBoard must not build a legacy task list")
  assert.equal(loadBoardSrc.includes("data.legacy"), false, "loadBoard must not read legacy tasks")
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
  // 负责人文案（重建后 bundle 与 src 同步，旧“协调”文案不再出现；bundle 对中文做 unicode 转义）
  assert.ok(main.includes('coordGroup: "lead here"'), "main.js should use lead wording")
  assert.ok(main.includes("\\u8D1F\\u8D23\\u4EBA\\u6240\\u5728"), "main.js should contain escaped 负责人所在")
  assert.equal(main.includes('coordGroup: "coordinator here"'), false, "main.js must not contain old coordinator label")
  assert.equal(main.includes('coord: "coordinator"'), false, "main.js must not contain old coordinator label")
  assert.equal(main.includes("Open the coordinator session this task points to"), false, "main.js must not contain old coordinator hint")
  assert.equal(main.includes("Open the coordinator session that this task points to"), false, "main.js must not contain old coordinator hint")
  assert.equal(main.includes("\\u534F\\u8C03\\u6240\\u5728"), false, "main.js must not contain escaped old coordinator wording")
  assert.equal(main.includes("\\u534F\\u8C03\\u4F1A\\u8BDD"), false, "main.js must not contain escaped old coordinator hint")
})

test("panel drops legacy member role labels and group role counts (2026-12-22)", () => {
  for (const rel of ["panel/src.js", "panel/main.js", "panel/index.html"]) {
    assert.equal(ROLE_UI_RE.test(read(rel)), false, rel + " still contains legacy role UI")
  }
})

test("panel no longer renders the legacy history task list (2026-12-23)", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of ["历史任务", "renderLegacyList", "legacyOpen", "S.legacy", "data.legacy", "legacyEmpty", 'legacy: "History"']) {
    assert.equal(src.includes(marker), false, "src.js must not contain " + marker)
  }
  assert.equal(src.includes("filterLegacy"), false, "src.js must not import/use filterLegacy")
  for (const marker of ["历史任务", "\\u5386\\u53F2\\u4EFB\\u52A1", "renderLegacyList", "legacyOpen", "S.legacy", "data.legacy", "legacyEmpty", 'legacy: "History"']) {
    assert.equal(main.includes(marker), false, "main.js must not contain " + marker)
  }
  // 旧文档/旧写端点守卫保持
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
})

test("panel restores new session UI via POST /task-worker for any session without role/prompt/legacy UI", () => {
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
    "orphanSession",
    "noDirectory"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain new-session marker " + marker)
  }
  for (const marker of ["/task-worker", "newSessionEditor", "submitNewSession", "service-request", "isGuestRequestPath"]) {
    assert.ok(main.includes(marker), "main.js should contain new-session marker " + marker)
  }
  for (const text of ["新会话", "会话已建但记录未写", "创建中", "取消"]) {
    assert.ok(src.includes(text), "src.js should contain new-session wording " + text)
  }
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false, "src.js must not restore role/initial-message UI")
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(main), false, "main.js must not restore role/initial-message UI")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  // 写入口不再按负责人/看板管家拦人；仍要求能解析唯一绝对目录、提交带当前 record.rev
  assert.equal(src.includes("canManageTask"), false, "new-session must not be gated by lead/operator")
  assert.equal(src.includes("仅负责人" + "或看板管家"), false, "no lead-only hint copy left")
  assert.ok(/expectRev:\s*task\.rev/.test(src), "submit should send expectRev from record.rev")
  // duplicate-session 不显示“会话已建但记录未写”，按普通错误提示
  assert.ok(/code !== "duplicate-session"/.test(src), "duplicate-session must not use orphan created hint")
  assert.ok(/data\.sessionId && code !== "duplicate-session"/.test(src), "orphan hint only for real created session")
})

test("panel shows waiting for pending lead questions and counts lead as active", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of [
    "runtime.pending",
    "S.pending",
    "function pendingOf",
    "pendingOf(member)",
    "titles.join(\" / \")",
    "function activeMembers"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain pending marker " + marker)
  }
  // 负责人不再被排除出活跃成员
  const activeSrc = src.slice(src.indexOf("function activeMembers"), src.indexOf("function memberLabel"))
  assert.equal(activeSrc.includes("task.coordinator"), false, "activeMembers must not exclude coordinator")
  assert.ok(activeSrc.includes("list.push(member)"))
  // stateOf 优先 waiting；taskStatus 识别 pending 并交给 waiters
  const stateSrc = src.slice(src.indexOf("function stateOf"), src.indexOf("function taskStatus"))
  assert.ok(stateSrc.indexOf('if (pendingOf(member)) return "waiting"') > 0)
  const statusSrc = src.slice(src.indexOf("function taskStatus"), src.indexOf("function activeMembers"))
  assert.ok(statusSrc.includes("pendingOf(member)"))
  assert.ok(statusSrc.includes("waiters.push(member)"))
  // 30 秒兜底同时重取 /board（pending）再 refreshHost
  const fallbackSrc = src.slice(src.indexOf("S.fallbackTimer = setInterval"), src.indexOf("}, FALLBACK_MS)"))
  assert.ok(fallbackSrc.includes("loadBoard(false)"))
  assert.ok(fallbackSrc.includes("refreshHost()"))
  for (const marker of ["runtime.pending", "pendingOf", "activeMembers"]) {
    assert.ok(main.includes(marker), "main.js should contain pending marker " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
})

test("panel adds link management via POST /task-links for any session", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  for (const marker of [
    "/task-links",
    "function startLinksEdit",
    "function linksEditor",
    "async function submitLinks",
    "linksEditFor",
    "manageLinks",
    "addLink",
    "removeLink",
    "linkInvalid",
    "linksSaved",
    "expectRev: task.rev",
    "task-links-editor",
    "S.linksEditFor !== task.id",
    "runtime.operators",
    "S.operators",
  ]) {
    assert.ok(src.includes(marker), "src.js should contain link management marker " + marker)
  }
  for (const text of ["管理链接", "添加链接", "保存", "保存中", "链接已保存"]) {
    assert.ok(src.includes(text), "src.js should contain link management wording " + text)
  }
  // 链接区常显、「管理链接」按钮不再按权限禁用
  assert.ok(src.includes('linksHead.appendChild(button(t("manageLinks"), "accent", () => startLinksEdit(task)))'), "manage button always rendered")
  assert.equal(src.includes("manage.disabled"), false, "manage button must not be disabled by permission")
  assert.ok(main.includes("/task-links"), "main.js should call /task-links")
  assert.ok(main.includes("linksEditor") && main.includes("submitLinks"), "main.js should include link editor helpers")
  for (const marker of [".task-links-head", ".task-links-editor", ".task-link-row", ".task-links-actions", ".task-links-empty", ".btn:disabled"]) {
    assert.ok(html.includes(marker), "index.html should contain link editor style " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel adds four-state status switch via POST /task-status for any session", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of [
    "/task-status",
    "function submitStatus",
    'const STATUS_OPTIONS = ["active", "blocked", "done", "dropped"]',
    "statusLabel",
    "statusBusy",
    "statusBar",
    "statusBar.className = \"status-bar\"",
    "statusSaved",
    "expectRev: task.rev",
    "taskId: task.id",
    "session: S.me",
    "statusBtn.disabled = S.statusBusy",
    "statusBtn.dataset.status = choice",
    "task.status === choice ? \" active\" : \"\"",
    "await loadBoard(false)",
    "if (code === \"rev-conflict\" || code === \"record-not-found\") await loadBoard(false)"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain status switch marker " + marker)
  }
  for (const text of ["状态已更新", "进行中", "阻塞", "已完成", "已废弃"]) {
    assert.ok(src.includes(text), "src.js should contain status switch wording " + text)
  }
  assert.ok(/rev: Number\(record\.rev\) \|\| 0/.test(src), "taskOfRecord must expose rev for expectRev")
  for (const marker of ["/task-status", "function submitStatus", "statusBar", "STATUS_OPTIONS"]) {
    assert.ok(main.includes(marker), "main.js should contain status switch marker " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel header shows a fixed board-operator entry jumping to the first operator session", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  for (const marker of [
    "function operatorSessionId",
    "function updateOperatorEntry",
    "operatorSessionId()",
    "S.operators instanceof Set",
    'const btn = el("operator-entry")',
    "operatorEntryMode(",
    "S.operatorHealth",
    "const mode = operatorEntryMode(S.operators, S.operatorHealth)",
    "btn.textContent = t(\"operatorEntry\")",
    "btn.title = t(\"operatorEntryTitle\")",
    "btn.setAttribute(\"aria-label\", t(\"operatorEntryTitle\"))",
    "btn.hidden = false",
    "btn.disabled = S.operatorBusy",
    "btn.textContent = t(\"operatorCreate\")",
    "function submitOperatorBootstrap",
    'path: "/operator-bootstrap"',
    "JSON.stringify({ session: S.me })",
    "void gotoSession(sessionId)",
    "updateOperatorEntry()"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain operator entry marker " + marker)
  }
  for (const gone of [
    "btn.hidden = !ses",
    "btn.disabled = !ses",
    "btn.onclick = () => {",
    "void gotoSession(ses).catch((error) => toast(String((error && error.code) || \"ERR\"), \"error\"))"
  ]) {
    assert.equal(src.includes(gone), false, "old operator entry marker must be gone: " + gone)
  }
  for (const text of ["看板管家", "打开看板管家会话", "Board operator", "Open the board operator session"]) {
    assert.ok(src.includes(text), "src.js should contain operator entry wording " + text)
  }
  for (const marker of ["operator-entry", "operatorEntry", "operatorEntryTitle", "operatorEntryMode", "updateOperatorEntry", "gotoSession(sessionId)"]) {
    assert.ok(main.includes(marker), "main.js should contain operator entry marker " + marker)
  }
  assert.ok(html.includes('id="operator-entry"'), "index.html should render the operator entry button in the header")
  assert.ok(/<button id="operator-entry"[^>]*hidden/.test(html), "operator entry starts hidden until /board runtime.operators is loaded")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel syncs the current session (S.me) when the host switches sessions", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of [
    "function syncCurrentSession(session)",
    'if (typeof host.onSession === "function") host.onSession(syncCurrentSession)',
    'const id = session && typeof session.id === "string" ? session.id : ""',
    "if (!id || id === S.me) return",
    "S.me = id",
    "if (S.mounted) render()",
    "if (ctx.session && ctx.session.id) S.me = ctx.session.id"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain session sync marker " + marker)
  }
  for (const marker of ["function syncCurrentSession", "host.onSession(syncCurrentSession)", "S.me = id"]) {
    assert.ok(main.includes(marker), "main.js should contain session sync marker " + marker)
  }
  // 写入口不再按负责人/看板管家拦人；S.me 只用于「本会话」标记与审计 session
  assert.equal(src.includes("canManageTask"), false, "panel must not gate writes on lead/operator")
  assert.equal(src.includes("isLeadOf"), false, "panel must not gate writes on task lead")
  assert.ok(src.includes("return Boolean(S.me) && (task.members || []).some((member) => member.sessionId === S.me)"), "isMine must follow S.me")
  // 同一 id 不得重复渲染（只在不同 id 更新分支里 render）
  const fn = src.slice(src.indexOf("function syncCurrentSession"), src.indexOf("host.onReady("))
  assert.ok(fn.indexOf("if (!id || id === S.me) return") < fn.indexOf("S.me = id"), "same/empty id must return before updating S.me")
  // 切换会话清掉旧会话打开的新会话/链接编辑器草稿与错误（不动 newBusy/linksBusy 进行中状态）
  for (const marker of [
    'S.newFor = ""',
    'S.newTitle = ""',
    'S.newLabel = ""',
    'S.newError = ""',
    "S.newCreated = null",
    'S.linksEditFor = ""',
    "S.linksDraft = []",
    'S.linksError = ""'
  ]) {
    assert.ok(fn.includes(marker), "session sync must reset editor state " + marker)
  }
  assert.equal(fn.includes("S.newBusy"), false, "session sync must not touch in-flight new-session request state")
  assert.equal(fn.includes("S.linksBusy"), false, "session sync must not touch in-flight links request state")
  assert.equal(fn.includes("loadBoard("), false, "session sync must not trigger extra /board reloads")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
})

test("panel restores drag reorder for task list (/task-order) and member rows (/task-workers-order)", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of [
    "dragTaskId: null, dragId: null, dragGroupKey: null",
    "function reorderTasks(fromId, toId)",
    'path: "/task-order"',
    "JSON.stringify({ session: S.me, ids: S.ids.slice() })",
    "S.ids = beforeIds",
    "function reorderWorkers(task, fromId, toId)",
    'path: "/task-workers-order"',
    "JSON.stringify({ taskId: task.id, session: S.me, expectRev: task.rev, workerIds })",
    'if (S.sort === "manual") {',
    "item.draggable = true",
    "S.dragTaskId = task.id",
    "event.dataTransfer.effectAllowed = \"move\"",
    "void reorderTasks(from, task.id)",
    'const handle = document.createElement("span")',
    'handle.className = "handle"',
    'handle.textContent = "\\u22ee\\u22ee"',
    "handle.draggable = true",
    "S.dragId = member.sessionId",
    "S.dragGroupKey = groupKey",
    'row.classList.add("dragging")',
    "if (S.dragGroupKey !== groupKey) return",
    "if (fromGroup !== groupKey) return",
    "void reorderWorkers(task, from, member.sessionId)",
    "memberRow(task, member, entry.key)",
    "const isLeadMember = Boolean(member.isLead) || task.coordinator === member.sessionId",
    "if (!isLeadMember) {",
    "S.dragTaskId = null",
    "S.dragId = null",
    "S.dragGroupKey = null",
    "dragWorker",
    "拖动调整组内顺序",
    "Drag to reorder within the group"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain drag reorder marker " + marker)
  }
  // 拖动不得隐式切排序：仅在手动排序下 draggable，dragstart 不再改写 S.sort
  assert.equal(src.includes('S.sort = "manual"'), false, "task drag must not switch sort mode on dragstart")
  // 失败处理：task-order 恢复 beforeIds 并提示；workers-order rev 冲突/记录不存在先刷新
  const rt = src.slice(src.indexOf("async function reorderTasks"), src.indexOf("async function reorderWorkers"))
  assert.ok(rt.includes("S.ids = beforeIds"), "task reorder failure must restore previous order")
  assert.ok(rt.includes('toast(code + (detail ? " · " + detail : ""), "error")'), "task reorder failure must toast error")
  const rw = src.slice(src.indexOf("async function reorderWorkers"), src.indexOf("/* ---------------- task graph"))
  assert.ok(rw.includes('if (code === "rev-conflict" || code === "record-not-found") await loadBoard(false)'))
  // syncCurrentSession 清 drag 状态
  const sync = src.slice(src.indexOf("function syncCurrentSession"), src.indexOf("host.onReady("))
  for (const marker of ["S.dragTaskId = null", "S.dragId = null", "S.dragGroupKey = null"]) {
    assert.ok(sync.includes(marker), "session switch must clear " + marker)
  }
  for (const marker of ["reorderTasks", "reorderWorkers", '"/task-order"', '"/task-workers-order"', 'handle.className = "handle"', "dragGroupKey"]) {
    assert.ok(main.includes(marker), "main.js should contain drag reorder marker " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel renders task graph tab with read-only /task-graph data and prototype structure", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  for (const marker of [
    "detailTab",
    "tabDetail",
    "tabGraph",
    "/task-graph",
    "loadTaskGraph",
    "renderTaskGraph",
    "graphOnlyRunning",
    "graphShowHistory",
    "graphClosed",
    "graphNodeStatus",
    "graphStatusFromState",
    "graphUnknown",
    "graphOpenSession",
    "graph-group-active",
    "hiddenCounts",
    "visibleRows",
    "filterGraphTree",
    "flattenGraphTree",
    "graphStatusCounts",
    "agentBadge",
    "ondblclick",
    "graph-lead",
    "graph-groups",
    "graph-row",
    "graph-badge",
    "graph-status",
    "graph-empty",
    "graph-degraded"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain graph marker " + marker)
  }
  for (const text of ["详情", "执行图", "仅执行中", "显示历史会话", "负责人会话", "编排", "执行中", "等待回答", "空闲", "已完成", "失败", "暂无归属会话/子代理", "加载中", "加载失败", "重试", "双击打开会话"]) {
    assert.ok(src.includes(text), "src.js should contain graph wording " + text)
  }
  for (const marker of ["/task-graph", "renderTaskGraph", "loadTaskGraph", "graphOnlyRunning", "graphShowHistory"]) {
    assert.ok(main.includes(marker), "main.js should contain graph marker " + marker)
  }
  assert.ok(main.includes("\\u6267\\u884C\\u56FE"), "main.js should contain escaped 执行图")
  for (const marker of [
    ".detail-tabs",
    ".detail-tab",
    ".graph-bar",
    ".graph-check",
    ".graph-count",
    ".graph-lead",
    ".graph-dot[data-state=\"run\"]",
    ".graph-groups",
    ".graph-group-head",
    ".graph-row",
    ".graph-row.hist",
    ".graph-badge",
    ".graph-status",
    ".graph-status[data-state=\"unknown\"]",
    ".graph-group-active",
    ".graph-empty",
    ".graph-error",
    ".graph-degraded"
  ]) {
    assert.ok(html.includes(marker), "index.html should contain graph style " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(ROLE_UI_RE.test(html), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
  // 30 秒兜底与刷新按钮延迟刷新必须强制重新请求 /task-graph（不能因已有数据早退）
  assert.ok(src.includes("loadTaskGraph(cur, true)"), "fallback refresh must force graph reload")
  assert.ok(src.includes("loadTaskGraph(now, true)"), "delayed refresh must force graph reload")
  assert.equal(src.includes("loadTaskGraph(cur, false)"), false)
  assert.equal(src.includes("loadTaskGraph(now, false)"), false)
  assert.ok(src.includes("S.graphSeq"), "concurrent graph loads must be guarded by sequence")
  // 执行图状态以 stateOf 为主；worker 分组默认全显示（历史规则只作用子代理行）；计数只算可见未折叠行
  assert.ok(src.includes("stateOf({ sessionId: node.sessionId })"), "graph status must reuse stateOf")
  assert.equal(src.includes("workerHistory"), false, "worker groups must not be hidden by 24h history rule")
  assert.ok(src.includes("hiddenCounts"), "collapsed groups must surface hidden active counts")
  // 看板管家（operator）：/board runtime.operators 仍供面板头部固定入口使用；写按钮不再按权限禁用
  assert.ok(src.includes("runtime.operators"), "loadBoard should read runtime.operators")
  assert.ok(src.includes("S.operators instanceof Set"), "operatorSessionId should check S.operators")
  assert.equal(src.includes("canManageTask"), false, "panel must not gate writes on lead/operator")
  assert.equal(src.includes("leadOnly"), false, "panel must not carry lead-only hint copy")
  assert.ok(main.includes("runtime.operators"), "main.js should parse runtime.operators")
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

test("panel member row menu is a modal form: rename/project/folder save, set lead via POST /task-lead, remove via POST /task-worker-remove", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  for (const marker of [
    '"/task-worker-update"',
    '"/task-lead"',
    '"/task-worker-remove"',
    "function toggleWorkerMenu",
    "function workerModal",
    "function closeWorkerModal",
    "async function submitWorkerUpdate",
    "async function submitWorkerSetLead",
    "async function submitWorkerRemove",
    "async function postWorkerAction",
    "function resetWorkerMenu",
    "S.workerMenuFor",
    "S.workerMenuTaskId",
    "S.workerBusy",
    "S.workerRemoveConfirm",
    "workerMenu:",
    "workerModalTitle:",
    "workerRename:",
    "workerProjectLabel:",
    "workerDirLabel:",
    "workerSetLead:",
    "workerLeadSaved:",
    "workerEdit:",
    "workerRemove:",
    "workerRemoveConfirm:",
    "workerRemoved:",
    "workerSaved:",
    'expectRev: task.rev',
    "leadSessionId: member.sessionId",
    "workerId: member.sessionId",
    "if (!isLeadMember) {",
    'button("\\u22ef", "tiny"',
    'more.setAttribute("aria-label", t("workerMenu"))',
    'backdrop.className = "modal-backdrop"',
    'modal.className = "modal worker-modal"',
    "submitWorkerUpdate(task, member, { label: S.workerLabel, project: S.workerProject, directory: S.workerDirectory })",
    "document.addEventListener(\"keydown\"",
    "event.key !== \"Escape\" || !S.workerMenuFor || S.workerBusy"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain member modal marker " + marker)
  }
  // 旧内联两套保存/取消菜单必须消失
  assert.equal(src.includes("function workerMenu("), false, "old inline workerMenu must be replaced by workerModal")
  assert.equal(src.includes("renameSave"), false, "old inline rename save button must be gone")
  assert.equal(src.includes("editSave"), false, "old inline edit save button must be gone")
  for (const text of ["编辑成员", "显示名", "项目", "目录", "设为负责人", "已设为负责人", "移出任务", "确认移出", "已移出任务（会话保留）", "成员已更新"]) {
    assert.ok(src.includes(text), "src.js should contain member modal wording " + text)
  }
  // 负责人行不给菜单（负责人是任务锚点，只能随任务状态/记录变）；其余成员不再受权限限制
  const leadGuard = src.indexOf("if (!isLeadMember) {")
  assert.ok(leadGuard > 0, "member menu must be guarded by non-lead only")
  assert.ok(src.includes("const isLeadMember = Boolean(member.isLead) || task.coordinator === member.sessionId"))
  assert.equal(src.includes("canManageTask"), false, "member writes must not be gated by lead/operator")
  // 请求体只带白名单 patch 字段；客户端预校验上限与 record schema 一致；失败先刷新再提示；成功刷新 /board
  const updateSrc = src.slice(src.indexOf("async function submitWorkerUpdate"), src.indexOf("async function submitWorkerRemove"))
  assert.ok(updateSrc.includes('body.label = label'), "rename patch sends label")
  assert.ok(updateSrc.includes('body.project = project'), "edit patch sends project")
  assert.ok(updateSrc.includes('body.directory = directory'), "edit patch sends directory")
  for (const marker of ["label.length > 120", "project.length > 80", "directory.length > 500", "/^([A-Za-z]:[\\\\/]|\\/)/"]) {
    assert.ok(updateSrc.includes(marker), "client-side limits must match schema: " + marker)
  }
  assert.ok(updateSrc.includes('S.workerError = t("workerLabelInvalid")'), "label limit must surface in the existing error slot")
  assert.ok(updateSrc.includes('S.workerError = t("workerProjectInvalid")'))
  assert.ok(updateSrc.includes('S.workerError = t("workerDirInvalid")'))
  assert.ok(updateSrc.includes('S.workerError = t("workerDirAbsolute")'))
  assert.ok(src.includes("workerLabelInvalid: \"显示名需 1..120 字\""), "label wording must state 120")
  assert.ok(src.includes("workerProjectInvalid: \"项目最多 80 字\""), "project wording must state 80")
  assert.ok(src.includes("workerDirInvalid: \"目录最多 500 字\""), "directory wording must state 500")
  assert.equal(src.includes("workerFieldsInvalid"), false, "old combined 200-char message must be gone")
  assert.ok(updateSrc.includes("patch: body"), "update must send the whitelisted patch object")
  assert.ok(/if \(result\.code === "rev-conflict" \|\| result\.code === "record-not-found" \|\| result\.code === "worker-not-found"\)/.test(updateSrc))
  assert.ok(updateSrc.includes("await loadBoard(false)"))
  const removeSrc = src.slice(src.indexOf("async function submitWorkerRemove"), src.indexOf("async function submitWorkerSetLead"))
  assert.ok(removeSrc.includes("S.workerRemoveConfirm = true"), "remove must require a second confirming click")
  assert.ok(/if \(result\.code === "rev-conflict" \|\| result\.code === "record-not-found" \|\| result\.code === "worker-not-found"\)/.test(removeSrc))
  const setLeadSrc = src.slice(src.indexOf("async function submitWorkerSetLead"), src.indexOf("/** 三个成员写入口共用"))
  assert.ok(setLeadSrc.includes('postWorkerAction("/task-lead"'), "set lead must POST /task-lead")
  assert.ok(setLeadSrc.includes("leadSessionId: member.sessionId"), "set lead must send the target member session")
  assert.ok(setLeadSrc.includes('toast(t("workerLeadSaved"), "success")'))
  assert.ok(setLeadSrc.includes("await loadBoard(false)"))
  assert.ok(/if \(result\.code === "rev-conflict" \|\| result\.code === "record-not-found" \|\| result\.code === "worker-not-found"\)/.test(setLeadSrc))
  // 切会话清掉菜单状态（不动 workerBusy 进行中状态）
  const sync = src.slice(src.indexOf("function syncCurrentSession"), src.indexOf("host.onReady("))
  for (const marker of ['S.workerMenuFor = ""', 'S.workerMenuTaskId = ""', "S.workerRemoveConfirm = false"]) {
    assert.ok(sync.includes(marker), "session switch must clear " + marker)
  }
  assert.equal(sync.includes("S.workerBusy"), false, "session switch must not touch in-flight worker request state")
  // 切任务时收起只属于别的任务的成员菜单
  assert.ok(src.includes("if (S.workerMenuFor && S.workerMenuTaskId !== task.id) resetWorkerMenu()"))
  for (const marker of ["/task-worker-update", "/task-lead", "/task-worker-remove", "toggleWorkerMenu", "workerModal", "submitWorkerUpdate", "submitWorkerSetLead", "submitWorkerRemove"]) {
    assert.ok(main.includes(marker), "main.js should contain member modal marker " + marker)
  }
  for (const marker of [".member", ".modal-backdrop", ".modal", ".modal-field", ".modal-actions", ".modal-danger"]) {
    assert.ok(html.includes(marker), "index.html should contain member modal style " + marker)
  }
  assert.equal(html.includes(".worker-menu"), false, "old inline worker menu style must be gone")
  assert.equal(html.includes(".worker-row"), false, "old inline worker row style must be gone")
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(ROLE_UI_RE.test(main), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel collapses goal/acceptance/constraints into default-closed sections keyed per task", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  const fn = src.slice(src.indexOf("function infoBlock("), src.indexOf("function operatorSessionId("))
  assert.ok(fn.includes("key"), "infoBlock must accept a stable key")
  assert.ok(fn.includes('task.id + "\\u0000" + key'), "open state key must include task.id")
  assert.ok(fn.includes("S.infoOpen.has(openKey)"), "default state must be read from S.infoOpen (closed when absent)")
  assert.ok(fn.includes('box.className = "ledger collapsible"'), "sections must use the collapsible ledger class")
  assert.ok(fn.includes('head.className = "ledger-head"'), "title row must be the toggle")
  assert.ok(fn.includes('caret.textContent = open ? "\\u25be" : "\\u25b8"'), "caret must reflect collapsed/expanded")
  assert.ok(fn.includes("summaryText.slice(0, 40)"), "summary must truncate the first line")
  // 默认收起：正文只在 open 时渲染
  assert.ok(fn.indexOf("if (open) {") > 0, "body must render only when expanded")
  assert.ok(fn.includes("S.infoOpen.add(openKey)") && fn.includes("S.infoOpen.delete(openKey)"), "click toggles the open state")
  for (const marker of ["infoOpen: new Set()", 'infoBlock(t("goal"), task.goal, "goal", task)', 'infoBlock(t("acceptance"), task.acceptance, "acceptance", task)', 'infoBlock(t("constraints"), task.constraints.map((c) => "\\u00b7 " + c).join("\\n"), "constraints", task)']) {
    assert.ok(src.includes(marker), "src.js should contain collapsible info marker " + marker)
  }
  // statusLine 仍常显：不在折叠块里
  const detailSrc = src.slice(src.lastIndexOf("if (task.statusLine) {"), src.indexOf("if (task.goal)"))
  assert.ok(detailSrc.includes("line.className = \"statusline\""), "statusLine must keep rendering outside the collapsible blocks")
  assert.equal(detailSrc.includes("infoBlock"), false, "statusLine must not become a collapsible section")
  // 切会话不清展开状态；/board 后清掉已不存在任务的键
  const sync = src.slice(src.indexOf("function syncCurrentSession"), src.indexOf("host.onReady("))
  assert.equal(sync.includes("S.infoOpen"), false, "session switch must not clear infoOpen")
  const loadSrc = src.slice(src.indexOf("async function loadBoard"), src.indexOf("/* ---------------- sessions"))
  assert.ok(loadSrc.includes("if (!S.tasks.has(taskId)) S.infoOpen.delete(key)"), "loadBoard must drop keys of vanished tasks")
  for (const marker of ["infoBlock", "infoOpen", "ledger-head", "ledger-caret", "ledger-summary"]) {
    assert.ok(main.includes(marker), "main.js should contain collapsible info marker " + marker)
  }
  for (const marker of [".ledger.collapsible", ".ledger-head", ".ledger-caret", ".ledger-summary"]) {
    assert.ok(html.includes(marker), "index.html should contain collapsible info style " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(main), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
})

test("panel groups members by project then worktree/branch with collapsible project rows (2026-12-24)", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  const html = read("panel/index.html")
  const logic = read("panel/logic.mjs")
  for (const name of ["normalizeDir", "projectTitle", "resolveProject", "groupKeyFor"]) {
    assert.ok(logic.includes("export function " + name), "logic.mjs should export " + name)
  }
  for (const marker of [
    "import {",
    "resolveProject",
    "groupKeyFor",
    "projects: [], collapsedProjects: new Set()",
    "S.projects = projects",
    "b.path.length - a.path.length",
    "function groupMembers(members)",
    "resolveProject(dir, S.projects)",
    "groupKeyFor(dir, project.key)",
    "function projectHeader(bucket)",
    'row.className = "project-group"',
    "S.collapsedProjects.has(bucket.key)",
    "S.collapsedProjects.add(bucket.key)",
    "S.collapsedProjects.delete(bucket.key)",
    "project-caret",
    "project-name",
    "project-count",
    "box.appendChild(projectHeader(bucket))",
    "if (S.collapsedProjects.has(bucket.key)) continue",
    "groupHeader(task, entry, entry.hasCoord)"
  ]) {
    assert.ok(src.includes(marker), "src.js should contain project grouping marker " + marker)
  }
  // 组键用归一化完整目录路径（不再用目录最后一段作 key），显示名与 key 分离
  const gm = src.slice(src.indexOf("function groupMembers(members)"), src.indexOf("function projectHeader("))
  assert.equal(gm.includes("dir.split("), false, "group key must not be the last path segment")
  assert.ok(gm.includes('label: label || t("noFolder")'), "group object must carry key + label")
  const gh = src.slice(src.indexOf("function groupHeader(task, group, hasCoord)"), src.indexOf("function infoBlock("))
  assert.ok(gh.includes("const key = group.key"), "group header key must come from the group object")
  assert.ok(gh.includes("name.textContent = group.label"), "group header must render the display label")
  // 宿主短名 live 不得盖掉记录里的绝对目录（与 groupDirectory 同规则）
  assert.ok(src.includes("pickMemberDir(live && live.directory, member.directory)"), "groupMembers must prefer absolute dirs via pickMemberDir")
  // 项目折叠状态按当前成员项目键清理（同 infoOpen）
  const lb = src.slice(src.indexOf("async function loadBoard"), src.indexOf("/* ---------------- sessions"))
  assert.ok(lb.includes("liveProjectKeys"), "loadBoard must compute live project keys")
  assert.ok(lb.includes("S.collapsedProjects.delete(key)"), "loadBoard must drop collapsed keys of vanished projects")
  // 项目清单来自 listProjects（失败回落空表），项目标题行可折叠、右侧会话数
  const refresh = src.slice(src.indexOf("async function refreshHost"), src.indexOf("function scheduleDebouncedReload"))
  assert.ok(refresh.includes("host.listProjects()"))
  assert.ok(refresh.includes("project.name"))
  assert.ok(refresh.includes('id: String(project.id), path: String(project.directory)'))
  // 既有守卫/交互保留
  for (const marker of ["newSessionKey", "groupDirectory", "memberRow(task, member, entry.key)", "dragGroupKey", "S.expanded.has(entry.key)", "S.dragGroupKey !== groupKey"]) {
    assert.ok(src.includes(marker), "kept marker " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
  assert.equal(NEW_SESSION_FORBIDDEN_RE.test(src), false)
  for (const marker of ["project-group", "projectHeader", "resolveProject", "groupKeyFor", "collapsedProjects"]) {
    assert.ok(main.includes(marker), "main.js should contain project grouping marker " + marker)
  }
  for (const marker of [".project-group", ".project-caret", ".project-name", ".project-count"]) {
    assert.ok(html.includes(marker), "index.html should contain project grouping style " + marker)
  }
})

test("panel no longer gates writes on task lead or board operator (2026-12-24)", () => {
  const src = read("panel/src.js")
  const main = read("panel/main.js")
  for (const marker of ["canManageTask", "canReorderBoard", "isLeadOf", "isOperator()", "leadOnly", "leadOnlyLinks", "leadOnlyStatus", "workerLeadOnly", "lead-" + "mismatch"]) {
    assert.equal(src.includes(marker), false, "src.js must not contain " + marker)
  }
  for (const marker of ["canManageTask", "canReorderBoard", "leadOnly", "leadOnlyStatus", "workerLeadOnly", "lead-" + "mismatch"]) {
    assert.equal(main.includes(marker), false, "main.js must not contain " + marker)
  }
  // 保留项：唯一绝对目录、负责人行不给「⋯」/拖动、防连点、手动排序、看板管家头部入口、审计 session
  for (const marker of ["groupDirectory", "S.statusBusy", "S.workerBusy", "S.linksBusy", 'S.sort === "manual"', "operatorSessionId", "updateOperatorEntry", "session: S.me", "expectRev: task.rev"]) {
    assert.ok(src.includes(marker), "kept marker " + marker)
  }
  assert.equal(ROLE_UI_RE.test(src), false)
  assert.equal(LEGACY_DOC_RE.test(src), false)
})

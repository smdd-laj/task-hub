# dsh-taskhub 实现细节（v0.6.1）

面向维护者：怎么做的、为什么这么做、改哪里。使用说明见 [../README.md](../README.md)。

## 1. 背景与目标

opencode 版把「人设」放在 `~/.config/opencode/agent/*.md`，把「看板」做成 OpenChamber extension（`~/.task-hub` 薄记录 + 本地服务 + 九个受控写入口 + 面板）。DSH 版要的是**理念一致**：薄记录、人设即预设、受控写入口、看板可看可操作；不是把 opencode 扩展原样搬过来。因此全部改用 DSH 原生机制实现：

- 人设 → `@deepseek-ai/dsh-agent-preset` 配置行（`cordis.patch.yml`）
- 后端 → 插件 `webServer` 前缀路由（`index.js`）
- 前端 → 浏览器 ESM 风格客户端模块（`client.js`）+ 宿主 `slots` / 已装 `better-sidebar` 的 `ctx.betterSidebar`
- 持久化 → 复用 `scripts/board-store.mjs`（与 opencode 版同一套校验/原子写/备份逻辑），数据目录与配置在 DSH 侧独立

v0.4.0 起 **DSH 与 opencode 数据彻底隔离**：

| 项 | opencode | DSH |
| --- | --- | --- |
| 看板数据 | `~/.task-hub/board/` | `~/.dsh/taskhub-kanban/board/`（插件配置 `dataDir` 可改） |
| 操作员/写日志 | `~/.task-hub/operators.json`、`dsh-writes.log` | `<dataDir>/operators.json`、`<dataDir>/dsh-writes.log` |
| 插件/看板配置 | 无 | `~/.dsh/taskhub-kanban.json`（Host 读写；首次装载自动生成默认文件） |
| 会话 id | `ses_*` | `session-<uuid>`（`board-store` 两者都收，DSH 侧只应出现 DSH 会话） |
| 任务接力 | 不互通 | 不互通；DSH 看板不读 `~/.task-hub`，反之亦然 |

## 2. 目录与文件

```
integrations/dsh/
  package.json          name=dsh-taskhub, version=0.6.1, type=module
                        exports: "." "./client" "./cordis.patch.yml" "./locale/*.json" "./icon"
                        dsh.bundle.patch -> cordis.patch.yml
                        dsh.client { platform: "web", immediately: true, inject: [client-ui-slots, client-ui-conversation] }
  cordis.patch.yml      insert 两行：taskhub-kanban（dsh-taskhub 自身）；taskhub-butler-preset（agent preset）
  index.js              Host 插件（1040 行）：webServer 路由 + 配置读写 + 九个写入口
  client.js             Client 插件（2896 行）：右侧栏标签页 + 底部入口 + 设置页 + 看板 UI + 会话跳转 + 成员/链接/节点式执行图
  locale/zh.json, en.json
  icon/*.svg
  docs/DETAIL.md        本文件
  README.md             使用说明与证据
```

测试 `test/dsh-plugin.test.mjs`（873 行，20 条）在仓库根 `test/` 下，不在本目录内。

### 2.1 `package.json`（关键字段）

```json
{
  "name": "dsh-taskhub",
  "version": "0.6.1",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon/icon.svg"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-conversation"]
    }
  }
}
```

`exports["./client"]` + `dsh.client` 让宿主 `dsh-client-modules` 扫描并下发给浏览器；浏览器端由 `window.__ModuleLoader__.load({ id, factory(require) })` 取 `react`，不依赖构建。

### 2.2 `cordis.patch.yml`

两行 `insert`：

1. `id: taskhub-kanban, name: dsh-taskhub` —— Host 插件入口，无需 config。
2. `id: taskhub-butler-preset, name: '@deepseek-ai/dsh-agent-preset'`，config：
   - `id: taskhub-butler`，`name: 看板管家`，`description`，`order: 90`
   - `plugins` 第一项 `name: '@deepseek-ai/dsh-persona'`，`config.prefix: |-` 即人设正文（自包含的 DSH 版，看板命令带 `TASKHUB_HOME`，任务只指向 DSH `session-<uuid>`，新增任务用 `taskhub record-set --create --task task-xxx --session session-<uuid> ...`，不调用 `task-create` / `session-create` / `worker-add`）
   - 其余 plugins：`time-context`、`tool-registry-native`、`tool-ask-user`、`tool-fs`（只读）、`tool-bash`（win32 disabled）、`tool-pwsh`（非 win32 disabled）、compaction 组
   - 不挂 `agent-instructions`、不挂 `subagent` / `web` 工具

人设正文是 YAML 块标量，改它时保持 2 空格缩进，改完跑 `node --test test/dsh-plugin.test.mjs`（会校验 `taskhub-butler-preset` 与 persona 内容，如不创建 opencode 会话、带 `TASKHUB_HOME`）。

## 3. Host 侧 `index.js`

### 3.1 结构

- 导入：`node:fs/promises`（`readFile`/`readdir`/`appendFile`/`mkdir`/`writeFile`/`rename`/`stat`/`unlink`）、`node:os` `homedir`、`node:path` `join/dirname/isAbsolute`、`../../scripts/board-store.mjs`（`readRecord`、`listRecords`、`writeRecordAtomic`、`validateRecord`、`writeBoardOrder`、`RECORD_ID_RE`、`RECORD_STATUSES`、`BOARD_ORDER_MAX`）。
- 常量：`ROUTE_SEGMENT = '/taskhub-kanban'`、`BOARD_PATH = '/board'`、`TASK_STATUS_PATH = '/task-status'`、`TASK_ORDER_PATH = '/task-order'`、`TASK_LEAD_PATH = '/task-lead'`、`TASK_WORKER_UPDATE_PATH = '/task-worker-update'`、`TASK_WORKER_REMOVE_PATH = '/task-worker-remove'`、`TASK_WORKERS_ORDER_PATH = '/task-workers-order'`、`TASK_LINKS_PATH = '/task-links'`、`TASK_WORKER_PATH = '/task-worker'`、`CONFIG_PATH = '/config'`、`CONFIG_FILE_NAME = 'taskhub-kanban.json'`、`BODY_MAX = 16 * 1024`、`LINKS_BODY_MAX = 64 * 1024`、`WORKER_PATCH_KEYS = ['label','project','directory']`、`WORKER_ABS_PATH_RE = /^([A-Za-z]:[\\/]|\/)/`、`DSH_SESSION_ID_RE = /^session-[A-Za-z0-9-]+$/`、`CONFIG_FIELDS = ['dataDir','showDone','showDropped','collapseFinished','showMeta','layout','pollMs']`。
- 看板存储按需加载：`loadBoardStore()` 动态 `import('../../scripts/board-store.mjs')` 并记住 mtime，文件变化时重载；`commitCandidate` 统一走「校验 → 原子写 → 审计日志」。
- `export const inject = ['webServer']`（缺它安装时报 `cannot get property "webServer" without inject`）。
- `export function apply(ctx) { ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_SEGMENT, handler: handleRequest })) }`。

### 3.2 配置（DSH 专属，`~/.dsh/taskhub-kanban.json`）

- `dshHome()` = `process.env.TASKHUB_DSH_HOME || join(homedir(), '.dsh')`（测试用环境变量隔离）。
- `configFile()` = `join(dshHome(), CONFIG_FILE_NAME)`；`defaultDataDir()` = `join(dshHome(), 'taskhub-kanban')`。
- `DEFAULT_CONFIG`：`{ dataDir: defaultDataDir(), showDone: true, showDropped: true, collapseFinished: true, showMeta: true, layout: 'auto', pollMs: 15000 }`。
- `validateConfigField(field, value)`（返回 `{ ok: true, value }` 或 `{ ok: false, code, detail }`）：
  - `dataDir`：字符串、trim 后非空、长度 ≤ 500、不含 NUL、以 `~` 开头或 `isAbsolute`；`~` 展开为 `homedir()`（仅 `~` 或 `~/...` / `~\...`）；否则 `code: 'config-value'`。
  - `showDone/showDropped/collapseFinished/showMeta`：布尔。
  - `layout`：`auto | lanes | columns`。
  - `pollMs`：整数（非字符串、非布尔、`Number.isInteger`），`5000 ≤ n ≤ 120000`。
  - 其它字段：`unknown-field`。
- `readStoredConfig()`：文件不存在 → 默认值；JSON 解析失败 / 非对象 → 默认值 + `errors` 记录；逐字段校验，非法字段回退默认并记 `errors`；返回 `{ config, errors, exists }`。**每次请求现读**，改配置文件后刷新即生效。
- `ensureConfigFile()`：文件不存在时 `mkdir(dshHome(), { recursive: true })` 后 `writeFile(file, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', { flag: 'wx' })`（并发安全，已存在则忽略 EEXIST）。
- `handleConfigGet`：`{ ok: true, config, defaults, file, dataDir: config.dataDir, errors }`。
- `handleConfigPost`：body 必须是对象且至少一个字段；逐字段 `validateConfigField`，任一非法 → `400 { ok:false, code:'config-value'|'unknown-field', field, detail }`；与 `readStoredConfig().config` 合并后 `mkdir(dshHome())` → 写 `file + '.tmp'` → `rename` 原子替换；`audit(next.dataDir, 'config ok fields=...')`；返回 `{ ok: true, config, file, dataDir }`。

### 3.3 看板读取与写入口

- `handleBoard`：`config = (await readStoredConfig()).config`；`dataDir = config.dataDir`；`boardDir = join(dataDir, 'board')`、`tasksDir = boardDir/tasks`、`orderFile = boardDir/order.json`、`operatorsFile = dataDir/operators.json`；`collectBoard(tasksDir, orderFile)` → `{ tasks, order, errors }`；`operators` 读 `operators.json`（缺失为空）。返回 `{ ok: true, dataDir, boardDir, tasks, order, operators, errors, config }`。目录不存在时返回空看板（`tasks: []`），不报错。
- `handleTaskStatus`：body `{ taskId, status, expectRev }`；`taskId` 必须匹配 `RECORD_ID_RE`；`status` ∈ `RECORD_STATUSES`；`expectRev` 必须是整数（必须显式给出，用于乐观锁）。`readRecord(tasksDir, taskId)` → 不存在 404；`rev !== expectRev` → 409 `rev-conflict` 附 `currentRev`；合并 `{ ...current, status, rev: current.rev + 1 }` → `validateRecord(next)` → `writeRecordAtomic(tasksDir, taskId, next, { expectRev })`（校验、备份 `board/backup/<id>.bak`、tmp+rename、回读断言）→ `audit(dataDir, 'task-status ok ' + taskId + ' ' + status + ' rev=' + next.rev)` → 返回 `{ ok: true, task: next }`。
- `handleTaskOrder`：body `{ ids }`；`ids` 必须是数组、每项匹配 `RECORD_ID_RE`、不能重复；`listRecords(tasksDir)` 取存在 id；规范化：请求里存在的 id 按请求序在前（去重），未列出的存在 id 按 id 升序追加到末尾；`writeBoardOrder(orderFile, normalized)`；`audit`；返回 `{ ok: true, ids: normalized }`。
- `handleTaskLead`（v0.5.0）：body `{ taskId, leadSessionId, expectRev }`；`leadSessionId` 必须匹配 `store.SESSION_ID_RE`（否则 400 `bad-session`）、不得等于当前负责人（409 `already-lead`）；若 workers 里存在该 session 则升为负责人并同时从 `workers` 移除（`promoted: true`）；否则只换 `leadSessionId`（`promoted: false`）。
- `handleTaskWorkerUpdate`（v0.5.0）：body `{ taskId, workerId, patch, expectRev }`；`patch` 必须是非空对象且只含 `label / project / directory`（未知字段 400 `invalid-patch`）；`label` 1..120 字符；`project` ≤ 80 字符（可空串）；`directory` ≤ 500 字符，空串表示清空，非空必须匹配 `WORKER_ABS_PATH_RE`（绝对路径，不检查存在性）；按 `workerId` 定位 workers 中成员，不存在 404 `worker-not-found`。
- `handleTaskWorkerRemove`（v0.5.0）：body `{ taskId, workerId, expectRev }`；`workerId === leadSessionId` → 400 `cannot-remove-lead`；不存在 → 404 `worker-not-found`；只从 `workers[]` 摘掉登记，不删除任何会话。
- `handleTaskWorkersOrder`（v0.5.0）：body `{ taskId, workerIds, expectRev }`；`workerIds` 必须恰好列全当前 workers 一次（缺、多、重复均 400 `invalid-workers`），只重排不增删。
- `handleTaskLinks`（v0.5.0）：body `{ taskId, links, expectRev }`；`links` 必须是数组，整体替换后交给 `validateRecord` 校验（≤ 20 条、每条 `{ label, url }` 非空、`url` 只接受 `http://` / `https://` 或站内 `/` 路径），非法 400 `invalid-links`。
- `handleTaskWorkerAdd`（v0.5.0，路由 `/task-worker`）：body `{ taskId, sessionId, label?, project?, directory?, expectRev }`；`sessionId` 必须匹配 `DSH_SESSION_ID_RE`（否则 400 `bad-session`，只登记已有 DSH 会话，不新建会话），与负责人相同 → 400 `bad-arg`，已在 workers → 409 `duplicate-worker`；`label` 可选，省略时成员无 label（客户端回退显示快照标题或会话 id）；`project/directory` 规则同上；追加到 `workers[]` 末尾（`role: 'helper'`）。
- 以上所有写路由都要求显式 `expectRev` 整数并走同一套 `rev` 乐观锁（冲突 409 `rev-conflict` + `currentRev`）、`validateRecord`、`writeRecordAtomic`（备份 + tmp/rename + 回读断言）与 `audit`；请求体解析用 `readJsonObject(req, res, limit)`（默认 16 KB，links 64 KB）。
- 其它：`readJsonBody(req, limit)` 超限 413 `body-too-large`；`readJsonObject` 要求 `content-type` 含 `application/json`，否则 415，JSON 非法或非对象 400 `invalid-json`；`handleRequest` 按 pathname 分派，路径不匹配 404 `not-found`，方法不匹配 405 `method-not-allowed` + `allow` 头；所有响应 `content-type: application/json; charset=utf-8`、`cache-control: no-store`。
- `audit(dataDir, line)`：`appendFile(join(dataDir, 'dsh-writes.log'), line + '\n')`，失败不影响主流程（`catch {}`）。
- 请求体限 16 KB 足够（只接收短 JSON）。

### 3.4 安装期坑

- `install_bundle target="D:\\work\\_tools\\task-hub\\integrations\\dsh"` 会把本目录 symlink 到 profile 的 `node_modules/dsh-taskhub`，并在 `dsh.profile.bundles` 追加 `dsh-taskhub`。
- 若 host 入口报 `cannot get property "webServer" without inject`：`index.js` 必须导出 `export const inject = ['webServer']`。
- 重载 host：`plugin_manager set_plugin target="include:taskhub-kanban" enabled=true`（服务端会按新代码重建 fiber，返回 `fiberPhase: "active"`）；若已 enabled 则先 `false` 再 `true`。

## 4. Client 侧 `client.js`

### 4.1 模块外壳

```js
window.__ModuleLoader__.load({
  id: 'dsh-taskhub',
  factory(require) {
    const React = require('react');
    ...
    return { inject: ['slots', 'betterSidebar'], apply(ctx) { ... } };
  },
});
```

- `inject` 为 `['slots', 'betterSidebar']`；`uiWorkspace`（会话跳转）与 `sessions`（执行图/成员候选的会话快照）在 `apply(ctx)` 里经 `resolveClientService(ctx, name)` 可选解析到 `runtime`，不可用时分别给横幅提示或空态提示，不阻塞插件装载。
- `ctx.slots.register({ name, id, order, label, ... }, Component)` 与 `ctx.slots.inject('settings.section', () => ...)` 用于设置槽位；`settings.section` 的 props 里包含 `close`（关闭设置弹窗）。
- `ctx.betterSidebar.registerTab(descriptor)` 注册右侧栏标签；`ctx.betterSidebar.openTab({ type, target: 'right', reveal: true })` 打开/聚焦。`registerTab` 返回 disposer，可包在 `ctx.effect(() => registerTab(...))` 里。

### 4.2 注册的 UI

| 槽位/服务 | id | order | 组件 |
| --- | --- | --- | --- |
| `betterSidebar.registerTab` | `taskhub-kanban` | 30 | `KanbanTab`：单例（`single: true`）、标题「看板」、描述、图标；内容就是看板视图（不再有全屏浮层） |
| `sidebar.footer.action` | `dsh-taskhub-footer` | 40 | `FooterLauncher`：底部「看板」按钮 + 活跃任务数角标；点击 `openTab` |
| `settings.section` | `taskhub-kanban` | 110 | `TaskHubSettings`：专属配置页（label「看板」） |
| `settings.section.icon` | `taskhub-kanban` | 110 | 设置导航图标（`IconBoard`） |

不再注册 `conversation.session.header.utilities`（右上角按钮已移除）与 `shell.overlay`（全屏浮层已移除）；v0.2.0 的 header 入口/overlay 代码已删除。

### 4.3 状态与数据流

- 模块级 store：`{ data: null, error: null, loading: false, config: null, configError: null }`；`emit()` 通知订阅者；`useStore()` 是 `useSyncExternalStore` 或 `useState+useEffect` 订阅。
- `loadBoard()`：`fetch(boardUrl(), { cache: 'no-store', credentials: 'same-origin' })` → 200 时 `data = payload`（含 `config`）；失败记录 `error`（含 HTTP 状态码）。`loadConfig()` 单独拉 `/config`（设置页用）。
- `saveConfig(patch)`：`POST /config`，成功返回 `{ ok, config }`，随后 `loadBoard()` 让新 `dataDir`/偏好生效；失败抛出 `Error('HTTP <status> · <code> · <detail>')`。
- `changeStatus(task, nextStatus)`：`POST /task-status { taskId: task.id, status: nextStatus, expectRev: task.rev }`；成功后 `loadBoard()`；409 时提示冲突并刷新。
- `saveOrder(ids)`：`POST /task-order { ids }`。
- 轮询：`KanbanTab` 与 `TaskHubSettings` 挂载时按 `config.pollMs` 定时 `loadBoard()`（`setInterval`，卸载清掉），`pollMs` 来自看板返回的 `config`；`config` 变化时重启定时器；默认 15000，最小 5000。设置页保存后立即用新间隔。
- 路由 URL：`boardUrl()` = `new URL('taskhub-kanban/board', document.baseURI).href`（相对 `baseURI` 的 pathname，兼容子路径反代）。

### 4.4 看板视图

- 分组顺序 `STATUS_ORDER = ['active', 'blocked', 'done', 'dropped']`，组名 进行中 / 阻塞 / 已完成 / 已丢弃。
- `config.showDone === false` 隐藏「已完成」列；`config.showDropped === false` 隐藏「已丢弃」列。隐藏只影响展示，不影响数据。
- `config.collapseFinished !== false` 时「已完成 / 已丢弃」组默认折叠（点组标题展开/收起，组件内 `useState`）。
- `config.showMeta !== false` 时卡片显示负责人、成员数、链接数、相对更新时间；关掉只留标题与 statusLine。
- `config.layout`：`auto`（默认）用 CSS 容器查询 `@container` 阈值 640px 自适应；`lanes` 强制纵向泳道（`grid-template-columns: 1fr`）；`columns` 强制四列（`repeat(4, minmax(0, 1fr))`，窄容器横向滚动）。
- 卡片点击（v0.6.1）：**单击标题（`.dth-cardtitle.is-link`）= 直接 `openTaskSession(task.leadSessionId, { keepSelection: true })` 跳负责人会话；单击卡片其它区域 / 键盘 Enter/Space = 立即进详情（`openDetail`）；卡片双击仍跳负责人会话**。标题元素带 `role="link"`、`tabIndex=0`、`title` 提示与 Enter/空格键盘处理，点击/双击/键盘事件都 `stopPropagation`，不会冒泡到卡片进详情；无 `leadSessionId` 时标题退化为进详情。v0.5.0 的 240ms `detailTimer` 双击判定已移除（v0.6.1）。详情里另有「打开协调会话」按钮（负责人行）。
- 详情视图：返回按钮、四态状态胶囊（点击切换）、`statusLine`、`goal`、`acceptance`、`constraints`、`leadSessionId`（带「打开协调会话」按钮）、`workers`（label / role / sessionId / project / directory，每行带「打开会话」按钮与 `⋯` 编辑入口）、`links`（安全 href：仅 http/https 或站内 `/`，`target=_blank rel=noopener noreferrer`，点击不触发卡片跳转）。复制按钮用 `navigator.clipboard.writeText`（失败静默）。
- 详情页页签（v0.5.0 起，v0.6.0 改写执行图）：顶部「详情 / 执行图」两个页签；执行图页签是**节点式画布**，详见 4.7。
- 成员会话（v0.5.0）：`＋ 添加成员` 展开 `AddWorkerForm`（会话 id 输入 + 显示名/项目/目录可选输入 + 从 `sessions.list.getSnapshot()` 生成的候选列表，已登记成员与当前负责人被过滤；无快照时提示只能手填）→ `POST /task-worker`；成员行 `⋯` 打开 `WorkerModal` 编辑 `显示名 / 项目 / 目录` → `POST /task-worker-update`；`设为负责人` → `POST /task-lead`；`移出任务` 为两步确认（点一次变红「确认移出」，再点才发请求）→ `POST /task-worker-remove`；成员行可拖拽重排 → `POST /task-workers-order`。负责人不在成员列表里属正常。
- 链接编辑（v0.5.0）：`编辑链接` 进入行内编辑器（每行标签 + URL + 移除，`＋ 添加链接`，最多 20 条）→ `POST /task-links` 整体替换。
- 拖拽排序：仅 `active` / `blocked` 列的卡片 `draggable`；HTML5 DnD（`dragstart` 记 `dragId`，`dragover` 算插入位置 `dropHint`，`drop` 调 `saveOrder`）；`reorderColumn(status, draggedId, targetId, before)` 把该列新顺序合并回全局 `order`（只替换该列占用的槽位，其余不变）。
- 失败提示：顶部可关闭横幅（`actionError` / `error` / `configError`）；写操作期间 `mutating` 显示「保存中…」并禁用按钮。
- 样式：`CSS_TEXT` 大字符串；`ensureStyle()` 每次同步 `textContent` 到 `<head>` 的 `<style id="dsh-taskhub-style">`（兼容热重载后残留旧 CSS）；`TaskHubSettings` 内另渲染一份内联 `<style>{CSS_TEXT}</style>`，因为设置弹窗渲染上下文取不到 `<head>` 全局样式（v0.3.0 真机踩坑）。主题色用 `var(--dsw-alias-*, fallback)`。

### 4.5 专属设置页（`TaskHubSettings`）

- 拉 `/config` 得到 `{ config, defaults, file, errors }`；本地草稿 `draft`；保存调 `saveConfig(patch)`，成功显示「已保存，已生效」；「恢复默认」调 `saveConfig(defaults 中除 dataDir 外的偏好 + dataDir 默认)`（或按实现传入默认值）。
- 分组：**数据（DSH 独立）**（只读展示：看板数据目录 = 当前 `config.dataDir`，配置文件路径 = `file`，旁注「DSH 看板使用自己的数据目录与配置，与 opencode 的 ~/.task-hub 完全隔离」；dataDir 输入框可改并随保存提交）；**显示**（显示已完成列 / 显示已丢弃列 / 默认折叠已结束分组 / 卡片显示元信息 四个开关）；**布局**（自动 / 纵向泳道 / 四列看板 下拉）；**刷新**（间隔毫秒 number 输入，提示 5000–120000，前端 clamp 或校验，非法提交由 Host 400 并显示错误）。
- 错误展示：保存失败显示 `HTTP <status> · <code> · <detail>` 或 `errors` 首条。

### 4.6 会话跳转（v0.4.0 起，v0.6.1 调整）

- `resolveOpenSession()`：取 `ctx.uiWorkspace`（若宿主注入为函数/对象）里的 `openSession` 方法；`openSession(sessionId)` 是宿主 workspace 客户端服务公开的「打开会话」入口（主区域切换到该会话，即 `replaceMain`），不自己拼 URL。
- `openTaskSession(sessionId, options)`（v0.5.0，v0.6.1 按实际同步实现校正）：校验 sessionId 非空；同步调用 `runtime.uiWorkspace.openSession(target)`（宿主 `replaceMain`，不 await）；默认清空 `selectedId`（`keepSelection: true` 时保留详情，供标题单击 / 成员行 / 执行图使用）；`openSession` 抛错时 `patch({ actionError: '打开会话 ' + target + ' 失败：' + err.message })`（实测 unknown session 时宿主抛 `sessions.retain: unknown session <id>`）。若服务不存在 → 横幅「当前宿主未提供会话跳转能力（uiWorkspace.openSession）」。
- 跳转目标是任务记录里的 `leadSessionId`（协调会话）；`workers[].sessionId` 也可跳（成员会话）。DSH 侧这些 id 必须是 `session-<uuid>`；opencode 的 `ses_*` 在 DSH 数据目录里会被 `board-store` 的 `validateRecord` 接受但宿主找不到对应会话 → 横幅提示，不静默。
- 跳转后右侧栏标签按会话保存：目标会话的右侧栏显示它自己的标签，需要再打开「看板」；不自动在目标会话里新开看板标签。

### 4.7 节点式执行图（v0.6.0）

- 数据源：仍只读 `ctx.sessions.list.getSnapshot()`（`runtime.sessions`），不新增宿主 API、不写任务数据。`sessions` 快照缺失 / 无负责人时给明确空态提示（`GRAPH_EMPTY_TEXT`：no-service / no-list / no-snapshot / no-lead）。
- 常量：`GRAPH_NODE_W = 300`、`GRAPH_GAP_X = 40`、`GRAPH_GAP_Y = 64`、`GRAPH_PAD = 48`、`GRAPH_EDGE_STUB = 14`、`GRAPH_ZOOM_MIN = 0.4`、`GRAPH_ZOOM_MAX = 1.6`、`GRAPH_DAY = 24h`；角色徽标 `GRAPH_KIND_LABEL = { lead: '主代理', member: '成员', sub: '子代理' }`；占位文本 `GRAPH_PLACEHOLDER_TEXT`（`members`：暂无成员会话（task.workers 为空）；`subagents`：暂无子代理）。
- 纯函数（定义在 `ExecGraph` 之前）：`graphClampZoom(value)`（0.4–1.6 取两位小数）、`graphModelText(summary)`（依次取 `modelSelection / model / modelRoute / projectionValues.modelSelection`，对象拼 `provider/model (reasoningEffort)`，取不到返回空串）、`graphPreviewText(summary)`（依次取 `preview / lastMessagePreview / lastMessage / lastPromptPreview / activityPreview`）、`graphActivityText(summary)`（`activityLabel / toolActivity`）、`buildGraphTree(task, snap, ids)`（负责人为根；`workers` 为成员子节点；子代理按 `parentId` 递归挂载，`visited` 防环、深度上限 4，成员/负责人不会重复成为子代理；无成员补 `__members__` 占位、无子代理补 `__subagents__` 占位）、`graphNodePasses(node, snap, onlyRunning, showHistory)`（成员只按运行状态过滤；子代理另按 24h 历史过滤；占位恒显示）、`graphSubtreePasses`、`graphPrune(node, snap, onlyRunning, showHistory, collapsed)`（负责人始终保留；自身不通过但子孙通过的祖先保留并标 `dimmed`；折叠节点不展开子节点）、`graphLayout(tree, heights)`（tidy tree：先自底向上量子树宽度，再自顶向下放置，父节点在子树槽位里居中，按行取最大高度；返回 `{ boxes, width, height }`）、`graphLayoutSame(a, b)`（布局签名比较，避免每帧 setState 死循环）、`graphEdgePath(from, to, style)`（父底中 → 子顶中；`curve` 平滑：两端 stub + 三次贝塞尔；`ortho` 折线：圆角直角；同一列退化为竖直线）。
- 组件状态（仅视图状态，不落盘）：`onlyRunning`、`showHistory`、`selected`（节点 id）、`collapsed`（`Set`）、`zoom`、`edgeStyle`（`curve` | `ortho`）、`layout`、`toast`；refs：`canvasRef`、`nodeElsRef`（先渲染卡片量真实 `offsetHeight` 再排版）、`dragRef`（画布平移）、`suppressClickRef`、`toastTimerRef`。任务切换（`task.id` 变）时重置选中 / 折叠 / 缩放 / 布局。
- 工具栏：`↻ 刷新`（`setTick` 重新读取快照）、`只看运行中`、`显示历史`、`节点 N · 快照 M`（可见真实节点数 / 快照会话总数）、`连线` 两态（`平滑` / `折线`）、缩放（`−` / 百分比 / `＋` / `适应画布`）。
- 画布：点阵背景（CSS `radial-gradient` + `background-size: 18px`），`overflow:auto`；`.dth-gsizer` 撑开滚动尺寸，`.dth-ginner` 用 `transform: translate(offX, offY) scale(zoom)`（居中偏移 + 缩放）；SVG 连线层（`.dth-gedges`）与卡片层同处 `.dth-ginner`，共享同一 transform；空白处按住鼠标拖动平移（改 `scrollLeft/scrollTop`，移动 >3px 记为拖拽并抑制一次 click）；`Ctrl + 滚轮` 缩放（非 passive `wheel` 监听 + `preventDefault`，每次 ±0.1）；`适应画布` 按画布尺寸与布局尺寸算 `min((cw-32)/w, (ch-32)/h, 1)` 并归零滚动。
- 卡片（`.dth-gnode`）：角色徽标、`retainedBy.mainView` 时加「主视图」chip、快照缺失时加「快照中未找到」chip、标题、模型行、预览行、活动行（状态圆点 + 状态文字；`graphActivityText` 有值且状态非 failed/idle/unknown 时用活动文字替换状态文字）、折叠按钮（`.dth-gfold`，仅 `hasChildren` 时显示）；折叠只剪掉子节点、不改变其它节点；选中节点高亮相邻连线（`.dth-gedge.is-active`）与入线端口（`.dth-gport.is-active`）；单击 `setSelected`、双击 `openTaskSession(node.id, { keepSelection: true })` + toast；键盘 Tab 聚焦，Enter/空格选中，已选中再按 Enter 等同双击；`tooltip` 含会话 id / cwd / 更新时间 / 操作提示。
- 样式：`.dth-graph` 作用域变量（`--g-brand/--g-brand-soft/--g-line/--g-dot` 由 `--dth-*` 与 `color-mix` 派生），类名前缀 `.dth-g*`，随 `CSS_TEXT` 同步；底部 `.dth-gnote` 说明状态推断与过滤规则。

## 5. 测试 `test/dsh-plugin.test.mjs`（v0.6.1，20 条）

用 `node:test` + `node:assert/strict`，不依赖 DSH 运行时：用假 `webServer` 捕获 `register()` 的路由并直接调用 `handler(req, res)`；用 `TASKHUB_DSH_HOME` 指向临时目录隔离配置与数据；用 `vm` 加载 `client.js`（假 `window.__ModuleLoader__` + 假 React 元素工厂 + 假 `slots`/`betterSidebar`/`uiWorkspace`）检查注册项与交互逻辑。覆盖：

1. 包清单：`dsh.bundle.patch`、`dsh.client`、`exports["./client"]`、版本 0.6.1。
2. patch 声明：`taskhub-kanban`、`taskhub-butler-preset`、persona 自包含/DSH 会话/`TASKHUB_HOME`/不调 `task-create`。
3. 路由注册：`kind: 'prefix'`、`path: '/taskhub-kanban'`。
4. 未知路径 404、方法 405、非 JSON 415、非法 JSON 400、超大 413。
5. `GET /board` 空目录返回空看板 + 默认配置 + `dataDir`。
6. `GET /config` 默认值（含 `dataDir`）与首次自动生成配置文件。
7. `POST /config` 合法更新落盘、非法值 400（`layout`/`pollMs`/`dataDir`/未知字段/空 body）。
8. **改 `dataDir` 后 `/board` 改读新目录**（新目录放一条记录才看得到，原目录记录不可见）。
9. `POST /task-status`：缺 `expectRev` 400、rev 冲突 409、成功改状态 rev+1、备份与写日志。
10. `POST /task-order`：规范化（忽略不存在、未列出追加、去重）、非法 id 400、写 `order.json`。
11. 客户端注册：`shell.overlay` 无、`conversation.session.header.utilities` 无；`sidebar.footer.action` 有；`settings.section` 与 `settings.section.icon` 有且 id `taskhub-kanban`；better-sidebar 标签 `taskhub-kanban` 注册且 `single`。
12. 客户端注册与跳转：标题 `onTitleClick` / `is-link` / 标题点击调用 `openTaskSession(task.leadSessionId, { keepSelection: true })` / 不再存在 `detailTimer`；`openSession` 被以 `leadSessionId` 调用；无会话进详情。
13. 设置页渲染：出现「数据（DSH 独立）」、数据目录与配置文件路径、显示开关、布局下拉、刷新间隔、保存/恢复默认。
14. 样式：`CSS_TEXT` 含 `.dth-settings` 规则；设置页组件内联 `<style>`。
15. `POST /task-lead`：升负责人并移出 workers、`same-lead` 400、rev 冲突 409。
16. `POST /task-worker-update`：白名单字段修改、未知字段 400、相对目录 400、`worker-not-found` 404。
17. `POST /task-worker-remove`：摘登记、负责人不可移除（`cannot-remove-lead`）。
18. `POST /task-workers-order`：只重排、缺/多/重复 id 400。
19. `POST /task-links`：整体替换、超 20 条 400、非 http/https 链接 400。
20. `POST /task-worker`：登记已有 DSH 会话为成员、非法 session 400、与负责人相同 400、重复 409。

运行：

```
node --test test/dsh-plugin.test.mjs      # 20/20（v0.6.1 在客户端测试内补 4 条静态断言；执行图为 client.js 内部函数，由 node --check + 真机点测 + 代码审读覆盖）
node --test test/*.test.mjs               # 155 条左右（含既有 board-store / CLI 测试；v0.6.1 全量运行时 service-operator-bootstrap T14 在并行负载下偶发健康检查超时，单独重跑 13/13 通过）
```

## 6. 已知边界与后续

- 状态切换（阻塞→进行中、已完成→进行中、进行中→已完成、已完成→阻塞）已在右侧栏 GUI 真机点测；**卡片与成员的拖拽排序未在 GUI 点测**：HTML5 DnD 需要真实鼠标按下-移动-抬起，CUA 的 `useSystemInput` 在本会话被系统输入审批超时拒绝（`SYSTEM_INPUT_APPROVAL_TIMED_OUT`），非系统 `drag()` 只派发合成事件、不触发 HTML5 DnD；`POST /task-order` 与 `POST /task-workers-order` 由单测覆盖。
- 设置页「界面输入新 dataDir → 保存」未完成真机点击验证（改配置文件 + 刷新已实测；输入被 CUA `USER_ACTIVE` 拒绝）；`pollMs` 非法值 UI 提示未点测（Host 校验单测覆盖）。
- 跳转后不在目标会话自动新开看板标签（better-sidebar 标签按会话保存）。
- `SESSION_ID_RE` 仍同时接受 `ses_*` 与 `session-*`（保持 task-hub 通用性）；DSH 隔离靠数据目录与 DSH 模式 CLI 不创建 opencode 会话来保证，不做按前缀硬拒。
- opencode 的「新建会话 / 新建任务 / 新建成员」类写入口（`task-create`、`session-create`、`worker-add`）与 operator-bootstrap 未搬，仍走 `taskhub` CLI；成员只能登记已有 DSH 会话。
- 执行图子代理节点双击实测只高亮不切主区域（宿主 `uiWorkspace.openSession` 为同步 `replaceMain`，子代理会话不作为主视图会话）；负责人 / 成员节点双击与卡片双击、标题单击走同一 `openTaskSession` 路径（标题单击 v0.6.1 已实测切换成功；卡片双击、`打开协调会话`、成员 `打开会话` 均已实测切换成功）。
- 执行图节点式画布（v0.6.0）：真机点测覆盖了画布渲染（负责人 + 两个子代理节点、虚线连线与端口）、`只看运行中` 过滤（`节点 1 · 快照 6` + 占位卡片）、`平滑` 连线样式、`＋` 缩放到 `120%`、`适应画布` 到 `71%`；模型行与预览行因当前快照无对应字段不显示（不伪造）；折叠按钮、节点单击选中、画布拖拽平移、滚轮缩放、`显示历史` 与节点双击未在本轮真机逐项点测（实现与代码审读覆盖）。
- 卡片标题单击直跳负责人会话、卡片其它区域单击进详情（v0.6.1）：真机点测覆盖（见 README v0.6.1 真机点测）；标题的键盘 Enter/空格路径由代码审读覆盖，未单独按键点测。
- 添加成员时快照候选填入的成员初始显示名为空，未填会回退用快照标题（实测成员行显示 `成员 helper`）。
- 预设 persona 的极窄工具面需开一个 `taskhub-butler` 会话实际对话确认（本轮未实跑）。
- `client.js` 中 `betterSidebar` 是可选注入：better-sidebar 被禁用时右侧栏标签与底部入口不挂载，设置页仍注册（`settings.section` 不依赖 better-sidebar）。
- 改动已提交（commit ece1bf0，分支 feature/taskhub-lead-panel-refactor；累计 12 个文件已修改/新增：`integrations/dsh/*`、`scripts/board-store.mjs`、`scripts/operators.mjs`、`bin/taskhub.mjs`、`test/dsh-plugin.test.mjs`；v0.6.0 这轮改了 `integrations/dsh/client.js`、`package.json`、`README.md`、`docs/DETAIL.md`，并新增 `docs/prototype/` 原型文件；v0.6.1 改了 `integrations/dsh/client.js`、`package.json`、`README.md`、`docs/DETAIL.md`、`test/dsh-plugin.test.mjs`）。

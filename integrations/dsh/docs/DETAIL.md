# dsh-taskhub 细节说明（DETAIL）

> 对应领域：把 opencode 的「人设文件 + OpenChamber 看板」理念映射进 DSH。
> 目标不是复刻，而是用 DSH 已装机制（agent-preset / persona / webServer / slots / 插件系统）实现同样的分工：**薄记录做真源、人设做操作员、看板做呈现与两类受控写（切状态 / 列内排序）**。

## 一、opencode → DSH 概念对照

| opencode | DSH（本插件） | 说明 |
| --- | --- | --- |
| `integrations/opencode/agents/看板管家.md` | `cordis.patch.yml` 中 `taskhub-butler-preset` → `@deepseek-ai/dsh-persona` 的 `prefix` | markdown 正文改写成自包含的系统提示；不带 frontmatter |
| `mode: primary`、文件名作 id | `config.id: taskhub-butler`、`name: 看板管家`、`order: 90` | 出现在 DSH 新会话的预设列表 |
| `permission.shell` 白名单 | 工具面组合：只留 `tool-bash`/`tool-pwsh`（各按平台禁其一）+ 只读 `tool-fs` | 能力边界由「挂哪些工具」决定 |
| `permission.edit: deny`、`subagent: deny` | 不挂 `tool-fs` 的写能力、不挂 `tool-subagent`/`tool-agent-team`/`tool-web` | 同一意图的另一种表达 |
| 全局 AGENTS.md 注入 | 该预设**不挂** `agent-instructions` | 人设自包含，避免与 `~/.agents/AGENTS.md` 九角色流程互相覆盖 |
| OpenChamber 的看板扩展 + task-hub 服务 | Host 前缀路由 `/taskhub-kanban` + Client 槽位注册 | 聚合读取 `~/.task-hub/board`，状态切换与排序复用 `board-store` 原子写 |
| `taskhub` CLI | 原样保留，作为人设唯一执行入口 | win32 走 `taskhub`/`D:/node/taskhub.cmd`，跨平台兜底 `node "D:/work/_tools/task-hub/bin/taskhub.mjs" ...` |

## 二、文件清单

```
integrations/dsh/
├── package.json        # bundle 身份、exports、dsh.bundle.patch、dsh.client
├── cordis.patch.yml    # 两行：taskhub-kanban 插件 + taskhub-butler-preset 预设
├── index.js            # Host：注入 webServer，挂前缀路由（GET /board、POST /task-status、POST /task-order）
├── client.js           # Client：__ModuleLoader__ 模块，React + 三个槽位组件（含状态胶囊、拖拽排序）
├── icon.svg            # 插件图标
├── locale/
│   ├── zh.json         # 中文标题/描述/detail 指针
│   └── en.json         # 英文标题/描述/detail 指针
├── docs/
│   └── DETAIL.md       # 本文
└── README.md           # 使用说明与已验证结论
```

## 三、Host 半侧：index.js

- 顶部 `export const name = 'dsh-taskhub'`；`export const inject = ['webServer']`。Cordis 的注入是显式声明：缺 `inject` 直接取 `ctx.webServer` 会报 `cannot get property "webServer" without inject`（首次安装就是这样失败的，已在安装记录中留档）。
- `apply(ctx)` 里只做一件事：`ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/taskhub-kanban', handler: handleRequest }))`；返回的 disposer 交给 Cordis 管理卸载。
- `handleRequest(req, res)`：
  - 三条路径：`/taskhub-kanban/board`（GET）、`/taskhub-kanban/task-status`（POST）、`/taskhub-kanban/task-order`（POST）；其余 `404`；
  - 路径命中但方法不符 → `405` + `allow`；
  - 成功 → `200` `application/json; charset=utf-8`，`cache-control: no-store`；失败统一 `{ ok: false, error, detail, ...extra }`。
- 数据读取 `~/.task-hub/board`（环境变量 `TASKHUB_HOME` 可覆盖根目录）：
  - `tasks/*.json` → `normalizeTask`：保留 `id/title/goal/acceptance/constraints/status/statusLine/leadSessionId/workers/links/createdAt/updatedAt/rev`，缺省值兜底；`status` 不在 `active|blocked|done|dropped` 时归 `blocked` 并提示；`updatedAt` 为 epoch 毫秒（< 1e12 视为秒再乘 1000）；解析失败的记录进 `errors[]`，不影响整板。
  - `order.json` → `order`（展示排序用的 id 列表）。
  - `~/.task-hub/operators.json` → `operators`（仅展示/对账用，不参与写）。
- 响应字段：`{ version, generatedAt, home, tasks, order, operators, errors }`。
- **写边界（v0.2.0）**：Host 只提供两类受控写，且只动 `~/.task-hub/board`：
  - `POST /task-status`：body 只允许 `{ taskId, status, expectRev }`；未知字段 `400 unknown-field`，非法任务 `400 bad-task`，非法状态 `400 bad-status`，缺/错类型 `400 missing-fields`/`bad-arg`，不存在 `404 record-not-found`，`expectRev` 非整数或与现状不符 `409 rev-conflict`（附 `currentRev`）；成功由 `writeRecordAtomic(tasksDir, backupDir, candidate, { expectRev })` 落盘（备份 `board/backup/<id>.bak`、tmp+rename、回读断言，`rev+1`、`createdAt` 保留、`updatedAt=now`），返回 `{ ok: true, status, record: { rev, updatedAt } }`。
  - `POST /task-order`：body 只允许 `{ ids }`（唯一 `task-` 字符串数组，≤500）；不存在的 id 忽略，现有记录按请求序在前、未列出的按 id 升序追加；写 `board/order.json`；返回 `{ ok: true, order }`。
  - 请求体硬限 16 KB（`413 body-too-large`）、必须 `application/json` 对象（`415 unsupported-media-type`、`400 bad-json`/`bad-body`）；`content-type` 缺失且带 body 同样按 415 拒绝。
  - 每次成功写追加一行到 `~/.task-hub/dsh-writes.log`（`task-status ok task=... status=... rev=...` / `task-order ok count=...`）；审计落盘失败不反向阻断已成功的写。
  - 不注册工具、不调用外部 CLI、不改 `tasks/` 与 `order.json` 以外的文件；其余写操作（新增任务、成员、负责人、链接）仍由 `taskhub` CLI 承担。

## 四、Client 半侧：client.js

- 装载协议：`window.__ModuleLoader__.load({ id: 'dsh-taskhub', factory(require) { ... } })`，`require('react')`；工厂返回 `{ inject: ['slots'], apply(ctx) {...} }`。与官方 `dsh-doc/templates/decoration` 模板一致。`package.json` 的 `dsh.client.inject` 声明了 `@deepseek-ai/dsh-client-ui-slots` 与 `@deepseek-ai/dsh-client-ui-conversation`。
- 样式：`apply` 时向 `<head>` 注入一次 `<style id="dsh-taskhub-style">`，全部类名 `dth-` 前缀；颜色一律 `var(--dsw-alias-*, fallback)`，因此跟随宿主深/浅色主题。
- 状态：模块级小 store（`open / data / error / loading / selectedId / query / mutating / actionError`）+ `subscribe/useStore`；`loadBoard()` 用 `fetch(mountPrefixOf(document.baseURI) + '/taskhub-kanban/board', { cache: 'no-store', credentials: 'same-origin' })`，`mountPrefixOf` 取 `new URL(document.baseURI).pathname` 去尾斜杠，兼容子路径反代；浮层打开期间每 15s 拉一次，关闭后停止。写请求 `postJson` 用 `POST` + `application/json`，失败抛 `HTTP <status> · <error> · <detail>`；写后若有轮询在飞先等它结束再重拉，失败也重拉让界面回到盘上真实状态并保留一条可关闭的错误横幅。
- 三个组件与槽位：
  1. `FooterLauncher` → `sidebar.footer.action`，id `dsh-taskhub-footer`，order 40；图标 + 「看板」+ active/blocked 数量角标；窄栏只显示图标。
  2. `HeaderLauncher` → `conversation.session.header.utilities`，id `dsh-taskhub-header`，order 40；同款按钮放会话标题栏右侧（better-sidebar 占 10/20/30，本包让到 40）。
  3. `BoardOverlay` → `shell.overlay`，id `dsh-taskhub-overlay`，order 120；点击后出现全屏浮层，`Esc` 先退详情再关浮层，点遮罩关闭；`shell.overlay` 层本身点击穿透，本组件在打开时自行接管指针事件。
- 看板展示：
  - 四列顺序 `active / blocked / done / dropped`，标签 `进行中 / 阻塞 / 已完成 / 已丢弃`；
  - 列内排序：`order.json` 里的位置优先（仅对 active/blocked），其余按 `updatedAt` 降序；
  - 顶部搜索：匹配 `id / title / goal / acceptance / statusLine / workers.label`；
  - 卡片：标题、短 id、`rev`、`statusLine`（两行截断）、负责人短 id（`leadSessionId`）、成员数、链接数、相对更新时间；
  - 详情面板：状态标、四态切换胶囊（当前状态不可点；点击即 `POST /task-status`，带 `expectRev = task.rev`；`rev` 缺失或正在提交时禁用；提交中显示「提交中…」）、`goal`、`acceptance`、`constraints`、`leadSessionId` 与复制按钮、`workers`（label / project / directory / sessionId + 复制）、`links`（只对 `http/https` 渲染为可点链接）、写入范围脚注；
  - 拖拽排序：仅 active / blocked 列的卡片 `draggable`；拖到同列另一张卡片上半/下半分别插到其前/后，拖拽中目标卡片显示上/下品牌色插入线；跨列拖动忽略；`mutating` 时禁用拖拽并显示保存提示；松开后把该列新次序写回任务在全局 `order.json` 中占用的原槽位，其它状态任务位置不动，再 `POST /task-order`；
  - 顶部状态条区分「加载中 / 错误 / 正常」、刷新失败横幅、写失败横幅（可点「知道了」关闭）与 `errors[]` 解析警告条，数量统计来自当前数据。

## 五、预设：taskhub-butler（看板管家）

- YAML 行：`id: taskhub-butler name: '@deepseek-ai/dsh-agent-preset' config: { id, name, description, order: 90, plugins: [...] }`。
- `plugins` 列表：`persona`、`time-context`、`tool-registry-native`（与 orchestrator 相同的「仅当不存在原生工具注册表时才启用」守卫）、`tool-ask-user`、`tool-fs`（read 开，write/edit/applyPatch 关）、`tool-bash`（win32 禁用）、`tool-pwsh`（非 win32 禁用）、以及 `compaction` 隔离组（`compaction-basic`、`command-compact`、`tool-result-pruner` 8192/4096/1024）。
- 人设正文要点（与 opencode 看板管家一致的理念）：唯一看板入口是 `taskhub` CLI；负责接单澄清与建薄记录、维护记录/成员/负责人；`done/dropped` 只在用户明确要求时改；与文件对账只核对不改状态；不读改业务代码、不做方案/评审/实现、不代替负责人报进展、不派子代理；`operator-add/remove`、`/operator-bootstrap` 仅用户手动，代理绝不调用；不碰旧介质（tasks.json、HEAD.md、SUMMARY.md 等）。
- 与全局规则的关系：该预设不挂 `agent-instructions`，所以不会读到 `~/.agents/AGENTS.md` 的九角色派单流程；它是一份自包含人设，用来验证「DSH 能否像 opencode 那样用一份提示词定义一个专职助手」。如需让它遵守全局规则，在它的 `plugins` 里补一行 `agent-instructions` 即可（本轮刻意不做）。

## 六、安装、重载与排障

1. 安装：`plugin_manager install_bundle target="D:\work\_tools\task-hub\integrations\dsh"`。它执行 `pnpm add file:...` 把本地目录登记进 profile 的 `dependencies` + `dsh.profile.bundles`，并立刻尝试在活进程中装载 patch 行。
2. 首次失败：`taskhub-kanban (dsh-taskhub): Error: cannot get property "webServer" without inject` → 在 `index.js` 补 `export const inject = ['webServer']`。
3. 再次安装返回 `already-installed` 并提示用 `set_plugin enabled=true` 重载；按 `list_plugins` 翻到末尾找到 `entryId: "include:taskhub-kanban"`，`set_plugin` 后 `application: "applied"`。
4. 确认客户端是否挂上：`cordis_inspect` 的 client `Slots.listSubTree` 查 `shell.overlay` / `sidebar.footer.action` / `conversation.session.header.utilities`，看占位者 id 与 `active: true`。
5. 远程/CLI 直接 `curl` 本机端口会得到 `401 unauthorized`（DSH 的 webServer 对外层加会话鉴权，未匹配路由是 404），这不是插件故障；浏览器里的页面自带会话凭据。不要为绕过鉴权去改宿主。
6. 修改 profile 或新增预设在**新会话**里才看得到「看板管家」；已开会话的预设选择器不会热刷新。

## 七、后续可做（不在本轮范围）

- 把 opencode 面板剩余七个受控写入口（/task-worker、/task-links、/task-workers-order、/task-worker-update、/task-lead、/task-worker-remove、/operator-bootstrap）按同样「逐条白名单 + rev 乐观锁」做成 DSH Host 路由；成员编辑属其中较大一块（涉及 opencode 会话创建/成员角色），需要先设计 DSH 侧的会话模型再搬。
- 把 `taskhub-butler` 的人设正文抽成构建时从 `integrations/opencode/agents/看板管家.md` 生成的产物，避免两份文本漂移。
- 用 `taskhub operate`/审计记录联调「看板操作」不再需要旧媒介；以及给 `dsh-taskhub` 增加图标在插件列表的可视校验。

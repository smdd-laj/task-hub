# dsh-taskhub —— 把 opencode 的「人设 + 看板」理念搬进 DSH

这是一个 DSH bundle 插件（v0.6.1，纯 JS、零第三方依赖），位于 `integrations/dsh/`，与 `integrations/opencode/` 并列：同一个 task-hub 仓库、同一套「薄记录 + 人设 + 受控写入口」理念，换一个宿主（DSH）来呈现。**两套宿主的数据与配置完全隔离**：DSH 侧默认使用 `~/.dsh/taskhub-kanban`（看板数据）与 `~/.dsh/taskhub-kanban.json`（插件配置），不读写 opencode 的 `~/.task-hub`；两边没有任务接力关系，DSH 看板里的任务只指向 DSH 会话（`session-<uuid>`）。

设计原则一句话：**理念一致，不完整复刻**——保留 opencode 版的「薄记录 + 人设即预设 + 受控写入口」，落地时全部换成 DSH 的原生机制（agent preset / webServer 路由 / slots / 已装插件 / uiWorkspace 会话导航），不照搬 opencode 的扩展格式与 UI。

## 1. 人设怎么加：预设（agent preset）就是人设载体

opencode 里人设是 `~/.config/opencode/agent/<名字>.md` 一个 markdown 文件；DSH 里等价物是 `@deepseek-ai/dsh-agent-preset` 配置行：

- `package.json` 的 `dsh.bundle.patch -> cordis.patch.yml`
- patch 里 `- insert:` 一行 `name: '@deepseek-ai/dsh-agent-preset'`，config 带 `id / name / description / order / plugins`
- `plugins` 第一项是 `name: '@deepseek-ai/dsh-persona'`，`config.prefix` 即人设正文（YAML `|-` 块标量）
- 其余 `plugins` 决定这个预设「手里有什么工具」——人设与工具面是同一声明里的两件事

本包用这种方式添加了 `taskhub-butler`（看板管家，order 90），人设正文由 `integrations/opencode/agents/看板管家.md` 改写为自包含的 DSH 版本，并已按隔离口径更新：人设里的看板命令一律带 `TASKHUB_HOME=<DSH 数据目录>`（默认 `~/.dsh/taskhub-kanban`），会话 id 使用 DSH 的 `session-<uuid>`，新增任务走 `taskhub record-set --create --task task-xxx --session session-<uuid> ...`，不调用会去创建 opencode 会话的 `task-create` / `session-create` / `worker-add`：

| opencode 写法 | DSH 对应写法 |
| --- | --- |
| `mode: primary` + 文件名 | `id: taskhub-butler` + `name: 看板管家` + `order: 90` |
| frontmatter `permission.shell: taskhub *` 白名单 | 只挂 `tool-*-native` 里的 `tool-bash`（win32 禁用）/`tool-pwsh`（非 win32 禁用），**不挂 fs 写工具**（`tool-fs` 只开 read），并且不挂 `subagent`、`web` 工具 |
| markdown 正文 | `@deepseek-ai/dsh-persona` 的 `config.prefix` |
| `permission.external_directory: deny` | 人设正文明确「不读改业务代码文件、只跑 taskhub 命令」；工具面只留 read 兜底 |
| 全局 `AGENTS.md` 自动注入 | **故意不挂 `agent-instructions`**：这份人设要跨环境自包含，避免和全局九角色规则（协作回执、分档流程）互相打架 |

「看板管家只能通过 taskhub 命令办事」= opencode 版的「operator 统一入口、只读/受控写」理念；在 DSH 里表现为「人设正文 + 极窄工具面」双保险，而不是一份权限 DSL。

## 2. 本地看板怎么实现：DSH 独立数据 + 聚合读取 + 受控写入口 + 右侧栏标签页 + 专属配置 + 会话跳转 + 成员/链接/节点式执行图（v0.6.1）

数据真源是 DSH 自己的目录 `~/.dsh/taskhub-kanban/board/tasks/*.json`（可在插件配置里改 `dataDir`），opencode 的 `~/.task-hub` 不再被 DSH 插件读写。写这个目录时用 `TASKHUB_HOME=~/.dsh/taskhub-kanban` 让 `taskhub` CLI 指向同一份 DSH 数据。分三层：

1. **Host 半侧（`index.js`）**：`export const inject = ['webServer']`，`ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/taskhub-kanban', handler }))`。十个路径组（`GET /board`、`GET/POST /config`，其余为 POST）：
   - `GET /taskhub-kanban/board`：读配置里的 `dataDir`（每次请求现读，改配置后刷新即生效），遍历 `tasks/*.json` 归一化（缺字段兜底、坏记录进 `errors` 不拖垮整板），再读 `order.json` 与 `operators.json` 一起返回。
   - `POST /taskhub-kanban/task-status`：`{ taskId, status, expectRev }`，逐字段白名单，只改 `status`，交给 `scripts/board-store.mjs` 的 `validateRecord` 与 `writeRecordAtomic`（校验 → 备份 `board/backup/<id>.bak` → tmp+rename → 回读断言，rev 递增）；旧 `rev` 返回 `409 rev-conflict` 并附 `currentRev`，不覆盖。
   - `POST /taskhub-kanban/task-order`：`{ ids }`，只写 `board/order.json`，复用 `writeBoardOrder`；规范化与 task-hub 服务一致：不存在的 id 忽略，存在 id 按请求序在前，未列出的按 id 升序追加到末尾。
   - `POST /taskhub-kanban/task-lead`：`{ taskId, leadSessionId, expectRev }`，把 workers 里的成员升为 `leadSessionId` 并同时从 `workers` 移除（`leadSessionId` 不是成员时只换负责人）。
   - `POST /taskhub-kanban/task-worker-update`：`{ taskId, workerId, patch, expectRev }`，只按白名单改 `patch` 里的 `label / project / directory`（拒绝未知字段、空标签、相对目录）。
   - `POST /taskhub-kanban/task-worker-remove`：`{ taskId, workerId, expectRev }`，只从 `workers[]` 摘掉登记，不删会话；负责人不可移除（`cannot-remove-lead`）。
   - `POST /taskhub-kanban/task-workers-order`：`{ taskId, workerIds, expectRev }`，只重排 workers 顺序，不增删；`workerIds` 必须恰好列全当前成员一次。
   - `POST /taskhub-kanban/task-links`：`{ taskId, links, expectRev }`，整体替换 `links`（≤20 条，只接受 http/https 或站内 `/` 路径）。
   - `POST /taskhub-kanban/task-worker`：`{ taskId, sessionId, label?, project?, directory?, expectRev }`，把一个已有 DSH 会话（`session-<uuid>`）登记为成员，不新建会话；重复、与负责人相同、非法 session 被拒。
   - `GET /taskhub-kanban/config`：读 DSH 专属配置 `~/.dsh/taskhub-kanban.json`（不存在时由插件在首次装载时写成默认文件；非法或缺失字段逐项回退默认值并在 `errors` 说明）。字段：`dataDir`（绝对路径或 `~/` 开头，默认 `~/.dsh/taskhub-kanban`）、`showDone`、`showDropped`、`collapseFinished`、`showMeta`、`layout`、`pollMs`。
   - `POST /taskhub-kanban/config`：以上字段逐项白名单校验后合并保存（原子替换写盘，保留其它字段）；`layout` 只接受 `auto|lanes|columns`，`pollMs` 为 5000–120000 的整数，`dataDir` 必须是非空绝对路径或 `~` 开头；未知字段、非法值返回 400；至少提供一个字段。保存后看板按新 `dataDir` / 新偏好刷新。
   所有写路由都带 `expectRev` 乐观锁；其它方法 `405` + `allow`，其它路径 `404`；请求体限 16 KB（links 为 64 KB）、必须是 `application/json` 的对象；写操作追加到 `<dataDir>/dsh-writes.log` 留痕（不记凭据）。数据校验/原子写/备份全部复用 `scripts/board-store.mjs`，插件不另造存储层。
2. **Client 半侧（`client.js`）**：`package.json` 声明 `dsh.client { platform: "web", immediately: true, inject: [...] }`，`exports["./client"]` 指向该文件；浏览器里 `window.__ModuleLoader__.load({ id: 'dsh-taskhub', factory(require) {...} })`，`require('react')`，不走 React 源码树构建。客户端插件注入 `['slots', 'betterSidebar']`，并解析宿主客户端服务 `uiWorkspace`（跳转）与 `sessions`（执行图 / 添加成员的会话快照）。
3. **UI 挂载（用已装插件 better-sidebar 的右侧栏标签机制 + 官方设置槽位，只增不替）**：

| 位置 | 注册方式 | 作用 |
| --- | --- | --- |
| 右侧栏标签页 | `ctx.betterSidebar.registerTab({ id: 'taskhub-kanban', title: '看板', description, icon, order: 30, single: true, component: KanbanTab })` | 在 better-sidebar 的「开始」新标签列表出现「看板」卡片，点击后打开/聚焦右侧栏「看板」标签；不抢占聊天区 |
| 右侧栏入口 | `sidebar.footer.action` → `dsh-taskhub-footer`（order 40） | 侧栏底部常驻「看板」按钮 + 活跃任务数角标；点击 `betterSidebar.openTab({ type: 'taskhub-kanban', target: 'right', reveal: true })` |
| 专属设置页 | `settings.section` → id `taskhub-kanban`（order 110, label 看板） | 左侧栏「设置」弹窗里的「看板」页：**数据（DSH 独立）** 分组（看板数据目录输入框 + 配置文件路径）、显示开关（显示已完成列 / 显示已丢弃列 / 默认折叠已结束分组 / 卡片显示元信息）、布局下拉（自动 / 纵向泳道 / 四列看板）、刷新间隔输入、保存 / 恢复默认；保存后立即生效（看板重新渲染 + 轮询间隔热更新） |
| 设置导航图标 | `settings.section.icon` → id `taskhub-kanban`（order 110） | 设置弹窗导航里「看板」前的图标 |

- 看板视图：按状态分组 `active / blocked / done / dropped`（进行中 / 阻塞 / 已完成 / 已丢弃）。`layout: auto` 时用容器查询（`container-type: inline-size`，阈值 640px）自适应：右侧栏窄时纵向泳道，宽时四列看板；`lanes` 强制纵向，`columns` 强制四列。可隐藏已完成/已丢弃分组、默认折叠已结束分组（点分组标题展开/收起）、开关卡片元信息（负责人、成员数、链接数、更新时间）。顶部搜索过滤 `id / title / goal / acceptance / statusLine / workers.label`。
- 写交互：卡片**单击标题直接跳到负责人会话**（`leadSessionId`，无负责人会话时进详情），单击卡片其它区域（状态行、元信息、`详情` 按钮）**立即进详情**（`goal / acceptance / constraints / leadSessionId / workers / links`）；标题可 Tab 聚焦，Enter/空格同样跳转；详情里四态切换胶囊（`POST /task-status`，带 `expectRev`）；进行中/阻塞分组内拖拽排序（HTML5 DnD，`POST /task-order`，只合并该列在全局 `order.json` 占用的槽位）；写请求期间禁用交互并显示保存提示，失败显示可关闭横幅并重拉回到盘上真实状态。
- **v0.5.0 详情页新能力**（全部走上面的原生 Host 路由，带 `expectRev`）：
  - 成员会话：`＋ 添加成员`（手填 `session-<uuid>` 或从宿主会话快照里挑，已登记成员与本任务负责人会被过滤掉）→ `POST /task-worker`；成员行 `⋯` 打开编辑弹窗改 `显示名 / 项目 / 目录` → `POST /task-worker-update`；`设为负责人` → `POST /task-lead`（升为负责人并从 workers 移除）；`移出任务` 为两步确认（点一次变红「确认移出」，再点才发请求）→ `POST /task-worker-remove`；成员行可拖拽重排 → `POST /task-workers-order`。负责人不在成员列表里属正常。
  - 链接：`编辑链接` → 行内增删改（标签 + URL，最多 20 条）→ `POST /task-links` 整体替换。
  - 执行图页签（v0.6.0 起为**节点式画布**）：只读宿主 `sessions.list` 快照（`ctx.sessions`），以任务负责人为根，成员与子代理为子节点（子代理按 `parentId` 递归挂到所属会话下，深度上限 4、visited 防环）。工具栏：`↻ 刷新 / 只看运行中 / 显示历史 / 节点 N · 快照 M / 连线（平滑 | 折线）/ 缩放（− / 百分比 / ＋ / 适应画布）`。画布是点阵背景，tidy tree 自动布局（卡片宽 300px，横向间距 40、纵向间距 64、四周留白 48）；卡片显示角色徽标（主代理 / 成员 / 子代理，`retainedBy.mainView` 时加「主视图」chip）、标题、模型路由（快照有则显示）、最近消息预览（有则显示）、活动行（状态圆点 + 状态文字 + 活动/相对时间）与折叠按钮（折叠后不展开子节点）；节点间画虚线连线（`平滑` 为带两端竖段的贝塞尔曲线，`折线` 为圆角直角折线，端点带端口圆点），选中节点时高亮相邻连线与入线端口；画布空白处按住拖拽平移（改 `scrollLeft/scrollTop`）、`Ctrl + 滚轮` 缩放（40%–160%）、`适应画布` 缩放到整图刚好放下；单击节点高亮、双击节点打开会话（负责人 / 成员节点走 `openTaskSession`，子代理节点只高亮，见边界），键盘 Tab 聚焦后 Enter/空格选中、已选中再按 Enter 等同双击；负责人始终显示，快照缺失时给明确空态提示。折叠 / 缩放 / 连线样式是组件内视图状态，不写入任务数据。
- **会话跳转（v0.4.0 起，v0.6.1 调整）**：详情页内 `打开协调会话`、成员行 `打开会话`、执行图节点双击 → `ctx.uiWorkspace.openSession(sessionId)`（`keepSelection` 保留当前详情，看完会话可回来）。看板卡片上**单击标题 = 直接打开负责人会话（不再先延时进详情）；单击卡片其它区域 = 立即进详情；卡片双击仍跳负责人会话**；`详情` 按钮上的双击只进详情不冒泡成跳转。会话 id 必须是 DSH 的 `session-<uuid>`；宿主未提供 `uiWorkspace` 时顶部显示可关闭的错误横幅。better-sidebar 的右侧栏标签按会话保存，跳转到目标会话后右侧栏显示该会话自己的标签，再打开「看板」即可继续看板操作。
- 样式：`apply` 时把整份 CSS 同步进 `<head>` 的 `<style id="dsh-taskhub-style">`（每次同步最新文本，热重载不会残留旧样式）；同时「设置 → 看板」组件内再内联一份 `<style>`，因为设置弹窗的渲染上下文可能取不到 `<head>` 的全局样式（v0.3.0 实测踩坑并修复）。颜色全部用 `var(--dsw-alias-*, fallback)` 跟随宿主深浅色。
- 轮询：看板标签挂载/设置页挂载时轮询，间隔取 `config.pollMs`（默认 15 秒，5000–120000 可配），全部卸载即停；`fetch(..., { cache: 'no-store', credentials: 'same-origin' })`；路由 URL 基于 `document.baseURI` 的 pathname 前缀，兼容反代子路径。

## 3. 与已装插件的结合（而不是重复造轮子）

| 已装插件 | 与本包的关系 |
| --- | --- |
| `dsh-better-sidebar`（0.37.0） | 复用它的 `ctx.betterSidebar.registerTab / openTab` 把看板放进右侧栏（原生标签页，带「开始」页卡片、单例去重、图标、标题）；保留它提供的 `sidebar.footer.action` 槽位放入口 |
| 官方 `settings.section` 槽位 | 在全局设置弹窗左侧导航新增「看板」页（带 `settings.section.icon`），配置持久化到 DSH 自己的 `~/.dsh/taskhub-kanban.json`，不碰 better-sidebar 的 `prefs.pluginSettings`（其客户端 store 对第三方插件只读） |
| 官方客户端 `uiWorkspace` 服务 | 会话跳转直接调用宿主自己的 `uiWorkspace.openSession(sessionId)`（workspace 客户端 bundle 里同步的 `replaceMain`），不自己拼 URL、不改宿主路由 |
| `@wjj865-code/dsh-orchestrator` | 提供本包直接照抄的预设写法与 `tool-*-native` 条件启用模板；`taskhub-butler` 与它的 orch-* 预设并存，不覆盖任何一行 |
| `dsh-pet` | 不占用 `shell.overlay`，零交集 |
| `dsh-ops` / `billion-context` / `dsh-timeline` / `dsh-agent-team` | 只读共存：本包不注册任何全局工具、不替换任何官方服务、不碰会话与压缩链路 |
| `taskhub` CLI（`D:/node/taskhub.cmd`） | `taskhub-butler` 人设的唯一执行入口；DSH 侧使用 `TASKHUB_HOME=~/.dsh/taskhub-kanban`（默认即 DSH 数据目录）。新增任务、operator-bootstrap 与「新建会话」类操作仍只走它；成员/负责人/链接/排序已有原生写入口 |

范围取舍：opencode 版面板是自带的 OpenChamber extension（含编辑成员、排序拖拽、九个写入口）。DSH 版分步走：v0.1.0 做**只读看板 + 看板管家人设**；v0.2.0 把其中两个不依赖 opencode 会话的写入口搬成原生 Host 路由（**切换 status**、**拖拽排序**）；v0.3.0 把看板迁进 **better-sidebar 右侧栏原生标签页**，新增**专属设置页**与 `/config` 路由；v0.4.0 把 DSH 数据与 opencode **彻底隔离**（`~/.dsh/taskhub-kanban` + `~/.dsh/taskhub-kanban.json`，`dataDir` 可配），并加入**任务卡片 → DSH 协调会话的跳转**；v0.5.0 补齐详情页交互：**单击进详情 / 双击跳转**、**成员编辑（显示名/项目/目录、设为负责人、两步确认移出、拖拽排序、添加已有会话）**、**链接编辑**、**执行图页签**（会话快照），Host 侧新增 6 个受控写路由（`task-lead / task-worker-update / task-worker-remove / task-workers-order / task-links / task-worker`）；v0.6.0 把执行图页签改写为**节点式画布**（点阵画布、自动布局、平滑/折线虚线连线、卡片徽标/模型/预览/活动行/折叠、拖拽平移、滚轮缩放、适应画布、选中高亮相邻连线）；v0.6.1 调整卡片点击：**单击标题直接跳负责人会话**、卡片其它区域单击立即进详情（移除 240ms 延时与双击判定计时器）。新建任务、新建会话（`task-create / session-create / worker-add`）与 operator-bootstrap 仍走 `taskhub` CLI。

## 4. 安装、重载、卸载

安装（已完成一次，本地目录以 symlink 进 profile，改源码即时生效，但**进程内需重载入口**才生效）：

```
plugin_manager install_bundle target="D:\\work\\_tools\\task-hub\\integrations\\dsh"
```

改了 `index.js` 之后重载 host 入口：

```
plugin_manager set_plugin target="include:taskhub-kanban" enabled=true
```

改了 `client.js` 之后让客户端重新装载（本机实测 `enabled=false` 再 `enabled=true` 两步后右侧栏标签与设置页都更新为新版本）：

```
plugin_manager set_plugin target="include:taskhub-kanban" enabled=false
plugin_manager set_plugin target="include:taskhub-kanban" enabled=true
```

卸载：`plugin_manager remove_bundle target="dsh-taskhub"`；它只从 profile 移除登记，不删仓库里的 `integrations/dsh`。

## 5. 已实测的证据（2026-12-31，本机 desktop profile，真实 DSH NEXT GUI）

- 安装：profile 的 `dsh.profile.bundles` 追加 `dsh-taskhub`；`node_modules/dsh-taskhub` → 本目录 symlink。`list_plugins` 中 `include:taskhub-kanban`（dsh-taskhub）`enabled: true, fiberPhase: "active"`；`include:taskhub-butler-preset`（@deepseek-ai/dsh-agent-preset）`fiberPhase: "active"`。
- **数据隔离**：用 `TASKHUB_HOME=~/.dsh/taskhub-kanban` 建了三条冒烟记录后，右侧栏看板只显示这三条（进行中 2 / 阻塞 1），opencode 的 13 条任务（含 15:20 仍在被 opencode 看板管家写入的 `task-6w8iak.json`）一条都没出现；`~/.task-hub` 未被 DSH 侧写入。验证后冒烟记录已删除，改为登记一条真实记录 `task-kanban-jump-isolation`（指向当前协调会话），看板显示「已完成 1」。
- **专属配置**：`~/.dsh/taskhub-kanban.json` 已生成并落盘 `{ dataDir, showDone, showDropped, collapseFinished, showMeta, layout, pollMs }`；「设置 → 看板」页出现「数据（DSH 独立）」分组，显示当前数据目录 `C:\Users\HUAWEI\.dsh\taskhub-kanban` 与配置文件路径 `C:\Users\HUAWEI\.dsh\taskhub-kanban.json`，页面样式完整（分组卡片、开关、下拉、输入框）。
- **dataDir 生效**：把配置里的 `dataDir` 指向一个空目录后点看板刷新 → 看板变为「共 0 个」、四组全空；改回默认目录再刷新 → 三条记录恢复显示（`handleBoard` 每次请求现读配置）。
- **会话跳转**：点任务卡片「DSH 看板冒烟：跳转另一会话」（负责人 `session-92be7946-…`）→ 主区域立即切到「介绍 AI 助手」会话、左侧会话列表高亮切换；点回当前会话，右侧栏「看板」标签仍在。详情页「打开协调会话」（负责人 = 当前会话）→ 主区域保持当前会话、详情收起回到看板。对不存在的成员会话点「打开会话」→ 顶部出现红色横幅 `打开会话 session-… 失败：sessions.retain: unknown session …`，不静默失败。
- **v0.4.0 测试**：`node --test test/*.test.mjs` → **149/149 通过**；`node --test test/dsh-plugin.test.mjs` → **14/14 通过**。新增覆盖：配置默认含 `dataDir`、改 `dataDir` 后看板改读新目录、DSH/opencode 会话 id 校验（`validateRecord`）、客户端注册 `openSession` 跳转与「数据（DSH 独立）」设置分组。
- **v0.5.0 测试**：`node --test test/dsh-plugin.test.mjs` → **20/20 通过**（新增 6 条：`task-lead` 升负责人并移出 workers、`task-worker-update` 白名单校验、`task-worker-remove` 摘登记且负责人不可移除、`task-workers-order` 只重排、`task-links` 替换与上限/非法链接拒绝、`task-worker` 登记已有 DSH 会话为成员）；`node --test test/*.test.mjs` → **155/155 通过**。
- **v0.6.0 测试**：`node --test test/dsh-plugin.test.mjs` → **20/20 通过**；`node --test test/*.test.mjs` 全量中 `service-operator-bootstrap.test.mjs` 的 T14 在并行负载下偶发 `service did not become healthy`（8s 超时），单独重跑该文件 **13/13 通过**（与本包改动无关的既有用例时序抖动）。
- **v0.6.1 测试**：`node --test test/dsh-plugin.test.mjs` → **20/20 通过**（客户端测试新增 4 条静态断言：`onTitleClick`、标题 `is-link` 标记、标题点击调用 `openTaskSession(task.leadSessionId, …)`、不再存在 `detailTimer`）；`node --check integrations/dsh/client.js` → SYNTAX_OK。
- **v0.6.1 真机点测**（DSH NEXT，主区域先切到「介绍 AI 助手」，从右侧栏「＋」新标签菜单打开「看板」，看板里唯一任务 `task-kanban-jump-isolation` 在已完成列，负责人 `session-d0f6e887-…`）：
  - 单击卡片标题「DSH 看板：会话跳转与数据隔离」→ 主区域**立即**切回负责人会话「侧边栏节点原型与任务数据隔离优化」，左侧会话高亮切换，未进详情；右侧栏显示目标会话自己的标签。
  - 单击卡片状态行（标题以外区域）→ 直接进任务详情（rev 4），标题直跳与卡片其它区域进详情互不干扰；详情页脚提示文案已同步更新。
- **v0.6.0 真机点测**（DSH NEXT 右侧栏「看板」→ 任务详情 → 「执行图」页签，真实任务 `task-kanban-jump-isolation` 指向当前协调会话）：
  - 画布渲染出节点式执行图：工具栏显示 `节点 3 · 快照 6`、连线 `平滑 | 折线`、缩放 `100%`；点阵画布上负责人节点（徽标「主视图」）居中在上，两个已结束子代理节点（`设计节点式执行图原型`、`看板前端交互补全 (client.js)`）并排在下一层，虚线连线与端口圆点可见；负责人卡片下方活动行「运行中」，子代理卡片「已结束」。
  - `只看运行中` 勾选后 `节点 1 · 快照 6`：只剩负责人节点，下方出现占位卡片「暂无成员会话（task.workers 为空）」，连线仍连到占位；取消勾选恢复 3 节点。
  - 连线切换 `平滑` → 曲线虚线渲染正常（原 `折线` 模式下为直角折线虚线）。
  - 缩放 `＋` 两次 → `120%`，节点与连线整体放大、画布可滚动；`适应画布` → `71%`，整图缩放居中完整可见。
- **v0.5.0 真机点测**（DSH NEXT 右侧栏「看板」标签，一条冒烟任务 `task-jump-smoke` + 真实任务 `task-kanban-jump-isolation`）：
  - 双击任务卡片 → 主区域切到负责人会话「介绍 AI 助手」并高亮左侧会话；单击卡片 → 当时为 240ms 后进详情（v0.6.1 已改为标题直跳、其它区域立即进详情）；详情内 `打开协调会话` → 切到负责人会话；成员行 `打开会话` → 切到该成员会话（实测「介绍 AI 助手」）。
  - 添加成员：`＋ 添加成员` → 从会话快照候选点选 `介绍 AI 助手` → `添加` 成功（成员会话 1，rev 7）；成员行 `⋯` → 编辑 `显示名 / 项目 / 目录` → `保存` 成功（成员显示「协调会话助手 · task-hub · D:\work\_tools\task-hub」，rev 4）。
  - 设为负责人：成员行 `⋯` → `设为负责人` 成功（负责人换成该成员会话、workers 清空、成员会话 0，rev 6）；执行图随即以新负责人为根显示其子代理节点。
  - 移出任务：成员行 `⋯` → `移出任务`（变红「确认移出」）→ `确认移出` 成功（workers 清空，rev 8）。
  - 链接编辑：`编辑链接` → `＋ 添加链接` → 填标签「示例链接」+ `https://example.com/docs` → `保存` 成功（链接 1，rev 5）。
  - 执行图：打开「执行图」页签显示负责人 / 成员 / 子代理节点（`节点 2 · 快照 5`）；勾选 `只看运行中` 后已结束子代理被过滤（`节点 1`）；对子代理节点双击只高亮不切主区域（见边界）。
  - 状态切换：详情四态胶囊实测 `阻塞 → 进行中`、`已完成 → 进行中`、`进行中 → 已完成`、`已完成 → 阻塞` 均成功（rev 递增，看板分组同步）。
  - 清理：冒烟任务 `task-jump-smoke` 已删除；真实任务 `task-kanban-jump-isolation` 恢复为 `done`（rev 4，状态行「已完成并验证」）；`order.json` 为空；看板最终显示「共 1 个 / 已完成 1」。
- 历史（v0.3.0 实测保留）：右侧栏标签在 better-sidebar「开始」页出现「看板」卡片并渲染四列分组；专属设置页开关保存/恢复默认实时生效；设置页初次无样式问题已通过 `ensureStyle()` 同步 + 内联 `<style>` 修复。
- 未带凭据 `curl http://127.0.0.1:55101/taskhub-kanban/board` → `401 unauthorized`（被匹配到但需宿主会话凭据），随机路径 → `404`，说明前缀路由已挂上；浏览器内带会话凭据由客户端 `fetch` 直通。

## 6. 未验证 / 边界

- **拖拽排序（卡片 / 成员）**：HTML5 DnD 需要真实鼠标按下-移动-抬起；CUA 的 `useSystemInput` 在本会话被系统输入审批超时拒绝（`SYSTEM_INPUT_APPROVAL_TIMED_OUT`），非系统 `drag()` 只派发合成事件、不触发 HTML5 DnD，故 GUI 拖拽未点测；`POST /task-order` 与 `POST /task-workers-order` 由单测覆盖（20/20 通过），排序逻辑（只合并该列在 `order.json` 的槽位）与成员重排合并逻辑由代码审读确认。请在右侧栏看板里手动拖一张卡片确认。
- **执行图子代理节点双击**：实测双击子代理节点只高亮不切主区域（宿主 `uiWorkspace.openSession` 为同步 `replaceMain`，子代理会话不作为主视图会话）；负责人 / 成员节点双击与卡片双击、标题单击走同一 `openTaskSession` 路径（标题单击 v0.6.1 已实测切换成功；卡片双击、`打开协调会话`、成员 `打开会话` 均已实测切换成功）。v0.6.0 的节点双击逻辑沿用同一 `openTaskSession`，本轮真机点测覆盖了画布渲染、过滤、连线样式、缩放与适应画布，节点双击未重新点测。
- **执行图模型/预览字段**：节点式卡片预留了「模型路由」与「最近消息预览」行，数据取自宿主会话快照里可用的字段（`modelSelection` / `model` / `modelRoute` / `projectionValues.modelSelection`、`preview` / `lastMessagePreview` / `lastMessage` 等）；当前 DSH 的 `sessions.list` 快照不含模型与消息正文，因此这两行在真机上不显示（不伪造数据），其余徽标、标题、活动行、连线、缩放均正常显示。折叠按钮、节点单击选中高亮、画布拖拽平移与 Ctrl+滚轮缩放由实现与代码审读覆盖，本轮真机点测未逐项点击。
- 成员行编辑时，成员显示名「必填」但快照候选填入的成员初始为空；添加时未填显示名会回退用快照标题（实测成员行显示 `成员 helper`）。
- 设置页的**布局下拉（纵向泳道/四列看板）**与**刷新间隔非法值校验**：逻辑与 `/config` 校验由单测覆盖；dataDir 的实时切换用改配置文件 + 刷新验证（UI 输入框输入在真机验证时被 CUA 的 `USER_ACTIVE` 拒绝，未完成「界面输入新目录→保存」的点击验证，逻辑由单测覆盖）。
- 拖拽只做同列排序，跨列拖动直接忽略（改状态请用详情里的状态胶囊）。支持拖拽的列仅「进行中/阻塞」（已完成/已丢弃不排序）。排序只合并该列在全局 `order.json` 中占用的槽位，另一列任务的位置不动。
- 跳转后右侧栏标签是按会话保存的：在目标会话里右侧栏显示它自己的标签，需要再打开「看板」才能继续看板操作（未自动在目标会话里新开看板标签）。
- 客户端半侧依赖宿主 `dsh-client-modules` 扫描 `dsh.client` + `exports["./client"]`，以及 better-sidebar 0.37.0 的 `ctx.betterSidebar.registerTab/openTab`；宿主或 better-sidebar 升级改了协议时以实际为准（`betterSidebar` 是可选注入，若该插件被禁用则右侧栏标签与底部入口不会挂载，设置页仍会注册）。
- `board-store` 的 `SESSION_ID_RE` 仍同时接受 `ses_*` 与 `session-*`（保持 task-hub 通用性）；DSH 隔离靠数据目录（`~/.dsh/taskhub-kanban` 与 `~/.task-hub` 分离）与 DSH 模式 CLI 不创建 opencode 会话来保证，不做按前缀硬拒。
- opencode 的「新建会话 / 新建任务 / 新建成员」类写入口（`task-create`、`session-create`、`worker-add`）与 operator-bootstrap 未搬（依赖 opencode 会话创建/操作员模型）；DSH 侧新增任务、新建会话仍走 `taskhub` CLI，成员只能登记已有 DSH 会话。
- 预设 persona 默认模型继承宿主选择；首次选中它后是否真的只带极窄工具面，需开一个会话实际对话确认（本轮未实跑）。
- 更多实现细节与逐文件说明见 [docs/DETAIL.md](docs/DETAIL.md)。

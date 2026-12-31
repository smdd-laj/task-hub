# dsh-taskhub —— 把 opencode 的「人设 + 看板」理念搬进 DSH

这是一个 DSH bundle 插件（v0.2.0，纯 JS、零第三方依赖），位于 `integrations/dsh/`，与 `integrations/opencode/` 并列：同一个 task-hub 仓库、同一份 `~/.task-hub` 数据，换一个宿主（DSH）来呈现。

设计原则一句话：**理念一致，不完整复刻**——保留 opencode 版的「薄记录 + 人设即预设 + 受控写入口」，落地时全部换成 DSH 的原生机制（agent preset / webServer 路由 / slots / 已装插件），不照搬 opencode 的扩展格式与 UI。

## 1. 人设怎么加：预设（agent preset）就是人设载体

opencode 里人设是 `~/.config/opencode/agent/<名字>.md` 一个 markdown 文件；DSH 里等价物是 `@deepseek-ai/dsh-agent-preset` 配置行：

- `package.json` 的 `dsh.bundle.patch -> cordis.patch.yml`
- patch 里 `- insert:` 一行 `name: '@deepseek-ai/dsh-agent-preset'`，config 带 `id / name / description / order / plugins`
- `plugins` 第一项是 `name: '@deepseek-ai/dsh-persona'`，`config.prefix` 即人设正文（YAML `|-` 块标量）
- 其余 `plugins` 决定这个预设「手里有什么工具」——人设与工具面是同一声明里的两件事

本包用这种方式添加了 `taskhub-butler`（看板管家，order 90），人设正文由 `integrations/opencode/agents/看板管家.md` 改写为自包含的 DSH 版本：

| opencode 写法 | DSH 对应写法 |
| --- | --- |
| `mode: primary` + 文件名 | `id: taskhub-butler` + `name: 看板管家` + `order: 90` |
| frontmatter `permission.shell: taskhub *` 白名单 | 只挂 `tool-*-native` 里的 `tool-bash`（win32 禁用）/`tool-pwsh`（非 win32 禁用），**不挂 fs 写工具**（`tool-fs` 只开 read），并且不挂 `subagent`、`web` 工具 |
| markdown 正文 | `@deepseek-ai/dsh-persona` 的 `config.prefix` |
| `permission.external_directory: deny` | 人设正文明确「不读改业务代码文件、只跑 taskhub 命令」；工具面只留 read 兜底 |
| 全局 `AGENTS.md` 自动注入 | **故意不挂 `agent-instructions`**：这份人设要跨环境自包含，避免和全局九角色规则（协作回执、分档流程）互相打架 |

「看板管家只能通过 taskhub 命令办事」= opencode 版的「operator 统一入口、只读/受控写」理念；在 DSH 里表现为「人设正文 + 极窄工具面」双保险，而不是一份权限 DSL。

## 2. 本地看板怎么实现：薄记录 + 聚合读取 + 两个受控写入口 + 原生 UI 槽位

数据仍是 task-hub 的唯一真源 `~/.task-hub/board/tasks/*.json`（opencode 面板、taskhub CLI 与 DSH 面板读同一份盘），DSH 侧不新建账本。分三层：

1. **Host 半侧（`index.js`）**：`export const inject = ['webServer']`，`ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/taskhub-kanban', handler }))`。三条路径：
   - `GET /taskhub-kanban/board`：遍历 `tasks/*.json` 归一化（缺字段兜底、坏记录进 `errors` 不拖垮整板），再读 `order.json` 与 `operators.json` 一起返回（与 v0.1.0 相同）。
   - `POST /taskhub-kanban/task-status`：`{ taskId, status, expectRev }`，逐字段白名单，只改 `status`，交给 `scripts/board-store.mjs` 的 `validateRecord` 与 `writeRecordAtomic`（校验 → 备份 `board/backup/<id>.bak` → tmp+rename → 回读断言，rev 递增）；旧 `rev` 返回 `409 rev-conflict` 并附 `currentRev`，不覆盖。
   - `POST /taskhub-kanban/task-order`：`{ ids }`，只写 `board/order.json`，复用 `writeBoardOrder`；规范化与 task-hub 服务一致：不存在的 id 忽略，存在 id 按请求序在前，未列出的按 id 升序追加到末尾。
   其它方法 `405` + `allow`，其它路径 `404`；请求体限 16 KB、必须是 `application/json` 的对象；写操作追加到 `~/.task-hub/dsh-writes.log` 留痕（不记凭据）。数据校验/原子写/备份全部复用 `scripts/board-store.mjs`，插件不另造存储层。
2. **Client 半侧（`client.js`）**：`package.json` 声明 `dsh.client { platform: "web", immediately: true, inject: [...] }`，`exports["./client"]` 指向该文件；浏览器里 `window.__ModuleLoader__.load({ id: 'dsh-taskhub', factory(require) {...} })`，`require('react')`，不走 React 源码树构建。
3. **UI 挂载（不碰别人的布局）**：全部通过 `ctx.slots.inject(slot, () => ctx.slots.register({ ... }, Component))` 只增不替：

| 槽位 | 注册 id | 作用 |
| --- | --- | --- |
| `sidebar.footer.action` | `dsh-taskhub-footer`（order 40） | 侧栏底部常驻入口 + 活跃任务数角标（对齐 better-sidebar 等设的底部动作位） |
| `conversation.session.header.utilities` | `dsh-taskhub-header`（order 40） | 会话标题栏右侧「看板」按钮 + 活跃数角标（与 better-sidebar 占的 10/20/30 顺序错开） |
| `shell.overlay` | `dsh-taskhub-overlay`（order 120） | 全屏看板浮层（四列 进行中/阻塞/已完成/已丢弃、搜索过滤、详情面板、成员/链接展示、详情内四态切换胶囊、进行中/阻塞列内拖拽排序，写请求期间禁用并提示） |

- 颜色全用宿主主题 token：`--dsw-alias-bg-base/layer-1/layer-2/border-l1/border-l2/brand-primary/label-primary/label-secondary/state-*`，深浅色跟随宿主，不写死颜色。
- 不使用 iframe，不替换宿主的任何已装面板，不依赖任何客户端私有 API，只依赖槽位契约与 `document.baseURI`（所以 `http://127.0.0.1:<端口>` 或反代子路径都能用）。
- 轮询：打开时 15 秒一次 `fetch(..., { cache: 'no-store' })`，关闭即停；不推送、不常驻定时器。

## 3. 与已装插件的结合（而不是重复造轮子）

| 已装插件 | 与本包的关系 |
| --- | --- |
| `@wjj865-code/dsh-orchestrator` | 提供本包直接照抄的预设写法与 `tool-*-native` 条件启用模板；`taskhub-butler` 与它的 orch-* 预设并存，不覆盖任何一行 |
| `dsh-better-sidebar` | 占了 header utilities 的 order 10/20/30 与 `shell.overlay` 的 20，本包取 40 / 120 错峰新增；侧栏底部入口复用同一 `sidebar.footer.action` 槽 |
| `dsh-pet` | `shell.overlay` 上 order 1000+ 的常驻宠物；本包浮层只在点击后出现、点遮罩关闭，互不影响 |
| `dsh-ops` / `billion-context` / `dsh-timeline` / `dsh-agent-team` | 只读共存：本包不注册任何全局工具、不替换任何官方服务、不碰会话与压缩链路 |
| `taskhub` CLI（`D:/node/taskhub.cmd`） | `taskhub-butler` 人设的唯一执行入口；新建任务、改负责人/成员/链接仍只走它 |

范围取舍：opencode 版面板是自带的 OpenChamber extension（含编辑成员、排序拖拽、九个写入口）。DSH 版分两步：v0.1.0 做**只读看板 + 看板管家人设**；v0.2.0 把其中两个不依赖 opencode 会话的写入口搬成原生 Host 路由（**切换 status**、**拖拽排序**），面板只做这两类写；新增任务、成员/负责人/链接编辑与它特有的 operator-bootstrap 仍走 `taskhub` CLI。

## 4. 安装、重载、卸载

安装（已完成一次，本地目录以 symlink 进 profile，改源码即时生效，但**进程内需重载入口**才生效）：

```
plugin_manager install_bundle target="D:\work\_tools\task-hub\integrations\dsh"
```

改了 `index.js` 之后重载 host 入口（第一次安装后因缺少 `inject` 声明失败过一次，补上后这样重载成功）：

```
plugin_manager set_plugin target="include:taskhub-kanban" enabled=true
```

卸载：`plugin_manager remove_bundle target="dsh-taskhub"`；它只从 profile 移除登记，不删仓库里的 `integrations/dsh`。

## 5. 已实测的证据（2026-12-31，本机 desktop profile）

- 安装：profile 的 `dsh.profile.bundles` 追加 `dsh-taskhub`（第 27 项）；`node_modules/dsh-taskhub` → 本目录 symlink。
- 激活：`list_plugins` 中 `include:taskhub-kanban`（dsh-taskhub）`enabled: true, fiberPhase: "active"`；`include:taskhub-butler-preset`（@deepseek-ai/dsh-agent-preset）`fiberPhase: "active"`。
- 路由：未带凭据 `curl http://127.0.0.1:55101/taskhub-kanban/board` → `401 unauthorized`（被匹配到但需宿主会话凭据），随机路径 → `404`，说明前缀路由已挂上。浏览器内带会话凭据由客户端 `fetch` 直通。
- 客户端：`cordis_inspect` 查 `Slots.listSubTree`：`shell.overlay` 占用者含 `dsh-taskhub-overlay`（order 120, active: true）；`sidebar.footer.action` 含 `dsh-taskhub-footer`（order 40, active）；`conversation.session.header.utilities` 含 `dsh-taskhub-header`（order 40, active）。
- 数据：mock `ctx` 直调 handler，真实板返回 200，`tasks: 13`、`errors: []`、`order: 9`、`operators: 1`，active 2 / blocked 1 / done 3 / dropped 7；坏路径 404、非 GET 405。
- v0.2.0 单元/接口测试：`node --test test/dsh-plugin.test.mjs` → 9/9 通过（真实 HTTP 驱动 handler，`TASKHUB_HOME` 指向临时目录），覆盖 GET /board 聚合与坏记录隔离、POST /task-status 成功（rev+1/字段保留/备份/审计）、409 乐观锁冲突不改文件、未知字段/非法任务/非法状态/缺 expectRev/类型错/404/405 校验、415/400/413 请求体校验、POST /task-order 规范化写盘、非法 ids 拒绝且不写文件、未知路径 404。

## 6. 未验证 / 边界

- **界面肉眼截图未取得**：Computer Use 申请访问 DSH NEXT 窗口时审批超时（`APP_ACCESS_TIMED_OUT`），按规则未重试；因此「点击按钮出浮层」这一视觉步骤请用户刷新/重开桌面窗口后自行确认（新会话才会在预设下拉里看到「看板管家」）。
- 客户端半侧依赖宿主的 `dsh-client-modules` 扫描 `dsh.client` + `exports["./client"]`，若宿主升级改了模块装载协议，以官方模板 `dsh-doc/templates/decoration` 为准。
- 面板只做了两个受控写入口（切换 status、列内拖拽排序）；拖拽只做同列排序，跨列拖动直接忽略（改状态请用详情里的状态胶囊）。支持拖拽的列仅「进行中/阻塞」（done/dropped 不排序）。排序只合并该列在全局 `order.json` 中占用的槽位，另一列任务的位置不动。
- 成员编辑、负责人变更、worker 排序、operator-bootstrap 等其余七个 opencode 写入口未搬（依赖 opencode 会话创建/操作员模型）；写交互仍走 `taskhub` CLI。面板里已实测「拖拽排序/状态切换」的 Host 路由经单测覆盖；浏览器内真实点击效果需刷新/重开桌面窗口后由你确认（CUA 截图未取得）。
- 预设 person 默认模型继承宿主选择；首次选中它后是否真的只带极窄工具面，需开一个会话实际对话确认（本轮未实跑）。
- 更多实现细节与逐文件说明见 [docs/DETAIL.md](docs/DETAIL.md)。

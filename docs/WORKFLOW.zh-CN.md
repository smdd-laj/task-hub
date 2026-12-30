# 使用流程（薄记录 · 角色 · 一轮收口）

> 这份是给人和 AI 共用的口径。装法看 [`QUICKSTART.zh-CN.md`](QUICKSTART.zh-CN.md)，设计契约看 [`../DESIGN.md`](../DESIGN.md)。

## 一、任务定位与数据流

- **唯一真源**：薄记录 `~/.task-hub/board/tasks/<id>.json`（字段 `version/id/title/goal/acceptance/constraints/status/statusLine/leadSessionId/workers/links/createdAt/updatedAt/rev`）。任何会话都可写（写入口不校验负责人/看板管家，`--session` 仅作审计，见 `magpie-rules/opencode/task-collab.md`）：`taskhub record-set --task <id> --session <ses> ...`；`record-list` / `record-show` 只读。
- **看板**：只有 OpenChamber 的 Task Hub 面板，读 `GET /board` + `host.onSessions` 推送展示，按「任务 → 负责人（lead）→ workers」定位；详情成员按「项目 → worktree/分支 → 会话」两级分组（项目名取宿主项目 label，worktree 目录按 `--worktrees` 归到仓库；worktree/分支取目录名，组键用完整目录路径避免同名目录撞状态）；受控写入九个入口：分组头「+」→ `POST /task-worker`（任何会话且能解析绝对目录时可用，`session` 仅作审计 + `expectRev`，建会话并追加不写 role 的 worker，无 prompt/旧名册）、链接区「管理链接」→ `POST /task-links`（任何会话，同样只做数据校验，仅替换 `links`，body ≤64KB，非法链接 400 `invalid-links`）、详情头部四态状态按钮（进行中/阻塞/已完成/已废弃）→ `POST /task-status`（同样只做数据校验，仅改 `status`，`expectRev` 必填须等于当前 rev，body `{taskId,session,expectRev,status}`）、任务列表整项拖动排序 → `POST /task-order`（`{session, ids}`，任何会话，规范化写 `board/order.json`）、成员行 `⋮⋮` 手柄拖动排序 → `POST /task-workers-order`（`{taskId,session,expectRev,workerIds}`，同样只做数据校验，只重排 `workers[]`，仅同一分组内生效）、成员行「⋯」弹窗表单保存显示名/项目与目录 → `POST /task-worker-update`（`{taskId,session,expectRev,workerId,patch}`，同样只做数据校验，`patch` 只允许 `label`/`project`/`directory`，只改该成员）、弹窗「设为负责人」→ `POST /task-lead`（`{taskId,session,expectRev,leadSessionId}`，同样只做数据校验，把该成员升为负责人并从 `workers[]` 移除；CLI `lead-set` 仍拒绝 worker `lead-is-worker`）与「移出任务」→ `POST /task-worker-remove`（同样只做数据校验，只摘掉 `workers[]` 登记，不删宿主会话、负责人不可移出）、面板看板管家入口「新建看板管家」→ `POST /operator-bootstrap`（白名单为空或无任何存活会话时，用户点击即建 `看板管家` 会话并原子写回白名单、清已确认失效条目；成功 30 秒内钉为 live；用户触发，agent 不得自行调用）。面板头部有看板管家固定入口，按 `/board` 的 `runtime.operatorsLive={checked,live,stale}` 二态：checked 且有 live → 点击 `openSession` 跳到 `live[0]`；checked 且无 live →「新建看板管家」；未 checked → 回落 `runtime.operators` 首个会话（空则「新建」）并附宿主探测不可用提示（探测：逐会话 `GET /api/session/<id>`，200→live；仅 `SessionNotFoundError` 式 404 判 stale；其它 404/状态/超时→unknown，`checked=false` 不判失效）。面板「活跃」含负责人与成员；负责人/成员有未回答的 `lead.digest` 问题卡或等待输入时显示「待回答」标签（来自 service 读取宿主 session metadata 的 `runtime.pending`：主路径是面板每次 `/board` 刷新时 service 按约 1.5s TTL 拉取宿主会话列表，失败静默保旧值并退避约 6.5s；另有 30 秒兜底刷新 `loadBoard`+`refreshHost`）。详情头部「详情 | 执行图」tab：执行图只读 `GET /task-graph?task=<id>`（薄记录骨架 + 宿主会话 parentID 后代，宿主失败降级 200 骨架，受宿主最近 500 条限制），负责人卡/可折叠编排分组/子代理行，双击跳会话，不显示步数、不改记录。没有 Web 站点/11239 页面，不生成 HTML。
- **旧三级目录（仓库 → 主检出/执行 → 会话，`board.repos`）随 v1 退役**。`repos.json` 只用于 `taskhub repo-list` 与 `worktree-create`/`worker-add` 选仓库；成员目录写在薄记录 `workers[].directory`（绝对路径）。
- **工作区约定**：worktree 落在 `D:\work\<repo>--worktrees\<名字>`；一个工作区钉一条分支。主检出平时只读（仅 `fetch`/`log`/`show`/`diff`）；合并 `test`/`develop`/`release` 时在仓库主检出临时 `git switch --detach origin/<branch>`，合完切回 `master|main`。`taskhub worktree-create` 只建 git worktree，不写名册/不写记录；**新增 worker 优先用一条龙 `taskhub worker-add --task <id> --session <ses> --repo <alias|abs> --branch feature/<slug> [--project <s>] [--label <s>] [--expect-rev N] [--dry-run]`**：`--session` 仅作审计（只校验 `ses_` 格式），建 worktree + 在该目录建 worker 会话，再把 `{sessionId,label,project?,directory}` 追加进薄记录 `workers[]`（`rev+1`；不写旧 `role`；不写旧文档）。
- **只读检查**：`taskhub record-list [--status active|blocked|done|dropped]`、`taskhub record-show --task <id>`、`taskhub list [--active]`（薄记录）、`taskhub doctor`（薄记录 + 孤儿任务目录体检）。旧 `tasks.json` 与 legacy 任务目录已删除，不再有 legacy 读取/迁移/导出命令。

## 二、角色

| 角色 | 谁 | 只做什么 |
|---|---|---|
| **负责人（lead）** | 记录 `leadSessionId` 指向的会话：独立协调会话（`信箱调度`）或编排会话（如 `分档开发主代理`）兼任；新建任务可 `task-create --lead-session <已有 ses>` 复用，`leadSessionId` 创建时定、事后只能用 `taskhub lead-set --task <id> --session <新 ses>` 更换（`record-set` 仍不可改；只换 lead、不动 `workers[]`） | 读薄记录、查状态、派单、用 `record-set` 收口（`status` 的 `done`/`dropped` 仅用户拍板）；不直接改业务代码（读代码/查库按该会话角色人设） |
| **看板管家（operator）** | `~/.task-hub/operators.json` 白名单里的会话（`operator-list/add/remove` 仅用户手动执行，agent 不得自行登记；面板入口「新建看板管家」由用户点击触发 `/operator-bootstrap` 建会话并登记，agent 不得自行调用） | 统一看板入口/接单建任务（`task-create`）、只读查所有任务；不再有写权限特权（写入口不校验负责人/看板管家，任何会话可用、`session` 仅作审计），仍可维护任意任务 `links`/`workers`/`statusLine` 等看板元数据（`record-set`/`worker-add`/面板，仍带 `expectRev`/原子写/备份；`status` 的 `done`/`dropped` 仅用户明确要求时可改，对账只核对不改状态）；不读不改业务代码、不设计方案/评审、不代替负责人报进展 |
| **worker（成员）** | `workers[]` 里的会话（`worker-add` 新建时不写 `role`；旧记录的 `role: main/helper` 仅兼容保留） | 推进任务或按派单范围协作；派单正文第一行可用 `【主线】`/`【辅助】` 标注用途 |

子代理分工：

- **信箱调度**：默认的独立负责人会话；负责薄记录与收口（见下文）。单项目任务可由已有编排会话（`分档开发主代理`）兼任负责人，不必新建信箱调度会话。
- **worktree-builder**：建 worktree 并顺手建会话，一次一个仓库；不写薄记录。
- **cli-operator**（可选）：飞书、云效、SLS、数据库只读、Apifox。没装就在派单里报缺。
- **看板操作 / task-board 技能**：已退役（2026-12-22），保留为停用说明；被派到旧流程时回报 `deprecated`，不要执行旧命令。

成员数量按任务需要控制，不再按「主线/辅助」角色做固定上限计数；`workers[].role` 仅兼容旧记录（`main`/`helper`），新 `worker-add` 不写 role。

## 三、写域

一件任务只有一条薄记录，旧文件只读：

| 位置 | 谁写 | 说明 |
|---|---|---|
| `~/.task-hub/board/tasks/<id>.json` | **任何会话**（写入口不校验负责人，`session` 仅作审计；`record-set` / 面板新会话 `POST /task-worker` / 面板链接管理 `POST /task-links` / 面板状态切换 `POST /task-status` / 面板成员拖动 `POST /task-workers-order` / 面板成员弹窗编辑 `POST /task-worker-update` / 面板成员弹窗设为负责人 `POST /task-lead` / 面板成员移出 `POST /task-worker-remove` / `worker-add`） | 唯一真源；原子写、`rev+1`、写前备份、`--expect-rev` 防覆盖；未知字段拒绝；`/task-worker` 校验 `session` 格式 + expectRev，建会话后只追加 `{sessionId,label,project?,directory}`（不写 role/prompt/旧名册）；`/task-links` 同样只做数据校验，仅替换 `links[]`（≤20 条 `{label,href}`，label 1..80、href `http(s)://` 或单 `/` ≤1000，非法 400 `invalid-links`）；`/task-status` 同样只做数据校验，仅改 `status` 四态（active/blocked/done/dropped，`expectRev` 必填，非法 400 `bad-status`，冲突 409 `rev-conflict`）；`/task-workers-order` 同样只做数据校验，`workerIds` 须为当前 `workers` 的完整排列（否则 400 `invalid-workers`），只重排顺序；`/task-worker-update` 同样只做数据校验，`patch` 只允许 `label`（trim 后 1..120）/`project`（≤80）/`directory`（≤500，非空须绝对路径）（未知键/越界/相对目录 400 `invalid-patch`，成员不存在 404 `worker-not-found`），只改该成员；`/task-lead` 同样只做数据校验，把目标会话设为 `leadSessionId`（若在 `workers[]` 里则同时从 `workers[]` 移除并 `promoted:true`，其它字段/成员原样；看板管家 400 `operator-cannot-be-lead`、已是负责人 409 `already-lead`；CLI `lead-set` 仍拒绝 worker `lead-is-worker`）；`/task-worker-remove` 同样只做数据校验，只摘掉 `workers[]` 登记（不删宿主会话、不动 `leadSessionId`，负责人 400 `cannot-remove-lead`） |
| `~/.task-hub/board/order.json` | **任何会话**（`session` 仅作审计；面板任务列表整项拖动 `POST /task-order`，`{session, ids}`） | 任务列表手动顺序（`{version:1, ids:[...]}`，上限 500）；`/board` 按 order 排序，未列出的按 id 升序追加；不存在 id 忽略；坏/缺文件忽略 |
| `~/.task-hub/tasks/<id>/deliverables/` | 各会话按需 | 方案、提测、工单等成品；可选，不强制 |
| 自己的可选工作底稿（如 `progress/progress-<id后6位>.md`） | 本人 | 可选，不作验收/看板依据；不强制、无预算门禁 |
| `HEAD.md` / `SUMMARY.md` / `RUNBOOK.md` / `DECISIONS.md` / `progress/` 旧文件 / `buckets.json` / `patrol.json` / `state/dispatch` | — | **不再要求、不再生成**；旧任务里已有文件原地冻结只读不删 |

- 不手改薄记录 JSON；不代改别人的底稿/成品。
- 旧 `~/.task-hub/tasks.json` 与 legacy 任务目录已删除（代码不再读取/迁移/导出，`/board` 不再返回 `legacy` 字段）；旧命令 `board-add`/`repo-record`/`member-add`/`coordinator`/旧 `task-create --repos`/`board-gen` 仍 `deprecated` 非 0。
- 旧 Web 看板（11239 站点、`/board/`、`board-data.js`、`status.js`、`panel-data.js`）冻结只读；**除非用户主动要求不写 HTML**。

## 四、一轮收口（负责人会话）

1. **定范围**：点名就只做那件；说「全部」就做 `taskhub record-list` 列出的任务。
2. **取事实**：`taskhub record-list` / `taskhub record-show --task <id>`；需要汇总用 `list`（薄记录），需要体检用 `doctor`（薄记录 + 孤儿任务目录）。成员状态用 `session.status`，最后一条用 `session.messages`；查不到标「会话不存在」。
3. **读变化**：先看薄记录 `statusLine`/`status`/`workers`/`links`，再看可选 `deliverables/` 与本轮回执（简报头字段 `状态=INTERIM|FINAL`、`结论码`、`料齐度`、`下一跳`）；不读旧 `HEAD.md`/`SUMMARY.md`。
4. **按需归类**（只在盘面/回执里写，不落四桶文件）：在跑（会话 busy 或 `[INTERIM]`）/ 等你定（`FINAL + NEEDS_INPUT` 或阻塞）/ 可推进（`FINAL` 下一跳可执行）/ 已完成（`FINAL + DONE/PASS + READY + owner=none` 且结论已落薄记录/成品）/ 未开工。
5. **派单与回投**：
   - 正文四要素（目标、范围、验收、约束）写全；除最简单任务外先给用户确认再发。
   - 派执行 worker 必须写 `【回话】coordinator=<ses_id>` 与强制补发句；`returnResult: true` 只覆盖首回合。
   - 跨回合（2026-12-22 实测）：worker 首回合先回 `[INTERIM] 等子代理：…`；子代理返回后父主会话被宿主唤醒，必须用跨会话工具（`tools.openchamber` action `session.send`，parameters `{sessionId:"<coordinator ses_id>", prompt:"[FINAL] …"}`）补发一次 `[FINAL]` 回 coordinator；不依赖 `returnResult`；只补发一次；无该工具首回合写 `NO_CROSS_SESSION_TOOL`。
   - 子代理只回报父会话，禁止直发协调（指令写「只回报父会话，不要跨会话发消息」）。
   - 协调收到 `[INTERIM]` 按在跑记、不结案；超时无 `[FINAL]` 用 `session.status` + `session.messages` 查；收到 `[FINAL]` 核验证据后才 `record-set` 收口（`statusLine`；`status` 的 `done`/`dropped` 只由用户拍板）；`NO_CROSS_SESSION_TOOL` 走查 `session.messages` 取回。
   - 回执固定四行：回执 / 证据 / 卡点 / 下一步；成员不自己向用户弹问题，选项写进回执卡点由负责人统一问。
6. **维护薄记录**：有变化才写，`taskhub record-set --task <id> --session <ses_lead> --expect-rev <rev> --line "..." [--status ...] [--workers-json ...] [--links-json ...]`；先用 `record-show` 取 `rev`；写入口不校验负责人/看板管家（任何会话可写，`--session` 仅作审计）；失败原样回报。负责人可在面板详情头部四态按钮切 `status`（`POST /task-status`，阻塞/已完成/已废弃/进行中），`record-set --status` 仍可用，但 **`done`/`dropped`（已完成/已废弃）只由用户拍板**；任务列表拖动（`POST /task-order`）、成员行 `⋮⋮` 手柄拖动（`POST /task-workers-order`，仅同组）以及成员行「⋯」弹窗表单（保存显示名/项目/目录 → `POST /task-worker-update`，只改该成员的 `label`/`project`/`directory`；设为负责人 → `POST /task-lead`，同时把该成员从 `workers[]` 移除；移出任务 → `POST /task-worker-remove`，只摘登记不删会话）任何会话可操作（`session` 仅作审计）。链接按 `magpie-rules/opencode/task-collab.md` 第十节「任务链接（links）规范」：只放本任务直接相关外部入口（成员 MR/DMS、云效需求/任务、飞书话题/文档等），label 用 `<类型> <编号>（<用途>·<状态>）` 并随进展更新状态，撤回/驳回/完成后不再需要的移除；可在面板链接区「管理链接」（`POST /task-links`）增改删。
7. **收口**：有出处的结论写进 `statusLine`/`status`/`workers`/`links`；**`status` 的 `done`/`dropped` 仅用户拍板**——agent 自认为完成也只写 `statusLine`（如「已完成 X，等用户确认收口」），并用提问工具（`lead.digest` 卡片或 `question`）问用户是否标记完成、提示也可直接在面板点状态按钮，不得因「测试全绿 / 都做完 / 已推送」自行置位；`blocked` 属工作状态可照实写。成品放可选 `deliverables/`；不再写 `HEAD.md`/`SUMMARY.md`/`RUNBOOK.md`/`DECISIONS.md`/`progress`/`patrol.json`/`state/dispatch`，不跑 `board-gen`。

## 五、停点

单独确认：删文件、force、非查询 SQL、合并代码。

- `test` 分支合并可以按项目规则自己做。
- commit 与 push 是同一次确认，确认后连着做；merge 另外确认。
- 批准合并不等于批准提交；一次只做确认过的那一步。
- 已经批准的方案不重复问。

## 六、不做什么

- 面板与服务不跨会话发信；发信永远是会话里明确的一次动作。
- 不手改薄记录 JSON（旧 `tasks.json` 已删除）；不执行已停用的 `board-add`/`repo-record`/`member-add`/`coordinator`/`board-gen`/旧 `task-create --repos`。
- 不再生成旧七件套、不再写 `buckets.json`/`patrol.json`/`state/dispatch`，不生成 Web 看板/HTML（除非用户主动要求）。
- 不在讨论没选中时派会话或改文件。
- 不从 `test` / `develop` / `dev` / `release` 起分支。
- 不把「已跑通」当结论；对不上 file:line、命令输出或 SHA 就写未覆盖项。

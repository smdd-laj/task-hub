# Task Hub（任务协作板）

[English](README.md) | 简体中文

一件任务，多个协作会话，一条薄记录。

Task Hub 是给「需要多个会话一起推进」的活准备的 OpenChamber 面板 + 小型本地状态服务 + `taskhub` 命令。每件任务在 `~/.task-hub/board/tasks/<id>.json` 有一条很薄的 JSON 记录；**任何会话**都能通过 `taskhub record-set` / 面板受控入口写它（写入口不校验负责人/看板管家；`session` 只作审计；保留 `expectRev` 并发保护与「负责人不可移出」等数据约束；负责人是任务执行与状态责任人，不是写通行证）。面板只读展示并保留九个受控写入——分组头的「新会话」按钮（`POST /task-worker`，`session` 仅作审计 + `expectRev`，建会话并追加不写 role 的 worker，无 prompt/旧名册）、详情底部链接区的「管理链接」（同样只做数据校验，仅替换 `links`，校验失败不改记录）、详情头部的四态状态按钮（同样只做数据校验，仅改 `status`：进行中/阻塞/已完成/已废弃）、任务列表整项拖动排序（任何会话，写 `board/order.json`）、成员行 `⋮⋮` 手柄拖动排序（同样只做数据校验 + `expectRev`，只重排 `workers[]` 顺序，仅同组内）、成员行「⋯」弹窗表单（显示名/项目/目录 + 保存/取消；保存把三个字段一次提交 `POST /task-worker-update`，同样只做数据校验，`patch` 只允许 `label`/`project`/`directory`，只改这一个成员；「设为负责人」走 `POST /task-lead`，把该成员升为负责人并从 `workers[]` 移除（CLI `lead-set` 仍拒绝 worker，`lead-is-worker`）；「移出任务」两步确认后 `POST /task-worker-remove`，同样只做数据校验，只摘掉 `workers[]` 登记，**不删宿主会话**，负责人不可移出）、面板看板管家入口「新建看板管家」（`POST /operator-bootstrap`：无存活看板管家时用户点击即建 `看板管家` 会话并原子写回白名单、清已确认失效条目；agent 不得自行调用）。面板头部看板管家固定入口按 `runtime.operatorsLive={checked,live,stale}` 二态：有存活→跳到 `live[0]`；探测成功且无存活→「新建看板管家」；未 checked→回落 `runtime.operators` 首个会话（空则「新建」）并附宿主探测不可用提示（探测：逐会话 `GET /api/session/<id>`，仅 `SessionNotFoundError` 式 404 判 stale，其它失败→unknown 不判失效）；数据经 `GET /board` 读取（`runtime.operators` 给出看板管家列表），会话实时状态由 `host.onSessions` 推送。

2.0 不再生成 Web 看板或任何 HTML 页面，也没有共享进度目录。旧 `tasks.json` 与 legacy 任务目录已删除，代码不再有 legacy 读取/迁移/导出，`/board` 也不再返回 `legacy` 字段。任务目录里若仍有旧文档（`HEAD.md`、`SUMMARY.md`、`RUNBOOK.md`、`DECISIONS.md`、`progress/`、`buckets.json`、`patrol.json`、`state/dispatch`），原地冻结只读。

## 快速开始

```bash
npm link                                  # 提供 taskhub 命令
node scripts/install-integrations.mjs --main-agent "build"
taskhub task-create --title "..." --goal "..." --accept "..."
```

`task-create` 会建最小任务目录（`~/.task-hub/tasks/<id>/`）、注册 OpenChamber 项目、建负责人会话（默认代理 `信箱调度`，标题 `负责人 · <title>`）、写首版薄记录；**不生成任何旧文档**。单项目任务可复用已有编排会话当负责人：`taskhub task-create ... --lead-session <已存在 ses>`——不建会话、不注册空任务项目（仍建任务目录+薄记录），只校验 ses 格式不探测存在性，且不能与 `--agent` 同给；`leadSessionId` 创建时定，事后只能用 `taskhub lead-set --task <id> --session <新 ses>` 更换（`record-set` 仍不可改）；只换 lead、不动 `workers[]`。

重启 OpenChamber，打开 Task Hub 面板，应看到该任务、它的负责人会话以及 `workers[]` 里的成员。完整步骤见：

- [docs/QUICKSTART.zh-CN.md](docs/QUICKSTART.zh-CN.md)：扩展授权、`repos.json`、装代理、建第一个任务。
- [docs/WORKFLOW.zh-CN.md](docs/WORKFLOW.zh-CN.md)：薄记录、角色、写域、一轮收口与回投协议。
- [docs/AGENT-PROMPT.zh-CN.md](docs/AGENT-PROMPT.zh-CN.md)：可直接粘贴给 AI 的启动约束。

## 命令速查

```bash
# 薄记录（唯一真源）
taskhub record-list [--status active|blocked|done|dropped]
taskhub record-show --task <id>
taskhub record-set --task <id> --session <ses_lead|ses_operator> \
  [--status active|blocked|done|dropped] [--line "<一句话现状>"] \
  [--title ...] [--goal ...] [--accept ...] [--constraints-json JSON] \
  [--workers-json JSON] [--links-json JSON] [--expect-rev N] [--create] [--dry-run]

# 看板管家白名单（提权命令，仅用户手动执行；agent 不得自行登记；面板「新建看板管家」由用户点击触发 POST /operator-bootstrap）
taskhub operator-list
taskhub operator-add --session <ses> [--label <s>]
taskhub operator-remove --session <ses>

# 新任务（最小目录 + 首版记录；默认注册项目 + 建负责人会话，给 --lead-session 则复用已有会话当负责人）
taskhub task-create --title <t> --goal <g> --accept <a> \
  [--constraints-json JSON] [--dir <abs>] [--lead-session <已存在 ses>] [--agent 信箱调度] [--dry-run]

# 工作区
taskhub worktree-create --repo <alias|abs> --branch feature/<slug> [--base master] [--task <id>] [--dry-run]
taskhub worker-add --task <id> --session <ses_lead|ses_operator> --repo <alias|abs> --branch feature/<slug> \
  [--base <branch>] [--title <t>] [--agent 分档开发主代理|信箱调度|值班调度|看板管家] [--label <s>] [--project <s>] \
  [--expect-rev N] [--dry-run]
taskhub session-create --dir <abs> --title <t> [--agent 分档开发主代理|信箱调度|值班调度|看板管家]
taskhub repo-list

# 只读检查（list 列薄记录；doctor 另含孤儿任务目录）
taskhub list [--active]
taskhub doctor
```

- `record-set` 写入不校验负责人/看板管家：任何会话可写，`--session` 仅作审计（必填、只校验 `ses_` 格式）；写入用 tmp+rename 原子落盘，自动 `rev+1`，写前把上一版备份到 `~/.task-hub/board/backup/<id>.bak`；支持 `--expect-rev` 防覆盖；未知字段拒绝；`record-set` 不能改 `leadSessionId`（`--create` 的 `--session` 即 lead，看板管家会话不能借 `--create` 把自己写成 lead）；换负责人用 `taskhub lead-set --task <id> --session <新 ses>`（只换 lead、不动 `workers[]`）。成功输出含 `by: <session>`。
- `record-list` / `record-show` 只读；遇到坏记录文件只报错、不删除。
- `worktree-create` 只建 git worktree，不写名册、不写薄记录；`session-create` 负责建会话。
- `worker-add` 是「新增 worktree + worker」的一条龙：复用 worktree-create 的校验与建树逻辑，在 worktree 目录建 worker 会话（默认代理 `分档开发主代理`，标题默认 `<taskId> · <label || branch>`），并把 `{ sessionId, label, project?, directory }` 追加进薄记录 `workers[]`（`rev+1`、写前备份、原子写；不写旧 `role`）。`--session` 仅作审计（必填、只校验 `ses_` 格式），`--expect-rev` 防覆盖，`--dry-run` 只输出计划、不建目录/worktree/会话、不写记录；成功输出含 `by: <session>`。
- **已移除**：`task-show`、`overview`、`check`、`record-migrate`、`record-export-legacy`（旧 `tasks.json` 已删除，代码不再读取/迁移/导出）。
- **已停用（`deprecated` 非 0，不要调用）**：`board-add`、`repo-record`、`member-add`、`coordinator`、旧 `task-create --repos` 写法、`board-gen`。

## 代理与技能

仓库的 `integrations/opencode/` 下带一套可直接安装的定义：

| 文件 | 作用 |
|---|---|
| `agents/信箱调度.md` | 负责人（lead）：用 `taskhub record-*` 维护薄记录、按需收口、派单 |
| `agents/看板管家.md` | 看板管家（operator）：统一看板入口/接单建任务、只读查所有任务；维护任意任务 links/workers/状态等看板元数据（写入口不校验负责人/看板管家，任何会话可用、`session` 仅作审计；不读不改业务代码、不代替负责人报进展、不自行登记） |
| `agents/worktree-builder.md` | 建 git worktree 并顺手建会话；一次一个仓库，不写记录 |
| `agents/看板操作.md` | 已退役（2026-12-22），保留为停用说明 |
| `skills/task-board/SKILL.md` | 已退役（2026-12-22），保留为停用说明 |
| `agents-full/`（`--preset full`） | 可选：S/M/L 通用开发流水线代理 |

`node scripts/install-integrations.mjs` 按 `--main-agent` 替换模板占位符，把 core 预设装进 `~/.config/opencode/`；已有文件默认跳过，`--force` 覆盖并留备份，`--dry-run` 只看清单；加 `--preset full` 一并装开发流水线代理。

## 能做什么

- **一件任务多个会话**：任务记录里有负责人 `leadSessionId` 与成员 `workers[]`。面板保留旧有交互：页签、搜索、排序、活跃会话、待回答、详情、点名字跳转。详情成员按 **项目 → worktree/分支 → 会话** 两级分组：项目名取宿主项目 label（worktree 目录按 `--worktrees` 归到仓库），worktree/分支取目录名；项目标题行可折叠并显示会话数。
- **每件任务一条薄记录**：记录含标题、目标、验收、约束、状态、一句话现状、负责人/成员指针、链接、时间与修订号；没有强制进度文档集。
- **实时状态**：服务订阅 OpenChamber 事件流，静默超过 30 秒回退 `opencode` CLI 校准；面板通过 `host.onSessions` 收快照，并每 30 秒全量兜底一次。
- **只读面板 + 九个受控写入口**：面板经 `host.serviceRequest` → `GET /board` 取数；写入只有分组头「+」→ `POST /task-worker`（`session` 仅作审计 + `expectRev`，建会话并追加不写 role 的 worker，无 prompt/旧名册/旧文档）、详情底部链接区「管理链接」（任何会话可见/可用）→ `POST /task-links`（同样只做数据校验，仅替换 `links`；JSON 白名单 `{taskId,session,links,expectRev?}`，body ≤64KB）、详情头部四态状态按钮（进行中/阻塞/已完成/已废弃）→ `POST /task-status`（同样只做数据校验，仅改 `status`；body `{taskId,session,expectRev,status}`）、任务列表整项拖动排序 → `POST /task-order`（`{session, ids}`，任何会话，写 `board/order.json`）、成员行 `⋮⋮` 手柄拖动排序 → `POST /task-workers-order`（`{taskId,session,expectRev,workerIds}`，同样只做数据校验，只重排 `workers[]`，仅同一分组内生效）、成员行「⋯」弹窗表单的显示名/项目/目录一次保存 → `POST /task-worker-update`（`{taskId,session,expectRev,workerId,patch}`，同样只做数据校验，`patch` 只允许 `label`（trim 后 1..120）/`project`（≤80）/`directory`（≤500，空串表示清空，非空须绝对路径），未知键/越界/相对目录 400 `invalid-patch`（detail 带字段与规则），成员不存在 404 `worker-not-found`，只改这一个成员）、弹窗「设为负责人」→ `POST /task-lead`（`{taskId,session,expectRev,leadSessionId}`，同样只做数据校验，把目标会话设为 `leadSessionId`；若在 `workers[]` 里则同时从 `workers[]` 移除（`promoted:true`），其余字段与其它成员原样，`operator-cannot-be-lead` 400 / `already-lead` 409，CLI `lead-set` 仍拒绝 worker（`lead-is-worker`））、弹窗「移出任务」→ `POST /task-worker-remove`（`{taskId,session,expectRev,workerId}`，同样只做数据校验，只从 `workers[]` 摘掉登记，**不删宿主会话、不动 `leadSessionId`**，负责人 400 `cannot-remove-lead`）、面板看板管家入口「新建看板管家」→ `POST /operator-bootstrap`（用户点击触发：无存活会话时建 `看板管家` 会话并原子写回白名单、清已确认失效条目；agent 不得自行调用）；旧写端点仍返回 410。
- **看板管家（operator）**：白名单 `~/.task-hub/operators.json`（`{version:1, operators:[{sessionId,label,addedAt}]}`，上限 20，坏文件不放行）；`taskhub operator-list/operator-add/operator-remove` 为提权命令，**仅用户手动执行，agent 不得自行登记**。写入口不校验负责人/看板管家：任何会话都可对任意任务写（`record-set`/`worker-add`/面板 `/task-worker`/`/task-links`/`/task-worker-update`/`/task-lead`/`/task-worker-remove`，仍带 `expectRev`/原子写/备份，`record-set` 不能改 `leadSessionId`、换负责人只用 `taskhub lead-set` 或面板弹窗「设为负责人」`POST /task-lead`（只换 lead；CLI 只换 lead 不动 `workers[]`，面板设为负责人会把该成员从 `workers[]` 移除）；`status` 的 `done`/`dropped` 仅用户明确要求时可改，对账只核对不改状态）；`/board` 的 `runtime.operators` 列出看板管家白名单、`runtime.operatorsLive={checked,live,stale}` 给出逐会话探测结果（`GET /api/session/<id>`：200→live；仅 `SessionNotFoundError` 式 404 判 stale；其它 404/状态/超时→unknown，`checked=false` 不判失效），面板头部看板管家入口据此二态：有存活→跳 `live[0]`；探测成功且无存活→「新建看板管家」（`POST /operator-bootstrap`，用户点击触发，新建后 30 秒内钉为 live，agent 不得自行调用）；未 checked→回落白名单首个会话（空则「新建」）并附宿主探测不可用提示。写按钮不再按权限禁用。看板管家不读不改业务代码、不设计方案/评审、不代替负责人报进展。
- **任务链接（links）**：最多 20 条 `{label,href}`（label 1..80、href 1..1000 且 `http(s)://` 或单 `/` 站内路径）；只登记本任务直接相关外部入口（成员 MR/DMS、云效需求/任务、飞书话题/文档等，不含凭据/本地路径/纯聊天链接），label 约定 `<类型> <编号或识别>（<用途>·<状态>）`，状态随进展更新；任何会话经 `record-set --links-json` 或面板管理链接维护，收口对账时核对过期/失效项。
- **活跃与待回答**：面板「活跃」计入负责人与成员；负责人/成员有待回答的 `lead.digest` 问题卡或等待输入（waiting-question/waiting-permission）时显示「待回答」标签，问题标题来自 service 读取宿主 session metadata 的 `runtime.pending`：主路径是面板每次 `/board` 刷新时 service 按约 1.5s TTL 从宿主 `GET /api/session?limit=500` 拉取（失败静默保留旧值并退避约 6.5s），另有 30 秒兜底刷新（`loadBoard`+`refreshHost`）。
- **点名字跳会话**：点负责人或成员打开对应聊天；「活跃」「待回答」快捷入口跳到相关会话。
- **执行图 tab**：任务详情头部有「详情 | 执行图」两个 tab（详情保持原样）。执行图只读，走 `GET /task-graph?task=<id>`：service 把薄记录 lead/workers 骨架与宿主会话（按 `parentID` 递归找后代，多级、跨目录不限，受宿主最近 500 条限制）合并返回；宿主不可用时仍 200 + `degraded:true` 仅骨架。渲染负责人卡片、可折叠的编排会话分组与子代理行（执行中/等待回答/空闲/已完成/失败，24h 历史规则），勾选「仅执行中」「显示历史会话」，双击行/分组头/负责人卡跳会话；不显示步数，不写记录/文件。

## 文件

全部在 `~/.task-hub/` 下：

- `board/tasks/<id>.json`：**唯一真源薄记录**（`version`/`id`/`title`/`goal`/`acceptance`/`constraints`/`status`/`statusLine`/`leadSessionId`/`workers`/`links`/`createdAt`/`updatedAt`/`rev`）；单文件 ≤16 KB。
- `board/backup/<id>.bak`：每次更新前的上一版备份。
- `board/order.json`：任务列表手动拖动顺序（`{version:1, ids:[...]}`，上限 500）；`/board` 按它排序，未列出的按 id 升序追加；坏/缺文件忽略。
- `tasks/<id>/`：任务目录；新任务只有最小目录（可加 `deliverables/`），旧文档原地冻结只读。
- `repos.json`：仓库别名、路径、主分支、显示名，供 `taskhub repo-list` 与 `worktree-create` 用。
- `service.log`：服务诊断日志。

### 旧介质

旧 `tasks.json` 与 legacy 任务目录已删除；代码不再有 legacy 读取/迁移/导出，`/board` 不再返回 `legacy` 字段。以下不再要求、不再生成；任务目录里若仍有残留则原地冻结只读：`HEAD.md`、`SUMMARY.md`、`RUNBOOK.md`、`DECISIONS.md`、`progress/`、`buckets.json`、`patrol.json`、`state/dispatch/`，以及旧 Web 看板产物（11239 站点、`/board/`、`board-data.js`、`status.js`、`panel-data.js`）。

## 安装与授权

设置 → 扩展 → 粘贴文件夹、ZIP 或 Git 地址 → 添加。

2.0.0 清单只声明 `sessions` 能力与本地 service（只读接口 + 受控 `POST /task-worker`、`POST /task-links`、`POST /task-status`、`POST /task-order`、`POST /task-workers-order`、`POST /task-worker-update`、`POST /task-lead`、`POST /task-worker-remove`、`POST /operator-bootstrap`），已删 `filesystem`/`prompt`。宿主若要求批准，只需批准 `sessions`；不再需要旧的 `~/.task-hub/**` 文件系统授权。从 1.x 升级后，重载扩展并重启 service/OpenChamber（代理和技能在会话启动时加载）；只有宿主提示时才重新批准 `sessions`。

服务暴露只读 `GET /health`、`GET /states`、`GET /board`（records + errors + runtime；`runtime.operators` 列出看板管家白名单、`runtime.operatorsLive` 给出 `{checked, live, stale}`，不再返回 `legacy` 字段）、`GET /task-graph`（含 SSE/CLI 状态校准）与九个受控写入：`POST /task-worker`（`session` 仅作审计 + `expectRev`，建会话并追加不写 role 的 worker，无 prompt/旧名册）、`POST /task-links`（同样只做数据校验，仅替换 `links`，经记录校验拒绝非法链接，body ≤64KB）、`POST /task-status`（同样只做数据校验，仅改 `status` 四态，body `{taskId,session,expectRev,status}`）、`POST /task-order`（`{session, ids}`，任何会话，规范化写 `board/order.json`；`/board` 按 order 排序，未列出的按 id 升序追加）、`POST /task-workers-order`（`{taskId,session,expectRev,workerIds}`，同样只做数据校验，`workerIds` 必须是当前 `workers` 的排列，只重排顺序）、`POST /task-worker-update`（同样只做数据校验，body `{taskId,session,expectRev,workerId,patch}`，`patch` 非空对象且只允许 `label`（trim 后 1..120）/`project`（≤80）/`directory`（≤500，空串清空，非空须绝对路径），未知键/越界/相对目录 400 `invalid-patch`（detail 带字段与规则），成员不存在 404 `worker-not-found`，只改该成员）、`POST /task-lead`（同样只做数据校验，body `{taskId,session,expectRev,leadSessionId}`；把 `leadSessionId` 设为该会话，若该会话在 `workers[]` 里则同时从 `workers[]` 移除（`promoted:true`），其它字段/成员原样，缺/坏 `leadSessionId` 400 `bad-session`、目标是看板管家 400 `operator-cannot-be-lead`、已是负责人 409 `already-lead`，200 `{ok:true,taskId,rev,leadSessionId,promoted}`，日志 `task-lead ok task=… by=… promoted=…`；CLI `lead-set` 仍拒绝 worker（`lead-is-worker`））、`POST /task-worker-remove`（同样只做数据校验，body `{taskId,session,expectRev,workerId}`，只摘掉 `workers[]` 登记，**不删宿主会话、不动 `leadSessionId`**，负责人 400 `cannot-remove-lead`）和 `POST /operator-bootstrap`（同样只接受 POST，body `{session}` ≤16KB；面板看板管家入口「新建看板管家」用户点击触发，agent 不得自行调用：先校验 body 再进 in-flight；读白名单失败 409 `operators-unreadable`；`force` 探测有 live→409 `operator-exists`+`{sessionId}`，无 live 有 unknown→503 `host-unavailable`，全 stale 才建 `看板管家` 会话（目录 `~/.task-hub/tasks`，失败 502 `session-create-failed`）并一次原子写回 `pruneAndAddOperator`（只删已确认 stale、清后判 20 上限；失败 409/500 `write-failed`+`{sessionId}`）；成功 201 `{ok:true,sessionId,operator,dropped}` 并 30 秒钉 live；日志记 `operator-bootstrap ok|fail … by=<调用方 session>`，不含 token/label）。旧写端点 `/tasks/save`、`/schedules`、`/createSession`、`/sendFile`、`/archiveTask`、`/registerProject` 均返回 `410 deprecated`。服务只调用一个外部命令 `opencode`，需要它在 `PATH` 里。

## 明确不做

- 面板和服务不跨会话发信；发信仍是会话里明确的一次动作。
- 不再有 Web 看板或 HTML 页面（除非用户主动要求）；旧 11239 站点冻结只读，不维护、不验收。
- 不再跑后台巡检/四桶/`patrol.json`，不再生成旧文档；由负责人按用户触发用 `record-set` 收口，**`status` 的 `done`/`dropped` 只由用户拍板**（agent 完成工作只改 `statusLine`，并用提问卡请用户确认是否标记完成、提示也可直接在面板点状态按钮）。
- 面板里手动拖拽排序不持久化。
- 不自动发现新会话；成员来自薄记录。

## 开发

```bash
npm install
npx esbuild panel/src.js --bundle --format=iife --platform=browser --outfile=panel/main.js
node --test test/*.test.mjs
```

`panel/main.js` 要提交进仓库：OpenChamber 安装时不会替你编译。

## 许可

MIT

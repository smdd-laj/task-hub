# 快速开始（5 分钟）

> 目标：装好面板、本地状态服务、命令行和代理，建出第一件带薄记录的任务。全程不需要改业务仓库。

## 0. 前置

- OpenChamber **≥ 1.24**（Task Hub 是一个扩展，面板与本地状态服务由它提供）。
- Node.js **≥ 20**，`opencode` 命令在 `PATH` 里（服务的状态校准只调用它）。
- Windows 上 PowerShell 若禁止运行脚本，npm 用 `npm.cmd`。

## 1. 装扩展

OpenChamber → **设置 → 扩展** → 粘贴本仓库地址（或本地文件夹、ZIP）→ 添加。

2.0.0 清单只声明 `sessions` 能力与 service（只读接口 + 受控 `POST /task-worker`、`POST /task-links`、`POST /task-status`、`POST /task-order`、`POST /task-workers-order`、`POST /task-worker-update`、`POST /task-lead`、`POST /task-worker-remove`、`POST /operator-bootstrap`），已删除 `filesystem`/`prompt`：

- `sessions`：列项目和会话、打开聊天；宿主要求批准时批准这一项即可；
- 服务保留只读 `GET /health`、`GET /states`、`GET /board`、`GET /task-graph`，外加九个受控写入：`POST /task-worker`（面板分组头「新会话」：写入口不校验负责人（任何会话可用，`session` 仅作审计）+ `expectRev`，建会话并追加不写 role 的 worker，无 prompt/旧名册）、`POST /task-links`（面板链接区「管理链接」：同样只做数据校验，仅替换 `links`，经记录 schema 拒绝非法链接，body ≤64KB）、`POST /task-status`（详情头部四态状态按钮：同样只做数据校验，仅改 `status`：active/blocked/done/dropped，body `{taskId,session,expectRev,status}`）、`POST /task-order`（任务列表整项拖动排序：`{session, ids}`，任何会话，写 `board/order.json`）、`POST /task-workers-order`（成员行 `⋮⋮` 手柄拖动排序：`{taskId,session,expectRev,workerIds}`，同样只做数据校验，只重排 `workers[]`）、`POST /task-worker-update`（成员行「⋯」弹窗表单保存显示名/项目/目录：`{taskId,session,expectRev,workerId,patch}`，同样只做数据校验，`patch` 只允许 `label`（trim 后 1..120）/`project`（≤80）/`directory`（≤500，非空须绝对路径），未知键/越界/相对目录 400 `invalid-patch`，只改该成员）、`POST /task-lead`（成员行「⋯」弹窗「设为负责人」：`{taskId,session,expectRev,leadSessionId}`，同样只做数据校验，把该成员升为负责人并从 `workers[]` 移除（`promoted:true`），看板管家 400 `operator-cannot-be-lead`、已是负责人 409 `already-lead`；CLI `lead-set` 仍拒绝 worker `lead-is-worker`）、`POST /task-worker-remove`（成员行「⋯」弹窗「移出任务」：`{taskId,session,expectRev,workerId}`，同样只做数据校验，只摘掉 `workers[]` 登记，不删宿主会话，负责人 400 `cannot-remove-lead`）与 `POST /operator-bootstrap`（面板看板管家入口「新建看板管家」，用户点击触发，agent 不得自行调用：body `{session}` ≤16KB，先校验 body 再进 in-flight；白名单可读且探测无 live 且无 unknown 时新建 `看板管家` 会话到 `~/.task-hub/tasks` 并一次原子写回 `operators.json`（只清已确认失效条目（`SessionNotFoundError` 式 404），清完判 20 上限，30 秒钉 live）；201 `{ok:true,sessionId,operator,dropped}`，409 `operator-exists`+`{sessionId}`/`operators-unreadable`/`too-many-operators`，503 `host-unavailable`，502 `session-create-failed`，500 `write-failed`+`{sessionId}`）；旧写端点返回 `410 deprecated`。

从 1.x 升级：替换扩展后重载扩展并重启 service/OpenChamber；不再需要旧的 `~/.task-hub/**` 文件系统授权；只有宿主提示时才重新批准 `sessions`。

## 2. 装命令行 `taskhub`

```bash
git clone <this repo> task-hub
cd task-hub
npm link          # 或 npm install -g .
taskhub help
```

`taskhub` 是给任务协作会话用的受控命令（写入口不校验负责人/看板管家，`--session` 仅作审计）：`task-create`、`record-*`、`lead-set`（`taskhub lead-set --task <id> --session <新 ses> [--expect-rev N] [--dry-run]`：只换负责人 `leadSessionId`、不动 `workers[]`）、`worker-add`（一条龙：建 worktree + 建 worker 会话 + 追加薄记录 `workers`）、`worktree-create`（只建 git worktree，不记账）、`session-create`、`repo-list`、`operator-list`/`operator-add`/`operator-remove`（看板管家白名单，提权命令仅用户手动执行；面板看板管家入口无存活会话时由用户点击 `POST /operator-bootstrap` 新建并登记，agent 不得自行调用），以及只读的 `record-list`/`record-show`/`list`/`doctor`。它只写 `~/.task-hub/`，不碰业务仓库。

旧写命令已停用（`deprecated` 非 0，不要调用）：`board-add`、`repo-record`、`member-add`、`coordinator`、旧 `task-create --repos` 写法、`board-gen`。已移除：`task-show`、`overview`、`check`、`record-migrate`、`record-export-legacy`（旧 `tasks.json` 与 legacy 任务目录已删除，代码不再有 legacy 读取/迁移/导出）。

## 3. 登记仓库

首次使用时创建 `~/.task-hub/repos.json`（没有就新建）：

```json
{
  "repos": [
    { "alias": "cashier", "path": "D:\\work\\cashier", "base": "master", "label": "收银端" },
    { "alias": "micro",   "path": "D:\\work\\jonglfow-micro", "base": "master", "label": "微服务" }
  ]
}
```

- `alias` 供 `taskhub repo-list` 与 `taskhub worktree-create --repo <alias>` 使用（`task-create` 不再接收 `--repos`）。
- `base` 只写**该仓主分支**。`develop`、`dev`、`test`、`release` 都是合并目标，不是起分支的基线。

## 4. 装代理与技能

```bash
node scripts/install-integrations.mjs --main-agent "build"
# 需要通用开发流水线时再加 --preset full
```

把 `build` 换成你实际使用的主代理名（OpenCode 里 `agents/*.md` 的主角色名）。

它会把下面这些装进 `~/.config/opencode/`：

| 来源 | 落点 | 作用 |
|---|---|---|
| `integrations/opencode/agents/信箱调度.md` | `agent/信箱调度.md` | 负责人（lead）：用 `taskhub record-*` 维护薄记录、按需收口、派单 |
| `integrations/opencode/agents/看板管家.md` | `agent/看板管家.md` | 看板管家（operator）：统一看板入口/接单建任务、只读查所有任务；维护任意任务 links/workers/状态（写入口不校验负责人/看板管家，任何会话可用、`session` 仅作审计；不读不改业务代码、不代替负责人报进展、不自行登记） |
| `integrations/opencode/agents/worktree-builder.md` | `agent/worktree-builder.md` | 建 git worktree 并顺手建会话（不写记录） |
| `integrations/opencode/agents/看板操作.md` | `agent/看板操作.md` | 已退役（2026-12-22），保留为停用说明 |
| `integrations/opencode/skills/task-board/SKILL.md` | `skills/task-board/SKILL.md` | 已退役（2026-12-22），保留为停用说明 |

`--preset full` 还会装 `agents-full/` 下的开发流水线代理。已有同名文件默认跳过；加 `--force` 覆盖，覆盖前会留 `.bak-时间` 备份。先 `--dry-run` 看清单。

**装完重启 OpenChamber**：代理和技能在会话启动时加载，旧会话不会中途长出来。

## 5. 建第一个任务

```bash
taskhub task-create --title "示例：把 X 接进来" --goal "做完什么" --accept "怎样算完成"
```

它会建最小任务目录 `~/.task-hub/tasks/<id>/`（只建目录，不生成旧文档）、注册 OpenChamber 项目、建负责人会话（默认代理 `信箱调度`，标题 `负责人 · <title>`）、写首版薄记录 `~/.task-hub/board/tasks/<id>.json`（`status=active`、`statusLine=待负责人补写`、`workers=[]`）。

**单项目任务复用已有编排会话当负责人**（如 `分档开发主代理` 会话，不再单独建协调会话、也不注册空任务项目）：

```bash
taskhub task-create --title "示例：把 X 接进来" --goal "做完什么" --accept "怎样算完成" --lead-session ses_xxxxxxxx
```

`--lead-session` 只校验 ses 格式（不探测会话是否存在），不调用建会话、不注册项目，仍建任务目录+首版薄记录（`leadSessionId` 直接用该值）；不能与 `--agent` 同给（`bad-arg`）；`leadSessionId` 创建时定、事后只能用 `taskhub lead-set --task <id> --session <新 ses>` 更换（`record-set` 仍不可改；只换 lead、不动 `workers[]`）。返回 JSON 含 `reusedLead: true`、`projectId: ""`、`via: ""`。

打开 Task Hub 面板，应看到该任务与它的负责人会话；之后用记录里的 `workers[]` 展示成员。读写与更新记录：

```bash
taskhub record-show --task task-xxxxxx
taskhub record-set --task task-xxxxxx --session ses_xxx --expect-rev 1 --line "现在到哪了" --status active
```

新增 worktree + worker 一步完成（推荐）：

```bash
taskhub worker-add --task task-xxxxxx --session ses_xxx --repo cashier --branch feature/xxx --project cashier --expect-rev 1 --dry-run
taskhub worker-add --task task-xxxxxx --session ses_xxx --repo cashier --branch feature/xxx --project cashier --expect-rev 1
```

它只校验 `--session` 的 `ses_` 格式（仅作审计）、按 `worktree-create` 同款规则建 git worktree、在 worktree 目录建 worker 会话（默认代理 `分档开发主代理`，标题默认 `<taskId> · <label || branch>`）、把 `{sessionId,label,project?,directory}` 追加进薄记录 `workers`（`rev+1` + 备份；不写旧 `role`）；不写旧文档。也可分步：`worktree-create`（只建 git worktree）+ `session-create` + `record-set --workers-json`。

面板一共有九个受控写入端点，落在 7 个 UI 入口上（成员行「⋯」弹窗表单一个入口内含保存 `POST /task-worker-update`、设为负责人 `POST /task-lead` 与移出 `POST /task-worker-remove` 三个端点；面板头部看板管家入口在无存活会话时显示「新建看板管家」，用户点击提交 `POST /operator-bootstrap`）：分组头「+」、详情底部链接区「管理链接」、详情头部四态状态按钮、任务列表整项拖动、成员行 `⋮⋮` 手柄拖动、成员行「⋯」弹窗、面板头部看板管家入口。分组头「+」只要该组能解析出绝对目录即可用（写入口不校验负责人/看板管家，任何会话可用）；点击展开内联表单（标题、代理下拉、可选显示名；无角色、无初始消息），提交 `POST /task-worker`（带 `session` 仅作审计 + `expectRev` 数据校验）后刷新 `/board` 并跳到新会话。失败显示错误码；若会话已建但记录未写，会提示复制 sessionId 以便 `record-set` 补救。看板管家入口按 `GET /board` 的 `runtime.operatorsLive={checked,live,stale}` 二态（逐会话 `GET /api/session/<id>` 探测：200→live；仅 `SessionNotFoundError` 式 404 判 stale；其它失败→unknown，`checked=false` 不判失效）：有存活→点击跳转 `live[0]`；探测成功且无存活→「新建看板管家」；未 checked→回落白名单首个会话（空则「新建」）并附宿主探测不可用提示。「新建看板管家」点击后防连点，提交 `{session: S.me}`：成功 201 → 提示并先跳新会话再刷新 `/board`（新会话 30 秒内钉为 live）；`operator-exists` → 刷新后跳 `data.sessionId`；其它失败 toast 错误码/detail，带 `data.sessionId` 时附手动 `taskhub operator-add --session <id>` 提示。

链接区「管理链接」任何会话可用（常显「管理链接」入口；即使当前无链接也显示该块以便添加）：内联编辑逐条 label/href + 删除/添加，保存提交 `POST /task-links`（`{taskId, session, links, expectRev}`，label 1..80、href `http(s)://` 或单 `/` 且 ≤1000、最多 20 条；客户端先做基本校验，以服务端为准），成功刷新 `/board` 并关闭编辑，失败保留编辑内容并显示错误码/detail；全部删完可保存空数组。链接规范见 `magpie-rules/opencode/task-collab.md` 第十节「任务链接（links）规范」。

状态按钮：详情头部状态标签旁四态按钮（进行中/阻塞/已完成/已废弃，当前态高亮），任何会话可点（仅请求中禁用防连点）；提交 `POST /task-status`（`{taskId, session: S.me, expectRev: task.rev, status}`），请求中按钮禁用防连点；成功提示「状态已更新」并刷新 `/board`（任务移到对应页签），失败 toast 错误码/detail 保留原状态。CLI `record-set --status` 仍可用。

拖动排序：任务列表整项可拖动（手动排序时 `draggable`，拖动自动切手动排序），drop 提交 `POST /task-order`（`{session: S.me, ids}`），失败恢复原顺序并 toast，成功刷新 `/board`；任务详情成员行左侧 `⋮⋮` 手柄（非负责人成员；负责人行不显示）拖动，仅同一分组内可 drop，提交 `POST /task-workers-order`（`{taskId, session: S.me, expectRev: task.rev, workerIds}`），成功刷新 `/board`，`rev-conflict`/`record-not-found` 先刷新再提示。成员行尾「⋯」（负责人行不显示）弹出居中模态框（半透明遮罩，点「取消」/点遮罩/按 Esc 关闭，请求中忽略关闭）：字段为显示名、项目、目录（预填当前值），主按钮「保存」把三个字段一次提交 `POST /task-worker-update`（`patch:{label,project,directory}`，空串清空，不做路径存在性检查），底部「设为负责人」`POST /task-lead`（`{taskId, session: S.me, expectRev: task.rev, leadSessionId: member.sessionId}`：把该成员升为负责人并从 `workers[]` 移除；成功关闭弹窗并刷新 `/board`，`already-lead`/`operator-cannot-be-lead` 直接 toast 错误码+detail）与「移出任务」（红色、两步确认后 `POST /task-worker-remove`，只摘登记、**不删会话**，确认态旁有「取消」）；请求中禁用按钮，成功刷新 `/board`，`rev-conflict`/`record-not-found`/`worker-not-found` 先刷新再提示并保留输入。详情区「目标/验收/约束」默认收起为折叠小节（标题行箭头 + 首行摘要，点击展开；展开状态按任务记，切会话不清；`statusLine` 常显不变）。

看板管家（operator）：白名单 `~/.task-hub/operators.json`（`{version:1, operators:[{sessionId,label,addedAt}]}`，上限 20，坏文件不放行）；`taskhub operator-list` 只读，`taskhub operator-add --session <ses> [--label <s>]` / `taskhub operator-remove --session <ses>` 是**提权命令，仅用户手动执行；agent 不得自行登记/移除**。写入口不校验负责人/看板管家：任何会话都可对任意任务写（`record-set`/`worker-add`/面板 `/task-worker`/`/task-links`，仍带 `expectRev`/原子写/备份，`record-set` 不能改 `leadSessionId`、换负责人可用 `taskhub lead-set`（只换 lead、不动 `workers[]`）或面板弹窗「设为负责人」`POST /task-lead`（把该成员从 `workers[]` 移除））；`/board` 的 `runtime.operators` 列出白名单、`runtime.operatorsLive={checked,live,stale}` 给存活判定（逐会话探测：200→live；仅 `SessionNotFoundError` 式 404 判 stale；其它失败→unknown，`checked=false` 不判失效），面板头部看板管家入口据此二态：有存活→跳转；探测成功且无存活→「新建看板管家」（用户点击 `POST /operator-bootstrap`：新建 `看板管家` 会话到 `~/.task-hub/tasks` 并一次原子写回白名单、只清已确认失效条目、成功 30 秒钉 live；agent 不得自行调用）；未 checked→回落白名单首个会话（空则「新建」）并附宿主探测不可用提示；写按钮不再按权限禁用。看板管家不读不改业务代码、不设计方案/评审、不代替负责人报进展；与 lead 分工见 task-collab「看板管家（operator）」节。

任务详情头部另有「详情 | 执行图」tab：执行图只读调用 `GET /task-graph?task=<id>`（薄记录 lead/workers 骨架 + 宿主会话按 `parentID` 找到的多级后代，跨目录不限，受宿主最近 500 条限制；宿主不可用时仍 200 + `degraded:true` 仅骨架），展示负责人卡、可折叠编排分组与子代理行，支持「仅执行中」「显示历史会话」（24h 规则），双击负责人/分组头/子行跳会话；不显示步数、不改记录。

只读检查（不写文件、不 fetch、不切分支）：

```bash
taskhub record-list --status active
taskhub record-show --task task-xxxxxx
taskhub list --active
taskhub doctor
```

`record-list`/`record-show` 读薄记录；`list` 列薄记录，`doctor` 另含孤儿任务目录（`/board` 也不再返回 legacy 字段）。

## 6. 跑一轮收口

打开「信箱调度」会话，发：

```
收口 task-xxxxxx
```

它会用 `taskhub record-show` 读薄记录，结合成员会话状态/消息与本轮回执，按需归类（在跑 / 可推进 / 等你定 / 已完成），只对可推进/未开工的派单或催办，有出处的结论用 `taskhub record-set` 写进薄记录（`statusLine`/`status`/`workers`/`links`）。**`status` 的 `done`/`dropped` 只由你拍板**：它做完只会把现状写进 `statusLine`，并用提问卡问你是否标记完成；要标记就在面板点状态按钮，或直接说「完成 / 收口」（→ `done`）/「关掉 / 废弃」（→ `dropped`）。它不再读 `HEAD.md`/`SUMMARY.md`/`progress`，也不写 `patrol.json`/`state/dispatch`、不跑 `board-gen`；旧文件原地冻结只读。

派单与回投（2026-12-22 协议）：派单写 `【回话】coordinator=<ses>` 与补发句；`returnResult` 只覆盖首回合；worker 首回合先回 `[INTERIM]`，子代理返回后必须用跨会话工具 `session.send` 补发一次 `[FINAL]` 回协调；子代理只回报父会话。协调收 `[FINAL]` 核验证据后再 `record-set` 收口（`statusLine`；`done`/`dropped` 仅用户拍板）。

## 7. 旧数据清理

- 旧 `~/.task-hub/tasks.json` 与 legacy 任务目录已删除；代码不再有 legacy 读取/迁移/导出，`/board` 不再返回 `legacy` 字段；`task-show`/`overview`/`check`/`record-migrate`/`record-export-legacy` 命令已移除。
- 旧介质：`HEAD.md`/`SUMMARY.md`/`RUNBOOK.md`/`DECISIONS.md`/`progress/`/`buckets.json`/`patrol.json`/`state/dispatch` 不再要求/不再生成，任务目录里若仍有残留则原地冻结只读不删；旧 11239 Web 站点与 `board-data.js`/`status.js`/`panel-data.js` 冻结只读；不再写 HTML 看板。

## 8. 把仓库地址丢给 AI

新同事只需把仓库地址和下面这段发给 AI：

> 读这个仓库的 `docs/AGENT-PROMPT.zh-CN.md`，按里面的约束帮我把 Task Hub 装起来；每步先给命令和预期输出，写入前先 dry-run。

详见 [`AGENT-PROMPT.zh-CN.md`](AGENT-PROMPT.zh-CN.md)。

# Task Hub 设计（v2.0：薄记录 + 只读面板 + 受控写入）

> 当前口径以本文件为准。v1 的「共享进度目录 + `tasks.json` 名册 + `board-gen` Web 看板」设计已退役，历史摘要见文末附录。

## 1. 目标与边界

- 一件任务有一个**负责人会话**（`leadSessionId`）和若干**成员会话**（`workers[]`）。
- 唯一真源是薄记录 `~/.task-hub/board/tasks/<id>.json`；面板只读展示，受控写入九个入口：分组头「+」新会话（`POST /task-worker`，写入口不校验负责人（任何会话可用，`session` 仅作审计）+ `expectRev`，建会话并追加不写 role 的 worker；不写 prompt/旧名册/旧文档）、链接区「管理链接」（`POST /task-links`，同样只做数据校验，仅替换 `links`）、详情头部四态状态按钮（`POST /task-status`，同样只做数据校验，仅改 `status`：active/blocked/done/dropped）、任务列表整项拖动排序（`POST /task-order`，`{session, ids}`，任何会话，写 `board/order.json`）、成员行 `⋮⋮` 手柄拖动排序（`POST /task-workers-order`，`{taskId,session,expectRev,workerIds}`，同样只做数据校验，只重排 `workers[]`）、成员行「⋯」弹窗表单（显示名/项目/目录 + 保存/取消：保存三个字段一次提交 `POST /task-worker-update`，`{taskId,session,expectRev,workerId,patch}`，同样只做数据校验，`patch` 只允许 `label`/`project`/`directory`，只改该成员；「设为负责人」`POST /task-lead`，`{taskId,session,expectRev,leadSessionId}`，把该成员升为负责人并从 `workers[]` 移除（CLI `lead-set` 仍拒绝 worker，`lead-is-worker`）；「移出任务」两步确认后 `POST /task-worker-remove`，`{taskId,session,expectRev,workerId}`，同样只做数据校验，只摘掉 `workers[]` 登记，不删宿主会话、不动 `leadSessionId`）、面板看板管家入口「新建看板管家」（`POST /operator-bootstrap`，用户点击触发：白名单为空或无任何存活会话时建 `看板管家` 会话并原子写回白名单、清已确认失效条目；agent 不得自行调用）。写入口不校验负责人/看板管家：任何会话可用（面板按钮 / CLI 均可），`session` 只作审计；保留 `expectRev` 并发保护（409 `rev-conflict`）与 `cannot-remove-lead` 等数据约束。看板管家白名单 `~/.task-hub/operators.json`（`operator-list/add/remove` 仅用户手动执行，agent 不得自行登记）不再拥有写权限特权，只保留职责（建任务/初始化/只读/维护元数据）。`/board` 额外给 `runtime.operatorsLive={checked,live,stale}`：逐会话探测（200→live；仅 `SessionNotFoundError` 式 404 判 stale；其它失败→unknown，`checked=false` 不判失效）；面板入口二态：有 live 跳转、探测成功且无 live→「新建看板管家」、未 checked→回落白名单首项（空则「新建」）并附宿主探测不可用提示。
- 看板只保留 OpenChamber 的 Task Hub 面板（旧 UI 交互：页签、搜索、排序、活跃会话、待回答、详情、跳转；详情头部新增「详情 | 执行图」tab，执行图只读 `GET /task-graph`）。
- 不跨会话发信，不做 Web 站点/HTML（除非用户主动要求），旧看板站点冻结只读。

## 2. 薄记录契约

路径：`~/.task-hub/board/tasks/<id>.json`，单文件 UTF-8 ≤16 KB，`version` 固定为 `1`，未知字段拒绝。

```json
{
  "version": 1,
  "id": "task-xxxxxxxx",
  "title": "二维码生成对接",
  "goal": "……",
  "acceptance": "……",
  "constraints": ["……"],
  "status": "active",
  "statusLine": "一句话现在到哪",
  "leadSessionId": "ses_...",
  "workers": [
    { "sessionId": "ses_...", "label": "微服务 - 回调排查", "project": "jonglfow-micro", "directory": "D:\\work\\jonglfow-micro--worktrees\\callback", "role": "main" }
  ],
  "links": [{ "label": "MR 123", "href": "https://..." }],
  "createdAt": 1790000000000,
  "updatedAt": 1790000000000,
  "rev": 1
}
```

字段约束：

- `id` 匹配 `^task-[a-z0-9-]+$`；`status` 为 `active`/`blocked`/`done`/`dropped`。
- `title` ≤200，`goal`/`acceptance` ≤2000，`statusLine` ≤200；`constraints` ≤20 条、每条 ≤300。
- `leadSessionId` 匹配 `^ses_[A-Za-z0-9]+$`。
- `workers` ≤30；`sessionId` 必填、不得等于 lead、不得重复；`label` ≤120、`project` ≤80、`directory` 可省略或绝对路径 ≤500、`role` 为 `main|helper`。
- `links` ≤20；`label` 1..80；`href` ≤1000 且仅接受 `http(s)://` 或单斜线站内路径（拒绝 `//`、`/\`、`javascript:` 等）。

## 3. 写入模型（任何会话可写、原子写、无锁）

- **写入校验**：不校验负责人/看板管家——**任何会话可用**（面板按钮 / CLI 均可），`session` 只作审计记录（必填、只校验 `ses_` 格式，缺/坏 400 `bad-session` / `missing-fields`）；负责人仍是任务执行与状态责任人，但不是写通行证。`taskhub record-set --task <id> --session <ses>` 更新与创建都只做数据校验；创建需 `--create` 且必须带 `--session`（创建时 `--session` 即 `leadSessionId`，看板管家会话仍不能借 `--create` 把自己写成 lead）。`--json` 不得改 `id`/`leadSessionId`/`rev`/`createdAt`/`updatedAt`，未知字段拒绝；成功输出含 `by: <session>`（审计会话 id）。保留 `--expect-rev` 并发保护、`rev` 自增、写前备份与原子替换。
- **无锁**：不做文件锁；依靠单写者纪律 + `rev` + 原子替换。先备份上一版到 `~/.task-hub/board/backup/<id>.bak`，写临时文件后 rename 原子替换，回读校验；`rev` 自增、`updatedAt` 更新。`--expect-rev N` 不匹配即拒绝，防覆盖更新。
- **读**：`record-list [--status ...]`、`record-show --task <id>` 只读；坏记录/坏文件名只报告错误，不删除、不改写。`list` 只读列薄记录；`doctor` 读薄记录 + 孤儿任务目录。
- **新任务**：`taskhub task-create --title ... --goal ... --accept ... [--constraints-json ...] [--dir ...] [--lead-session <已有 ses>] [--dry-run]` 建最小任务目录（仅目录，必要时加可选 `deliverables/`）、写首版记录（`status=active`、`statusLine=待负责人补写`、`workers=[]`）；默认注册 OpenChamber 项目并建负责人会话（`负责人 · <title>`，默认代理 `信箱调度`）。给 `--lead-session` 时复用已有编排会话当负责人：不建会话、不注册空任务项目，只校验 ses 格式（不探测存在性），不可与 `--agent` 同给；`leadSessionId` 创建时定，事后只能用 `taskhub lead-set --task <id> --session <新 ses>` 更换（`record-set` 仍不可改）；只换 lead、不动 `workers[]`。不生成任何旧文档。
- **工作树/会话**：`worktree-create` 只建 git worktree，不写名册或记录；`session-create` 只建会话；成员由任意会话用 `record-set --workers-json` / `worker-add` 写进薄记录。

## 4. 服务与面板（只读 + 受控写入）

- **service** 保留只读端点：`GET /health`、`GET /states`、`GET /board`、`GET /task-graph`（另有 SSE/CLI 状态校准），以及九个受控写端点：
  - `POST /task-worker`：请求体 JSON 白名单 `{taskId, session, title, directory?, agent?, label?, project?, expectRev?}`（未知字段 400、body ≤16KB）；校验 record 可读、`session` 必填且符合 `ses_` 格式（只作审计，400 `bad-session`）、`expectRev`（409 `rev-conflict`）、title/label/project/agent/directory（400，目录缺省为任务目录且须存在为目录）、占位记录校验；建会话走共享模块（`opencode` CLI → 宿主 HTTP `POST /api/session` 回退，带宿主 token 头），成功后追加 worker（不写 role）并 `writeRecordAtomic`（`expectRev` 原 rev、rev+1、备份）；失败响应保留旧记录并在 detail/字段里带已建 `sessionId` 与 `directory`；日志记 `by=<session>`（审计会话 id）。
  - `POST /task-links`：只接受 POST（否则 405 `method-not-allowed`）；请求体 JSON 白名单 `{taskId, session, links, expectRev?}`，body ≤64KB（超 413 `body-too-large`），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-worker`（`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500 / `bad-session` 400 / `bad-arg` 400 / `rev-conflict` 409）；`links` 必须为数组，候选记录 `{...existing, links}` 经 `validateRecord`（≤20 条、仅 `{label,href}`、label 1..80、href 1..1000 且 `http(s)://` 或单 `/`）失败 400 `invalid-links`（detail 带字段路径+原因）；仅替换 `links`，不改其它字段；`writeRecordAtomic`（`expectRev` 原 rev、rev+1/备份/回读）失败按 store 错误码（`rev-conflict` 409、其余 500）且旧记录不变；成功 200 `{ok:true, links, record:{rev, updatedAt}}`；日志只记 `task=… rev=… by=…`，不打印 token/链接正文。
  - `POST /task-status`：只接受 POST（否则 405 `method-not-allowed`）；请求体 JSON 白名单 `{taskId, session, expectRev, status}`，body ≤16KB（超 413 `body-too-large`），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-links`（`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500 / `bad-session` 400 / `bad-status` 400，只接受 `active|blocked|done|dropped` / `expectRev` 缺失 400 `missing-fields` 或类型错 400 `bad-arg` / 不匹配 409 `rev-conflict`）；候选记录 `{...existing, status}` 经 `validateRecord`，仅替换 `status`，其余字段与 `leadSessionId` 不变；`writeRecordAtomic`（`expectRev` 原 rev、rev+1/备份/回读）失败按 store 错误码（`rev-conflict` 409、其余 500）且旧记录不变；成功 200 `{ok:true, status, record:{rev, updatedAt}}`；日志只记 `task=… rev=… by=<session>`，不打印 token/白名单内容。
  - `POST /task-order`：只接受 POST（否则 405 `method-not-allowed`）；请求体 JSON 白名单 `{session, ids}`，body ≤16KB（超 413 `body-too-large`），坏 JSON/非对象/未知字段 400；`bad-session` 400；`ids` 必须为 ≤500 的唯一合法 task id 字符串数组，否则 400 `invalid-order`；规范化（不存在的 id 忽略，现有 records 未列出的按 id 升序追加到末尾）后 `writeBoardOrder` 原子写 `board/order.json`（`{version:1, ids:[...]}`，tmp+rename+回读），失败 500；成功 200 `{ok:true, order:[...]}`；日志 `task-order ok by=<session> count=…`。`GET /board` 读 `board/order.json` 排序（order 中存在的在前，其余按 id 升序追加；坏/缺文件忽略不影响 200）。
  - `POST /task-workers-order`：只接受 POST（否则 405）；请求体 JSON 白名单 `{taskId, session, expectRev, workerIds}`，body ≤16KB（超 413），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-status`（`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500 / `bad-session` 400 / `workerIds` 必须是当前 `workers` sessionId 集合的完整排列（长度相等、无重复、无未知）否则 400 `invalid-workers` / `expectRev` 缺失 400 `missing-fields`、非整数 400 `bad-arg`、不匹配 409 `rev-conflict`）；按 `workerIds` 重排 `workers[]`（保留 worker 对象其它字段，不增删），`validateRecord` + `writeRecordAtomic`（rev+1/备份/回读），失败按 store 错误码；成功 200 `{ok:true, record:{rev, updatedAt}}`；日志 `task-workers-order ok task=… rev=… by=<session>`。
  - `POST /task-worker-update`：只接受 POST（否则 405）；请求体 JSON 白名单 `{taskId, session, expectRev, workerId, patch}`，body ≤16KB（超 413），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-status`（`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500 / `bad-session` 400 / `expectRev` 缺失 400 `missing-fields`、非整数 400 `bad-arg`、不匹配 409 `rev-conflict`）；`workerId` 必须是 `workers[].sessionId` 之一（否则 404 `worker-not-found`）；`patch` 必须是非空对象，只允许 `label`（字符串，trim 后 1..120）/`project`（字符串 ≤80）/`directory`（字符串 ≤500，空串表示清空，非空须绝对路径：Windows 盘符或 `/` 开头，不做路径存在性检查）；未知键/类型错/越界/相对目录/空 patch 一律 400 `invalid-patch`（detail 带 `字段: 规则`，上限与 `scripts/board-store.mjs` 的 worker 校验一致）；候选记录 `{...existing, workers: 只把该 worker 换成 {...worker, ...patch}}` 经 `validateRecord` + `writeRecordAtomic`（rev+1/备份/回读），其它 worker 与 `leadSessionId` 不变；成功 200 `{ok:true, worker:{sessionId,label,project,directory}, record:{rev, updatedAt}}`；日志 `task-worker-update ok task=… worker=… rev=… by=<session>`，不打印 token/白名单内容。
  - `POST /task-worker-remove`：只接受 POST（否则 405）；请求体 JSON 白名单 `{taskId, session, expectRev, workerId}`，body ≤16KB（超 413），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-worker-update`；`workerId === leadSessionId` → 400 `cannot-remove-lead`（负责人是任务锚点，只能随任务状态/记录变），不在 `workers[]` → 404 `worker-not-found`；候选记录只从 `workers[]` 摘掉该条，`validateRecord` + `writeRecordAtomic`（rev+1/备份/回读）；**不删宿主会话、不动 `leadSessionId`**；成功 200 `{ok:true, removed:workerId, record:{rev, updatedAt}}`；日志 `task-worker-remove ok task=… worker=… rev=… by=<session>`。
  - `POST /operator-bootstrap`：第 8 个受控写入口（面板看板管家入口「新建看板管家」，用户点击触发；agent 不得自行调用）；Bearer、不校验负责人/看板管家、`session` 仅审计、无 expectRev、body ≤16KB，405/413/400/401 同现有；请求 JSON 白名单 `{session}`（未知字段 400 `unknown-field`，缺失/格式错 400 `bad-session`）；先完成 body 校验再进 in-flight，in-flight 去重只包业务段，成功/失败日志各记调用方自己的 `by=<session>`。业务顺序：① `readOperators()` 失败 → 409 `operators-unreadable`（不覆盖坏文件）；② `probeOperators(ids, true)`（未过期 pin 直接 live）：有 live（即使同时有 unknown）→ 409 `operator-exists` + `{sessionId: live[0]}`；③ 无 live 且存在 unknown → 503 `host-unavailable`（detail=错误码）；④ 全 stale 或无条目：确保 `~/.task-hub/tasks` 存在，用共享 `createSession(TASKS_ROOT, "看板管家", "看板管家", {opencode, runCli, getEndpoint})` 建会话，失败/非法 sid → 502 `session-create-failed`（不写）；⑤ `pruneAndAddOperator(sid, staleIds, "看板管家")` 一次原子写：只删 staleIds 内且当前存在的条目（并发 `operator-add` 的其它条目保留）、清完再判 20 上限、返回 `dropped` 为实际删除 id；`operators-unreadable`/`too-many-operators` → 409，`write-failed` → 500 `write-failed` + `{sessionId}`；⑥ 成功 `pinOperatorLive(sid, 30000)`、日志 `operator-bootstrap ok session=<sid> dropped=<n> by=<session>`、201 `{ok:true, sessionId, operator, dropped}`。
  - `POST /task-lead`：第 9 个受控写入口（成员行「⋯」弹窗「设为负责人」）；只接受 POST（否则 405 `method-not-allowed`）；请求体 JSON 白名单 `{taskId, session, expectRev, leadSessionId}`，body ≤16KB（超 413 `body-too-large`），坏 JSON/非对象/未知字段 400；校验顺序同 `/task-status`（`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500 / `bad-session` 400 / `expectRev` 缺失 400 `missing-fields`、非整数 400 `bad-arg`、不匹配 409 `rev-conflict`）；`leadSessionId` 缺失/格式错 400 `bad-session`；目标是看板管家白名单成员（`isOperator`）→ 400 `operator-cannot-be-lead`（文案同 CLI `lead-set`：`看板管家不能作为 lead，请改用普通会话`）；与当前 `leadSessionId` 相同 → 409 `already-lead`；候选记录 `{...existing, leadSessionId}`，若该会话在 `workers[]` 里则同时移除该条（保持 `workers[].sessionId != leadSessionId`，其它成员顺序保留；`promoted=true`），否则 `workers[]` 原样（`promoted=false`），经 `validateRecord` + `writeRecordAtomic`（rev+1/备份/回读）；成功 200 `{ok:true, taskId, rev, leadSessionId, promoted}`；日志 `task-lead ok task=… by=<session> promoted=<bool>`，不打印 token/白名单内容。CLI `lead-set` 仍拒绝 `workers[]` 里的会话（`lead-is-worker`）。
  - `GET /board` 实时拼装 records + errors + runtime（`runtime.operators` 为看板管家白名单 sessionId 列表；`runtime.operatorsLive = {checked, live, stale}`：`checked = 白名单可读 && 无 unknown`，checked 时按白名单顺序拆 live/stale，未 checked 时 `live=[]、stale=[]`；探测逐会话 `GET /api/session/<id>`（Bearer、2s 超时）：200→live；仅 404 且响应体 `_tag==="SessionNotFoundError"` 或 `message` 以 `Session not found` 开头（150ms 重试一次仍如此）→stale；其它 404/状态/超时→unknown；缓存成功 TTL 1500ms、unknown 退避 6500ms、in-flight 去重，pin 30s 内（含 force=true）直接按 live 返回；`/board` 的探测与 `refreshPending` 并行）；读失败/坏文件当 `[]` 且不影响 200；不再返回 `legacy` 字段，不落任何派生文件。
  - `GET /task-graph?task=<id>`（只读）：沿用全局 Bearer + 127.0.0.1；非 GET 405 `method-not-allowed`；`bad-task` 400 / `record-not-found` 404 / `record-unreadable` 500。骨架来自薄记录（`leadSessionId` + `workers[]` 顺序/label/project/directory 保留），宿主会话列表复用与 `/board` pending 共用的缓存（TTL 1500ms、in-flight 去重、2s 超时、失败退避 6500ms），按 `parentID` 递归挂出全部后代（多级、跨目录，孤儿忽略、同 session 不出两次）；节点字段 `sessionId/title/agent/model/outcome/time{created,updated}(ms)/directory/role(lead|worker|subagent)`（worker 另带 `label/project`）；标题 worker 用 label 优先，其余宿主 title 或回退 agent/短 id。返回 `{ok:true, taskId, generatedAt, degraded:false, lead:{...,children}, workers:[{...,children}]}`（递归 `children`）；宿主失败/超时仍 200，`degraded:true` + 简短 `hostError`，children 为空，不 500。不写记录/不改 `/board` `/task-worker` `/task-links`/旧端点。宿主会话列表上限 500 条，历史会话受此限制；不显示步数。
- **旧写端点停用**：`/tasks/save`、`/schedules`、`/createSession`、`/sendFile`、`/archiveTask`、`/registerProject` 一律返回 `410 deprecated`，不落盘。
- **状态来源**：订阅 OpenChamber 事件流；静默超过 30 秒回退 `opencode` CLI 校准（`STREAM_STALE_MS=30000`，CLI 轮询 4 秒），每个请求需 Bearer service token，只监听 `127.0.0.1`。
- **面板**：`host.serviceRequest GET /board` 取数；`host.onSessions` 接收会话实时快照（约 100ms 防抖），另有 30 秒 `listSessions` 全量校准兜底。`S.me` 来自 `host.onReady` 的 `ctx.session`，并订阅 `host.onSession` 随当前会话切换更新（空/相同 id 忽略，不同则更新 `S.me` 并重绘；本会话标签与审计 `session` 随之切换）。点负责人/成员调 `host.openSession` 跳转。详情成员按「项目 → worktree/分支 → 会话」两级分组：项目名取宿主项目 label（`host.listProjects` 存 `S.projects`，`resolveProject` 按归一化最长前缀匹配，worktree 目录 `<repo>--worktrees\<name>` 归到 `<repo>`，`projectTitle` 按尾部 ` · task-<id>` 剥离（标题内 `·` 保留）；未命中回落目录最后一段），每个项目一行可折叠标题（会话数在右侧，折叠状态记 `S.collapsedProjects`），项目下是原来的 worktree/分支组（显示目录最后一段，组 key 用归一化完整目录路径，避免同名目录撞展开/新建/拖动状态）。分组头「+」只要求组内能解析出唯一绝对目录即可用（写入口不校验负责人/看板管家，任何会话可用，`session` 只作审计），展开内联表单（标题/代理下拉/可选显示名；无角色、无初始消息），提交 `POST /task-worker`，成功后刷新 `/board` 并跳新会话；失败展示错误码/补救 sessionId。详情头部「详情 | 执行图」tab：执行图调用 `GET /task-graph?task=<id>`（切 tab、切任务、顶部刷新/30 秒兜底时拉），状态用 `S.live`/待回答叠 `outcome` 回退；按「负责人卡 → 竖线/分支 → 可折叠编排分组 → 虚线缩进子代理行」单列渲染，子代理行带角色短徽标与状态，24h 历史节点由「显示历史会话」控制，「仅执行中」保留 run/wait 节点与祖先链；双击负责人/分组头/子行 `gotoSession` 打开（沿用 `NO_SESSION` 兜底），单击行高亮；加载失败可重试，宿主降级显示骨架提示。详情链接区常显「管理链接」入口（任何会话可用）：内联逐条 label/href 增改删、保存/取消、保存中禁用，客户端做基本校验（非空/长度/URL 形态，不静默丢行），提交 `POST /task-links`（带 `S.me` 与 `task.rev`），成功刷新 `/board` 并关闭编辑，失败保留内容并显示错误码/detail；全部删完可保存空数组。面板 `S.operators` 来自 `/board` 的 `runtime.operators`，`S.operatorHealth` 来自 `runtime.operatorsLive`（缺失/非法回落 `{checked:false,live:[],stale:[]}`）；头部看板管家入口由 `operatorEntryMode(S.operators, S.operatorHealth)` 二态（`updateOperatorEntry`：jump → `operatorEntry` 文案，跳 `live[0]` 或未 checked 回落首项；create → `operatorCreate` 文案、`btn.disabled = S.operatorBusy`、点击 `submitOperatorBootstrap`；未 checked 时 title/aria 追加 `operatorProbeHint`）。`submitOperatorBootstrap` 防连点，POST `/operator-bootstrap` `{session: S.me}`；201 → toast `operatorCreated` + 先 `gotoSession(sessionId)` 再 `loadBoard(false)`（pin 30s，避免滞后 `/board` 把入口改回「新建」）；`operator-exists` → `loadBoard(false)` 后跳 `data.sessionId`；其它 → toast `code · detail`，带 `data.sessionId` 时附 `operatorOrphan` 提示；finally 复位 `S.operatorBusy` 并刷新入口。写按钮不再按权限禁用：任何会话都可新建会话、管理链接与切换状态；详情头部四态状态按钮（进行中/阻塞/已完成/已废弃，当前态高亮，`POST /task-status` 带 `{taskId,session:S.me,expectRev:task.rev,status}`，`S.statusBusy` 防连点，成功提示并 `loadBoard(false)` 刷新到对应页签，失败 toast 保留原状态；`taskOfRecord` 透传 `rev`）。拖动排序：手动排序（`S.sort === "manual"`）下任务列表整项 `draggable`（拖动切手动排序，drop 调 `reorderTasks` → `POST /task-order`，失败恢复 `S.ids` 并 toast，成功 `loadBoard(false)`）；成员行对非负责人成员显示 `⋮⋮` 手柄（仅同一分组内可 drop，调 `reorderWorkers` → `POST /task-workers-order`，`rev-conflict`/`record-not-found` 先刷新再提示，成功 `loadBoard(false)`）；成员行尾「⋯」（负责人行不显示）弹出居中模态框（`.modal-backdrop > .modal.worker-modal`，`S.workerMenuFor` 同一时刻只开一个，`S.workerMenuTaskId` 防串任务，切会话/切任务收起；点「取消」/点遮罩/按 Esc 关闭，`S.workerBusy` 时忽略关闭；打开/关闭清 `workerError`/`workerRemoveConfirm`）：字段为显示名（预填 `alias/title`）、项目、目录（空串清空，不做路径存在性检查），主按钮「保存」把三个字段一次提交 `POST /task-worker-update`（`patch:{label,project,directory}`），「取消」关闭；底部次级区有「设为负责人」`POST /task-lead`（`{taskId, session: S.me, expectRev: task.rev, leadSessionId: member.sessionId}`，成功关闭弹窗 + toast + `loadBoard(false)`，`rev-conflict`/`record-not-found`/`worker-not-found` 先刷新再提示并保留，`already-lead`/`operator-cannot-be-lead` 直接 toast 错误码+detail）与「移出任务」（两步确认后 `POST /task-worker-remove`，只摘登记不删会话，确认态旁给「取消」）；请求中 `S.workerBusy` 禁用按钮防连点，成功 `loadBoard(false)` 并提示，`rev-conflict`/`record-not-found`/`worker-not-found` 先刷新再提示且保留输入。详情区「目标/验收/约束」为默认收起的折叠小节（`infoBlock(label, text, key)`：标题行 `▸/▾` + 标题 + 首行摘要（>40 字截断加省略号），点击切换；展开状态按任务记在 `S.infoOpen`（`task.id + "\u0000" + key`），切任务/切会话不清，`loadBoard` 清掉已不存在任务的键；`statusLine` 常显不受影响）；`S.me` 切换清 `S.dragTaskId`/`S.dragId`/`S.dragGroupKey`；写请求带 `session: S.me`（审计）。面板「活跃」含负责人与成员；`runtime.pending`（主路径：面板每次 `/board` 刷新时 service 按约 1.5s TTL、超时 2s 从宿主 session metadata 的 `lead.digest.questions[]` 算未回答、`lead.answered[]`/`digest.answered[]` 排除，缺少行保留旧值、失败静默保旧值并退避约 6.5s；另有 30 秒兜底刷新 `loadBoard`+`refreshHost`）让有未回答 `lead.digest` 问题的负责人/成员显示「待回答」并带问题标题。
- **看板管家（operator）**：白名单 `~/.task-hub/operators.json`（`{version:1, operators:[{sessionId,label,addedAt}]}`，sessionId `^ses_[A-Za-z0-9]+$`，label 1..80 默认 `看板管家`，上限 20；坏 JSON/错形状不放行）；`taskhub operator-list` / `operator-add --session <ses> [--label <s>]` / `operator-remove --session <ses>`（原子写 tmp+rename；重复 add 更新 label 保留 addedAt）；**提权命令仅用户手动执行，agent 不得自行登记/移除**。看板管家不再拥有写权限特权：写入口任何会话可用（面板按钮 / CLI 均可），`session` 只作审计，保留 `expectRev` 并发保护，`record-set` 不能改 `leadSessionId`（换负责人可用 `taskhub lead-set`（只换 lead、不动 `workers[]`）或面板弹窗「设为负责人」`POST /task-lead`（把该成员从 `workers[]` 移除））；看板管家保留其职责——建任务/初始化（`task-create`）、只读查所有任务、维护任意任务看板元数据（按需用 `record-set`/`worker-add`/面板写入口，与其他会话同等），`status` 的 `done`/`dropped` 仍只在用户明确要求时可改；不读不改业务代码、不设计方案/评审、不代替负责人报进展。`/board` 的 `runtime.operatorsLive` 驱动入口二态：checked 且有 live → 跳到 `live[0]`；checked 且无 live →「新建看板管家」；未 checked → 回落白名单首项（空则「新建」）并附宿主探测不可用提示；探测逐会话 `GET /api/session/<id>`（200→live；仅 `SessionNotFoundError` 式 404 且 150ms 重试一次仍是→stale；其它 404/状态/超时→unknown，`checked=false` 不判失效；成功 TTL 1500ms、unknown 退避 6500ms、in-flight 去重、pin 30s 内含 force=true 直接 live）。`POST /operator-bootstrap` 只供面板「新建看板管家」用户点击触发（agent 不得自行调用；`operator-add/remove` 仍仅用户手动执行）：新建 `看板管家` 会话到 `~/.task-hub/tasks`，`pruneAndAddOperator` 一次原子写只清已确认 stale、清完判 20 上限、登记新会话并返回 `dropped`；成功后 `pinOperatorLive` 30s；会话建成写盘失败 500 `write-failed` + `{sessionId}`（不删会话，面板提示手动 `operator-add`）。
- **清单能力**：`package.json` 版本 `2.0.0`，`capabilities: ["sessions"]` + `service`；已删除 `filesystem` 与 `prompt`，面板不再读任务文件。

## 5. 事件与跨回合回投协议（2026-12-22 实测 P1–P8）

- `returnResult: true` 只覆盖 worker 的**首回合**；同一回合内做完的派单靠它自动回投，不要求对方再 `session.send`（避免双份）。
- 子代理完成后父主会话会自动收到 `background-result` 并进入新回合，但该回合 `FINAL` **不会**自动送到协调会话（P7 复现静默丢失）。
- 派单方派执行 worker 时须写 `【回话】coordinator=<ses_id>` 并写死补发要求：若本回合先结束（已回 `[INTERIM]`），子代理返回后必须用跨会话工具（`tools.openchamber` action `session.send`，parameters `{sessionId:"<coordinator ses_id>", prompt:"[FINAL] …"}`）补发一次最终回执回 coordinator；不能依赖 `returnResult`；只补发一次，不重复首轮内容；会话没有该工具则首回合写 `NO_CROSS_SESSION_TOOL`。
- 子代理只回报父会话，禁止直发协调；给子代理的指令写明「只回报父会话，不要跨会话发消息」。
- 协调接收侧：收 `[INTERIM]` 按在跑记录、不结案；超时无 `[FINAL]` 用 `session.status` + `session.messages` 查实际结果；收 `[FINAL]` 核验证据后才 `taskhub record-set` 更新并收口（`statusLine`；`status` 的 `done`/`dropped` 仅用户拍板）；`NO_CROSS_SESSION_TOOL` 走查 `session.messages` 取回。

## 6. 旧介质清理与冻结

- 旧 `~/.task-hub/tasks.json` 与 legacy 任务目录已删除；代码不再有 legacy 读取/迁移/导出，`/board` 不再返回 `legacy` 字段；`task-show`/`overview`/`check`/`record-migrate`/`record-export-legacy` 命令已移除（`unknown-command`）。旧写命令 `board-add`/`repo-record`/`member-add`/`coordinator`/旧 `task-create` 路径/`board-gen` 仍返回 `deprecated` 非 0；`worktree-create` 为纯 git。
- 旧七件套/巡检文件 `HEAD.md`、`SUMMARY.md`、`RUNBOOK.md`、`DECISIONS.md`、`progress/`、`buckets.json`、`patrol.json`、`state/dispatch` 不再要求、不再生成；任务目录里若仍有残留则冻结只读不删。
- 旧 Web 看板（11239 站点、`/board/`、`board-data.js`、`status.js`、`panel-data.js`）冻结只读，不维护、不验收；不再生成任何 HTML。

## 7. 文件结构

```
task-hub/
├── package.json            # openchamber 清单（version 2.0.0，capabilities sessions + service）
├── bin/taskhub.mjs         # taskhub CLI（record-* / task-create / worker-add / worktree-create / operator-* / list / doctor / deprecated guard）
├── scripts/board-store.mjs # 薄记录数据层（校验 / 原子写）
├── scripts/operators.mjs   # 看板管家白名单（~/.task-hub/operators.json 读写 / isOperator / pruneAndAddOperator 一次原子写）
├── scripts/create-session.mjs # 共享建会话（CLI + service；opencode CLI → 宿主 HTTP 回退）
├── scripts/worker-append.mjs  # 共享追加 worker 校验（CLI worker-add + service /task-worker）
├── service/main.js         # 本地状态服务（GET /health /states /board + 受控 POST /task-worker、/task-links、/task-status、/task-order、/task-workers-order、/task-worker-update、/task-worker-remove、/task-lead、/operator-bootstrap；旧写端点 410）
├── panel/                  # 面板（只读 GET /board + 新会话/管理链接/状态按钮/任务拖动/成员拖动/成员弹窗（编辑字段/设为负责人/移出）/看板管家入口新建九个受控写入口）
├── integrations/opencode/  # 代理与技能模板（core / full）
├── docs/                   # QUICKSTART / WORKFLOW / AGENT-PROMPT / AGENTS 等
├── test/                   # node --test 测试
├── README.md / README.zh-CN.md
├── DESIGN.md / RELEASE.md
└── LICENSE
```

## 8. 已知限制

- 面板里手动拖拽排序不持久化。
- 无 Web 看板/HTML 生成；旧站点冻结只读。
- 面板与服务不跨会话发信。
- 旧 `tasks.json` 与 legacy 任务目录已删除，无 legacy 读取/迁移/导出或回滚工具。

## 附录：v1 设计（已退役，仅历史参考）

v1 曾采用「共享进度目录（`HEAD.md`/`SUMMARY.md`/`progress/`/`DECISIONS.md`/`RUNBOOK.md`）+ `tasks.json` 名册 + `board.repos` 三级树 + `buckets.json`/`patrol.json` 巡检 + `board-gen` 生成的 Web 看板与 `status.js`/`panel-data.js`」方案，并依赖扩展的 `filesystem` 能力读任务文件。该方案及其命令/站点在 2.0.0 全部退役，旧文件只读；旧 `tasks.json` 与 legacy 任务目录已删除，代码不再有 legacy 读取/迁移/导出。

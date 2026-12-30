---
name: task-board
description: "[已退役 2026-12-22] 旧看板操作/上板流程（建任务、加项目、写 members/buckets、board-gen）已停用。新流程改用 taskhub task-create 与 record-* 薄记录；看板由 OpenChamber 面板（GET /board 只读展示 + 九个受控写入口：分组头「新会话」POST /task-worker、链接区「管理链接」POST /task-links、状态按钮 POST /task-status、任务列表拖动 POST /task-order、成员拖动 POST /task-workers-order、成员行「⋯」弹窗表单保存 POST /task-worker-update、成员行「⋯」弹窗设为负责人 POST /task-lead、成员行「⋯」弹窗移出 POST /task-worker-remove、面板看板管家入口「新建看板管家」POST /operator-bootstrap，写入口不校验负责人/看板管家（任何会话可用、session 仅作审计）+ expectRev；设为负责人 = 把该成员升为负责人并从 workers[] 移除；移出只摘登记不删会话；无 role/prompt/旧名册）。不要再按本技能执行旧命令。"
---

# task-board（已退役，2026-12-22）

本技能对应的旧流程已停用：

- 不再通过 `看板操作` 建任务/加项目/开会话/上板；
- 不再写 `tasks.json` 的 `members` / `board`（旧 `tasks.json` 与 legacy 任务目录已删除，代码不再有 legacy 读取/迁移/导出，`/board` 不再返回 `legacy` 字段），不编辑 `buckets.json`/`HEAD.md`/`SUMMARY.md`/`patrol.json`；
- 不再跑 `taskhub board-add`、`repo-record`、`member-add`、`coordinator`、`board-gen`（均返回 `deprecated` 非 0）或旧 `task-create --repos`；
- 不再生成/维护 `board-data.js`、`<task-id>/status.js`、`panel-data.js` tasks 行或任何看板 HTML；旧 11239 站点冻结只读。

## 改用

- 新任务：`taskhub task-create --title <t> --goal <g> --accept <a> [--constraints-json ...] [--lead-session <已有 ses>] [--dry-run]`（最小任务目录 + 首版薄记录；默认注册项目 + lead 会话（标题 `负责人 · <t>`），给 `--lead-session` 则复用已有编排会话当负责人、不建会话/不注册空项目，不可与 `--agent` 同给）。
- 面板：活跃含负责人与成员；负责人/成员有未回答的 `lead.digest` 问题卡或等待输入时显示「待回答」标签（service `runtime.pending`：主路径 `/board` 刷新时按约 1.5s TTL 读宿主 session metadata，失败静默保旧值退避约 6.5s；另有 30 秒兜底刷新 `loadBoard`+`refreshHost`）。
- 记录读写：`taskhub record-list [--status X]`、`taskhub record-show --task <id>`、`taskhub record-set --task <id> --session <ses> ...`（任何会话可写，`--session` 仅作审计）。
- 看板：OpenChamber Task Hub 面板（`GET /board` + `onSessions` + `openSession`；`runtime.operators` 列出看板管家白名单、`runtime.operatorsLive` 给出 `{checked, live, stale}` 存活判定：逐会话探测 `GET /api/session/<id>`，仅 `SessionNotFoundError` 式 404 判 stale，其它失败为 unknown 不判失效；受控写入口九个：分组头「+」→ `POST /task-worker`（任何会话且能解析绝对目录，`session` 仅作审计 + `expectRev`，无 role/prompt/旧名册），链接区「管理链接」→ `POST /task-links`（任何会话，同样只做数据校验，仅替换 `links`，最多 20 条且 label/href 受 schema 校验），详情头部状态按钮 → `POST /task-status`（任何会话，同样只做数据校验，仅改 `status` 四态 active/blocked/done/dropped），任务列表整项拖动 → `POST /task-order`（任何会话，写 `board/order.json`），成员行 `⋮⋮` 手柄拖动 → `POST /task-workers-order`（同样只做数据校验，仅同组重排 `workers[]`），成员行「⋯」弹窗表单保存 → `POST /task-worker-update`（同样只做数据校验，`patch` 只允许 `label`/`project`/`directory`，只改该成员），成员行「⋯」弹窗设为负责人 → `POST /task-lead`（同样只做数据校验，把该成员升为负责人并从 `workers[]` 移除），成员行「⋯」弹窗移出 → `POST /task-worker-remove`（同样只做数据校验，只摘登记不删宿主会话，负责人不可移出），面板看板管家入口「新建看板管家」→ `POST /operator-bootstrap`（用户点击触发：无存活会话时建 `看板管家` 会话并原子写回白名单、清已确认失效条目；agent 不得自行调用））；详情头部「详情 | 执行图」tab：执行图只读 `GET /task-graph?task=<id>`（薄记录骨架 + 宿主会话 parentID 后代，宿主失败降级 200 骨架，受宿主最近 500 条限制，不显示步数、双击跳会话、编排分组可折叠）。
- 详细口径见技能 `task-hub`、`magpie-rules/opencode/task-collab.md` 与 `{{TASK_HUB_HOME}}/tasks/AGENTS.md`。

如果你被派到旧流程任务：**不要执行旧命令**，如实回报 `deprecated：task-board 已退役，未执行；请改用 taskhub task-create / record-*`，把原派单需求交回负责人。

---
name: task-board
description: "[已退役 2026-12-22] 旧看板操作/上板流程（建任务、加项目、写 members/buckets、board-gen）已停用。新流程改用 taskhub task-create 与 record-* 薄记录；看板由 OpenChamber 面板（GET /board 只读展示 + 分组头受控「新会话」POST /task-worker，校验 leadSessionId+expectRev；无 role/prompt/旧名册）。不要再按本技能执行旧命令。"
---

# task-board（已退役，2026-12-22）

本技能对应的旧流程已停用：

- 不再通过 `看板操作` 建任务/加项目/开会话/上板；
- 不再写 `tasks.json` 的 `members` / `board`，不编辑 `buckets.json`/`HEAD.md`/`SUMMARY.md`/`patrol.json`；
- 不再跑 `taskhub board-add`、`repo-record`、`member-add`、`coordinator`、`board-gen`（均返回 `deprecated` 非 0）或旧 `task-create --repos`；
- 不再生成/维护 `board-data.js`、`<task-id>/status.js`、`panel-data.js` tasks 行或任何看板 HTML；旧 11239 站点冻结只读。

## 改用

- 新任务：`taskhub task-create --title <t> --goal <g> --accept <a> [--constraints-json ...] [--dry-run]`（最小任务目录 + 注册项目 + lead 会话 + 首版薄记录）。
- 记录读写：`taskhub record-list [--status X]`、`taskhub record-show --task <id>`、`taskhub record-set --task <id> --session <ses_lead> ...`（仅负责人写）。
- 看板：OpenChamber Task Hub 面板（`GET /board` + `onSessions` + `openSession`；唯一受控写入是分组头「+」→ `POST /task-worker`，仅负责人且校验 `leadSessionId`+`expectRev`，无 role/prompt/旧名册）。
- 详细口径见技能 `task-hub`、`rules/task-collab.md` 与 `{{TASK_HUB_HOME}}/tasks/AGENTS.md`。

如果你被派到旧流程任务：**不要执行旧命令**，如实回报 `deprecated：task-board 已退役，未执行；请改用 taskhub task-create / record-*`，把原派单需求交回负责人。

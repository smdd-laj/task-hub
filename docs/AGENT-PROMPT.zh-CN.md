# 给 AI 的启动提示词

> 新同事把仓库地址和下面整段发给 AI 即可。它是**约束**，不是让 AI 自由发挥的任务书。

---

你要帮我安装并使用 Task Hub 2.0（一个 OpenChamber 面板 + 本地状态服务 + 一组受控命令 + 代理）。

仓库：`<把仓库地址贴在这里>`

请先读这几份，再动手：

1. `README.zh-CN.md`
2. `docs/QUICKSTART.zh-CN.md`（安装步骤以它为准）
3. `docs/WORKFLOW.zh-CN.md`（薄记录、角色、写域与停点）
4. `DESIGN.md`（薄记录契约、服务与面板）

执行约束：

- **不要改任何业务仓库**。这个任务只动 OpenChamber 配置目录和 `~/.task-hub/`。
- **每一步先给命令、预期输出和失败时怎么办**，我确认后再执行写入。
- 会写文件的命令先加 `--dry-run`（`taskhub task-create`、`taskhub record-set`、`install-integrations.mjs` 都支持）。`board-add`/`repo-record`/`member-add`/`coordinator`/`board-gen` 已停用，不要调用；`task-show`/`overview`/`check`/`record-migrate`/`record-export-legacy` 已随旧 `tasks.json` 删除一起移除。
- 不要猜仓库别名、路径或分支名；缺信息就问我。
- 分支基线只写**该仓主分支**。`develop`、`dev`、`test`、`release` 都是合并目标，不是基线；禁止从 `test` 起分支。
- 装代理时用我的主代理名替换示例里的 `build`：
  `node scripts/install-integrations.mjs --main-agent "<我的主代理名>"`（需要开发流水线时加 `--preset full`）。
- 装完提醒我**重启 OpenChamber**，并说明为什么（代理和技能在会话启动时加载，旧会话不会中途长出来）。
- 扩展 2.0.0 只声明 `sessions` 能力 + 本地 service（只读接口含 `GET /task-graph` 与 `runtime.operators`/`runtime.operatorsLive` + 受控 `POST /task-worker`、`POST /task-links`、`POST /task-status`、`POST /task-order`、`POST /task-workers-order`、`POST /task-worker-update`、`POST /task-lead`、`POST /task-worker-remove`、`POST /operator-bootstrap`；`/board` 不再返回 `legacy` 字段），已无 `filesystem`/`prompt`；旧的 `~/.task-hub/**` 文件授权不再需要，宿主提示时只需批准 `sessions`。看板管家白名单 `~/.task-hub/operators.json` 由用户手动用 `taskhub operator-add/remove` 维护（agent 不得自行登记）；面板头部看板管家入口在无存活会话时可经用户点击 `POST /operator-bootstrap` 新建 `看板管家` 会话并登记（agent 不得自行调用）；`/board` 的 `runtime.operators` 列出白名单、`runtime.operatorsLive` 给出 `{checked, live, stale}`，写按钮不再按权限禁用。
- 最后给我一份清单：改了哪些文件、新增了哪些、哪些被跳过（已存在）、下一步做什么。

验收（做完逐条给我看）：

1. `taskhub help` 能列出命令（`record-*`、`task-create`、`worktree-create`、`list`/`doctor` 等）。
2. `taskhub repo-list` 能读到我登记的仓库；没有就先带我建 `~/.task-hub/repos.json`。
3. `taskhub task-create --title ... --goal ... --accept ...` 能建出最小任务目录与首版薄记录 `~/.task-hub/board/tasks/<id>.json`，面板能看到任务、负责人会话与成员；不生成旧文档。单项目任务可用 `--lead-session <已有 ses>` 复用编排会话当负责人（不新建会话、不注册空项目，仅校验 ses 格式）。面板详情有「详情 | 执行图」tab，执行图只读 `GET /task-graph?task=<id>`（薄记录骨架 + 宿主会话后代，宿主失败降级骨架，不写记录）。`taskhub operator-list` 可查看看板管家白名单（`operator-add/remove` 仅用户手动执行，agent 不得自行登记）；面板头部看板管家入口在无存活会话时显示「新建看板管家」，用户点击由 `/operator-bootstrap` 新建并登记（agent 不得自行调用）。
4. 「信箱调度」会话能跑一轮收口：`record-show` 取数、`record-set` 更新薄记录；不再写 `HEAD.md`/`SUMMARY.md`/`patrol.json`，不跑 `board-gen`，不生成 Web/HTML 页面。

我的环境：

- 主代理名：`<例如 build>`
- 任务板根目录：`<默认 ~/.task-hub>`
- 仓库清单：`<先给我看 repos.json，没有就按我给的仓库建>`

---

## 短版（只问装法时用）

> 这是 Task Hub 仓库：`<URL>`。请按 `docs/QUICKSTART.zh-CN.md` 帮我装好扩展（2.0.0，只批准 `sessions`）、本地状态服务（只读接口 + 受控 `POST /task-worker`、`POST /task-links`、`POST /task-status`、`POST /task-order`、`POST /task-workers-order`、`POST /task-worker-update`、`POST /task-lead`、`POST /task-worker-remove`、`POST /operator-bootstrap`）、`taskhub` 命令，以及 `信箱调度` / `worktree-builder` 代理（`看板操作` 与 `task-board` 已退役，仅保留停用说明）。写入前先 dry-run，装完告诉我改了哪些文件、要重启什么。

# 发布材料（Task Hub）

## Task Hub 1.9.14（2026-12-10）

任务卡右侧不再显示成员数，改为「活跃」按钮，点一下进正在跑的会话。

- **删除成员数**：`renderList()` 的 `.item-meta` 数字去掉（原来只是 `members.length`，看不出谁在跑，也不可点）。
- **新增「活跃」按钮**：仅当任务里存在正在跑的成员（`running` / `running-child`）时出现，文字固定「活跃」不带数字，悬停列出这些会话名；键盘 Enter / 空格同样可用。
- **单会话直达 / 多会话弹窗**：只有一个活跃会话时直接跳过去；多个时弹「活跃会话」面板，逐行显示会话名与状态，点一行进那个会话。
- **协调会话不参与**：`activeMembers()` 按 `coordinator` 排除协调会话，协调入口仍是点任务标题。
- **不影响看板数据**：只改面板渲染，不写 `tasks.json`、任务目录、`buckets.json` 与站点文件。

## Task Hub 1.9.13（2026-12-10）

网页看板生成器在任务缺少 `buckets.repos` 时回退读取 `tasks.json` 的 `board.repos`，不再只依赖 `buckets.json`；已有 `buckets.repos` 的任务行为不变。

- **`scripts/board-gen.mjs`**：新增 `tasks.json.board.repos` → `status.js.repos` 的回退映射，把任务成员按目录映射为长期四格与执行会话；回退 lane 补 `repo` 分组键，避免站点 `renderLanes()` 重复渲染。
- **已知限制**：站点 `board/task-board.js` 的 `LANE_LONG` 仍只静态覆盖 `jonglfow-micro` / `cashier`，其余仓库的长期四格需要前端另改；App 面板直接读 `tasks.json.board.repos`，不受影响。

## Task Hub 1.9.12（2026-12-07）

修掉「建任务时协调会话建不出来」的根因，并补两个面板入口。

- **`taskhub` 建会话不再依赖 opencode CLI**：`findOpencode()` 找不到时返回 `null`（以前返回字符串 `"opencode"`，`shell:false` 下必然 `spawnSync ENOENT`，报错只有一句 `create-failed`）。新增回退：CLI 不可用或失败时，POST 到 OpenChamber 自己的 `http://127.0.0.1:<desktopLocalPort>/api/session`（端口读 `settings.json`），输出带 `via: "cli" | "http"`。两条通道都生成真实会话 id；都失败才报错，不伪造 id。
- **新增 `taskhub coordinator`**：`--task <id> --session <ses>` 写 `coordinator` 并自动补进 `members`（role=main），`--none` 清空。以前没有任何命令能写这个字段，建任务失败后只能手改 `tasks.json`。
- **`taskhub` 主分发改为 `await`**：异步命令若漏 await，`ok()` 会拿到 Promise 并输出 `{}`。
- **执行基线可清除**：执行 → 基线行新增 `×` 按钮，三次点击确认（`×` → `确认 1/3` → `确认 2/3` → 执行），6 秒无操作自动复位。只把 `repo.baseline` 还原为初始占位，不动 members、不删会话、不碰目录；原绑在该 worktree 的成员自动归到「并行」。
- **并行分组可移除**：并行行新增同款三次确认按钮，把该目录下的成员从本任务名册摘掉（会话本身保留在侧栏）。并行行由成员目录推导，名册里没人就不再画出。
- **并行措辞修正**：并行与基线是平级关系，去掉「从基线拉出，做完合回基线」，改为「并行工作区，与基线平级，无隶属关系」。
- **「待回答」标签可跳转**：任务卡只显示短文本（多人时带数量），悬停显示完整会话名，点击跳到正在等答案的会话（协调会话在等待列表里时优先跳它）；键盘 Enter / 空格同样可用。

## Task Hub 1.9.11（2026-12-05）

移除对 OpenChamber 原生负责人（lead）的依赖，看板回到只读 Task Hub 账本。

- **账本行不再读 lead brief**：删掉 `renderLedger` 里探测 `~/.config/openchamber/leads/<coordinator>.md` 并补一个 `brief` 按钮的那段（`panel/src.js` 原 2607–2620）。账本行只留 HEAD / SUMMARY / DECISIONS / RUNBOOK 四项。
- **收窄文件权限**：`package.json` 的 `filesystem` 去掉 `~/.config/openchamber/leads/*.md`，扩展不再读得到负责人简报目录。
- **原因**：负责人机制尚不完善，用户决定先不用；看板不承担该能力的展示。

## Task Hub 1.9.10（2026-12-05）

新增看板图标 `icon.svg`（24×24、2px 描边），`contributes.panel.icon` 由 `links` 改为 `icon.svg`。

## Task Hub 1.9.9（2026-12-03）

把新人安装包从「三个协调角色」扩到「协调 + 通用开发流水线」。

- **脱敏后的通用人设**：`integrations/opencode/agents-full/` 新增 9 个——分档开发主代理、code-scout、solution-designer、design-reviewer、implementer、code-reviewer、commit-reviewer、explore、general。保留判档停点、独立审查不能自查、精力/工具/PowerShell 纪律、ownWork 回投回话纪律；路径与内部名词改为占位符。
- **信箱调度更新**：覆盖为带 lead 模式的新版，保留 `{{MAIN_AGENT}}` / `{{TASK_HUB_HOME}}`。
- **安装预设**：`scripts/install-integrations.mjs` 支持 `--preset core|full`（core 仍为 4 个文件，full 为 13 个），新增 `--workspace` / `--explain-cli` 与占位符 `{{CONFIG_DIR}}` `{{WORKSPACE}}` `{{EXPLAIN_CLI}}`。
- **文档**：新增 `docs/AGENTS.zh-CN.md`（角色总表、流水线图、依赖矩阵、安装与适配说明）与 `docs/dev-workflow.html`（可视化流程图）。

## Task Hub 1.9.8（2026-12-02）

1.9.5–1.9.8 四版，主题是「让看板自己把状态和待办说清楚」。

- **1.9.5 子忙状态**：成员会话自己跑完一轮、名下子代理仍在跑时，看板显示运行态而不是「✓ 上轮」。`stateOf` 的三处 done/idle 返回前先查 `S.busy`，优先级 等待 > 自身运行 > 子会话运行 > 完成/空闲。
- **1.9.6 槽位状态**：主检出 / test / develop / 并行这些槽位标题行补状态汇总（与仓库行、长期行一致），空槽不画。
- **1.9.7 等你定可看可跳**：任务卡内联显示首条待办；「等你定 N」徽章可点击，弹窗列出完整清单，底部「打开协调会话」一键跳转。
- **1.9.8 等你定手动处理**：明细弹窗每条待办带「完成」「取消」；点击移出该任务的 `needsUser`，并在 `buckets.json` 的 `resolved` 记一笔（标题 / done|cancel / 时间）；巡检下一轮保留 `resolved`，近 7 天同标题不重复列，除非有新证据（标题注明「上次已标记，但…」）。

## Task Hub 1.9.4（2026-11-27）

1.9.1–1.9.4 四连发，主题是「看板成为账本的视图」：文件一眼可达、状态不用点开、网页与面板同源。

- **1.9.1 账本行**：看板树顶部固定一排「账本」——HEAD / SUMMARY / DECISIONS / RUNBOOK，点开即读；协调会话有 lead brief（`~/.config/openchamber/leads/*.md`，已加入 filesystem 声明）时多一个 brief 入口。撤掉了错误的「本轮子会话」列表：看板只放任务与长期成员，子会话不进名册。
- **1.9.2 暗色修复与去重**：阅读窗 / 表单卡改用宿主真实变量（`--surface-elevated` / `--surface-foreground`），修掉暗色主题下白底浅字不可读的问题；账本行独立成条并带体积（超预算标红），有看板仓库的任务不再在文件芯片区重复列同一批文件。
- **1.9.3 任务卡状态**：「等你定 N」徽章（读任务目录 `buckets.json`，协调会话每轮巡检收尾覆盖写）、「只看等你定」过滤（重启保持）、HEAD「## 卡在哪」首行内联（10 秒缓存）。巡检提示词（中英）同步要求落 `buckets.json`。
- **1.9.4 卡点判定与网页入口**：「没有阻塞。」「无阻塞。」等否定开头识别为占位不再误报（「无法登录后台」等真卡点保留，英文同口径）；任务详情新增「网页看板」按钮，一键打开 `http://www.liaojieagentwork.com:11239/task-<id>/`（宿主不支持时退回复制网址）。
- **CLI：`taskhub board-gen`**（`--task <id>` / `--all` / `--dry-run` / `--site`）：网页看板数据从账本（tasks.json + HEAD/SUMMARY + buckets.json）生成，不再手写 `status.js`；v3 仓库分组保留；`panel-data.js` 只重写 tasks 区。生成器在 `scripts/board-gen.mjs`，**与 `bin/taskhub.mjs` 必须一起提交**（后者 import 前者）。
- **杂项**：`session-create` 的 agent 名单去掉已退休的「流式开发主代理」。

升级注意：重载扩展后生效；「等你定」徽章要等各任务下一轮巡检写出 `buckets.json` 才会出现。

## Task Hub 1.9.0（2026-11-21）

这一版把「能不能让新人用起来」补齐了，不只是面板本身。

- **新人安装包**：`integrations/opencode/` 带三个子代理（看板操作 / worktree-builder / 信箱调度）和技能 `task-board`；`scripts/install-integrations.mjs` 一键装进 `~/.config/opencode/`，支持 `--main-agent`、`--task-hub-home`、`--dry-run`、`--force`（覆盖前备份）。
- **上手文档**：`docs/QUICKSTART.zh-CN.md`（5 分钟装完）、`docs/WORKFLOW.zh-CN.md`（三级目录、角色、写域、一轮巡检、停点）、`docs/AGENT-PROMPT.zh-CN.md`（把仓库丢给 AI 时直接粘的约束）。
- **命令行**：`package.json` 增加 `bin.taskhub`，`npm link` 后即可用；新增 `npm run integrations:install` 与 `npm run integrations:dry`。
- **面板与命令**：1.8.67–1.8.76 的累积改动（三级目录、宿主建会话、长期四格、执行基线、默认收拢、状态收敛）一并入库。版本号从 1.8.76 升到 **1.9.0**。

升级注意：子代理和技能要重启 OpenChamber 才会加载；已存在的同名文件默认不覆盖。

## 一、提交到扩展列表

页面：https://openchamber.dev/zh/extensions/ 底部的「提交你的扩展」链接。
需要给的就是两样：**仓库链接** 和 **一句功能说明**。

一句说明（英文，列表里其它条目都是英文）：

> Task Hub — one task, many agent sessions, one shared progress folder.

中文备注（如果你在信里补一句）：

> 一件任务挂多个协作会话，共用一个进度目录；面板显示谁在跑、谁卡住，点名字直接跳进那个会话。

## 二、仓库

远端：`https://github.com/smdd-laj/task-hub`，主分支 `main`。本地工作目录 `D:\work\_tools\task-hub`。

```powershell
cd D:\work\_tools\task-hub
git fetch origin
git push origin main
```

建仓库时建议：

- 仓库名 `task-hub`，公开，MIT。
- 不要提交 `node_modules/`、`dist/`（`.gitignore` 已排除）。
- `panel/main.js` 必须提交：宿主不会替你编译。

## 三、发版包

`dist/task-hub-1.1.0.zip`（30KB），根目录直接是 `package.json`，面板脚本已构建。
已实测：用这个 zip 通过 `POST /api/guests` 安装返回 201，扩展识别为 `task-hub` 1.1.0。

重新打包：

```powershell
python C:\Users\HUAWEI\AppData\Local\Temp\opencode\repack.py
```

（脚本做两件事：用正斜杠重新压 zip，然后打安装接口验证。）

## 四、安装与权限

设置 → 扩展 → 文件夹 / ZIP / Git 地址。

会请求两项：

- `sessions`：列项目和会话、打开聊天。
- 文件模式 `~/.task-hub/**`：读写看板与进度目录。

没有 `prompt`、没有 `service`，所以不会替用户向任何会话发消息。

## 五、配套的 skill 与智能体

| 用途 | 文件 |
|---|---|
| 读写看板、进度目录约定、发信流程 | `~/.config/opencode/skills/task-hub/SKILL.md` |
| 一轮巡检：四桶分类、催办、汇总 | `~/.config/opencode/agent/信箱调度.md` |
| 旧入口（已迁移，保留重定向） | `skills/mailbox-ops`、`skills/mailbox-self` |

用法一句话：面板用来看和跳；skill 用来改 `tasks.json` 和写进度；`信箱调度` 用来看一轮谁该被推、谁在等用户。

## 六、已知限制（写进发布说明，别等用户踩）

- 面板不跨会话发信；「放入聊天框」只写当前输入框。
- 不显示每轮耗时：公开 SDK 拿不到 turn 起点。
- `~` 之外的路径（例如 D 盘）只记录不读取，面板会标 `external`。
- 扩展与 `tasks.json` 同时写会互相覆盖，后写者赢。

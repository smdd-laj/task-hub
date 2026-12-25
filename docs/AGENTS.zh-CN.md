# 角色总表与安装（AGENTS.zh-CN）

> 这份文档说明 Task Hub 自带的两组 Agent 人设：**协调组（core）** 和 **通用开发流水线（full）**。人设源文件在 `integrations/opencode/`，由 `scripts/install-integrations.mjs` 装进 OpenCode 配置目录。
> 人设是**约束**，不是让 AI 自由发挥的任务书。装完按第 5 节「适配说明」改掉属于你自己环境的部分。

---

## 1. 角色总表

模式：`primary` 能被你直接开成会话；`subagent` 只能被别的会话派出去。

### 1.1 协调组（core，默认安装）

| 角色 | 模式 | 什么时候派 / 用 | 产出 | 交给谁 | 停点 |
|---|---|---|---|---|---|
| `信箱调度` | primary | 协调/负责人会话：用 `taskhub record-*` 维护薄记录、按需收口、派单；也可被设为 lead 主导者 | 薄记录更新（`statusLine`/`status`/`workers`/`links`；`status` 的 `done`/`dropped` 仅用户拍板）、派单/催办、可选 `deliverables/` 成品 | 结论回给用户与各成员会话；建 worktree 可按需派 `worktree-builder` | 只有「等你定」且命中硬边界时才提问 |
| `看板管家` | primary | 看板管家（operator）：统一看板入口/接单建任务（`task-create`）、只读查所有任务；不再拥有写权限特权（写入口任何会话可用、`session` 仅作审计）；仍可维护任意任务 links/workers/statusLine（`status` 的 `done`/`dropped` 只在用户明确要求时改，看板对账只核对不改状态；`record-set`/`worker-add`/面板与其他会话同等）；不读不改业务代码、不设计方案/评审、不代替负责人报进展、不自行登记 operator；面板头部「新建看板管家」由用户点击触发 `POST /operator-bootstrap`，agent 不得自行调用 | 看板元数据写入、建任务/首版记录与 links、只读 `record-*`/面板/执行图 | 用户（看板入口）；不派子代理 | 需要用户拍板时用提问工具；不在白名单时请用户手动 `operator-add` |
| `看板操作` | subagent | 已退役（2026-12-22）：旧的建任务/加项目/写名册/上板流程不再使用；文件保留为停用说明 | 被派到时回报 `deprecated` 与改用命令，不执行旧命令 | 派单方（通常是 `信箱调度`） | 停下回报 |
| `worktree-builder` | subagent | 建一个仓库的一个 worktree 并顺手建会话（可多仓并行，同仓串行）；不写名册/薄记录 | `path` / `branch` / `head` / `session` | `信箱调度`（回来后由负责人 `record-set --workers-json` 更新记录） | 命令报错即回，不换基线不猜分支 |

### 1.2 通用开发流水线（full，`--preset full` 才装）

| 角色 | 模式 | 什么时候派 | 产出 | 交给谁 | 停点 |
|---|---|---|---|---|---|
| `分档开发主代理` | primary | 任何开发任务的入口：先判 R/S/M/L，再决定谁来做；R/M/L 只读勘察默认派 `code-scout` | 判档结论、改后对照表、两审结论（L 档含提交闸双结论）、建议 message | 用户；子代理派给下面各行 | 按档位 0 / 1 / 2 个 |
| `code-scout` | subagent | R / M / L 各档只读排查的默认派发角色（目标文件已由用户指名也先勘察；小范围定点、用户要求直读、派不出去、改后回读四种例外除外） | 结论 + `file:line`、调用链、可复用模式、未确认项 | `solution-designer` 或主代理 | 无（只读，证据够用即止） |
| `solution-designer` | subagent | 任务明确、需要一份可执行方案时 | 改前表（file:line）、步骤、风险、回滚、验证 | `design-reviewer` | 无（设计中的分叉写成「待确认」） |
| `design-reviewer` | subagent | 方案需要独立审查时（仅 L 档；无架构权衡、单文件小改时不派） | 通过 / 有条件通过 / 驳回 + 问题清单 + 规范问题 + 审查交代 | 主代理 → 用户 | 无（只审不改） |
| `implementer` | subagent | 方案或改前表已确认，动手落码时 | 逐文件改动说明、方案符合度核对表、自查结果 | 主代理；代码交 `code-reviewer` | 无（不 commit、不 push） |
| `code-reviewer` | subagent | 改完、提交前 | 通过 / 问题清单（`file:line`）+ 方案要点核对表 + L 档提交闸双结论（同一次调用两份结论） | 主代理 | 无（只读） |
| `commit-reviewer` | subagent | 用户点名时单独派的提交闸（L 档默认并入 `code-reviewer` 同一次调用的「代码审查 + 提交闸」双结论） | 可提交 / 阻断 + 原因 + 建议 message + 流程提醒 | 主代理 → 用户确认 | 无（不 stage、不 commit） |
| `explore` | subagent | 轻量只读勘察，不需要完整的勘察报告结构 | 结论 + `file:line` | 主代理 | 无 |
| `general` | subagent | 派单没写 `agent` 名时落到这里；通用执行 | 派单要求的产出，范围外记「额外发现」 | 主代理 | 无 |

---

## 2. 一条流水线

```
判档 ──R─── code-scout 只读勘察 → 只读结论（不落码、无停点）
 │
 ├──S─── 自己改 → 自查 → [停点1：确认提交] → commit/push
 │
 ├──M─── code-scout 勘察 → implementer 出改前表 → [停点1] → implementer 实施 → code-reviewer 审 → [停点2：确认提交] → commit/push
 │
 └──L─── code-scout 勘察 → 方案(改前表) → design-reviewer 审 →（涉表结构/DDL：建表规范专职环节先出表结构与列映射清单）
          → [停点1：冻结改前表] → implementer 实施 → code-reviewer 审 + 提交闸双结论 → [停点2：确认提交] → commit/push（merge 另算）
```

mermaid 版：

```mermaid
flowchart LR
  A[判档 R/S/M/L] -->|R| R0[code-scout 勘察] --> R1[只读结论]
  A -->|S| S1[自己改 + 自查] --> S2([停点1]) --> G[commit / push]
  A -->|M| M0[code-scout 勘察] --> M1[implementer 改前表] --> M2([停点1]) --> M3[implementer 实施] --> M4[code-reviewer] --> M5([停点2]) --> G
  A -->|L| L1[code-scout 勘察] --> L2[方案 = 改前表] --> L3[design-reviewer] --> L3b[表结构/DDL 先出表与列映射] --> L4([停点1 冻结]) --> L5[implementer 实施] --> L6[code-reviewer 审 + 提交闸] --> L7([停点2]) --> G
```

可视化版（历史文件，v1 口径，只读不改）：[dev-workflow.html](dev-workflow.html)（单文件，浏览器直接打开，离线可用；四色区分主会话 / 子代理 / 停点 / 提交）。

**可跳过**：

- R / S 档不落码流程，S 档不派任何子代理。
- M / L 档的「改前表」环节，可由派单方直接带着已冻结的表来，免掉勘察与出方案。
- L 档的勘察与方案审查，在「方案已冻结、单文件小改、无架构权衡」时可以不派 `design-reviewer`（此时方案须由用户或派单方拍板）。

**不可跳过**：

- **M / L 档改完必须有独立代码审查**（`code-reviewer`），且审查者不能是改这批代码的那个人。
- **L 档提交前必须有提交闸结论**：由 `code-reviewer` 同一次给出「代码审查 + 提交闸」两份结论；`commit-reviewer` 仅在用户点名时单独派。
- **停点**：S 档 1 个、M/L 档 2 个，落在「提交前」，L 档另有「方案冻结」。
- 没做独立审查的结论，只能写「自查」，不得写成「已审查」。

---

## 3. 依赖矩阵

人设本身只是提示词；下表是它引用到的东西。标「必需」的缺了人设跑不动，标「可选」的缺了只损失一部分能力。

| 角色 | 依赖 | 必需性 | 安装位置 |
|---|---|---|---|
| `信箱调度` | `taskhub` 命令（本仓） | 必需 | `npm i -g .` 或 `node bin/taskhub.mjs` |
| `信箱调度` | 薄记录目录 `~/.task-hub/board/tasks/<id>.json`、仓库清单 `repos.json` | 必需 | 薄记录由 `taskhub` 建任务/写入时创建；`repos.json` 按第 3 节自备；旧 `tasks.json` 与 legacy 任务目录已删除 |
| `信箱调度` | 协作契约（薄记录、回投协议、回执四行、提问权、派生会话） | 可选 | `<config>/magpie-rules/opencode/task-collab.md`（自备） |
| `信箱调度` | 技能 `task-board` | 已退役（2026-12-22） | 仅保留停用说明，不再依赖 |
| `分档开发主代理` | Agent Progress 工具 `agent_progress_report` | 可选 | 宿主插件；宿主没有就跳过，不写进度库、不编进度 |
| `分档开发主代理` / 各审查与实施角色 | 全局 `AGENTS.md`（停点、分支、worktree、提交规范、回执规格） | 可选 | `<config>/AGENTS.md`（自备） |
| `code-scout` / `code-reviewer` / `solution-designer` | 只读表结构 CLI（`--explain-cli` 指定） | 可选 | 本机 CLI，无则改用自己的只读查询方式 |
| `code-scout` / `solution-designer` / `design-reviewer` / `code-reviewer` | 代码图谱索引（`graph.json` 一类产物 + 查询 CLI） | 可选 | 业务仓自建；没有就回退 grep / 读文件 |
| `solution-designer` / `implementer` / `code-reviewer` | 仓内建表规范（每个业务仓一份，仓内文档或项目技能均可） | 可选 | 业务仓自带；或 `<config>/skills/<你的建表规范>/SKILL.md` |
| `设计/代码/提交审查员` | 项目评审清单技能（每个业务仓一份） | 可选 | `<config>/skills/<你的评审清单>/SKILL.md` |
| `信箱调度` / 审查员 | 外部系统 CLI 技能（工单、日志、接口平台……） | 可选 | `<config>/skills/` + 一个外部 CLI 子代理 |
| 全部 | 搜索/工具纪律条目（`read`/`grep`、大仓 pathspec、PowerShell） | 可选 | 全局 `AGENTS.md` 或 `rules/` 下的对应文件 |

**自备项不随本仓安装**：协作契约、各仓评审清单、建表规范、外部 CLI 技能、业务仓专用人设，都属于你自己的环境，本仓不带。

---

## 4. 安装

```bash
# 协调组（默认）
node scripts/install-integrations.mjs --main-agent "<你的主代理名>"

# 协调组 + 通用开发流水线
node scripts/install-integrations.mjs --preset full --main-agent "<你的主代理名>"

# 只看清单，不写入
node scripts/install-integrations.mjs --preset full --dry-run
```

### 4.1 两种预设装什么

| 预设 | 内容 | 落点 |
|---|---|---|
| `core`（默认） | `integrations/opencode/agents/` 下：`信箱调度`、`看板管家`、`worktree-builder` 及已退役的 `看板操作`（停用说明）；`integrations/opencode/skills/task-board/`（已退役停用说明） | `<config>/agent/`、`<config>/skills/` |
| `full` | `core` 全部 + `integrations/opencode/agents-full/` 下：`分档开发主代理`、`code-scout`、`solution-designer`、`design-reviewer`、`implementer`、`code-reviewer`、`commit-reviewer`、`explore`、`general` | 同上 |

已有同名文件默认跳过；`--force` 覆盖，覆盖前留 `.bak-<时间>` 备份。**装完重启 OpenChamber**：Agent 和技能在会话启动时加载，旧会话不会中途长出来。

### 4.2 占位符

安装时按下表替换。手动拷文件的话，自己逐个改掉。

| 占位符 | 含义 | 来源 | 默认 |
|---|---|---|---|
| `{{MAIN_AGENT}}` | 主代理名（建会话时 `--agent` 用它） | `--main-agent` | `build` |
| `{{CONFIG_DIR}}` | OpenCode 配置目录 | `--config-dir` | `~/.config/opencode` |
| `{{WORKSPACE}}` | 业务仓所在的根目录 | `--workspace` | `~/work` |
| `{{TASK_HUB_HOME}}` | 任务板根目录 | `--task-hub-home` | `~/.task-hub` |
| `{{EXPLAIN_CLI}}` | 只读查表结构 / 查库的 CLI 名 | `--explain-cli` | `explain` |

---

## 5. 适配说明

### 5.1 必须按你的环境改

- **路径**：`{{CONFIG_DIR}}` / `{{WORKSPACE}}` / `{{TASK_HUB_HOME}}` 三个占了人设里所有绝对路径。用脚本装就不用管；手拷要全改。
- **主代理名**：`{{MAIN_AGENT}}` 必须等于你实际主代理的文件名，否则建出来的会话落到默认 agent。
- **大仓名**：人设里写的是「几十万文件的业务仓」这类通用说法，`-- <pathspec>` 的例子是 `application/<module>`。换成你自己的仓与目录结构。
- **只读表结构 CLI**：`{{EXPLAIN_CLI}}` 默认写 `explain`；你的环境有专门 CLI（如某个 `xxx schema` 子命令）就改名，没有就把那句改成「以只读查询拿到的真实结构为准，指向不明就以 DDL 为准」。
- **项目评审清单 / 建表规范**：人设只说「加载项目对应技能」。把这些技能名换成你自己的，或者把清单内容直接写进人设。
- **外部系统 CLI**：`信箱调度` 默认只放行 `taskhub`；接了自己的 CLI 子代理，记得在 `permissions` 里加一条 `allow`，并同步改「硬规则」那段。
- **模型字段**：本仓人设**不带** `model:` 行，用你 OpenCode 的默认模型；要指定就自己加。

### 5.2 不要改

- **停点数量与位置**：S 档 1 个、M/L 档 2 个，都在提交前。减停点等于把「用户拍板」换成「AI 决定」。
- **独立审查**：改代码的会话不能给自己出审查结论；没独立审查只能写「自查」。这条是人设的核心价值，改掉等于只剩一个会自己盖章的执行者。
- **回话纪律（2026-12-22 更新）**：`returnResult` 只覆盖首回合；派单写 `【回话】coordinator=<ses>` + 强制补发句；worker 走子代理跨回合先回 `[INTERIM]`，子代理返回后必须用跨会话工具 `session.send` 补发一次 `[FINAL]` 回协调（无该工具首回合写 `NO_CROSS_SESSION_TOOL`）；子代理只回报父会话，禁止直发协调。同一回合内不要再让成员发 `session.send` 造成双份；跨回合不补发则静默丢失。
- **精力纪律与工具纪律**：结论先行、边注核实预算、独立核对并发、按清单定点读、大仓搜索带 pathspec。这些是防发散的，不是风格偏好。
- **分档判定条件**：改行数≠改动面。碰 SQL / 表结构 / 对外契约 / 并发事务 / 多仓库 / 跨模块公共逻辑就是 L 档，判不准往上判。

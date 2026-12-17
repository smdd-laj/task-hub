# 使用流程（三级目录 · 角色 · 一轮巡检）

> 这份是给人和 AI 共用的口径。装法看 [`QUICKSTART.zh-CN.md`](QUICKSTART.zh-CN.md)。

## 一、三级目录

看板按 **仓库 → 主检出/执行 → 会话** 折叠，三个层级各管一件事：

| 层 | 是什么 | 谁在用 |
|---|---|---|
| **仓库** | `repos.json` 里的一行：别名、路径、主分支、显示名；任务上的 `board.repos` 记 `key/name/root/base`、基线与并行 worktree | 决定这一组挂在哪个仓 |
| **主检出** | 仓库根 `root`，主分支 `base`（`master`/`main`），只读；合 `test`/`develop`/`release` 时临时 detached 切换 | 看代码、合并 |
| **执行目录** | 本次任务的 worktree：基线（`feature/…` / `hotfix/…`）与并行目录同级，不分子层 | 真正改代码的地方 |
| **会话** | 按 `members.directory` 自动挂到某一格的 agent 会话 | 协调、主线、辅助 |

规则：

- 加一个仓库，只写仓库条目（`root`+`base` 主检出）与空的执行基线（写「未指定」）；**长期 worktree（test / develop / release）已取消**。**加项目不建 worktree。**
- 一个工作区钉一条分支，不在同一目录里切来切去。
- 主检出平时只读：只允许 `fetch` / `log` / `show` / `diff`；**唯一例外**是合并长期分支时临时 `git switch --detach origin/<branch>`，合完立刻 `git switch master|main` 切回、工作区干净。
- 合并 `test` / `develop` / `release` 只在仓库主检出临时做：`git fetch origin <branch>` → `git switch --detach origin/<branch>` → 合并 → `git push origin HEAD:<branch>` → `git switch master|main` 切回；别处合并即违规。微服务 release 本地建不出（refs 撞名），走云效 MR。
- 仓库与 worktree 的唯一真源是 `tasks.json` 的 `board.repos`（无 `longLived`、无 `task.repos`）；会话按绝对路径的 `members.directory` 自动归位（任务目录 / 主检出 / 基线 / `<root>--worktrees/*` 并行），相对目录不猜、列为未归属。`buckets.json` 的 `lanes` 只按 `sessionId` 补 `goal/note/steps`，另留 `done` / `links`；`branches` / `aside` / `flows` 由 `board-gen` 自动生成（分支表读 `board.repos` baseline/parallels + 只读 git tip/merge-base；流程图扫站点任务目录 `flow-*.html`），`blocked` / `next` / `doing` 只从 `HEAD.md` 派生（`buckets.json` 同名键已废弃）。多仓只读全景用 `taskhub overview --task <id>`（不再手写 `buckets.repos`）。
- 只读检查命令（不写任何文件、不 fetch、不切分支）：
  - `taskhub list [--active]`：任务摘要（`id` / `title` / `status` / `coordinator` / 成员数 / `updatedAt` / `progressDir`）；`--active` 只列进行中。
  - `taskhub check --task <id>`：核对每仓主检出（是否 git 根、branch 是否等于 base、HEAD、detached、dirty）、基线/并行 worktree（存在、是否 linked worktree、分支、HEAD、dirty）、成员归属与未归属原因。
  - `taskhub doctor`：全局体检（预算超限、孤儿任务目录、名册目录缺失、成员相对 directory / 缺 role、legacy-long-lived、baseline==root、baseline 有分支但 path 空、悬空 worktree 路径、缺 base、无 board 任务、`buckets.json` 残留 `repos` 键等）。

## 二、角色

| 角色 | 谁 | 只做什么 |
|---|---|---|
| **协调** | 主代理「信箱调度」 | 读协调介质、查状态、派单、收口；不读代码、不查库、不改业务 |
| **主线** | 挂在执行目录的会话（`role: main`） | 推进这件任务，持有完整上下文 |
| **辅助** | 派生会话（`role: helper`） | 查代码、核事实、小问询；用完就结束 |

子代理分工：

- **看板操作**：建任务、加项目、开会话。只跑 `taskhub`。
- **worktree-builder**：建 worktree 并顺手建会话。一次一个仓库。
- **cli-operator**（可选）：飞书、云效、SLS、数据库只读、Apifox。没装就在派单里报缺。

每个 worktree 最多三个会话：一条主线 + 至多两个辅助。超过就先报「哪几个该合并或结束」。

## 三、写域

一件任务的进度目录（`~/.task-hub/tasks/<id>/`）里，**强制三件**是 `HEAD.md` / `SUMMARY.md` / `progress/`；**按需可选**的是 `DECISIONS.md` / `RUNBOOK.md` / `deliverables/` / `archive/`（用得到再建，不要求每件任务都齐）。

| 文件 | 谁写 | 档位 | 内容 |
|---|---|---|---|
| `HEAD.md` | 协调 | 强制 | 当下状态、正在做、卡在哪、下一步；每轮覆盖 |
| `SUMMARY.md` | 协调 | 强制 | 只写有出处的结论，一条 ≤ 6 行 |
| `DECISIONS.md` | 协调 | 按需 | 定过就不动的口径 |
| `RUNBOOK.md` | 任何会话可补 | 按需 | 怎么跑起来：命令 + 预期结果，带日期与出处 |
| `progress/progress-<id后6位>.md` | **各会话只写自己那份** | 强制 | 本轮做了什么、证据、卡点、下一步 |
| `deliverables/` | 各会话 | 按需 | 方案、提测、工单这类成品 |
| `archive/` | 协调 | 按需 | 归档区，只读 |

别人那份 progress 只读，不代改、不代压。调度状态不放在任务目录：`.dispatch.json` 的位置是 `~/.task-hub/state/dispatch/<task-id>.json`（机器读，人不维护）。

## 四、一轮巡检（协调会话）

1. **定范围**：点名就只做那件，说「全部」就做全板。
2. **取事实**：读 `tasks.json`；成员状态用 `session.status` 查。
3. **读变化**：`HEAD.md` → `SUMMARY.md` → 只读有变化的 progress 最后三段。
4. **分四桶**：在跑 / 可推进 / 等你定 / 已完成（外加未开工、超限）。
5. **发催办**：只对可推进和未开工。四要素（目标、范围、验收、约束）不全就不发。
6. **补 RUNBOOK**：本轮第一次跑通的动作才写，没跑通不编。
7. **汇总**：有出处的结论进 `SUMMARY.md`；变的写回盘面。
8. **落记录**：`~/.task-hub/state/dispatch/<task-id>.json` 记 `lastRun` 与本轮 `sent`，下一轮用它防重复（2026-12-16 起，不再写任务目录里的 `.dispatch.json`）。（面板「等你定」计数写 `<progressDir>/patrol.json`；不要覆盖 `buckets.json`，它是看板生成器输入。）

派单纪律：

- 正文首行 `【回话】`，并且 `session.send` 带 `returnResult: true`；缺一个回执就回不来。
- 回执固定四行：回执 / 证据 / 卡点 / 下一步，作为最后一条消息发出。
- 目标会话 `busy` 时不塞第二封：等下一轮，或派生一个新会话接小活。
- 成员不自己向用户弹问题；要拍板的写进回执卡点，由协调统一问。

## 五、停点

单独确认：删文件、force、非查询 SQL、合并代码。

- `test` 分支合并可以按项目规则自己做。
- commit 与 push 是同一次确认，确认后连着做；merge 另外确认。
- 批准合并不等于批准提交；一次只做确认过的那一步。
- 已经批准的方案不重复问。

## 六、不做什么

- 不向别的会话自动发消息；发信永远是明确的一次动作。
- 不在讨论没选中时派会话或改文件。
- 不从 `test` / `develop` / `dev` / `release` 起分支。
- 不手改 `tasks.json` 的 `board`；建任务、加项目、开会话都走 `taskhub`。
- 不把「已跑通」当结论；对不上 file:line、命令输出或 SHA 就写未覆盖项。
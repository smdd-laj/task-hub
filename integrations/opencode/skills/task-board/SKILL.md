---
name: task-board
description: 按 Task Hub 规范建任务、给任务加项目、建 worktree、在指定目录开会话并上板（members + board-gen 自动归属；buckets.lanes 仅进度覆盖）。只读检查用 list / check / doctor。触发：建任务、加项目、加仓库、主检出、执行基线、看板操作、建 worktree、上板、board-gen、overview、list、check、doctor。只写任务名册、任务目录与 buckets.json，不改业务代码。
---

# 看板操作

用户说「建任务」「给这件任务加项目」「在这个目录开会话」时使用。只跑 `taskhub`。不要手改 `tasks.json`，不要自己拼长期目录（长期 worktree 已于 2026-12-16 取消，只留主检出）。

仓库别名以 `taskhub repo-list` 为准；别名、路径、主分支写在 `~/.task-hub/repos.json`。

## 只读检查（不改任何文件、不 fetch、不切分支）

- `taskhub list [--active]`：列任务摘要（id / title / status / coordinator / 成员数 / updatedAt / progressDir）；`--active` 只看进行中。
- `taskhub check --task <id>`：核对主检出 / 基线 / 并行的 git 状态、成员归属与未归属原因，输出 `repos` / `members` / `issues` / `summary`；路径缺失给 finding，不抛错。
- `taskhub doctor`：全局体检（预算、孤儿目录、名册目录缺失、成员相对 directory / 缺 role、legacy-long-lived、baseline==root、悬空路径、缺 base、无 board 任务、`buckets.repos` 残留等），输出 `findings` / `summary`。

## 建任务

三个字段都要有：标题、做什么、怎样算完成。用户没给后两项时，用标题填上，并在回报里写明是照标题填的。

```
taskhub task-create --title "<标题>" --goal "<做什么>" --accept "<怎样算完成>" --repos <alias,alias>
```

`--repos` 可省略，但**任务要挂仓库时不能省**：省略后 tasks.json 没有 board.repos，看板不会出现项目名和仓库分组。后面用 `board-add` 补；`board-gen` 按 `members.directory` 自动挂人，不再要求手写 `buckets.repos`（`buckets.lanes` 只作 sessionId 的进度覆盖）。多个仓库的执行基线不一样时，不要在这条命令上加 `--baseline`，建完再逐个 `board-add`。

这条命令会：建 `~/.task-hub/tasks/<id>`、写 `HEAD.md` 和 `SUMMARY.md`、把任务目录登记成 OpenChamber 项目、建协调会话并写入名册（协调代理名由安装时指定）。

## 加项目

已有任务要补仓库时：

```
taskhub board-add --task <id> --repo <alias>
taskhub board-add --task <id> --repo <alias> --baseline feature/<slug>
taskhub board-add --task <id> --repo <alias> --baseline feature/<slug> --baseline-path <已有绝对路径>
```

写入结果固定是（`board.repos` 唯一真源，无 `longLived`、无 `task.repos`）：

- **主检出**：`root` + `base`（`repos.json` 里的主分支；管理后台和多数仓库是 `master`，管理端网页版和众流生意是 `main`）。不再有 `test` / `develop` / `release` 长期 worktree。
- **执行**：`baseline` 没给就是「未指定」。给了分支，并且旁边已经有同名目录，就写上路径；没有目录就只记分支，注明还没建。并行 worktree 进 `parallels[]`（记 `path`、`branch`、`base`、`purpose`）。
- 已在这件任务上的仓库会跳过。原来基线是「未指定」、这次给了 `--baseline`，只补基线，不重复加一行。

**不建 worktree，不 fetch，不切分支。** 用户明确说「把执行目录建出来」时，才另跑：

```
taskhub worktree-create --task <id> --repo <alias> --branch feature/<slug> --base <该仓主分支> --no-record
```

成功后再 `board-add --baseline <同一分支> --baseline-path <返回的 path>`。基线只能是该仓主分支；`develop`、`dev`、`test`、`release` 都是合并目标，不是基线。**长期分支（test / develop / release）没有常驻 worktree**：合并只在仓库主检出临时做（`git fetch origin <branch>` → `git switch --detach origin/<branch>` → 合并 → `git push origin HEAD:<branch>` → `git switch master|main` 切回），不再用 `worktree-create --long-lived`（该参数已停用报错）。

多个仓库基线不同，就一条 `board-add` 一个仓库。先 `--dry-run` 看 `added`，确认后再去掉 `--dry-run`。

### 带仓库任务的结构（2026-12-16 定）

`board-add` 只写 `tasks.json` 的 `board.repos`；`board-gen` 以它为唯一真源，按 `members.directory` 自动挂人，`buckets.json` 的 `repos` 已废弃（不再读）。需要进度描述时，在 `buckets.json` 的 `lanes` 里按 `sessionId` 写 `goal` / `note` / `steps` 即可，位置（仓库/主检出/基线/并行）由目录自动推出。

`tasks.json` 里 `board.repos` 一条的形状：

```json
{
  "key": "jonglfow-micro",
  "name": "微服务-jonglfow-micro",
  "root": "{{WORKSPACE}}/jonglfow-micro",
  "base": "master",
  "baseline": {
    "branch": "feature/<slug> 或 未指定",
    "path": "<基线 worktree 绝对路径或空>",
    "note": "这件任务的基线。",
    "purpose": "新分支从这里拉，做完合回这里。"
  },
  "parallels": [
    { "path": "{{WORKSPACE}}/jonglfow-micro--worktrees/<name>", "branch": "feature/<slug>", "base": "master", "purpose": "<用途>" }
  ]
}
```

`longLived` 与 `task.repos` 都已取消：每仓只留主检出（由 `root`+`base` 推），执行区只画 `baseline`（已声明时）与 `parallels`。写完跑 `taskhub board-gen --task <id>`；回读 `status.js` 的 `repos[].longLived` 应恰好 1 条 `kind: "main"`，`repos[].execution` 含基线与并行挂着的会话；`board/board-data.js` 的 `tasks[]` 同一个 id 也在列（带 `members:{total,active}` 数值；站点还没有 `board-data.js` 时先跑 `--all`）。**本段就是唯一 schema：不要再 glob/grep 其它任务找结构；字段不全先读本节，避免重复扫描拖长执行时间。** 只读检查多仓全景用 `taskhub overview --task <id>`。

## 开会话

目录必须已经存在，并且是这个项目的主检出、基线/并行执行目录或任务目录。标题写成「项目简称 - 现在做什么」。

```
taskhub session-create --dir "<绝对路径>" --title "<标题>" --agent "{{MAIN_AGENT}}"
taskhub member-add --task <id> --session <ses_...> --title "<同一标题>" --role helper --dir "<同一个绝对路径>"
```

协调会话用 `--agent 信箱调度` 且 `--role main`（安装时指定的协调代理名以实际为准）。`--dir` 必须是绝对路径，不能写任务 id 或目录末段，否则看板归不到这一格。

`session-create` 只把会话写进引擎和名册。侧栏认的是宿主自己建的会话，这条命令建出来的不一定出现在侧栏。回报里写明这一点。用户要在侧栏点得开，让他在看板该格子的「+」里再建一个。

## 上板（建完 worktree / 会话必须做，2026-12-09 用户定）

**`taskhub board-gen` 1.9.18+ 会按 `members.directory` 自动生成/归位 lanes（挂到仓库的主检出/基线/并行槽位），不会漏掉已写进名册的成员**（2026-12-16 起）。所以"写进 members"基本等于"上看板"，同一轮仍要跑 `board-gen` 并回读；`buckets.json` 的 `lanes` 只补 `goal/note/steps` 进度。下面四件在同一轮做完，缺一即视为本单未完成：

1. 写名册：`taskhub member-add --task <id> --session <ses_x> --title "<标题>" --role <main|helper> --dir "<绝对路径>"`（协调会话用 `taskhub coordinator`，它自动补 members）。**`--dir` 必须是绝对路径**（任务目录 / 主检出 / worktree），写相对值或任务 id 归不了位。
2. 补进度（可选）：`<progressDir>/buckets.json` 的 `lanes` 里按 `sessionId` 写 `goal`（一句话目标）、`note`、`steps`（查/改/合并/测试/部署五步）；**不再写 `repos`**，也不要靠 `lanes` 的 `repo/place` 决定归属。
3. 生成：`taskhub board-gen --task <id>`（站点还没有 `board/board-data.js` 时先跑 `--all`，否则 `--task` 会报错要求先 `--all`）。它写 `board/board-data.js`（页面唯一数据源）、兼容的 `<task-id>/status.js` 与 `panel-data.js` 的 `tasks` 行；不写 `<task-id>/index.html`。
4. 回读：`taskhub board-gen --task <id> --dry-run`，确认该 sessionId 在列；`board/board-data.js` 的 `tasks[]` 有这件任务（`members:{total,active}` 数值，`flows/links` 根绝对）；带仓库任务还要确认 `status.js` 的 `repos[].longLived` 只有 1 条 `main`，基线/并行会话在 `repos[].execution` 里。`buckets.json` 的读改写必须串行，不与其他实例同时改。

任一步失败：如实报失败项与 `error`/`detail`，**不要声称已上板**。回执里必须有一行 `board: lanes=<N>，含 <ses_x>`。

单次建目录 / 会话一律走这一套，不拆成两次派单；`worktree-builder` 只用于并行批量建目录（建完由谁收尾必须在派单里写明）。

## 不做

- 不改业务仓库，不 commit，不 push，不 merge。
- 唯一允许编辑的文件是 `<progressDir>/buckets.json`（只写 `lanes` 的 `goal/note/steps` 进度）；`tasks.json`、`status.js` 与业务文件一律不改（写名册走 `taskhub`；站点 `board/board-data.js`、`<task-id>/status.js` 与 `panel-data.js` 的 tasks 行由 `taskhub board-gen` 生成，不手改；总览 `/board/`，详情 `/board/#task-<id>`）。
- 不删任务、不删项目、不删会话。
- 不把 `test` 写成执行基线，不从 `test` 拉分支。
- 不并行写 `tasks.json`。一次只跑一条会写名册的命令。
- 派单或自己动手改代码之前，仍要先读全局 `AGENTS.md` 和该仓库的 `AGENTS.md`。本技能本身不改代码。

## 回报

```
任务：<id> <标题>
协调：<sessionId 或失败原因>
项目：<alias> 主检出=<root>/<base> 执行=<分支或未指定> 路径=<有或还没建>
会话：<sessionId> 目录=<绝对路径> 侧栏=不一定显示
看板：board: lanes=<N>，含 <ses_x>
未做：<没建的 worktree、没加的仓库>
```

# Task Hub（任务协作板）

[English](README.md) | 简体中文

一件任务，多个协作会话，一个共享的进度目录。

Task Hub 是给「需要多个会话一起推进」的活准备的面板。每件任务列出参与它的会话，并指向一个目录：每个人在里面写自己的进展文件。面板显示谁在跑、谁在等你、哪些文件已经写了，并且可以直接跳进某个会话。

它**不会**把消息发进别的会话。发信仍然是你在当前会话里明确做的一次动作，面板只帮你把那句话拼好。

## 快速开始

```bash
npm link                                  # 提供 taskhub 命令
node scripts/install-integrations.mjs --main-agent "build"
taskhub task-create --title "..." --goal "..." --accept "..." --repos cashier
```

重启 OpenChamber，打开 Task Hub 面板，应当看到「仓库 → 主检出 / 执行 worktree（基线与并行同级）→ 会话」三级。

只读检查（不写文件、不 fetch）：`taskhub list [--active]` 列任务摘要，`taskhub check --task <id>` 核对各仓主检出 / 基线 / 并行的 git 状态与成员归属，`taskhub doctor` 做全局体检（预算、孤儿目录、悬空 worktree 路径、缺 base、`buckets.repos` 残留等）。

完整步骤见：

- [docs/QUICKSTART.zh-CN.md](docs/QUICKSTART.zh-CN.md)：扩展授权、`repos.json`、装子代理、建第一个任务、把仓库丢给 AI 的提示词。
- [docs/WORKFLOW.zh-CN.md](docs/WORKFLOW.zh-CN.md)：三级目录、角色、写域、一轮巡检与停点。
- [docs/AGENT-PROMPT.zh-CN.md](docs/AGENT-PROMPT.zh-CN.md)：可直接粘贴给 AI 的启动约束。

## 子代理与技能

仓库的 `integrations/opencode/` 下带一套可直接安装的定义：

| 文件 | 作用 |
|---|---|
| `agents/看板操作.md` | 只跑 `taskhub`：建任务、加项目、开会话 |
| `agents/worktree-builder.md` | 建 worktree 并顺手建会话，一次一个仓库 |
| `agents/信箱调度.md` | 协调会话：一轮巡检、四桶、催办、汇总 |
| `skills/task-board/SKILL.md` | 建任务 / 加项目 / 开会话的判定与四行回报 |

`node scripts/install-integrations.mjs` 会按 `--main-agent` 替换模板里的主代理名，装进 `~/.config/opencode/`；已有文件默认跳过，`--force` 覆盖并留备份，`--dry-run` 只看清单。

## 能做什么

- **一件任务多个会话**：从 OpenChamber 里已打开的项目中添加会话，拖动排序，顺序会保存。
- **每件任务一个共享进度目录**：强制 `HEAD.md`（当前状态）、`SUMMARY.md`（已定结论）、`progress/progress-<id后6位>.md`（每个会话一份）；`DECISIONS.md`、`RUNBOOK.md`、`deliverables/`、`archive/` 按需可选；巡检计数写 `patrol.json`。面板显示每个文件在不在、多大。
- **实时状态**：运行中、等你回答、空闲或找不到，和左侧栏用的是同一份活动状态。
- **点名字跳会话**：点一下会话名就打开那个聊天。
- **自动刷新**：3 秒一轮，编辑时可以关掉。

## 文件

全部在 `~/.task-hub/` 下：

- `tasks.json`：任务板本身，一件任务一条，带成员。面板和任意智能体读写同一份，所以终端、技能、别的工具也能直接改。
- `settings.json`：进度根目录。
- `<任务 id>/`：该任务的进度目录（强制 `HEAD.md`、`SUMMARY.md`、`progress/`；按需 `DECISIONS.md`、`RUNBOOK.md`、`deliverables/`、`archive/`；巡检计数写 `patrol.json`）。
- `state/dispatch/<task-id>.json`：协调会话的调度记录（2026-12-16 起从任务目录移到这里）。

## 状态是怎么来的

一个很小的本地服务负责每个会话的运行状态。它订阅 OpenChamber 的事件流，所以一轮开始或结束会立刻反映出来；事件流静默超过 30 秒时，退回用 `opencode` 命令读取会话状态。面板向服务要板上这些会话的结果：运行中显示转圈加真实已用时间，结束后显示对勾加上一轮耗时。

服务只执行一个外部命令：`opencode`，需要它在 `PATH` 里。

## 安装

设置 → 扩展 → 粘贴文件夹、ZIP 或 Git 地址 → 添加。

需要批准两项：`sessions`（列项目和会话、打开聊天）和文件模式 `~/.task-hub/**`（读写进度目录）。

## 进度文件放在哪

每件任务二选一：

- **可读：家目录路径**。默认 `~/.task-hub/<任务 id>/`。根目录可以改到家目录下任意位置，但要和清单里的 `filesystem` 模式一致（默认 `~/.task-hub/**`）。这类目录面板能读，会显示文件状态。
- **只记录：任意路径**。比如 `D:\work\notes\task-123`。OpenChamber 读不到声明范围之外的路径，所以面板只显示和复制这个路径，并标一个 `external`；文件由你自己维护。

面板不会在可读目录之外创建任何文件，改任务也不会覆盖 `SUMMARY.md`。

## 明确不做

- 不向别的会话发信，不做本地服务，不起守护进程。
- 不显示每轮耗时：公开 SDK 拿不到 turn 的起点，所以只给状态，不给秒表。
- 不自动发现新会话，协作方由你手动添加。

## 开发

```bash
npm install
npx esbuild panel/src.js --bundle --format=iife --platform=browser --outfile=panel/main.js
```

`panel/main.js` 要提交进仓库：OpenChamber 安装时不会替你编译。

## 许可

MIT

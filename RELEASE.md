# 发布材料（Task Hub）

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

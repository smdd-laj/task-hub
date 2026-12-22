# 发布材料（Task Hub）

## Task Hub 2.0.0（2026-12-22）

看板 2.0：薄记录真源 + 只读 OpenChamber 面板；旧 `tasks.json` 写入、`board-gen`/Web 站点与旧七件套退役。

- **Phase 1 数据层 / CLI**：新增 `scripts/board-store.mjs`（薄记录 schema 校验、`~/.task-hub/board/tasks/<id>.json`、单写者 + tmp/rename 原子写 + `rev` + 备份、无锁）；新增 `taskhub record-list` / `record-show` / `record-set` / `record-migrate` / `record-export-legacy`；`taskhub list` / `doctor` 改为读薄记录 + legacy 只读摘要 + 孤儿任务目录；service 新增只读 `GET /board`（records + legacy + errors + runtime），不落任何派生文件。
- **Phase 2 面板与旧入口停用**：面板切换为只读 `GET /board` + `host.onSessions` 推送（旧 UI：tabs/搜索/排序/活跃会话/待回答/详情/跳转保留，不写文件）；service 旧写端点 `/tasks/save`、`/schedules`、`/createSession`、`/sendFile`、`/archiveTask`、`/registerProject` 返回 `410 deprecated`；旧 CLI 写命令 `board-add` / `repo-record` / `member-add` / `coordinator` / 旧 `task-create` 路径 / `board-gen` 返回 `deprecated` 非 0；`worktree-create` 改为只建 git worktree、不记账；新增 `taskhub task-create`（最小任务目录 + 注册项目 + lead 会话 + 首版薄记录，不生成旧文档）；`package.json` 升 `2.0.0`，capabilities 收窄为 `["sessions"]`，删除 `filesystem` / `prompt`，service 保留。
- **Phase 3 模板 / 文档 / 回投协议**：`integrations/opencode/` 中 `信箱调度` / `看板操作` / `worktree-builder` / `分档开发主代理` / `task-board` 模板切换新流程（`看板操作` 与 `task-board` 标已退役）；README / DESIGN / RELEASE / docs 同步更新；2026-12-22 探针 P1–P8 实测的跨回合回投协议写入规则、人设与模板（`returnResult` 只覆盖首回合、子代理返回后父主会话必须用跨会话工具 `session.send` 补发 `[FINAL]`、子代理只回报父会话不直发、`NO_CROSS_SESSION_TOOL` 回退）。
- **迁移与冻结**：3 件 active 旧任务已迁入薄记录，其余 dropped 留在 legacy；旧 `tasks.json` 只读；旧任务目录内 `HEAD.md` / `SUMMARY.md` / `RUNBOOK.md` / `DECISIONS.md` / `progress/` / `buckets.json` / `patrol.json` / `state/dispatch` 原地冻结只读不删；旧 Web 看板（11239 `/board/`、`board-data.js`、`status.js`、`panel-data.js`）冻结只读，不维护不验收。
- **升级 / 重授权**：替换扩展后重载扩展并重启 service/OpenChamber（代理与技能在会话启动时加载）；旧 `filesystem` 授权不再需要，宿主提示时只需批准 `sessions`；旧数据用 `record-migrate`（默认只迁 active、幂等）迁移。
- **已知限制**：只读面板手动拖拽排序无持久化；无 Web/HTML（除非用户主动要求），旧站点冻结只读；旧 `tasks.json` 不再写、旧文档不再生成；面板与服务不跨会话发信。

> 以下 1.9.x 及更早条目为历史发布记录（v1 时代）：其中 `tasks.json` 写入、`board-gen`、Web 站点/`board-data.js`/`status.js`/`panel-data.js`、`buckets.json`/`patrol.json`/`HEAD.md` 等均为已退役口径，不再现役。

## Task Hub 1.9.21（2026-12-16）

HTML 看板大改：统一数据源 `board/board-data.js` + 单页总览 `/board/` + 废 26 份任务页独立渲染（改跳转壳，不删文件）。

- **`board-gen` 唯一数据源**（`scripts/board-gen.mjs`）：新增生成 `<站点根>/board/board-data.js`（`window.BOARD_DATA`，`tasks[]` 同 status.js 形状并新增 `members:{total,active}` 账本口径、`flows/links` 根绝对）；`--all` 按全量 `allLedgerIds` 划分 legacy 行（含 `hasPage`）；`--task` 缺失/坏 board-data 直接抛错要求先 `--all`，写前 `vm.Script` 验语法、写后 `evalWindow` 回读断言不缩表（按 `existing.tasks.filter(id ∈ allLedgerIds)` 比对）。删 `ensureIndex`，`board-gen` 不再写任何 `<task-id>/index.html`。`status.js` 继续生成（兼容保留，头注释改口径）。`panel-data.js` tasks 行加 `href: "/board/#<id>"`、`links` 自指链接重写为 `/board/#<id>`（更深路径不动），写前语法校验、写后回读断言、原地写保硬链接。`absLink` 归一相对链接为根绝对；`autoFlows` href 改根绝对 `/task-<id>/flow-*.html`；`buildStatus` 增 `members`。
- **站点**：新增 `board/index.html`（SPA 壳）、`board/overview.js`（总览卡 + 单 hashchange 路由 + 挂载 TaskBoard）、`board/overview.css`；`board/task-board.js` 重构为 `window.TaskBoard = { render(root,s,opts), stepsOf, currentStep, isShipped, active() }`，`render` 返回 `{showPage, showFlow, dispose}`，单 resize 监听 + dispose 清监听/ResizeObserver/root、嵌入模式不碰 hash/history、自动初始化双条件（`TASK_STATUS && !BOARD_DATA`）。旧 `/<task-id>/` 24 页改跳转壳（`#flow-N` 映射）；`_template/` 改纯静态说明页；`README-panel.md` 同步；`panel-data.js` 重生成；根 `index.html` 卡片链接改 `/board/#<id>` + 总览入口 + 新维护规则。
- **面板**：`panel/src.js` 网页看板地址改 `/board/#task-<id>`，`panel/main.js` 重建。
- **规则/人设/技能**：`tasks/AGENTS.md`、`agent/信箱调度.md`、`agent/看板操作.md`、`rules/html-delivery.md`、技能 `task-hub` / `task-board` 与仓内 `integrations/opencode/` 3 份源副本同步新 URL / 新数据源 / 新口径。
- **版本**：`1.9.21`。重载扩展并重启服务后生效。

## Task Hub 1.9.20（2026-12-16）

网页看板渲染层小改 + `board-gen` 自动字段中改 + 拆开 `buckets.json` 两种 schema 冲突。

- **`board-gen` 自动生成字段**（`scripts/board-gen.mjs`）：
  - `branches`：从 `tasks.json` 的 `board.repos` baseline/parallels 取 `repo/branch/purpose`；`tip` 用只读 `git log -1 --format=%h`，`against/againstState` 用 `git merge-base --is-ancestor`（`origin/test` 优先，其次 `origin/<base>`），带超时、目录不存在/命令失败留空值或「未核」、不抛错、不 fetch 不切分支。
  - `aside`：由 `attributeMembers` 自动生成（任务目录会话 + 未归属成员，带原因与目录）。
  - `flows`：扫站点 `<task-id>/flow-*.html` 生成 `{label, href}`（相对路径）。
  - `blocked / next / doing` 只从 `HEAD.md` 派生，`buckets.json` 同名字段废弃忽略；`done` 保留手写；`links` 保留并补「综合面板」。
  - `phase` 归一：只输出 进行中 / 待确认 / 已完成，旧长句按关键词映射，认不出回退任务状态。
  - `buckets.json` 瘦身为只写要人判断的 `lanes`（goal/note/steps）、`done`、`links`；首次提取也只落这些键。
- **站点看板渲染层**（`board/task-board.js` + `board/task-board.css`）：页头下新增「一眼条」先列 卡住 / 下一步（卡住标红）；仓库折叠标题带卡住/当前步的步名与会话，含 blocked/current 的仓库与主检出默认展开；空 `branches / flows / aside` 不输出整节、空 flows 不出「流程图」页签；空 `steps` 不画 5 个空灰格；footer 维护说明折叠；`#board` 最大宽 1400px 居中，`.blk-note` 放宽到 4 行；26 个任务页 `?v=13` 升 `?v=14`。
- **拆 `buckets.json` schema 冲突**（方案 A + 巡检输出独立文件）：`panel/src.js` 的 `parseBuckets` 不再把看板格式（version 2/3 或含 `lanes`）当巡检计数；巡检计数改写 `<progressDir>/patrol.json`，面板优先读它、兼容旧 version 1 `buckets.json`；`ackNeedsItem` 只写 patrol.json（或旧 version 1 buckets），绝不覆盖 version 2/3 的 `buckets.json`；中英文巡检提示词去掉「覆盖写 buckets.json」改为写 `patrol.json` 并明确禁止改 buckets.json。
- **文档同步**：站点 `README-panel.md`、`_template/index.html`、`_template/status.js` 注释、`docs/WORKFLOW.zh-CN.md` 改写 buckets / 手写 status.js 旧口径。
- **版本**：`1.9.20`。重载扩展并重启服务后生效。

## Task Hub 1.9.19（2026-12-16）

新增三个只读命令 `list` / `check` / `doctor`；任务目录口径改为**七件套降可选**（强制三件 `HEAD.md` / `SUMMARY.md` / `progress/`，其余按需），`.dispatch.json` 挪到 `~/.task-hub/state/dispatch/<task-id>.json`。

- **`taskhub list [--active]`**：只读读 `tasks.json`，输出任务摘要 `{id,title,status,coordinator,members 数,updatedAt,progressDir}`；`--active` 只列 `status` 为 `active` 的任务。返回 `{ok,total,tasks}`，不写任何文件。
- **`taskhub check --task <id>`**：只读 git 核对 + 成员归属。每仓输出 `main`（root 是否存在且为 git 根、branch 是否等于 base、HEAD、detached、dirty/dirtyCount）/ `baseline`（声明与否、path、是否存在、是否 linked worktree、当前分支、HEAD、dirty）/ `parallels[]` / 可选 `worktrees`（`worktree list --porcelain`）；成员复用 `attributeMembers` 目录归属（unassigned 带 reason）；`issues[]` 为 `{code,severity,task,repo,path,detail}`，`summary` 给 errors/warnings/infos 计数。只跑 `rev-parse`、`symbolic-ref --short HEAD`、`git --no-optional-locks status --porcelain=v1 -uno`、`worktree list --porcelain`，每条带超时，不 fetch、不 switch、不写 worktree、不写 `tasks.json`；路径缺失给结构化 finding 不抛错。
- **`taskhub doctor`**：全局只读体检，`findings[]` 为 `{code,severity,target,detail}`，`summary` 给 errors/warnings/infos。覆盖：预算超限（HEAD ≤160 行/8KB、SUMMARY ≤300/40KB、progress ≤400/40KB、RUNBOOK ≤200/30KB）、孤儿任务目录、名册目录缺失、成员相对 directory / 缺 directory / 缺 role、legacy-long-lived、baseline==root、baseline 写了 branch 但 path 空、悬空 worktree 路径（baseline / parallels / root）、缺 base、无 board 任务、`buckets.json` 残留 `repos` 键、任务目录残留 `.dispatch.json`。
- **七件套口径**：强制三件 = `HEAD.md` / `SUMMARY.md` / `progress/`；按需可选 = `DECISIONS.md` / `RUNBOOK.md` / `deliverables/` / `archive/`。文档与面板提示词同步。
- **调度状态路径**：`.dispatch.json` 改放 `~/.task-hub/state/dispatch/<task-id>.json`（任务目录里 0 份、无代码读取，不迁移）；`docs/WORKFLOW.zh-CN.md` 与面板提示词同步。
- **版本**：`1.9.19`。重载扩展并重启服务后生效。

## Task Hub 1.9.18（2026-12-16）

长期 worktree 取消 + 仓库/工作树单一账本 + 会话自动归属 + `overview` 紧凑视图。

- **长期 worktree 取消**：`taskhub worktree-create --long-lived` 停用（返回 `long-lived-removed`）；`board-add`/面板「加项目」不再写 `test/develop/release` 四格，每仓只记主检出 `root`+`base`。合并长期分支改在仓库主检出临时 `git switch --detach origin/<branch>`，合完切回主分支。
- **单一账本**：`tasks.json` 的 `board.repos` 为唯一真源，新增 `base`，删 `longLived` 与 `task.repos`；`worktree-create`/`repo-record` 共用 `recordWorktree` 写 `board.repos`（基线未指定且首条→基线，否则 `parallels[]` 带 `path/branch/base/purpose`）；`board-add --baseline` 对同 path 的 parallel 去重。`buckets.repos` 不再读；`buckets.lanes` 仅按 `sessionId` 叠加 `goal/note/steps/sessionName`。
- **会话自动归属**：`members.directory` 规范为绝对路径（`member-add` 缺省修成任务目录绝对路径、拒绝相对 `--dir`）；`board-gen`/`overview`/面板共用目录归一与归位规则（root→主检出、`baseline.path`→基线、`<root>--worktrees/*`→并行；尾段 `test/develop/release` 的旧长期目录与相对目录列为未归属）。
- **概览命令**：新增 `taskhub overview --task <id>`（只读），按仓输出 `root/base/main/baseline/parallels` 与挂着会话，并列出未归属会话及原因。
- **网页看板**：`board-gen` 生成的 `repos[].longLived` 只保留 1 条 `main`，`execution` 画基线与并行（按 `members.directory` 自动挂人）；站点 `board/task-board.js` 清掉 `LANE_LONG` 静态兜底，优先按 `status.js` 的 `repos[]` 渲染（`renderRepo`），折叠标题改「主检出」。
- **版本**：`1.9.18`。重载扩展并重启服务后生效。

## Task Hub 1.9.17（2026-12-11）

执行基线行下的「已建：<全路径>（base …，HEAD …）」不再常驻成灰行，收进行尾的 ⓘ 悬停。

- **问题**：`tasks.json` 的 `baseline.note` 曾被写成创建记录（整条 worktree 路径 + base + HEAD），面板 `treeSlot` 对非空 note 一律画一行灰字，与行上的分支名、路径重复，用户实拍反馈「放在这里怪怪的」。
- **面板兜底**（`panel/src.js`）：新增 `splitNote()`。note 以「已建 / 已创建 / 已经建好 / 新建」开头，或含 `X:/`、`X:\` 这类绝对路径的，按创建记录处理——不占行，只在行尾留 `ⓘ`，`title` 里放原文；用途型 note（`主检出只读`、`本地建不出 release…`、`分支已指定，目录还没建`）与含 URL 的 note 照常显示，不误伤。
- **样式**（`panel/index.html`）：新增 `.tree-note-mark`，小号提示色、`cursor: help`。
- **口径**（`rules/task-collab.md`）：`baseline.note` / `parallels[].note` 只写用途或约束，不写创建记录；路径、分支、base、HEAD 以 `path` / `branch` 为准。
- **数据**：`task-ido7nf` 两处 `baseline.note` 已清空（micro 与 union-management 各一条）。
- **版本**：`1.9.17`。重载扩展并重启服务后生效。

## Task Hub 1.9.16（2026-12-11）

执行区不再有单独的「基线」层：已指定的基线 worktree 与并行 worktree 同级平铺，未指定基线不再画「未指定 · 基线」占位行。

- **面板渲染**（`panel/src.js`）：新增 `baselineDeclared()` 判据（`repo.baseline.branch` 非空且不是「未指定」）。未指定时不画基线行，`arrangeBoard` 也不再给它归位槽位；已指定时基线行与并行行同级，标题取分支名、标签仍为「基线」，`×` 清除按钮位置与三次确认行为不变，键仍是 `slot:<repo>:base`。
- **空执行组提示**：某仓库既没有已指定基线、也没有并行目录时，执行组显示一行灰字（`execEmpty`，中英文案各一条），不再展开成空白。
- **折叠键对齐**：`executionFoldKeys` / `repoExecKeys` 只在基线已指定时加入 `slot:<repo>:base` 键。键名本身没改，`clearBaseline` 的 `:base` 解析与面板既有的展开状态都不受影响。
- **网页看板**（`scripts/board-gen.mjs`）：`reposFromTaskBoard()` 改用同一判据，未指定基线不再生成 `branch: "未指定"` 的 execution 行；已指定时输出形状不变（`branch` / `baseline` / `worktree` / `sessions` 照旧），站点 `board/task-board.js` 的空状态文案自然生效，站点文件不动。
- **文档**：README.zh-CN、docs/AGENT-PROMPT.zh-CN、docs/WORKFLOW.zh-CN 里「执行基线」这一层的描述改为「执行 worktree，基线与并行同级」。
- **版本**：`1.9.16`。重载扩展并重启服务后生效。

## Task Hub 1.9.15（2026-12-11）

修掉面板保存名册失败：面板把请求体当对象发给宿主，宿主 `service-request` 只收 ≤64,000 字符的字符串，整册名册 compact 后也已 68.6K，保存请求在宿主侧就被拒，`tasks.json` 一直没写进去。

- **面板改发小载荷**：`writeTasks` 改为 `op=upsert`（一条任务）/ `op=remove`（一次删除）/ `op=order`（一份 id 顺序），`body` 用 `JSON.stringify` 成字符串，单次低于 60,000 字符才发；写请求串行执行，避免同一面板里后点先落。
- **服务端按 op 合并**：`POST /tasks/save` 先重读 `tasks.json`，再按 op 合并后写盘；`upsert` 原位替换或追加，`remove` 幂等（未命中返回 `removed: 0`），`order` 只调整顺序、未提及的任务留在末尾。单条任务 >60,000 字符回 413 `task-too-large`，坏载荷回 400 `bad-task`/`bad-order`。
- **保留旧整册 API**：无 `op` 且带 `tasks` 的 body 仍走原整册替换与 `count-shrink` 保护，兼容旧调用与回归。
- **失败不再假装成功**：保存失败时 toast 错误码，并把内存名册重读回磁盘版本；删除与排序失败时先回滚本地状态再重读。
- **版本**：`1.9.15`。重载扩展并重启服务后生效。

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

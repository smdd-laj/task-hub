# 从 openchamber-kanban 吸收什么

调研对象：`https://github.com/mannu150/openchamber-kanban`（MIT，作者 mannu150）。
本地副本：`D:\work\_tools\openchamber-kanban`（源码 24 个文件、13 个测试、`ARCHITECTURE.md` 19 KB）。

它的定位与本看板不同：那边是 **一卡一会话**的发射器，这边是 **一任务多会话**的协调器。
所以不能整套搬，只能挑机制。下面每条都标了「它怎么做的 / 我们缺什么 / 怎么接」。

---

## 一、会话状态 → 列的映射表（最值得吸收）

**它的做法**：`src/domain/sync.ts` 里一个纯函数 `statusForSession(current, activity, outcome, options)`，
输入宿主给的 `activity`（`running` / `retrying` / `waiting-question` / `waiting-permission` / `idle`）
和 `outcome`（`completed` / `failed` / `null`），输出目标状态或 `null`（不改）。

| 宿主状态 | 它映射到 | 我们的现状 |
|---|---|---|
| `running` / `retrying` | In Progress | 有（`kind: "run"`） |
| `waiting-question` | Review | 有计数，但只聚合为 `kind: "wait"`，不区分「问题」与「权限」 |
| `waiting-permission` | Review | 同上 |
| `idle` + `outcome: completed` | **Review** | **缺**：塌缩成 `kind: "idle"` |
| `idle` + `outcome: failed` | **Review** | **缺**：同样塌缩成 `idle` |
| `Done` | **永不自动改** | 语义一致（手动完成） |

两个可配置开关，默认都开：`waitingPermissionMeansReview`、`failedMeansReview`。

**我们缺的核心**：`panel/src.js` 的 `taskStatus()`（第 772 行）只有 `wait` / `run` / `idle` 三种聚合。
任务跑完和跑挂都变成 `idle`，于是**跑出结果的任务会自己沉到底部**，只能靠人工逐个点开。

**接法**：`stateOf(member)` 已经能分辨 `done` / `failed`（`STATE_ICON` 里有这两个），
只需在 `taskStatus()` 的聚合里多两档：
- 任一成员 `done` 且任务未标记完成 → `kind: "review-done"`
- 任一成员 `failed` → `kind: "review-failed"`（可与上一档合并为 `review` + 子原因）

优先级建议：`wait`（等人答，最急） > `review-failed`（挂了，要人看） > `review-done`（跑完了，等人验收） > `run` > `idle`。
理由：等人答是阻塞；挂掉是异常；跑完只是通知。而 `run` 不该盖过 `wait`——现在就是这样处理的。

---

## 二、`needsAttentionSince`：待看标记与「点开即清」

**它的做法**（`src/domain/task.ts:35-44`）：

- 字段 `needsAttentionSince: number | null`，**只在状态被自动同步改成 Review 时**写入当前时间戳；
  用户自己拖动、自己改状态**不写**。
- 卡片左侧显示橙边（`needsAttentionSince !== null`）。
- **只要用户打开这个任务（点开卡片或 Edit），立刻清成 `null`**，橙边消失。
- Review 列的排序不用拖拽 rank，而用 `byReviewUrgency`（`src/domain/board.ts:20`）：
  有标记的排前面、按标记时间倒序；无标记的按普通 rank 排在后面。

它和「未读」的区别：未读是「你还没看过内容」，待看是「**系统替你判定这件事需要你决定，而你还没处理**」。
两者的生命周期不同——未读在整个会话期间保持，待看一次打开就清。

**我们有什么**：已经有「等你定」徽章 + 可点开的明细面板 + `buckets.json` 的 `resolved` 写回。
但缺两样：
- 没有「什么时候变的需要关注」这个时间点，所以无法排序、无法显示「新来的」；
- 清掉的时机是「你点完成/取消」，而不是「你点开看过」。

**接法**：给任务记录加 `attentionSince`（不改变已有字段语义，可缺省为 `null`，旧数据自动兼容）。
在状态聚合首次产出 `review-done` / `review-failed` / `wait` 时，若无值则写入。
打开任务时清空。看板排序时，有值的置顶。

---

## 三、链路健康检查：不完整的数据不等于消失

**它的做法**（`src/domain/unlink.ts`）：

```
sessionLinkState(sessionId, directory, view):
  找到会话 → archivedAt 为 null 则 'linked'，否则 'archived'
  没找到 → 若 view.state !== 'ready' → 'unknown'          ← 关键
         若已知该会话所在目录，且该目录的 coverage 未 ready → 'unknown'   ← 更关键
         否则 → 'deleted'
```

配套处理：
- 会话**被删除** → 任务自动删除；
- 会话**被归档** / worktree 被删除 → 只解绑（`sessionId = null`），任务保留、列不动、标题描述不动，可以重新 Start Agent；
- 判定「消失」的前提是快照 `ready` **且**该目录 `coverage` 也 ready，否则 `unknown`，**`unknown` 永不删除**。

为什么这么严：live 快照在运行时会连续推送，一次不完整的分页就会把「还没读到」误判成「已删除」，而删了就永久丢失。

它还有第二道防线：每次页面加载结束时跑一次 `reconcileLinks` 全量核对，
覆盖「看板关闭期间你在侧栏删了会话」这种情况；并且**在收养新会话之前跑**，避免旧任务被删的同时新会话又被收养成重复任务。

**我们有什么**：`members` 是会话 id 列表，目前没有清理逻辑——会话被删后成员会一直是「未知」状态。
我们的数据在用户自己的 `progress/` 目录和 `tasks.json` 里，误删的代价比它更高（那是人的工作记录，不只是索引）。

**接法**：只做「标记」不做「删除」。检测到成员会话不存在（且快照 ready + 该目录 coverage ready）时，
在成员上打 `gone: true` 并在界面上显示「会话已不存在」，由用户手动决定移除。
这样既解决「永远未知」的困惑，又不会因为一次快照不全就删掉人的记录。

---

## 四、收养水位线（设计思路值得记住，不必实现）

它给「自动收养无主会话」设了 `orphanWatermark`：**只设一次、永不移动**，取首次启用该功能的时间。
每次加载拿会话的 `createdAt` 和它比较，晚于水位线才算「新会话」。

原因（`src/store/orphanWatermark.ts` 注释原文的意思）：页面型扩展不可能常驻，
「新建会话」这个动作本身就会让页面失焦、甚至关闭，所以不存在可靠的「首个快照」作为基线，
**只有持久化的时间戳能跨页面关闭存活**。

我们不需要收养功能（我们是手动建任务、多会话绑定），但这条约束对我们同样成立：
**任何基于「观测到第一次」的初始化逻辑，都不能只放内存里**——我们的看板也是页面型扩展。
现有代码里 `LIVE_CACHE_MS`、`BUCKET_MS` 这类内存缓存如果承担了「基线」语义，就要复核一次。

---

## 五、不建议吸收的

| 它的设计 | 为什么不抄 |
|---|---|
| 五列（Backlog/To Do/In Progress/Review/Done） | 我们的桶是「规划/待实施/实施中/已完成」，语义来自 OpenSpec 式的计划-实施-验收，不是通用待办流 |
| 一卡一会话 + Start Agent | 我们是一任务多会话协作，起会话是协调动作，不该由卡片承担 |
| 拖拽排序（`planDrop` + rank 重排） | 我们的顺序由「需要关注程度 + 时间」决定，人工拖拽会与自动排序打架 |
| 本地 git 服务（`git for-each-ref` 读分支名） | 只为填「Based on」下拉，我们没有这个表单 |

---

## 六、如果要动手，顺序建议

1. **状态映射**（改动 `taskStatus()` 与 `stateOf()` 的聚合，约 30 行）——收益最大，风险最低，不动数据结构。
2. **待看标记**（加 `attentionSince` 字段 + 打开时清空 + 排序置顶，约 20 行）——依赖第 1 步产出的事件。
3. **链路标记**（成员 `gone` 标记 + 界面提示，约 40 行）——需要严格照它的 ready/coverage 规则，否则会误判。

三步可以分开提交，每步都能独立验收。第 1 步做完就能立刻感受到差别：
跑完的任务不会再无声无息地沉底。

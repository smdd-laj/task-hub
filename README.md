# Task Hub

English | [简体中文](README.zh-CN.md)

One task, many agent sessions, one thin task record.

Task Hub is an OpenChamber panel, a small local status service, and the
`taskhub` CLI for work that more than one session has to move forward. Each
task has one small JSON record under `~/.task-hub/board/tasks/<id>.json`.
Any session can write it through `taskhub record-set` (writes are not gated
on the lead/board operator; `session` is audit-only; `expectRev` concurrency
protection and data constraints such as "the lead cannot be removed" stay;
the lead is the task executor/status owner, not a write pass). The panel is
read-only except nine controlled writes, all usable by any session:
add a new session from a group's `+` button (only needs a unique absolute
directory; `POST /task-worker` validates `session` format and `expectRev`,
creates the session, and appends a worker without role/prompt/legacy roster),
edit the task's `links` from the detail links section (`POST /task-links`,
data checks only, only replaces `links`), switch the task's four-state status
from the detail header buttons (`POST /task-status`, data checks only, only
replaces `status`: active/blocked/done/dropped), reorder the task list by
dragging whole items (`POST /task-order`, any session, persists
`board/order.json`), reorder workers by dragging a row's `⋮⋮` handle
(`POST /task-workers-order`, data checks only + `expectRev`, only reorders
`workers[]`, within the same group), open a member row's `⋯` modal to edit its
display name, project and folder in one form (`POST /task-worker-update`, same
checks, `patch` limited to `label`/`project`/`directory`, only that worker
changes), set that member as the task lead (`POST /task-lead`, same checks —
sets `leadSessionId` and removes the member from `workers[]`; the CLI
`lead-set` still rejects workers with `lead-is-worker`), or remove a worker
from the task (`POST /task-worker-remove`, same
checks; only the record entry is dropped — the host session is kept, and the
lead cannot be removed). The panel header also has a fixed board-operator entry with two states: it
jumps to the first live operator session when every whitelisted session probed
cleanly (`runtime.operatorsLive.checked`, `live[0]`); when the probe is clean and
no operator is alive it becomes "New board operator" — one user click posts
`/operator-bootstrap`, which creates a `看板管家` session under
`~/.task-hub/tasks`, prunes verified-stale entries, writes `operators.json`
atomically and pins the new session live for 30s; when the probe is not checked
it falls back to the first whitelisted session (or "New" if none) with an
unavailable-probe hint. Agents must not call `/operator-bootstrap` themselves.
The panel loads the board from the extension service (`GET /board`, whose
`runtime.operators` lists operator sessions and `runtime.operatorsLive` reports
`{checked, live, stale}`) and receives live session state through
`host.onSessions`.

Task Hub 2.0 does not generate a web dashboard or any HTML pages, and there is
no shared progress folder. The old `tasks.json` and legacy task folders have
been deleted; the code no longer reads, migrates, or exports legacy data, and
`/board` no longer returns a `legacy` field. Any old per-task files still
present (`HEAD.md`, `SUMMARY.md`, `RUNBOOK.md`, `DECISIONS.md`, `progress/`,
`buckets.json`, `patrol.json`, `state/dispatch`) are frozen read-only.

## Quick start

```bash
npm link                                  # exposes the taskhub command
node scripts/install-integrations.mjs --main-agent "build"
taskhub task-create --title "..." --goal "..." --accept "..."
```

`task-create` creates a minimal task folder (`~/.task-hub/tasks/<id>/`),
registers the OpenChamber project, creates the lead session (default agent
`信箱调度`, title `负责人 · <title>`), and writes the first thin record. It
does **not** create legacy documents. Single-project tasks can reuse an
existing orchestrator session as the lead: pass
`--lead-session <existing ses>` — no session is created and no empty task
project is registered (the task folder + thin record are still written), only
the ses format is checked (existence is not probed), and `--agent` cannot be
combined with it. `leadSessionId` is set at creation and can be changed
later only with `taskhub lead-set --task <id> --session <new ses>` (record-set
still cannot change it); changing the lead does not touch `workers[]`.

Restart OpenChamber, open the Task Hub panel, and you should see the task, its
lead session, and its workers (from `workers[]`). Full steps:
[docs/QUICKSTART.zh-CN.md](docs/QUICKSTART.zh-CN.md),
[docs/WORKFLOW.zh-CN.md](docs/WORKFLOW.zh-CN.md) and
[docs/AGENT-PROMPT.zh-CN.md](docs/AGENT-PROMPT.zh-CN.md).

## CLI quick reference

```bash
# Thin records (source of truth)
taskhub record-list [--status active|blocked|done|dropped]
taskhub record-show --task <id>
taskhub record-set --task <id> --session <ses> \
  [--status active|blocked|done|dropped] [--line "<status line>"] \
  [--title ...] [--goal ...] [--accept ...] [--constraints-json JSON] \
  [--workers-json JSON] [--links-json JSON] [--expect-rev N] [--create] [--dry-run]
taskhub lead-set --task <id> --session <new ses> [--expect-rev N] [--dry-run]

# Board operator whitelist (privileged; user runs these manually; agents must not self-register;
# the panel's New board operator button calls POST /operator-bootstrap on user click)
taskhub operator-list
taskhub operator-add --session <ses> [--label <s>]
taskhub operator-remove --session <ses>

# New task (minimal dir + first record; default registers project + creates lead session, --lead-session reuses existing session)
taskhub task-create --title <t> --goal <g> --accept <a> \
  [--constraints-json JSON] [--dir <abs>] [--lead-session <existing ses>] [--agent 信箱调度] [--dry-run]

# Workspaces
taskhub worktree-create --repo <alias|abs> --branch feature/<slug> [--base master] [--task <id>] [--dry-run]
taskhub worker-add --task <id> --session <ses> --repo <alias|abs> --branch feature/<slug> \
  [--base <branch>] [--title <t>] [--agent 分档开发主代理|信箱调度|值班调度|看板管家] [--label <s>] [--project <s>] \
  [--expect-rev N] [--dry-run]
taskhub session-create --dir <abs> --title <t> [--agent 分档开发主代理|信箱调度|值班调度|看板管家]
taskhub repo-list

# Read-only checks (list reads records; doctor also reports orphan task folders)
taskhub list [--active]
taskhub doctor
```

- `record-set` writes are not gated on the lead/board operator: any session can
  write, and `--session` is audit-only (required, `ses_` format checked). Writes are atomic
  (tmp + rename), bump `rev`, back up the previous version to
  `~/.task-hub/board/backup/<id>.bak`, and support `--expect-rev` to avoid
  overwriting a newer revision. Unknown record fields are rejected;
  `leadSessionId` is set at creation by `--create --session` and can be changed
  later only with `taskhub lead-set --task <id> --session <new ses>`
  (record-set still cannot change it; only the lead changes, `workers[]` is
  untouched). Successful output includes `by: <session>` (audit session id).
- `record-list` / `record-show` are read-only and report bad record files
  without deleting them.
- `worktree-create` only creates a git worktree; it does not write a roster or
  a task record. `session-create` creates an OpenChamber session.
- `worker-add` is the one-step path for adding a worktree worker: it reuses the
  worktree-create validation/creation logic, creates a worker session in the
  worktree (default agent `分档开发主代理`, default title
  `<taskId> · <label || branch>`), and appends `{ sessionId, label, project?,
  directory }` to the thin record's `workers[]` (`rev+1`, backup, validation;
  no legacy `role`). `--session` is audit-only (required, `ses_` format checked),
  `--expect-rev` guards concurrent updates, and `--dry-run` prints the plan with
  no worktree/session/record side effects; successful output includes
  `by: <session>` (audit session id).
- **Removed:** `task-show`, `overview`, `check`, `record-migrate`, and
  `record-export-legacy` (the old `tasks.json` is gone; no legacy
  read/migration/export code remains).
- **Deprecated (non-zero exit, do not use):** `board-add`, `repo-record`,
  `member-add`, `coordinator`, the old `task-create --repos` form, and
  `board-gen`.

## Agent kit

`integrations/opencode/` ships the definitions the panel expects:

| File | Role |
|---|---|
| `agents/信箱调度.md` | lead: maintains the thin record with `taskhub record-*`, closes rounds, dispatches work |
| `agents/看板管家.md` | board operator: unified board entry / intake + task creation; reads all tasks; maintains any task's links/workers/status metadata like any other session (writes are not gated; `session` is audit-only) (no business code access, does not report progress for leads, does not self-register) |
| `agents/worktree-builder.md` | creates one git worktree and its session per dispatch; does not write records |
| `agents/看板操作.md` | retired (2026-12-22); kept as a deprecation notice |
| `skills/task-board/SKILL.md` | retired (2026-12-22); kept as a deprecation notice |
| `agents-full/` (`--preset full`) | optional S/M/L development pipeline agents |

`node scripts/install-integrations.mjs` copies the core preset into
`~/.config/opencode/`, substituting `--main-agent`; it skips existing files,
backs up on `--force`, and supports `--dry-run`. Add `--preset full` for the
development pipeline agents.

## What it does

- **Tasks with several sessions.** Each task lists its lead session
  (`leadSessionId`) and workers (`workers[]`) from the thin record. The panel
  keeps the classic tabs, search, sorting, active-session shortcuts, waiting
  items, detail view, and click-to-open-session jumps. Detail members are grouped
  **project → worktree/branch → session**: the project name comes from the host
  project label (a `<repo>--worktrees\<name>` directory is folded back into its
  repo), the worktree/branch group shows the directory name, and each project row
  is collapsible with its session count on the right.
- **One thin record per task.** The record stores title, goal, acceptance,
  constraints, status, status line, lead/worker pointers, links, timestamps,
  and revision. There is no required progress-document set.
- **Links.** `links[]` holds at most 20 `{label, href}` entries for
  task-relevant external entries (member MR/DMS tickets, Yunxiao items,
  Feishu threads/docs); `href` must be `http(s)://` or a single-`/` site path;
  the lead manages them in the panel (`POST /task-links`) or with
  `taskhub record-set --links-json`.
- **Live status.** The service watches the OpenChamber event stream and falls
  back to the `opencode` CLI after 30 seconds of silence. The panel receives
  session snapshots through `host.onSessions` and reconciles every 30 seconds.
- **Read-only panel + nine controlled writes.** The panel reads data via
  `host.serviceRequest` → `GET /board`; the only writes are the group `+`
  new-session action (`POST /task-worker`, any session + expectRev
  checked), which creates a session and appends a worker without
  role/prompt/legacy roster, the links editor (any session)
  (`POST /task-links`, data checks only, replaces only `links`), the detail
  header four-state status buttons (`POST /task-status`, data checks only, replaces
  only `status`: active/blocked/done/dropped; body
  `{taskId, session, expectRev, status}`), dragging whole task items
  (`POST /task-order`, `{session, ids}`, any session, persists
  `board/order.json`), dragging a worker row's `⋮⋮` handle
  (`POST /task-workers-order`, `{taskId, session, expectRev, workerIds}`,
  data checks only, reorders only `workers[]`, same-group only), and the member
  row `⋯` modal (one form with display name / project / folder saved in one
  `POST /task-worker-update` with `{taskId, session, expectRev, workerId, patch}`
  — `patch` limited to `label`/`project`/`directory`, one worker only; `POST
  /task-lead` with `{taskId, session, expectRev, leadSessionId}` sets the lead
  and drops that member from `workers[]`; `POST /task-worker-remove` with
  `{taskId, session, expectRev, workerId}` — drops only that worker's record
  entry, keeps the host session, lead cannot be removed). All legacy write
  endpoints still return HTTP 410.
- **Board operator.** Whitelist `~/.task-hub/operators.json` (`{version:1,
  operators:[{sessionId,label,addedAt}]}`, max 20; corrupt files are ignored
  for the operator entry). `taskhub operator-list/operator-add/operator-remove` are
  privileged commands: **only the user runs them manually; agents must not
  self-register**. Whitelisted sessions have no write privilege any more: writes are open to any
  session (`session` is audit-only; `expectRev`/atomic write/backup stay, and
  `leadSessionId` changes only through `lead-set` or the panel's set-as-lead
  `POST /task-lead`); the operator keeps its role — creating and
  initializing tasks, read-only listing, and maintaining board metadata like
  any other session; `status` = `done`/`dropped` changes only on the user's
  explicit request and reconciliation checks status without changing it.
  `/board` exposes `runtime.operators` (full whitelist) and
  `runtime.operatorsLive = {checked, live, stale}`: liveness is probed per
  session via `GET http://127.0.0.1:<port>/api/session/<id>` (Bearer, 2s timeout;
  200 → live; only a 404 whose body is `_tag === "SessionNotFoundError"` or a
  message starting with `Session not found` marks stale after one 150ms retry;
  other 404/status/timeout → unknown; `checked = whitelist readable && no
  unknown`, otherwise conservative `{checked:false, live:[], stale:[]}`; a newly
  created operator is pinned live for 30s). The panel header entry has two
  states: jump to `live[0]` when checked and non-empty; "New board operator"
  when checked and empty; when unchecked fall back to the first whitelisted
  session (or "New" if none) with an unavailable-probe hint. `POST
  /operator-bootstrap` (body `{session}`, ≤16K, any session, `session` is
  audit-only) is meant for that user click and agents must not call it:
  it validates the body before in-flight dedupe, reads the whitelist (409
  `operators-unreadable`), probes with `force` (live → 409 `operator-exists` +
  `{sessionId: live[0]}`; no live but unknown → 503 `host-unavailable`), creates
  a `看板管家` session in `~/.task-hub/tasks` (502 `session-create-failed`), then
  atomically prunes the confirmed-stale ids and adds the new session (only
  listed stale ids are removed; concurrency-safe; 409 `operators-unreadable` /
  `too-many-operators`, 500 `write-failed` + `{sessionId}` when the session was
  created but not recorded; 201 `{ok:true, sessionId, operator, dropped}`;
  logs `operator-bootstrap ok/fail` with `by=<caller session>`, never tokens or
  labels). The operator does not read/modify business code, design/review, or
  report progress for leads.
- **Active and waiting.** "Active" includes the lead as well as workers; a
  lead/worker with unanswered `lead.digest` question cards or waiting input
  (waiting-question/waiting-permission) shows the "waiting" tag, with question
  titles coming from the service's `runtime.pending`: on every panel `/board`
  refresh the service fetches host session metadata (`GET
  /api/session?limit=500`) under a ~1.5s TTL (silent keep-old value with ~6.5s
  backoff on failure), plus a 30s fallback refresh (`loadBoard` + `refreshHost`).
- **Jump to a session.** Click the lead or a worker to open that chat;
  "Active" and "Waiting" shortcuts jump to the relevant session.
- **Exec graph tab.** The task detail header has `Details | Exec graph` tabs
  (Details is unchanged). Exec graph is read-only via `GET /task-graph?task=<id>`:
  the service merges the thin-record lead/workers skeleton with host sessions
  (descendants found by `parentID`, multi-level, cross-directory; limited to
  the host's latest 500 sessions) and returns 200 with `degraded:true` +
  skeleton only when the host is unavailable. It renders a lead card,
  collapsible orchestrator groups, and subagent rows with status
  (running/waiting/idle/done/failed, 24h history rule), `Running only` /
  `Show history sessions` toggles, and double-click to open a session. No step
  counts, no record/file writes.

## Files

Everything lives under `~/.task-hub/`:

- `board/tasks/<id>.json` — the single source of truth: one thin JSON record
  per task (`version`, `id`, `title`, `goal`, `acceptance`, `constraints`,
  `status`, `statusLine`, `leadSessionId`, `workers`, `links`, `createdAt`,
  `updatedAt`, `rev`). Records are limited to 16 KB.
- `board/backup/<id>.bak` — previous record version kept before an update.
- `board/order.json` — manual drag order for the task list (`{version:1,
  ids:[...]}`, max 500); `/board` sorts by it and appends unlisted records by
  id ascending; missing/corrupt files are ignored.
- `tasks/<id>/` — task folder. New tasks get a minimal folder (plus optional
  `deliverables/`); any legacy documents already there are frozen read-only.
- `repos.json` — repository aliases, paths, base branches, and display labels
  used by `taskhub repo-list` and `worktree-create`.
- `service.log` — service diagnostics.

### Legacy data

The old `tasks.json` and legacy task folders have been deleted; the code no
longer reads, migrates, or exports legacy data, and `/board` no longer returns
a `legacy` field. These are no longer required or generated; any copies still
present are frozen and not deleted: `HEAD.md`, `SUMMARY.md`, `RUNBOOK.md`,
`DECISIONS.md`, `progress/`, `buckets.json`, `patrol.json`,
`state/dispatch/`, and the old Web dashboard files (11239 site, `/board/`,
`board-data.js`, `status.js`, `panel-data.js`).

## Install and permissions

Settings → Extensions → paste the folder, ZIP or git URL → Add.

The 2.0.0 manifest declares the `sessions` capability and the local service
(read projections + controlled `POST /task-worker`, `POST /task-links`, `POST /task-status`, `POST /task-order`, `POST /task-workers-order`, `POST /task-worker-update`, `POST /task-worker-remove`, `POST /task-lead`, and `POST /operator-bootstrap`). It no longer declares
`filesystem` or `prompt`. Approve `sessions` if OpenChamber asks; the old
`~/.task-hub/**` filesystem approval is no longer required. After upgrading
from 1.x, reload the extension and restart the service/OpenChamber (agents and
skills load at session start); re-approve `sessions` only if the host prompts.

The service exposes read paths `GET /health`, `GET /states`, `GET /board`
(records + errors + runtime; `runtime.operators` lists operator sessions,
`runtime.operatorsLive` reports `{checked, live, stale}`, and
no `legacy` field is returned), `GET /task-graph?task=<id>` (plus SSE/CLI state calibration), and nine controlled write endpoints:
`POST /task-worker` (any session + expectRev checked; creates a session and
appends a worker without role/prompt/legacy roster), `POST /task-links`
(data checks only; body `{taskId, session, links, expectRev?}`, replaces only
`links`, validated by the record schema), `POST /task-status`
(data checks only; body `{taskId, session, expectRev, status}`, replaces only
`status` among active/blocked/done/dropped), `POST /task-order`
(`{session, ids}`, any session, normalized into `board/order.json`;
`/board` sorts by order and appends unlisted records by id ascending),
`POST /task-workers-order` (`{taskId, session, expectRev, workerIds}`, same
checks; `workerIds` must be a permutation of current `workers`, reorders
only), `POST /task-worker-update` (data checks only; body `{taskId, session,
expectRev, workerId, patch}`; `patch` is a non-empty object limited to
`label` (1..120 after trim), `project` (≤80), `directory` (≤500; empty string clears,
non-empty must be absolute: drive letter or leading `/`),
unknown keys 400 `invalid-patch`, unknown worker 404 `worker-not-found`; only
that worker changes), `POST /task-lead` (data checks only; body `{taskId,
session, expectRev, leadSessionId}`; sets `leadSessionId`; if the target
session is in `workers[]` it is also removed from `workers[]` (`promoted:true`);
missing/bad `leadSessionId` 400 `bad-session`, operator target 400
`operator-cannot-be-lead`, same lead 409 `already-lead`; 200 `{ok:true, taskId,
rev, leadSessionId, promoted}`), `POST /task-worker-remove` (data checks only; body
`{taskId, session, expectRev, workerId}`; removes only the `workers[]` entry —
the host session is not deleted and `leadSessionId` is untouched; the lead is
400 `cannot-remove-lead`), and `POST /operator-bootstrap` (body `{session}`,
≤16K; any session, `session` audit-only; user click from the panel's New
board-operator entry only — agents must not call it; creates a `看板管家`
session in `~/.task-hub/tasks`, prunes only confirmed-stale entries from
`operators.json` and adds the new session in one atomic write; 201
`{ok:true, sessionId, operator, dropped}`, 409 `operator-exists` +
`{sessionId}` / `operators-unreadable` / `too-many-operators`, 503
`host-unavailable`, 502 `session-create-failed`, 500 `write-failed` +
`{sessionId}`; logs `operator-bootstrap ok|fail` with `by=<caller session>`).
Legacy write endpoints
`/tasks/save`, `/schedules`, `/createSession`, `/sendFile`, `/archiveTask`, and
`/registerProject` return `410 deprecated`. The service needs the `opencode`
CLI on `PATH`; that is the only external command it runs.

## What it deliberately does not do

- No cross-session message sending from the panel or service; sending stays a
  deliberate action in a session.
- No web dashboard or HTML generation (unless the user explicitly asks), and
  the old 11239 site is frozen read-only — not maintained or verified.
- No background patrol, four-bucket patrol files, or legacy document
  generation. The lead closes rounds on demand with `record-set`, and only the
  user decides `status` = `done`/`dropped` (an agent that finishes the work
  updates `statusLine` and asks whether to mark it done).
- No persistence for manual drag ordering in the panel.
- No automatic session discovery; sessions come from the thin record.

## Development

```bash
npm install
npx esbuild panel/src.js --bundle --format=iife --platform=browser --outfile=panel/main.js
node --test test/*.test.mjs
```

`panel/main.js` is committed: OpenChamber never builds an extension at install
time.

## License

MIT

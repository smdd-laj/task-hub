#!/usr/bin/env node
/**
 * board-gen —— 任务网页看板数据生成器。
 *
 * 本机任务看板（总览与详情 http://www.liaojieagentwork.com:11239/board/#task-<id>）不再手维护 status.js，
 * 改为从账本生成：
 *   真源 = ~/.task-hub/tasks.json（任务/成员/board.repos 唯一账本）+ 各任务目录 HEAD.md / SUMMARY.md
 *   辅助 = 任务目录里的 buckets.json（只取要人判断的：lanes 的 goal/note/steps、done、links；
 *          branches / aside / flows 由账本与任务目录自动生成，blocked / next / doing 来自 HEAD.md）。
 *          存在就读；不存在不报错。buckets 里同名字段（branches/aside/flows/blocked/next/doing）已废弃、忽略。
 *
 * 生成物：
 *   <站点根>/board/board-data.js —— 页面唯一数据源（/board/ 总览 + 详情；含 members:{total,active} 账本口径）；
 *   <站点根>/<task-id>/status.js —— 兼容保留（旧页缓存 / 回滚 / 未入账旧页用；新页面不读它）；
 *   <站点根>/panel-data.js 的 tasks 行（含 href: /board/#<id>，links 自指链接已重写）。
 * 不再写任何 <task-id>/index.html（任务页已改跳转壳，由站点维护；ensureIndex 已删）。
 * 页面顶部时间戳与「由账本生成」来源标注写进 updatedAt 字段。
 *
 * 用法：
 *   node scripts/board-gen.mjs --all
 *   node scripts/board-gen.mjs --task task-ehn6pv
 *   node scripts/board-gen.mjs --all --dry-run
 *   node scripts/board-gen.mjs --all --site D:/phpstudy_pro/WWW/www.agentwork.com
 *
 * --task 需要已有 <站点根>/board/board-data.js，缺失或损坏会抛错并要求先跑 --all（防缩表）。
 * git 只做只读查询（log/rev-parse/merge-base），带超时、失败不抛。禁止一切 git 写操作。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HOME = process.env.USERPROFILE || os.homedir();
const TASK_HUB = path.join(HOME, ".task-hub");
const TASKS_FILE = path.join(TASK_HUB, "tasks.json");
const TASKS_ROOT = path.join(TASK_HUB, "tasks");
const DEFAULT_SITE = process.env.TASKHUB_SITE || "D:/phpstudy_pro/WWW/www.agentwork.com";
const STAGES = ["查", "改", "合并", "测试", "部署"];
const KINDNAME = { main: "主检出", test: "test", develop: "develop", release: "release" };
const VALID_PHASES = new Set(["进行中", "待确认", "已完成"]);

function parseArgs(argv) {
  const out = { task: "", all: false, site: "", dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--task") out.task = argv[++i] || "";
    else if (a === "--all") out.all = true;
    else if (a === "--site") out.site = argv[++i] || "";
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function expandHome(p) {
  return String(p || "").replace(/^~/, HOME).replace(/\//g, "\\");
}
function readText(file, fallback = "") {
  try {
    return fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return fallback;
  }
}
function readJson(file, fallback) {
  try {
    return JSON.parse(readText(file).replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}
function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function strictParseError(file) {
  if (!exists(file)) return null;
  try {
    new vm.Script(readText(file), { filename: file });
    return null;
  } catch (e) {
    return String((e && e.message) || e);
  }
}

/** 在 vm 沙箱里执行 status.js / panel-data.js，取出 window 上的对象。status.js 若被手写坏，尝试修掉行尾多出的 `","`。 */
function evalWindow(file, key) {
  if (!exists(file)) return null;
  let code = readText(file);
  const attempt = (src) => {
    const sb = { window: {} };
    vm.createContext(sb);
    vm.runInContext(src, sb, { timeout: 3000 });
    return sb.window[key] || null;
  };
  try {
    return attempt(code);
  } catch (e1) {
    // 常见手误：字符串字段结尾写成 `**",",`（多一个引号）。只修行尾的 `",",`，不碰字符串内容。
    const repaired = code.replace(/",",\s*$/gm, '",');
    if (repaired !== code) {
      try {
        return attempt(repaired);
      } catch (e2) {
        return { __evalError: String(e2.message || e2) };
      }
    }
    return { __evalError: String(e1.message || e1) };
  }
}

/* ---------------- HEAD.md 解析 ---------------- */

function cleanInline(s) {
  return String(s || "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[`*_]{1,3}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSections(md) {
  const lines = md.split(/\r?\n/);
  const secs = [];
  let cur = null;
  for (const ln of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(ln);
    if (h) {
      cur = { level: h[1].length, title: cleanInline(h[2]), body: [] };
      secs.push(cur);
    } else if (cur) cur.body.push(ln);
  }
  return secs;
}

function pickByPriority(secs, pats) {
  // level 1 是文档标题（如「# xxx · 当前状态」），不当正文章节用。
  const body = secs.filter((s) => s.level > 1);
  for (const p of pats) {
    let found = null;
    for (const s of body) if (p.test(s.title)) found = s;
    if (found) return found;
  }
  return null;
}

function firstParagraph(body) {
  const buf = [];
  for (const raw of body) {
    const ln = raw.trim();
    if (!ln) {
      if (buf.length) break;
      continue;
    }
    if (/^>/.test(ln)) continue; // 引言引用块不是正文
    if (/^\|/.test(ln)) {
      if (buf.length) break;
      continue;
    }
    if (/^([-*]|\d+\.)\s+/.test(ln)) break;
    buf.push(ln);
  }
  let text = cleanInline(buf.join(" "));
  if (!text) {
    for (const raw of body) {
      const ln = cleanInline(raw);
      if (ln) {
        text = ln.replace(/^([-*]|\d+\.)\s*/, "");
        break;
      }
    }
  }
  return text.replace(/^一句话[：:]\s*/, "");
}

function sectionItems(body, cap = 20) {
  const items = [];
  for (const raw of body) {
    const ln = raw.trim();
    if (!ln) continue;
    const m = /^([-*]|\d+\.)\s+(.*)$/.exec(ln);
    if (m) {
      const t = cleanInline(m[2]);
      if (t) items.push(t);
    }
  }
  if (!items.length) {
    let buf = [];
    for (const raw of body) {
      const ln = raw.trim();
      if (!ln) {
        if (buf.length) {
          items.push(cleanInline(buf.join(" ")));
          buf = [];
        }
      } else if (!/^\|/.test(ln)) buf.push(ln);
    }
    if (buf.length) items.push(cleanInline(buf.join(" ")));
  }
  return items.filter(Boolean).slice(0, cap).map((x) => (x.length > 320 ? x.slice(0, 320) + "…" : x));
}

function isNoneStatement(items, text) {
  const t = String(text || "").replace(/\s+/g, "");
  if (/没有卡点|没有阻塞|无真实卡点|没有真实卡点|无阻塞|暂无卡点|没有卡住|没有在办|无在办/.test(t)) return true;
  if (items.length <= 1 && items.every((x) => /^(没有|无|暂无)[。.]?$/.test(x))) return true;
  return false;
}

function parseHead(md) {
  const out = { status: "", doing: [], blocked: [], next: [], lastUpdated: "" };
  if (!md) return out;
  const mUpd = md.match(/最后更新[：:]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}[^\n|]*)/);
  if (mUpd) out.lastUpdated = mUpd[1].trim().slice(0, 40);
  else {
    const m2 = md.match(/(20[0-9]{2}-[0-9]{2}-[0-9]{2})/);
    if (m2) out.lastUpdated = m2[1];
  }
  const secs = splitSections(md);
  const statusSec = pickByPriority(secs, [/一句话/, /^状态/, /^当前/, /^现在/, /收口/, /总结/]);
  if (statusSec) out.status = firstParagraph(statusSec.body);
  const doingSec = pickByPriority(secs, [/^正在做/, /在办/, /doing/i]);
  if (doingSec) {
    const items = sectionItems(doingSec.body);
    out.doing = isNoneStatement(items, doingSec.body.join(" ")) ? [] : items;
  }
  const blockSec = pickByPriority(secs, [/卡在哪/, /卡点/, /阻塞/, /blocked/i]);
  if (blockSec) {
    const items = sectionItems(blockSec.body);
    out.blocked = isNoneStatement(items, blockSec.body.join(" ")) ? [] : items;
  }
  const nextSec = pickByPriority(secs, [/^下一步/, /待办/, /还没做/, /next/i]);
  if (nextSec) {
    const items = sectionItems(nextSec.body);
    out.next = isNoneStatement(items, nextSec.body.join(" ")) ? [] : items;
  }
  return out;
}

/* ---------------- buckets.json（策划内容） ---------------- */

function extractBuckets(status) {
  if (!status || status.__evalError) return null;
  // 修复(2026-12-16)：buckets.json 只保留要人判断的字段（lanes 的 goal/note/steps、done、links）；
  // branches/aside/flows 改由账本与任务目录自动生成，blocked/next/doing 只从 HEAD.md 派生。
  const b = {
    _note:
      "board-gen 的策划输入。只写要人判断的字段：lanes 的 goal/note/steps、done、links。branches/aside/flows 由 tasks.json board.repos + 成员目录 + 任务目录自动生成；blocked/next/doing 来自 HEAD.md。不要手改 status.js。",
    version: status.version === 3 ? 3 : 2
  };
  for (const k of ["lanes", "done", "links"]) {
    if (status[k] !== undefined) b[k] = status[k];
  }
  return b;
}

function loadBuckets(taskDir, status, dryRun) {
  const file = path.join(taskDir, "buckets.json");
  if (exists(file)) {
    return { source: "existing", data: readJson(file, null), created: false };
  }
  if (status && !status.__evalError) {
    const b = extractBuckets(status);
    if (b) {
      if (!dryRun) {
        fs.mkdirSync(taskDir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(b, null, 2) + "\n", "utf8");
      }
      return { source: "extracted", data: b, created: !dryRun, file };
    }
  }
  return { source: "none", data: null, created: false };
}

function reposToLanes(repos) {
  const lanes = [];
  for (const repo of repos || []) {
    const key = repo.key;
    const name = repo.name || key;
    for (const seat of repo.longLived || []) {
      if (!seat.sessionId) continue;
      lanes.push({
        repo: key,
        place: "主检出",
        project: name + " · " + (KINDNAME[seat.kind] || seat.kind || ""),
        goal: seat.goal || "",
        sessionId: seat.sessionId,
        sessionName: seat.sessionName || "",
        note: seat.note || "",
        steps: seat.steps || []
      });
    }
    for (const line of repo.execution || []) {
      for (const seat of line.sessions || []) {
        if (!seat.sessionId) continue;
        lanes.push({
          repo: key,
          place: "执行",
          project: name + " · " + (line.branch || ""),
          goal: seat.goal || "",
          sessionId: seat.sessionId,
          sessionName: seat.sessionName || "",
          note: seat.note || "",
          steps: seat.steps || []
        });
      }
    }
  }
  return lanes;
}

/** 归一化目录：统一斜杠、大小写与尾斜杠，供 tasks.json 成员目录和 worktree 路径比较。 */
function normDir(value) {
  return String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function posixSlash(value) {
  return String(value || "").replace(/\\/g, "/").replace(/\/+$/, "");
}

function pathTail(value) {
  const parts = normDir(value).split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

/** B2：成员目录规范化（2026-12-16）。绝对路径直接用；相对值仅等于任务 id 时归到任务目录（reason=relative-task-id，doctor/check 会提示改成绝对路径），其余不猜。 */
function canonicalMemberDir(task, member) {
  const raw = String((member && member.directory) || "").trim();
  if (!raw) return { dir: "", reason: "no-directory" };
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("/")) return { dir: normDir(raw), reason: "" };
  const taskId = String((task && task.id) || "").toLowerCase();
  if (taskId && (raw.toLowerCase() === taskId || pathTail(raw) === taskId)) {
    const base = expandHome((task && task.progressDir) || "~/.task-hub/tasks/" + task.id);
    return { dir: normDir(base), reason: "relative-task-id" };
  }
  return { dir: "", reason: "relative-directory" };
}

/** 找出 tasks.json 成员中目录等于指定 worktree 的成员（已归一）。 */
function membersAt(task, dir) {
  const key = normDir(dir);
  if (!key) return [];
  return (task && Array.isArray(task.members) ? task.members : []).filter((m) => canonicalMemberDir(task, m).dir === key);
}

function isWorktreeDir(repo, dir) {
  const root = normDir(repo && repo.root);
  const d = normDir(dir);
  if (!root || !d) return false;
  return d.startsWith(root + "--worktrees/") || d.startsWith(root + "/.worktrees/");
}

function isLegacyLongLivedDir(repo, dir) {
  const root = normDir(repo && repo.root);
  const d = normDir(dir);
  if (!root || !d) return false;
  const prefixes = [root + "--worktrees/", root + "/.worktrees/"];
  for (const p of prefixes) {
    if (!d.startsWith(p)) continue;
    const rest = d.slice(p.length);
    if (!rest.includes("/") && (rest === "test" || rest === "develop" || rest === "release")) {
      return !((repo.parallels || []).some((row) => normDir(row.path) === d));
    }
  }
  return false;
}

/** B2：把成员目录归到仓库主检出 / 基线 / 并行 / 未归属（board-gen 与 panel 共用同一口径）。 */
function classifyMemberDir(repo, dir) {
  const d = normDir(dir);
  const root = normDir(repo && repo.root);
  if (!d) return { place: "unassigned", reason: "no-directory" };
  if (!root) return { place: "unassigned", reason: "repo-no-root" };
  if (d === root) return { place: "main" };
  if (isWorktreeDir(repo, d)) {
    const baseline = repo.baseline || {};
    if (baselineDeclared(baseline) && normDir(baseline.path) && d === normDir(baseline.path)) return { place: "baseline" };
    if (isLegacyLongLivedDir(repo, d)) return { place: "unassigned", reason: "legacy-long-lived" };
    return { place: "parallel" };
  }
  if (d.startsWith(root + "/")) return { place: "unassigned", reason: "inside-repo-non-worktree" };
  return { place: "unassigned", reason: "not-in-repo" };
}

/** 把任务名册按目录自动归位：任务组 / 每仓 main、baseline、parallels / 未归属。 */
function attributeMembers(task) {
  const repos = task && task.board && Array.isArray(task.board.repos) ? task.board.repos : [];
  const taskDir = normDir(expandHome((task && task.progressDir) || ("~/.task-hub/tasks/" + ((task && task.id) || ""))));
  const taskId = String((task && task.id) || "").toLowerCase();
  const slots = repos.map((repo) => ({ repo, main: [], baseline: [], parallels: new Map() }));
  const taskSessions = [];
  const unassigned = [];
  for (const member of (task && Array.isArray(task.members) ? task.members : [])) {
    const canon = canonicalMemberDir(task, member);
    if (!canon.dir) {
      unassigned.push({ member, directory: String((member && member.directory) || ""), reason: canon.reason });
      continue;
    }
    const tail = pathTail(canon.dir);
    if ((task && member.sessionId && member.sessionId === task.coordinator) || (taskDir && (canon.dir === taskDir || (taskId && tail === taskId)))) {
      taskSessions.push({ member, dir: canon.dir });
      continue;
    }
    let placed = false;
    let fallback = "";
    for (const slot of slots) {
      const cls = classifyMemberDir(slot.repo, canon.dir);
      if (cls.place === "main") {
        slot.main.push({ member, dir: canon.dir });
        placed = true;
        break;
      }
      if (cls.place === "baseline") {
        slot.baseline.push({ member, dir: canon.dir });
        placed = true;
        break;
      }
      if (cls.place === "parallel") {
        if (!slot.parallels.has(canon.dir)) slot.parallels.set(canon.dir, []);
        slot.parallels.get(canon.dir).push({ member, dir: canon.dir });
        placed = true;
        break;
      }
      if (cls.place === "unassigned") {
        if (cls.reason === "legacy-long-lived") {
          unassigned.push({ member, directory: canon.dir, reason: cls.reason });
          placed = true;
          break;
        }
        if (cls.reason !== "not-in-repo" && !fallback) fallback = cls.reason;
      }
    }
    if (!placed) {
      const reason = fallback || (canon.dir === "d:/work" ? "parent-workspace" : "not-in-repo");
      unassigned.push({ member, directory: canon.dir, reason });
    }
  }
  return { taskSessions, repos: slots, unassigned };
}

/** buckets.lanes 按 sessionId 建索引，回退时保留原来的 steps / goal / note。 */
function laneMapBySession(buckets) {
  const map = new Map();
  for (const lane of (buckets && Array.isArray(buckets.lanes) ? buckets.lanes : [])) {
    if (lane && lane.sessionId) map.set(lane.sessionId, lane);
  }
  return map;
}

/** 把任务成员转换成 reposToLanes 需要的 seat，并沿用 bucket lane 的进度字段。 */
function seatFromMember(member, lane, base) {
  const out = base ? Object.assign({}, base) : {};
  out.role = (member && member.role) || "main";
  out.sessionId = (member && member.sessionId) || "";
  out.sessionName = (lane && lane.sessionName) || (member && (member.alias || member.title)) || "未命名";
  out.goal = (lane && lane.goal) || "";
  const laneNote = (lane && lane.note) || "";
  out.note = laneNote || (base && base.note) || "";
  out.steps = lane && Array.isArray(lane.steps) ? lane.steps : [];
  return out;
}

/** 与面板 panel/src.js 的 baselineDeclared 同一判据：branch 写成真分支才算已指定，占位「未指定」不算。 */
function baselineDeclared(baseline) {
  const branch = String((baseline && baseline.branch) || "").trim();
  return Boolean(branch) && branch !== "未指定";
}

function mainSeatOf(repo) {
  return {
    kind: "main",
    branch: (repo && (repo.base || "master")) || "master",
    worktree: posixSlash(repo && repo.root),
    note: "主检出只读。合长期分支时临时 detached，合完切回主分支。"
  };
}

/**
 * tasks.json 的 board.repos 是唯一真源（2026-12-16）：每仓只输出 1 条 main 主检出
 * （按 root 挂成员），执行区输出已声明 baseline 与 parallels（repo.parallels + 成员目录自动发现的并行目录）。
 */
function reposFromTaskBoard(task, buckets) {
  const board = task && task.board && Array.isArray(task.board.repos) ? task.board.repos : null;
  if (!board || !board.length) return null;
  const lanes = laneMapBySession(buckets);
  const att = attributeMembers(task);
  return att.repos.map((slot) => {
    const repo = slot.repo;
    const baseSeat = mainSeatOf(repo);
    const mainPick = slot.main.find((row) => row.member && row.member.role === "main") || slot.main[0];
    const longLived = mainPick ? [seatFromMember(mainPick.member, lanes.get(mainPick.member.sessionId), baseSeat)] : [baseSeat];
    const execution = [];
    const baseline = repo.baseline || {};
    // 修复(2026-12-11)：去掉「未指定」这条空基线行，与面板渲染同一判据；站点自己的空状态文案接手。
    if (baselineDeclared(baseline)) {
      const sessions = slot.baseline.map(({ member }) => seatFromMember(member, lanes.get(member.sessionId)));
      execution.push({
        branch: baseline.branch,
        baseline: (repo.base || "").replace(/^origin\//, "") || "",
        worktree: baseline.path || "",
        sessions
      });
    }
    const parallels = new Map();
    for (const row of repo.parallels || []) {
      if (!row || !row.path) continue;
      parallels.set(normDir(row.path), {
        path: posixSlash(row.path),
        branch: row.branch || "",
        base: row.base || "",
        purpose: row.purpose || "",
        sessions: []
      });
    }
    for (const [dirKey, list] of slot.parallels) {
      const meta = parallels.get(dirKey) || {
        path: posixSlash(dirKey),
        branch: "",
        base: "",
        purpose: "",
        sessions: []
      };
      meta.sessions = list.map(({ member }) => seatFromMember(member, lanes.get(member.sessionId)));
      parallels.set(dirKey, meta);
    }
    for (const meta of parallels.values()) {
      execution.push({
        branch: meta.branch || pathTail(meta.path) || "并行",
        baseline: "",
        worktree: meta.path,
        sessions: meta.sessions || []
      });
    }
    return {
      key: repo.key || "",
      name: repo.name || repo.key || "",
      longLived,
      execution
    };
  });
}

/** 回退时按 sessionId 反查仓库 key，用于给 buckets.lanes 补页面分组所需的 repo 字段。 */
function repoKeyBySession(repos) {
  const map = new Map();
  for (const repo of repos || []) {
    for (const line of repo.execution || []) {
      for (const seat of line.sessions || []) {
        if (seat && seat.sessionId) map.set(seat.sessionId, repo.key);
      }
    }
    for (const seat of repo.longLived || []) {
      if (seat && seat.sessionId) map.set(seat.sessionId, repo.key);
    }
  }
  return map;
}

function labelForDir(dir) {
  const s = String(dir || "").toLowerCase();
  const map = [
    ["jonglfow-micro", "微服务"],
    ["cashier", "收银端"],
    ["commercial_tenant", "商户端"],
    ["goframe", "大屏"],
    ["manage", "管理后台"],
    ["union-management", "管理端网页版"],
    ["artist_daily_settlement", "生意端"],
    ["commercial_vip", "预约支付"],
    ["zwxprogram", "众流玩家"],
    ["task-", "本任务"]
  ];
  for (const [k, v] of map) if (s.includes(k)) return v;
  const base = String(dir || "").split(/[\\/]/).filter(Boolean).pop() || "本任务";
  return base;
}

function synthLanesFromMembers(task) {
  return (task.members || []).map((m) => ({
    project: labelForDir(m.directory),
    goal: "",
    sessionId: m.sessionId || "",
    sessionName: m.alias || m.title || "未命名",
    note: m.role === "main" ? "主线" : "辅助",
    steps: STAGES.map((n) => ({ name: n, state: "todo", note: "" }))
  }));
}

/** 分支表自动生成（2026-12-16）：board.repos 的基线/并行给 repo/branch/purpose，tip 与是否已合只用只读 git 查。 */
function gitBranchInfo(dirRaw, branch, base, cache) {
  const out = { tip: "", against: "", againstState: "未核" };
  const br = String(branch || "").trim();
  const dir = expandHome(String(dirRaw || "").trim());
  if (!br || !dir || !exists(dir)) return out;
  try {
    const dirKey = normDir(dir);
    const localKey = dirKey + "|" + br;
    // 修复(2026-12-16)：先确认本仓有该分支再取 tip；不再回退 HEAD（否则会拿主检出 HEAD 冒充分支 tip）。
    if (!cache.local || !(cache.local instanceof Map)) cache.local = new Map();
    if (!cache.local.has(localKey)) {
      cache.local.set(localKey, runGit(["rev-parse", "--verify", "--quiet", "refs/heads/" + br], dir, 6000).ok);
    }
    const hasLocal = !!cache.local.get(localKey);
    const key = dirKey + "|" + br;
    if (!cache.tip.has(key)) {
      let tip = "";
      if (hasLocal) {
        const res = runGit(["log", "-1", "--format=%h", br], dir, 6000);
        if (res.ok) tip = String(res.out || "").trim().split(/\r?\n/)[0] || "";
      }
      cache.tip.set(key, tip);
    }
    out.tip = cache.tip.get(key) || "";

    if (!cache.target.has(dirKey)) {
      const baseName = String(base || "master").trim() || "master";
      let target = "";
      if (runGit(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/test"], dir, 6000).ok) target = "origin/test";
      else if (runGit(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + baseName], dir, 6000).ok) target = "origin/" + baseName;
      else if (runGit(["rev-parse", "--verify", "--quiet", "refs/heads/" + baseName], dir, 6000).ok) target = baseName;
      cache.target.set(dirKey, target);
    }
    const target = cache.target.get(dirKey) || "";
    if (!target) return out;
    out.against = target;
    if (!hasLocal) return out;
    const mbKey = dirKey + "|" + br + "|" + target;
    if (!cache.against.has(mbKey)) {
      const mb = runGit(["merge-base", "--is-ancestor", br, target], dir, 8000);
      cache.against.set(mbKey, mb.ok ? "已合" : mb.status === 1 ? "未合" : "未核");
    }
    out.againstState = cache.against.get(mbKey) || "未核";
  } catch {
    // 只读 git 失败只留空值/未核，不抛错。
  }
  return out;
}

function autoBranches(task, cache) {
  const repos = task && task.board && Array.isArray(task.board.repos) ? task.board.repos : [];
  const rows = [];
  const seen = new Set();
  const push = (repoKey, dirRaw, branch, base, purpose) => {
    const br = String(branch || "").trim();
    if (!br) return;
    const key = repoKey + "|" + br;
    if (seen.has(key)) return;
    seen.add(key);
    const info = gitBranchInfo(dirRaw, br, base, cache);
    rows.push({
      repo: repoKey,
      branch: br,
      tip: info.tip,
      against: info.against,
      againstState: info.againstState,
      purpose: purpose || ""
    });
  };
  for (const repo of repos) {
    const repoKey = repo.key || "";
    const base = repo.base || "master";
    const root = repo.root || "";
    const bl = repo.baseline || {};
    if (baselineDeclared(bl)) push(repoKey, bl.path || root, bl.branch, base, bl.purpose || "任务基线");
    for (const row of Array.isArray(repo.parallels) ? repo.parallels : []) {
      if (!row || !String(row.branch || "").trim()) continue;
      push(repoKey, row.path || root, row.branch, base, row.purpose || "并行工作区");
    }
  }
  return rows;
}

const ASIDE_REASON = {
  "no-directory": "名册里没填目录",
  "relative-directory": "目录是相对路径，未归属",
  "legacy-long-lived": "旧长期 worktree 目录（2026-12-16 已取消）",
  "inside-repo-non-worktree": "目录在仓库里但不是 worktree",
  "not-in-repo": "目录不在任务仓库或 worktree 内",
  "parent-workspace": "目录是工作区根，未归属",
  "repo-no-root": "仓库没写 root"
};

/** 名册里不在仓库流程上的会话（任务目录会话 + 未归属成员），自动生成。 */
function autoAside(task) {
  const att = attributeMembers(task);
  const rows = [];
  const seen = new Set();
  const push = (member, note) => {
    const sid = (member && member.sessionId) || "";
    if (!sid || seen.has(sid)) return;
    seen.add(sid);
    rows.push({
      sessionId: sid,
      sessionName: (member && (member.alias || member.title)) || "未命名",
      note
    });
  };
  for (const row of att.taskSessions) {
    const member = row.member;
    const role = task && member && member.sessionId === task.coordinator ? "任务协调" : "任务目录会话";
    push(member, role + "，不在仓库流程上");
  }
  for (const row of att.unassigned) {
    const text = ASIDE_REASON[row.reason] || row.reason || "未归属";
    push(row.member, text + (row.directory ? "：" + posixSlash(row.directory) : ""));
  }
  return rows;
}

/** 扫 <站点根>/<task-id>/ 下的 flow-*.html（流程图仍放任务目录）；href 输出为根绝对路径，/board/ 详情页签才能打开。 */
function autoFlows(taskId, siteTaskDir) {
  let names = [];
  try {
    names = fs.readdirSync(siteTaskDir);
  } catch {
    return [];
  }
  const prefix = "/" + (taskId || "") + "/";
  return names
    .filter((name) => /^flow-.*\.html$/i.test(name))
    .sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map((name) => ({
      label: name.replace(/^flow-/i, "").replace(/\.html$/i, ""),
      href: prefix + encodeURI(name)
    }));
}

/* ---------------- 组装 status 对象 ---------------- */

function validPhase(p) {
  return VALID_PHASES.has(p) ? p : "";
}
/** 修复(2026-12-16)：phase 只允许 进行中 / 待确认 / 已完成；旧长句/非法值按关键词映射，认不出则回退任务状态。 */
function normalizePhase(p) {
  const text = String(p == null ? "" : p).trim();
  if (!text) return "";
  const exact = validPhase(text);
  if (exact) return exact;
  if (/已完成|已上线|已部署|已收口|\bdone\b/i.test(text)) return "已完成";
  if (/待确认|等你定|待拍板|待用户|blocked|pending/i.test(text)) return "待确认";
  if (/进行中|在做|进行|\bactive\b/i.test(text)) return "进行中";
  return "";
}
function mapStatus(s) {
  if (s === "done") return "已完成";
  if (s === "dropped") return "待确认";
  return "进行中";
}
function ensurePanelLink(links) {
  const list = Array.isArray(links) ? links.slice() : [];
  if (!list.some((l) => (l.href || "") === "/" || l.label === "综合面板")) list.unshift({ label: "综合面板", href: "/" });
  return list;
}

/**
 * 修复(2026-12-16)：把 links 里的相对路径归一成根绝对路径（/board/ 下才解析得对）。
 * 空、完整 URL（scheme:）、协议相对（//）、# 锚点原样返回；其余按旧页 /<taskId>/ 的解析语义用 URL 归一。
 */
function absLink(taskId, href) {
  const h = String(href || "").trim();
  if (!h || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(h)) return h;
  try {
    const u = new URL(h, "http://x/" + taskId + "/");
    return u.pathname + u.search + u.hash;
  } catch {
    return h;
  }
}

/** 存量 panel 行的 links：只把精确匹配 /<taskId>/? 的自指链接改到 /board/#<id>；带更深路径的不动。 */
function rewriteSelfLinks(links, taskId) {
  const re = new RegExp("^/" + String(taskId || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/?$");
  return (Array.isArray(links) ? links : []).map((l) => {
    if (!l || typeof l !== "object") return l;
    const href = String(l.href || "");
    if (re.test(href)) return Object.assign({}, l, { href: "/board/#" + taskId });
    return l;
  });
}

/**
 * 修复(2026-12-16)：members 账本口径（非实时运行态）。
 * total = 名册 members 里非空 sessionId 去重数；
 * active = 这些 sessionId 中，在 repos[].longLived / execution[].sessions 或 lanes[] 里有 current / blocked 步骤的数量。
 */
function membersSummary(task, out) {
  const ids = new Set();
  for (const m of Array.isArray(task && task.members) ? task.members : []) {
    if (m && m.sessionId) ids.add(m.sessionId);
  }
  const active = new Set();
  const mark = (seat) => {
    if (!seat || !seat.sessionId || !ids.has(seat.sessionId)) return;
    const steps = Array.isArray(seat.steps) ? seat.steps : [];
    if (steps.some((st) => st && (st.state === "current" || st.state === "blocked"))) active.add(seat.sessionId);
  };
  for (const repo of out.repos || []) {
    for (const seat of repo.longLived || []) mark(seat);
    for (const line of repo.execution || []) for (const seat of line.sessions || []) mark(seat);
  }
  for (const lane of out.lanes || []) mark(lane);
  return { total: ids.size, active: active.size };
}

function buildStatus(task, { buckets, head, genAt, panelRow, siteTaskDir, gitCache }) {
  const id = task.id;
  const title = task.title || (buckets && buckets.title) || id;
  const phase =
    normalizePhase(buckets && buckets.phase) || normalizePhase(panelRow && panelRow.phase) || mapStatus(task.status);
  const statusText = head.status || (buckets && buckets.headline) || task.goal || "";
  const headline = statusText.length > 700 ? statusText.slice(0, 700) + "…" : statusText;

  // 2026-12-16：board.repos 是仓库唯一真源（buckets.repos 不再读）；buckets.lanes 仅按 sessionId 补进度。
  const repoSource = reposFromTaskBoard(task, buckets);
  const hasRepos = !!(repoSource && repoSource.length);
  const out = {
    version: hasRepos ? 3 : buckets && buckets.version === 3 ? 3 : 2,
    guide: false,
    taskId: id,
    title,
    phase,
    source: "由账本生成",
    generatedAt: genAt,
    updatedAt: genAt + "（由账本生成）",
    headline
  };

  if (hasRepos) {
    out.repos = repoSource;
    // 修复(2026-12-16)：仓库与工作树改为 board.repos 单一真源 + members.directory 自动归属；
    // 保留 buckets.lanes 的步骤与说明（按 sessionId 对在已归位会话上，未归位的老线保留为历史）。
    const repoOfSession = repoKeyBySession(repoSource);
    const lanes = (buckets && Array.isArray(buckets.lanes) ? buckets.lanes : []).map((lane) => {
      const copy = Object.assign({}, lane);
      if (copy.sessionId && repoOfSession.has(copy.sessionId)) copy.repo = repoOfSession.get(copy.sessionId);
      else delete copy.repo;
      delete copy.place;
      return copy;
    });
    const seen = new Set(lanes.map((lane) => lane.sessionId).filter(Boolean));
    for (const lane of reposToLanes(repoSource)) {
      if (!seen.has(lane.sessionId)) {
        lanes.push(lane);
        seen.add(lane.sessionId);
      }
    }
    out.lanes = lanes;
  } else if (buckets && Array.isArray(buckets.lanes) && buckets.lanes.length) {
    out.lanes = buckets.lanes;
  } else if (!buckets) {
    out.lanes = synthLanesFromMembers(task);
  } else {
    out.lanes = [];
  }

  // 2026-12-16：branches / aside / flows 改为自动生成（旧 buckets 同名字段不再读）；
  // blocked / next / doing 只从 HEAD.md 派生（buckets 同名键废弃）；done 保留手写。
  out.branches = autoBranches(task, gitCache);
  out.aside = autoAside(task);
  out.flows = autoFlows(id, siteTaskDir || "");

  out.blocked = head.blocked || [];
  out.next = head.next || [];
  out.done = (buckets && Array.isArray(buckets.done) && buckets.done) || [];
  out.doing = head.doing || [];

  // 修复(2026-12-16)：links 先归一为根绝对（/board/ 下才可点），再补「综合面板」。
  const bucketLinks = Array.isArray(buckets && buckets.links) ? buckets.links : [];
  out.links = ensurePanelLink(
    bucketLinks.filter((l) => l && typeof l === "object").map((l) => Object.assign({}, l, { href: absLink(id, l.href) }))
  );
  // 修复(2026-12-16)：members:{total,active} 账本口径（非实时运行态）。
  out.members = membersSummary(task, out);
  return out;
}

function memberView(member, dir) {
  return {
    sessionId: (member && member.sessionId) || "",
    role: (member && member.role) || "main",
    title: (member && (member.alias || member.title)) || "",
    directory: posixSlash(dir)
  };
}

/** B3：`taskhub overview --task <id>` 只读紧凑视图，与 buildStatus 共用 attributeMembers/路径归一。 */
export function overviewTask(task) {
  if (!task || typeof task !== "object") throw new Error("overviewTask: task required");
  const att = attributeMembers(task);
  const taskSessions = att.taskSessions.map(({ member, dir }) => memberView(member, dir));
  const repos = att.repos.map((slot) => {
    const repo = slot.repo;
    const root = posixSlash(repo.root);
    const base = repo.base || "master";
    const baseline = baselineDeclared(repo.baseline)
      ? {
          branch: repo.baseline.branch,
          path: posixSlash(repo.baseline.path),
          sessions: slot.baseline.map(({ member, dir }) => memberView(member, dir))
        }
      : null;
    const parallels = new Map();
    for (const row of repo.parallels || []) {
      if (!row || !row.path) continue;
      parallels.set(normDir(row.path), {
        path: posixSlash(row.path),
        branch: row.branch || "",
        base: row.base || "",
        purpose: row.purpose || "",
        sessions: []
      });
    }
    for (const [dirKey, list] of slot.parallels) {
      const meta = parallels.get(dirKey) || {
        path: posixSlash(dirKey),
        branch: "",
        base: "",
        purpose: "",
        sessions: []
      };
      meta.sessions = list.map(({ member, dir }) => memberView(member, dir));
      parallels.set(dirKey, meta);
    }
    return {
      key: repo.key || "",
      name: repo.name || repo.key || "",
      root,
      base,
      main: { branch: base, path: root, sessions: slot.main.map(({ member, dir }) => memberView(member, dir)) },
      baseline,
      parallels: Array.from(parallels.values())
    };
  });
  const unassigned = att.unassigned.map(({ member, directory, reason }) => {
    const view = memberView(member, directory);
    view.directory = posixSlash(directory || view.directory);
    view.reason = reason;
    return view;
  });
  const assigned =
    taskSessions.length +
    repos.reduce(
      (sum, repo) =>
        sum +
        repo.main.sessions.length +
        (repo.baseline ? repo.baseline.sessions.length : 0) +
        repo.parallels.reduce((n, row) => n + row.sessions.length, 0),
      0
    );
  return {
    task: task.id || "",
    title: task.title || "",
    progressDir: task.progressDir || "",
    coordinator: task.coordinator || "",
    taskSessions,
    repos,
    unassigned,
    summary: { repos: repos.length, sessions: assigned, unassigned: unassigned.length }
  };
}

/* ---------------- 只读命令：list / check / doctor（2026-12-16） ---------------- */

/** `taskhub list [--active]`：只读任务摘要。 */
export function listTasks(opts = {}) {
  const data = readJson(TASKS_FILE, null);
  if (!data || !Array.isArray(data.tasks)) throw new Error("tasks.json 不可读: " + TASKS_FILE);
  let tasks = data.tasks;
  if (opts.active) tasks = tasks.filter((t) => (t && (t.status || "active")) === "active");
  return {
    ok: true,
    total: tasks.length,
    tasks: tasks.map((t) => ({
      id: (t && t.id) || "",
      title: (t && t.title) || "",
      status: (t && t.status) || "active",
      coordinator: (t && t.coordinator) || "",
      members: Array.isArray(t && t.members) ? t.members.length : 0,
      updatedAt: (t && t.updatedAt) || 0,
      progressDir: (t && t.progressDir) || ""
    }))
  };
}

/** 只读 git 调用：统一带超时，不 fetch、不 switch、不写 worktree。 */
function runGit(args, cwd, timeout = 12000) {
  const res = spawnSync("git", args, {
    encoding: "utf8",
    windowsHide: true,
    timeout,
    cwd,
    shell: false
  });
  return {
    ok: res.status === 0,
    status: res.status,
    out: String(res.stdout || ""),
    err: String(res.stderr || ""),
    error: res.error ? String(res.error.message) : ""
  };
}

function gitLinkedWorktree(dir) {
  const gd = runGit(["rev-parse", "--git-dir"], dir, 10000);
  const cd = runGit(["rev-parse", "--git-common-dir"], dir, 10000);
  if (!gd.ok || !cd.ok) return false;
  return normDir(path.resolve(dir, gd.out.trim())) !== normDir(path.resolve(dir, cd.out.trim()));
}

function gitWorktreeList(dir) {
  const res = runGit(["worktree", "list", "--porcelain"], dir, 12000);
  if (!res.ok) return null;
  const list = [];
  let cur = null;
  for (const line of res.out.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (cur) list.push(cur);
      cur = { path: posixSlash(line.slice(9).trim()), head: "", branch: "", detached: false, bare: false, prunable: false };
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("HEAD ")) cur.head = line.slice(5).trim();
    else if (line.startsWith("branch ")) cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    else if (line === "detached") cur.detached = true;
    else if (line === "bare") cur.bare = true;
    else if (line.startsWith("prunable")) cur.prunable = true;
  }
  if (cur) list.push(cur);
  return list;
}

/** 定向检查一个目录（主检出 / 基线 / 并行）：只做只读查询，路径不存在返回结构化结果。 */
function inspectDir(dirRaw, expectBranch) {
  const exp = expandHome(String(dirRaw || "").trim());
  const out = {
    path: posixSlash(dirRaw || ""),
    exists: false,
    isGitRoot: false,
    branch: "",
    head: "",
    detached: false,
    dirty: null,
    dirtyCount: 0,
    matchesBranch: false
  };
  if (!exp || !exists(exp)) return out;
  out.exists = true;
  const top = runGit(["rev-parse", "--show-toplevel"], exp, 10000);
  out.isGitRoot = top.ok && normDir(top.out.trim()) === normDir(exp);
  if (!out.isGitRoot) return out;
  const br = runGit(["symbolic-ref", "--short", "HEAD"], exp, 10000);
  out.branch = br.ok ? br.out.trim() : "";
  out.detached = !br.ok;
  const hd = runGit(["rev-parse", "HEAD"], exp, 10000);
  out.head = hd.ok ? hd.out.trim() : "";
  const st = runGit(["--no-optional-locks", "status", "--porcelain=v1", "-uno"], exp, 15000);
  if (st.ok) {
    const lines = st.out.split(/\r?\n/).filter((l) => l.trim());
    out.dirty = lines.length > 0;
    out.dirtyCount = lines.length;
  }
  out.matchesBranch = Boolean(String(expectBranch || "").trim()) && out.branch === String(expectBranch || "").trim();
  return out;
}

/** `taskhub check --task <id>`（只读）：核对仓库主检出 / 基线 / 并行的 git 状态与成员归属。 */
export function checkTask(task) {
  if (!task || typeof task !== "object") throw new Error("checkTask: task required");
  const checkedAt = stamp();
  const issues = [];
  const addIssue = (code, severity, repoKey, p, detail) =>
    issues.push({ code, severity, task: task.id || "", repo: repoKey || "", path: p || "", detail: String(detail || "") });

  const repos = task.board && Array.isArray(task.board.repos) ? task.board.repos : [];
  const reposOut = [];
  if (!repos.length) addIssue("task-no-board", "info", "", "", "任务没有登记 board.repos");

  for (const repo of repos) {
    const key = repo.key || "";
    const rootRaw = String(repo.root || "");
    const base = String(repo.base || "").trim();
    const main = inspectDir(rootRaw, base);
    if (!base) addIssue("repo-missing-base", "warning", key, main.path, "未写 base");
    if (!rootRaw.trim()) addIssue("repo-root-missing", "error", key, "", "未写 root");
    else if (!main.exists) addIssue("repo-root-missing", "error", key, main.path, "仓库主检出不存在");
    else if (!main.isGitRoot) addIssue("repo-root-not-git", "warning", key, main.path, "主检出目录不是 git 根");
    else {
      if (base && !main.matchesBranch) {
        addIssue("main-branch-mismatch", "warning", key, main.path, `主检出分支 ${main.branch || "(detached)"} 与 base ${base} 不一致`);
      }
      if (main.dirty) addIssue("main-dirty", "warning", key, main.path, `主检出有 ${main.dirtyCount} 项未提交改动`);
    }

    const bl = repo.baseline || {};
    const declared = baselineDeclared(bl);
    const blPathRaw = String(bl.path || "").trim();
    let baselineOut;
    if (!declared) {
      baselineOut = {
        declared: false,
        branch: "未指定",
        path: posixSlash(blPathRaw),
        exists: blPathRaw ? exists(expandHome(blPathRaw)) : false,
        isWorktree: false,
        branchNow: "",
        head: "",
        dirty: null,
        dirtyCount: 0,
        matchesDeclared: false
      };
      if (blPathRaw) addIssue("baseline-path-without-branch", "warning", key, baselineOut.path, "baseline 未声明分支但写了 path");
    } else {
      const b = inspectDir(blPathRaw, bl.branch || "");
      const isWorktree = b.exists && b.isGitRoot ? gitLinkedWorktree(expandHome(blPathRaw)) : false;
      baselineOut = {
        declared: true,
        branch: String(bl.branch || ""),
        path: b.path,
        exists: b.exists,
        isWorktree,
        branchNow: b.branch,
        head: b.head,
        dirty: b.dirty,
        dirtyCount: b.dirtyCount,
        matchesDeclared: b.matchesBranch
      };
      if (!blPathRaw) addIssue("baseline-path-missing", "warning", key, "", `基线声明了分支 ${bl.branch} 但没有 path`);
      else {
        if (normDir(blPathRaw) === normDir(rootRaw)) {
          addIssue("baseline-equals-root", "warning", key, b.path, "baseline.path 与 repo.root 相同");
        }
        if (!b.exists) addIssue("baseline-path-missing", "warning", key, b.path, "基线 worktree 路径不存在");
        else if (!b.isGitRoot) addIssue("baseline-not-git", "warning", key, b.path, "基线路径不是 git 根");
        else {
          if (!isWorktree) addIssue("baseline-not-worktree", "warning", key, b.path, "基线路径存在但不是 linked worktree");
          if (!b.matchesBranch) {
            addIssue("baseline-branch-mismatch", "warning", key, b.path, `基线当前分支 ${b.branch || "(detached)"} 与声明 ${bl.branch} 不一致`);
          }
          if (b.dirty) addIssue("baseline-dirty", "warning", key, b.path, `基线 worktree 有 ${b.dirtyCount} 项未提交改动`);
        }
      }
    }

    const parallelsOut = [];
    for (const row of Array.isArray(repo.parallels) ? repo.parallels : []) {
      if (!row || !String(row.path || "").trim()) continue;
      const pRaw = String(row.path);
      const p = inspectDir(pRaw, row.branch || "");
      const isWorktree = p.exists && p.isGitRoot ? gitLinkedWorktree(expandHome(pRaw)) : false;
      parallelsOut.push({
        path: p.path,
        branch: String(row.branch || ""),
        base: String(row.base || ""),
        purpose: String(row.purpose || ""),
        exists: p.exists,
        isWorktree,
        branchNow: p.branch,
        head: p.head,
        dirty: p.dirty,
        dirtyCount: p.dirtyCount,
        matchesBranch: p.matchesBranch
      });
      if (normDir(pRaw) === normDir(rootRaw)) addIssue("parallel-equals-root", "warning", key, p.path, "parallel 路径与 repo.root 相同");
      if (!p.exists) addIssue("parallel-path-missing", "warning", key, p.path, "并行 worktree 路径不存在");
      else if (!p.isGitRoot) addIssue("parallel-not-git", "warning", key, p.path, "并行路径不是 git 根");
      else {
        if (!isWorktree) addIssue("parallel-not-worktree", "warning", key, p.path, "并行路径存在但不是 linked worktree");
        if (row.branch && !p.matchesBranch) {
          addIssue("parallel-branch-mismatch", "warning", key, p.path, `并行当前分支 ${p.branch || "(detached)"} 与记录 ${row.branch} 不一致`);
        }
        if (p.dirty) addIssue("parallel-dirty", "warning", key, p.path, `并行 worktree 有 ${p.dirtyCount} 项未提交改动`);
      }
    }

    let worktrees = null;
    if (main.exists && main.isGitRoot) worktrees = gitWorktreeList(expandHome(rootRaw));

    reposOut.push({
      key,
      root: posixSlash(rootRaw),
      base,
      main: {
        path: main.path,
        exists: main.exists,
        isGitRoot: main.isGitRoot,
        branch: main.branch,
        head: main.head,
        detached: main.detached,
        dirty: main.dirty,
        dirtyCount: main.dirtyCount,
        matchesBase: main.matchesBranch
      },
      baseline: baselineOut,
      parallels: parallelsOut,
      worktrees
    });
  }

  const membersAll = Array.isArray(task.members) ? task.members : [];
  for (const m of membersAll) {
    if (!m || !m.role) addIssue("member-missing-role", "warning", "", posixSlash((m && m.directory) || ""), `${(m && m.sessionId) || "(无会话)"}: 缺少 role`);
    const canon = canonicalMemberDir(task, m);
    if (canon.reason === "relative-task-id") {
      addIssue("member-relative-directory", "warning", "", posixSlash((m && m.directory) || ""), `${(m && m.sessionId) || "(无会话)"}: 相对目录按任务目录归一，建议改绝对路径`);
    }
  }
  const att = attributeMembers(task);
  const taskSessions = att.taskSessions.map(({ member, dir }) => memberView(member, dir));
  const unassigned = att.unassigned.map(({ member, directory, reason }) => {
    const sid = (member && member.sessionId) || "";
    const dir = posixSlash(directory || "");
    addIssue("member-unassigned", "warning", "", dir, `${sid || "(无会话)"}: ${reason}`);
    return { sessionId: sid, directory: dir, reason };
  });
  const total = membersAll.length;
  const assigned = total - unassigned.length;

  const count = (sev) => issues.filter((i) => i.severity === sev).length;
  return {
    ok: true,
    task: task.id || "",
    title: task.title || "",
    checkedAt,
    repos: reposOut,
    members: { total, taskSessions, assigned, unassigned },
    issues,
    summary: { errors: count("error"), warnings: count("warning"), infos: count("info") }
  };
}

const DOC_BUDGETS = {
  "HEAD.md": { lines: 160, bytes: 8 * 1024 },
  "SUMMARY.md": { lines: 300, bytes: 40 * 1024 },
  "RUNBOOK.md": { lines: 200, bytes: 30 * 1024 },
  progress: { lines: 400, bytes: 40 * 1024 }
};

function lineAndByteStats(text) {
  const lines = String(text || "").split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return { lines: lines.length, bytes: Buffer.byteLength(String(text || ""), "utf8") };
}

/** `taskhub doctor`（只读）：全局体检，不写任何文件、不跑任何 git 写操作。 */
export function doctor() {
  const checkedAt = stamp();
  const data = readJson(TASKS_FILE, null);
  if (!data || !Array.isArray(data.tasks)) throw new Error("tasks.json 不可读: " + TASKS_FILE);
  const tasks = data.tasks;
  const findings = [];
  const add = (severity, code, target, detail) =>
    findings.push({ code, severity, target: String(target || ""), detail: String(detail || "") });

  const ids = new Set(tasks.map((t) => t && t.id).filter(Boolean));
  if (!exists(TASKS_ROOT)) {
    add("error", "tasks-root-missing", TASKS_ROOT, "任务目录根不存在");
  } else {
    let entries = [];
    try {
      entries = fs.readdirSync(TASKS_ROOT, { withFileTypes: true });
    } catch {}
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const name = ent.name;
      if (name.startsWith(".") || name.startsWith("_")) continue;
      if (name.startsWith("task-") && !ids.has(name)) add("warning", "orphan-dir", name, "目录不在 tasks.json 名册中");
    }
  }

  for (const task of tasks) {
    if (!task || typeof task !== "object") continue;
    const id = task.id || "(missing-id)";
    const dirRaw = task.progressDir || "~/.task-hub/tasks/" + (task.id || "");
    const dir = expandHome(dirRaw);
    if (!exists(dir)) {
      add("warning", "task-dir-missing", id, dirRaw);
    } else {
      const budget = (filePath, label, limits) => {
        if (!exists(filePath)) return;
        const text = readText(filePath);
        const stats = lineAndByteStats(text);
        if (stats.lines > limits.lines || stats.bytes > limits.bytes) {
          add("warning", "over-budget", id, `${label}: ${stats.lines} 行 / ${stats.bytes} 字节（预算 ${limits.lines} 行 / ${limits.bytes} 字节）`);
        }
      };
      budget(path.join(dir, "HEAD.md"), "HEAD.md", DOC_BUDGETS["HEAD.md"]);
      budget(path.join(dir, "SUMMARY.md"), "SUMMARY.md", DOC_BUDGETS["SUMMARY.md"]);
      budget(path.join(dir, "RUNBOOK.md"), "RUNBOOK.md", DOC_BUDGETS["RUNBOOK.md"]);
      const progressDir = path.join(dir, "progress");
      if (exists(progressDir)) {
        let files = [];
        try {
          files = fs.readdirSync(progressDir, { withFileTypes: true });
        } catch {}
        for (const f of files) {
          if (!f.isFile() || !/\.md$/i.test(f.name)) continue;
          budget(path.join(progressDir, f.name), "progress/" + f.name, DOC_BUDGETS.progress);
        }
      } else {
        add("warning", "missing-required-file", id, "progress/ 目录不存在");
      }
      if (!exists(path.join(dir, "HEAD.md"))) add("warning", "missing-required-file", id, "HEAD.md");
      if (!exists(path.join(dir, "SUMMARY.md"))) add("warning", "missing-required-file", id, "SUMMARY.md");

      const bucketsFile = path.join(dir, "buckets.json");
      if (exists(bucketsFile)) {
        const bk = readJson(bucketsFile, null);
        if (!bk || typeof bk !== "object") add("warning", "buckets-unreadable", id, "buckets.json 不是合法 JSON");
        else if (Object.prototype.hasOwnProperty.call(bk, "repos")) add("warning", "buckets-stale-repos", id, "buckets.json 仍残留已废弃的 repos 键");
      }
      if (exists(path.join(dir, ".dispatch.json"))) {
        add("info", "dispatch-legacy-location", id, "任务目录仍有 .dispatch.json；新位置为 ~/.task-hub/state/dispatch/<task-id>.json");
      }
    }

    for (const member of Array.isArray(task.members) ? task.members : []) {
      const canon = canonicalMemberDir(task, member);
      if (canon.reason === "relative-directory") {
        add("warning", "member-relative-directory", id, `${(member && member.sessionId) || "(无会话)"}: ${(member && member.directory) || ""}`);
      } else if (canon.reason === "relative-task-id") {
        add("warning", "member-relative-directory", id, `${(member && member.sessionId) || "(无会话)"}: ${(member && member.directory) || ""}（相对路径按任务目录归一，建议改绝对路径）`);
      } else if (canon.reason === "no-directory") {
        add("warning", "member-no-directory", id, `${(member && member.sessionId) || "(无会话)"}: 缺 directory`);
      }
      if (!member || !member.role) {
        add("warning", "member-missing-role", id, `${(member && member.sessionId) || "(无会话)"}: 缺少 role`);
      }
    }
    const att = attributeMembers(task);
    for (const u of att.unassigned) {
      if (u.reason === "legacy-long-lived") {
        add("warning", "legacy-long-lived", id, `${(u.member && u.member.sessionId) || "(无会话)"}: ${posixSlash(u.directory || "")}`);
      }
    }

    const repos = task.board && Array.isArray(task.board.repos) ? task.board.repos : [];
    if (!repos.length) add("info", "task-no-board", id, "任务没有 board.repos");
    for (const repo of repos) {
      const key = (repo && repo.key) || "(no-key)";
      const target = `${id}/${key}`;
      const rootRaw = String((repo && repo.root) || "");
      if (!String((repo && repo.base) || "").trim()) add("warning", "repo-missing-base", target, "未写 base");
      if (!rootRaw.trim()) add("warning", "repo-root-missing", target, "未写 root");
      else if (!exists(expandHome(rootRaw))) add("warning", "repo-root-missing", target, rootRaw);
      const bl = (repo && repo.baseline) || {};
      const blPath = String(bl.path || "").trim();
      if (baselineDeclared(bl)) {
        if (!blPath) add("warning", "baseline-path-empty", target, `branch=${bl.branch}`);
        else {
          if (normDir(blPath) === normDir(rootRaw)) add("warning", "baseline-equals-root", target, `baseline.path == repo.root: ${blPath}`);
          if (!exists(expandHome(blPath))) add("warning", "worktree-path-missing", target, `baseline ${blPath}`);
        }
      } else if (blPath) {
        add("warning", "baseline-path-without-branch", target, blPath);
      }
      for (const row of Array.isArray(repo && repo.parallels) ? repo.parallels : []) {
        if (!row || !String(row.path || "").trim()) continue;
        if (normDir(row.path) === normDir(rootRaw)) add("warning", "parallel-equals-root", target, `parallel ${row.path}`);
        if (!exists(expandHome(row.path))) add("warning", "worktree-path-missing", target, `parallel ${row.path}`);
      }
    }
  }

  const count = (sev) => findings.filter((f) => f.severity === sev).length;
  return {
    ok: true,
    checkedAt,
    summary: { errors: count("error"), warnings: count("warning"), infos: count("info") },
    taskCount: tasks.length,
    findings
  };
}

/* ---------------- 写 status.js（兼容保留） ---------------- */

function writeStatus(siteTaskDir, obj, genAt, inputs) {
  const header = [
    "/* 本文件由 board-gen 从账本生成，勿手改。",
    "   兼容保留：旧页缓存 / 回滚 / 未入账旧页用；新页面（/board/ 总览与详情）读 board/board-data.js。",
    "   源：" + inputs.join(" + "),
    "   生成：" + genAt,
    "   要改状态写 HEAD.md；要改进度 goal/note/steps、写 done 改任务目录 buckets.json；分支表/名册外会话/流程图由账本与任务目录自动生成。 */"
  ].join("\n");
  const body = "window.TASK_STATUS = " + JSON.stringify(obj, null, 2) + ";\n";
  fs.mkdirSync(siteTaskDir, { recursive: true });
  fs.writeFileSync(path.join(siteTaskDir, "status.js"), header + "\n" + body, "utf8");
}

/* ---------------- 更新 panel-data.js 的 tasks 区 ---------------- */

function matchBracket(text, openIdx) {
  let depth = 0;
  let inStr = null;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      continue;
    }
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function q(v) {
  return JSON.stringify(String(v == null ? "" : v));
}

function serializeTaskRow(t) {
  const lines = [
    "id: " + q(t.id) + ", title: " + q(t.title || "") + ", phase: " + q(t.phase || "待确认") + ",",
    "href: " + q(t.href || "") + ",",
    "headline: " + q(t.headline || "—") + ",",
    "hasPage: " + (t.hasPage === true ? "true" : "false") + ", updatedAt: " + q(t.updatedAt || "") + ",",
    "links: [" + (Array.isArray(t.links) ? t.links : []).map((l) => "{ label: " + q(l.label) + ", href: " + q(l.href) + " }").join(", ") + "]"
  ];
  return "{\n  " + lines.join("\n  ") + "\n}";
}

function updatePanel(siteRoot, ledgerRows, genAt, existingPanel) {
  const file = path.join(siteRoot, "panel-data.js");
  let text = readText(file);
  if (!text) throw new Error("panel-data.js 不可读: " + file);
  const start = text.indexOf("tasks: [");
  if (start < 0) throw new Error("panel-data.js 未找到 tasks 数组");
  const open = text.indexOf("[", start);
  const close = matchBracket(text, open);
  if (close < 0) throw new Error("panel-data.js tasks 数组括号不匹配");

  const existing = (existingPanel && Array.isArray(existingPanel.tasks) ? existingPanel.tasks : []).slice();
  const ledgerIds = new Set(Object.keys(ledgerRows));
  const ordered = [];
  for (const t of existing) ordered.push(ledgerIds.has(t.id) ? ledgerRows[t.id] : t);
  for (const id of Object.keys(ledgerRows)) if (!existing.some((t) => t.id === id)) ordered.push(ledgerRows[id]);

  const body = ordered.map((t) => "    " + serializeTaskRow(t).replace(/\n/g, "\n    ")).join(",\n");
  let newText = text.slice(0, open + 1) + "\n" + body + "\n  " + text.slice(close);
  // 顶部面板 updatedAt：文件里第一个 updatedAt 即站点级
  newText = newText.replace(/updatedAt:\s*"(?:[^"\\]|\\.)*"/, "updatedAt: " + q(genAt + " 由账本生成"));
  // 修复(2026-12-16)：写前验语法（regex 改坏不落盘），原地写（保硬链接），写后回读断言条数不缩。
  // 此时 board-data.js 已写（先写 board-data 再写 panel-data），失败一律提示重跑 --all。
  var panelRedoHint = "；请重跑 taskhub board-gen --all 使 board-data.js 与 panel-data.js 一致";
  try {
    new vm.Script(newText, { filename: file });
  } catch (e) {
    throw new Error("panel-data.js 写前语法校验失败（未写入）：" + String((e && e.message) || e) + panelRedoHint);
  }
  fs.writeFileSync(file, newText, "utf8");
  const got = evalWindow(file, "PANEL_DATA");
  const gotTasks = got && Array.isArray(got.tasks) ? got.tasks : null;
  if (
    !gotTasks ||
    gotTasks.length !== ordered.length ||
    gotTasks.length < existing.length ||
    !gotTasks.every((t) => t && typeof t.id === "string")
  ) {
    throw new Error(
      "panel-data.js 写后回读断言失败：tasks=" + (gotTasks ? gotTasks.length : "?") + "（应 " + ordered.length + " 条，原有 " + existing.length + "）" + panelRedoHint
    );
  }
  return ordered.length;
}

/* ---------------- 写 board/board-data.js（页面唯一数据源） ---------------- */

function legacyRowOf(row) {
  const hasPage = row && row.hasPage === true;
  return {
    id: (row && row.id) || "",
    title: (row && row.title) || "",
    phase: (row && row.phase) || "待确认",
    headline: (row && row.headline) || "—",
    href: hasPage ? "/" + row.id + "/" : "",
    hasPage,
    updatedAt: (row && row.updatedAt) || ""
  };
}

function boardDataHeader(genAt) {
  return (
    "/* 本文件由 board-gen 从账本生成，勿手改。生成：" +
    genAt +
    "。源：tasks.json + 各任务 HEAD.md/buckets.json + 现有 panel-data.js。 */\n"
  );
}

/** A5/B3：读现有 board/board-data.js；缺失、eval 失败或 tasks 非数组都抛错，要求先跑 --all。 */
function readExistingBoardData(siteRoot) {
  const file = path.join(siteRoot, "board", "board-data.js");
  const existing = exists(file) ? evalWindow(file, "BOARD_DATA") : null;
  if (!existing || existing.__evalError || !Array.isArray(existing.tasks)) {
    throw new Error("board/board-data.js 缺失或不可解析，请先跑 taskhub board-gen --all");
  }
  return existing;
}

/**
 * A5/B3/S1：生成 <站点根>/board/board-data.js（页面唯一数据源）。
 * --all：tasks = 本次全部 status（tasks.json 顺序），legacy = panel.tasks 中不在全量 allLedgerIds 的行；
 * --task：保留现有 board-data 里 id ∈ allLedgerIds 且非本次处理的条目，替换/追加本次 status；
 *        缺失/坏的 board-data 直接错误（要求 --all），防缩表。
 * 写前验语法；写后 evalWindow 回读断言（--task 不缩表按 existing 过滤 allLedgerIds 后的条数比对）。
 */
function writeBoardData(siteRoot, { isAll, processed, processedOrder, allTasks, allLedgerIds, panel, genAt, dryRun }) {
  const panelTasks = panel && Array.isArray(panel.tasks) ? panel.tasks : [];
  const legacy = panelTasks.filter((t) => t && !allLedgerIds.has(t.id)).map(legacyRowOf);

  let existing = null;
  let tasksOut = [];
  if (isAll) {
    tasksOut = (allTasks || []).map((t) => processed.get(t.id)).filter(Boolean);
  } else {
    existing = readExistingBoardData(siteRoot);
    // 修复(2026-12-16)：board-data 的 tasks[] 用 taskId 标识（与 status.js 同形状），不是 panel 行的 id。
    const tidOf = (t) => t && (t.taskId || t.id);
    const allowed = existing.tasks.filter((t) => t && allLedgerIds.has(tidOf(t)));
    const seen = new Set();
    for (const t of allowed) {
      const tid = tidOf(t);
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      tasksOut.push(processed.get(tid) || t);
    }
    for (const id of processedOrder) {
      if (seen.has(id)) continue;
      seen.add(id);
      tasksOut.push(processed.get(id));
    }
  }

  const obj = { version: 1, generatedAt: genAt, tasks: tasksOut, legacy };
  const text = boardDataHeader(genAt) + "window.BOARD_DATA = " + JSON.stringify(obj, null, 2) + ";\n";
  new vm.Script(text);

  let checked = false;
  if (!dryRun) {
    const dir = path.join(siteRoot, "board");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "board-data.js");
    fs.writeFileSync(file, text, "utf8");
    const got = evalWindow(file, "BOARD_DATA");
    const gotTasks = got && Array.isArray(got.tasks) ? got.tasks : null;
    const gotLegacy = got && Array.isArray(got.legacy) ? got.legacy : null;
    if (!gotTasks || !gotLegacy) {
      throw new Error(
        "board-data.js 回读失败：tasks=" +
          (gotTasks ? gotTasks.length : "?") +
          " legacy=" +
          (gotLegacy ? gotLegacy.length : "?") +
          "；请改跑 taskhub board-gen --all"
      );
    }
    if (isAll) {
      const wantTasks = (allTasks || []).length;
      if (gotTasks.length !== wantTasks || gotLegacy.length !== legacy.length) {
        throw new Error(
          "board-data.js 回读断言失败：tasks=" +
            gotTasks.length +
            "（应收 " +
            wantTasks +
            "）legacy=" +
            gotLegacy.length +
            "（应收 " +
            legacy.length +
            "）；请改跑 taskhub board-gen --all"
        );
      }
    } else {
      const expected = existing.tasks.filter((t) => t && allLedgerIds.has(t && (t.taskId || t.id)));
      const wantIds = new Set(expected.map((t) => t.taskId || t.id));
      const stillAll = Array.from(wantIds).every((id) => gotTasks.some((t) => t && (t.taskId || t.id) === id));
      if (gotTasks.length < expected.length || !stillAll) {
        throw new Error(
          "board-data.js 回读断言失败：tasks=" +
            gotTasks.length +
            "（原 " +
            expected.length +
            " 条）；若 tasks.json 刚删过任务，请改跑 taskhub board-gen --all"
        );
      }
    }
    checked = true;
  }
  return { tasks: tasksOut.length, legacy: legacy.length, checked };
}

/* ---------------- 主流程 ---------------- */

export function runBoardGen(opts = {}) {
  const siteRoot = path.resolve(opts.site || DEFAULT_SITE);
  const dryRun = !!opts.dryRun;
  const genAt = stamp();
  if (!exists(siteRoot)) throw new Error("站点根不存在: " + siteRoot);

  const data = readJson(TASKS_FILE, null);
  if (!data || !Array.isArray(data.tasks)) throw new Error("tasks.json 不可读: " + TASKS_FILE);

  const allLedgerIds = new Set(data.tasks.map((t) => t && t.id).filter(Boolean));

  let tasks = data.tasks;
  if (opts.task) {
    const one = tasks.find((t) => t.id === opts.task);
    if (!one) throw new Error("tasks.json 无此任务: " + opts.task);
    tasks = [one];
    // 修复(2026-12-16)：--task 先校验已有 board/board-data.js；缺失/不可解析直接抛错，不写任何东西（防缩表）。
    readExistingBoardData(siteRoot);
  }

  const panel = evalWindow(path.join(siteRoot, "panel-data.js"), "PANEL_DATA");
  const panelById = {};
  if (panel && Array.isArray(panel.tasks)) for (const t of panel.tasks) panelById[t.id] = t;

  const results = [];
  const ledgerRows = {};
  const processed = new Map();
  const processedOrder = [];
  const gitCache = { tip: new Map(), target: new Map(), against: new Map(), local: new Map() };

  for (const task of tasks) {
    const taskDir = expandHome(task.progressDir || "~/.task-hub/tasks/" + task.id);
    const siteTaskDir = path.join(siteRoot, task.id);

    const headMd = readText(path.join(taskDir, "HEAD.md"));
    const head = parseHead(headMd);
    const hasSummary = exists(path.join(taskDir, "SUMMARY.md"));

    const statusFile = path.join(siteTaskDir, "status.js");
    const status = evalWindow(statusFile, "TASK_STATUS");
    const statusBroken = !!strictParseError(statusFile);

    const bk = loadBuckets(taskDir, statusBroken ? null : status, dryRun);
    const buckets = bk.data;

    const obj = buildStatus(task, { buckets, head, genAt, panelRow: panelById[task.id], siteTaskDir, gitCache });

    const inputs = ["tasks.json", task.id + "/HEAD.md"];
    if (hasSummary) inputs.push(task.id + "/SUMMARY.md");
    if (buckets) inputs.push(task.id + "/buckets.json");

    processed.set(task.id, obj);
    processedOrder.push(task.id);
    // 修复(2026-12-16)：不再写 <task-id>/index.html（ensureIndex 已删），任务页由站点跳转壳维护。
    if (!dryRun) writeStatus(siteTaskDir, obj, genAt, inputs);

    ledgerRows[task.id] = {
      id: task.id,
      title: task.title || task.id,
      phase: obj.phase,
      href: "/board/#" + task.id,
      headline: (head.status || (buckets && buckets.headline) || task.goal || "").slice(0, 200) || "—",
      hasPage: true,
      updatedAt: genAt + " 由账本生成",
      links:
        panelById[task.id] && Array.isArray(panelById[task.id].links) && panelById[task.id].links.length
          ? rewriteSelfLinks(panelById[task.id].links, task.id)
          : [{ label: "任务看板", href: "/board/#" + task.id }]
    };

    results.push({
      id: task.id,
      title: task.title || "",
      version: obj.version,
      phase: obj.phase,
      statusBroken,
      buckets: bk.source + (bk.created ? " (created)" : ""),
      lanes: Array.isArray(obj.lanes) ? obj.lanes.length : 0,
      repos: Array.isArray(obj.repos) ? obj.repos.length : 0,
      branches: Array.isArray(obj.branches) ? obj.branches.length : 0,
      aside: Array.isArray(obj.aside) ? obj.aside.length : 0,
      flows: Array.isArray(obj.flows) ? obj.flows.length : 0,
      blocked: obj.blocked.length,
      next: obj.next.length,
      headlineLen: obj.headline.length,
      statusPath: path.join(siteTaskDir, "status.js")
    });
  }

  const boardData = writeBoardData(siteRoot, {
    isAll: !opts.task,
    processed,
    processedOrder,
    allTasks: data.tasks,
    allLedgerIds,
    panel,
    genAt,
    dryRun
  });

  // 修复(2026-12-16)：先写 board-data 再写 panel-data；后者失败时按错误提示重跑 --all 保持一致。
  let panelRows = 0;
  if (!dryRun) panelRows = updatePanel(siteRoot, ledgerRows, genAt, panel);

  return { ok: true, dryRun, siteRoot, generatedAt: genAt, taskCount: results.length, panelRows, boardData, results };
}

function printAndExit() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "board-gen —— 从账本生成任务看板数据",
        "",
        "  node scripts/board-gen.mjs --all [--dry-run] [--site DIR]",
        "  node scripts/board-gen.mjs --task <task-id> [--dry-run] [--site DIR]",
        "",
        "真源：~/.task-hub/tasks.json（board.repos 单一账本）+ 各任务目录 HEAD.md/SUMMARY.md；buckets.json 只作 lanes 进度/ done / links 叠加，branches/aside/flows 自动生成，blocked/next/doing 来自 HEAD.md。",
        "生成：<站点根>/board/board-data.js（页面唯一数据源，/board/ 总览与详情读它）+ <站点根>/<task-id>/status.js（兼容保留：旧页缓存/回滚/未入账旧页用）+ panel-data.js 的 tasks 行（含 href: /board/#<id>）。",
        "不再写任何 <task-id>/index.html；--task 需要已有 board/board-data.js，缺失或损坏请先跑 --all。"
      ].join("\n")
    );
    return;
  }
  if (!opts.task && !opts.all) {
    console.error("需要 --task <id> 或 --all");
    process.exit(1);
  }
  try {
    const summary = runBoardGen(opts);
    console.log(JSON.stringify(summary, null, 2));
  } catch (e) {
    console.error(String((e && e.message) || e));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  printAndExit();
}

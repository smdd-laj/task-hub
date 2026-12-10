#!/usr/bin/env node
/**
 * board-gen —— 任务网页看板数据生成器。
 *
 * 本机任务看板（http://www.liaojieagentwork.com:11239/<task-id>/）不再手维护 status.js，
 * 改为从账本生成：
 *   真源 = ~/.task-hub/tasks.json（任务/成员/板）+ 各任务目录 HEAD.md / SUMMARY.md
 *   辅助 = 任务目录里的 buckets.json（首次从现有 status.js 提取的策划内容：分组、任务线、
 *          分支、流程图、名册外会话、列表等）。存在就读；不存在不报错。
 *
 * 生成物是数据文件，页面渲染层原样复用 board/task-board.js，不改前端。
 * 页面顶部时间戳与「由账本生成」来源标注写进 updatedAt 字段。
 *
 * 用法：
 *   node scripts/board-gen.mjs --all
 *   node scripts/board-gen.mjs --task task-ehn6pv
 *   node scripts/board-gen.mjs --all --dry-run
 *   node scripts/board-gen.mjs --all --site D:/phpstudy_pro/WWW/www.agentwork.com
 *
 * 只写站点的 <task-id>/status.js、<task-id>/index.html（缺失或非模板时）、<task-id>/buckets.json（首次）、
 * 以及站点根 panel-data.js 的 tasks 行。禁止一切 git 写操作。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HOME = process.env.USERPROFILE || os.homedir();
const TASK_HUB = path.join(HOME, ".task-hub");
const TASKS_FILE = path.join(TASK_HUB, "tasks.json");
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
  const b = {
    _note:
      "board-gen 首次从现有 status.js 提取的策划内容，作为生成输入长期保留。要改看板的仓库分组、任务线、分支、流程图、名册外会话或列表，改本文件，不要手改 status.js。",
    version: status.version === 3 ? 3 : 2
  };
  for (const k of ["title", "phase", "updatedAt", "headline", "lanes", "repos", "branches", "aside", "flows", "done", "doing", "blocked", "next", "links"]) {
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
        place: "长期",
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

/** 找出 tasks.json 成员中目录等于指定 worktree 的成员。 */
function membersAt(task, dir) {
  const key = normDir(dir);
  if (!key) return [];
  return (task && Array.isArray(task.members) ? task.members : []).filter(
    (m) => normDir(m && m.directory) === key
  );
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
function seatFromMember(member, lane) {
  return {
    role: (member && member.role) || "main",
    sessionId: member.sessionId || "",
    sessionName: (lane && lane.sessionName) || (member && (member.alias || member.title)) || "未命名",
    goal: (lane && lane.goal) || "",
    note: (lane && lane.note) || "",
    steps: lane && Array.isArray(lane.steps) ? lane.steps : []
  };
}

/** tasks.json 的 board.repos 是 App 面板用的；网页 status.js 在 buckets.repos 缺失时回退到这里。 */
function reposFromTaskBoard(task, buckets) {
  const board = task && task.board && Array.isArray(task.board.repos) ? task.board.repos : null;
  if (!board || !board.length) return null;
  const lanes = laneMapBySession(buckets);
  return board.map((repo) => {
    const longLived = (repo.longLived || []).map((seat) => {
      const candidates = membersAt(task, seat.path || seat.worktree);
      const member = candidates.find((m) => m && m.role === "main") || candidates[0];
      const lane = member ? lanes.get(member.sessionId) : null;
      let out = {
        kind: seat.kind || "",
        branch: seat.branch || "",
        worktree: seat.path || seat.worktree || "",
        note: (lane && lane.note) || seat.note || seat.purpose || ""
      };
      if (member) out = Object.assign(out, seatFromMember(member, lane));
      return out;
    });
    const execution = [];
    const baseline = repo.baseline || {};
    if (baseline.branch) {
      const sessions = membersAt(task, baseline.path).map((m) => seatFromMember(m, lanes.get(m.sessionId)));
      execution.push({
        branch: baseline.branch,
        baseline: (repo.base || "").replace(/^origin\//, "") || "",
        worktree: baseline.path || "",
        sessions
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

/* ---------------- 组装 status 对象 ---------------- */

function validPhase(p) {
  return VALID_PHASES.has(p) ? p : "";
}
function mapStatus(s) {
  if (s === "done") return "已完成";
  if (s === "dropped") return "待确认";
  return "进行中";
}
function mergeList(a, b) {
  const out = [];
  const seen = new Set();
  for (const x of [...(a || []), ...(b || [])]) {
    const k = String(x).trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}
function ensurePanelLink(links) {
  const list = Array.isArray(links) ? links.slice() : [];
  if (!list.some((l) => (l.href || "") === "/" || l.label === "综合面板")) list.unshift({ label: "综合面板", href: "/" });
  return list;
}

function buildStatus(task, { buckets, head, genAt, panelRow }) {
  const id = task.id;
  const title = task.title || (buckets && buckets.title) || id;
  const phase =
    validPhase(buckets && buckets.phase) || validPhase(panelRow && panelRow.phase) || mapStatus(task.status);
  const statusText = head.status || (buckets && buckets.headline) || task.goal || "";
  const headline = statusText.length > 700 ? statusText.slice(0, 700) + "…" : statusText;

  const bucketRepos = buckets && Array.isArray(buckets.repos) && buckets.repos.length ? buckets.repos : null;
  const repoSource = bucketRepos || reposFromTaskBoard(task, buckets);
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
    if (bucketRepos) {
      out.lanes = reposToLanes(repoSource); // 原样保留 buckets.repos 的三级分组行为
    } else {
      // 修复(2026-12-10)：buckets.repos 缺失时回退 tasks.json board.repos；保留 buckets.lanes 的步骤，
      // 但每条 lane 都补 repo 键，否则站点 renderLanes() 会把已分组的线再画一遍。
      const repoOfSession = repoKeyBySession(repoSource);
      const fallbackRepo = (repoSource[0] && repoSource[0].key) || "";
      const lanes = (buckets && Array.isArray(buckets.lanes) ? buckets.lanes : []).map((lane) => {
        const copy = Object.assign({}, lane);
        if (!copy.repo && copy.sessionId && repoOfSession.has(copy.sessionId)) copy.repo = repoOfSession.get(copy.sessionId);
        if (!copy.repo) copy.repo = fallbackRepo;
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
    }
  } else if (buckets && Array.isArray(buckets.lanes) && buckets.lanes.length) {
    out.lanes = buckets.lanes;
  } else if (!buckets) {
    out.lanes = synthLanesFromMembers(task);
  } else {
    out.lanes = [];
  }

  out.branches = (buckets && buckets.branches) || [];
  out.aside = (buckets && buckets.aside) || [];
  out.flows = (buckets && buckets.flows) || [];

  out.blocked = mergeList((buckets && buckets.blocked) || [], head.blocked);
  out.next = mergeList((buckets && buckets.next) || [], head.next);
  out.done = (buckets && buckets.done) || [];
  out.doing = mergeList((buckets && buckets.doing) || [], head.doing);

  out.links = ensurePanelLink((buckets && buckets.links) || []);
  return out;
}

/* ---------------- 写 status.js / index.html ---------------- */

function writeStatus(siteTaskDir, obj, genAt, inputs) {
  const header = [
    "/* 本文件由 board-gen 从账本生成，勿手改。",
    "   源：" + inputs.join(" + "),
    "   生成：" + genAt,
    "   要改状态写 HEAD.md；要改仓库分组/任务线/分支/流程图/列表改 buckets.json。 */"
  ].join("\n");
  const body = "window.TASK_STATUS = " + JSON.stringify(obj, null, 2) + ";\n";
  fs.mkdirSync(siteTaskDir, { recursive: true });
  fs.writeFileSync(path.join(siteTaskDir, "status.js"), header + "\n" + body, "utf8");
}

function ensureIndex(siteTaskDir, siteRoot, title) {
  const file = path.join(siteTaskDir, "index.html");
  const cur = exists(file) ? readText(file) : "";
  if (cur.includes("task-board.js")) return false; // 已是模板页，不动
  const tplFile = path.join(siteRoot, "_template", "index.html");
  let tpl = readText(tplFile);
  if (!tpl) return false;
  tpl = tpl.replace(/<title>[^<]*<\/title>/, `<title>${title} · 看板</title>`);
  fs.mkdirSync(siteTaskDir, { recursive: true });
  fs.writeFileSync(file, tpl, "utf8");
  return true;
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
  fs.writeFileSync(file, newText, "utf8");
  return ordered.length;
}

/* ---------------- 主流程 ---------------- */

export function runBoardGen(opts = {}) {
  const siteRoot = path.resolve(opts.site || DEFAULT_SITE);
  const dryRun = !!opts.dryRun;
  const genAt = stamp();
  if (!exists(siteRoot)) throw new Error("站点根不存在: " + siteRoot);

  const data = readJson(TASKS_FILE, null);
  if (!data || !Array.isArray(data.tasks)) throw new Error("tasks.json 不可读: " + TASKS_FILE);

  let tasks = data.tasks;
  if (opts.task) {
    const one = tasks.find((t) => t.id === opts.task);
    if (!one) throw new Error("tasks.json 无此任务: " + opts.task);
    tasks = [one];
  }

  const panel = evalWindow(path.join(siteRoot, "panel-data.js"), "PANEL_DATA");
  const panelById = {};
  if (panel && Array.isArray(panel.tasks)) for (const t of panel.tasks) panelById[t.id] = t;

  const results = [];
  const ledgerRows = {};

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

    const obj = buildStatus(task, { buckets, head, genAt, panelRow: panelById[task.id] });

    const inputs = ["tasks.json", task.id + "/HEAD.md"];
    if (hasSummary) inputs.push(task.id + "/SUMMARY.md");
    if (buckets) inputs.push(task.id + "/buckets.json");

    let indexWritten = false;
    if (!dryRun) {
      writeStatus(siteTaskDir, obj, genAt, inputs);
      indexWritten = ensureIndex(siteTaskDir, siteRoot, task.title || task.id);
    }

    ledgerRows[task.id] = {
      id: task.id,
      title: task.title || task.id,
      phase: obj.phase,
      headline: (head.status || (buckets && buckets.headline) || task.goal || "").slice(0, 200) || "—",
      hasPage: true,
      updatedAt: genAt + " 由账本生成",
      links:
        (panelById[task.id] && Array.isArray(panelById[task.id].links) && panelById[task.id].links.length
          ? panelById[task.id].links
          : [{ label: "任务看板", href: "/" + task.id + "/" }])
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
      blocked: obj.blocked.length,
      next: obj.next.length,
      headlineLen: obj.headline.length,
      indexWritten,
      statusPath: path.join(siteTaskDir, "status.js")
    });
  }

  let panelRows = 0;
  if (!dryRun) panelRows = updatePanel(siteRoot, ledgerRows, genAt, panel);

  return { ok: true, dryRun, siteRoot, generatedAt: genAt, taskCount: results.length, panelRows, results };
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
        "真源：~/.task-hub/tasks.json + 各任务目录 HEAD.md/SUMMARY.md（buckets.json 若存在也读）。",
        "生成：<站点根>/<task-id>/status.js，必要时补 index.html；更新 panel-data.js 的 tasks 行。"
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

#!/usr/bin/env node
/**
 * Install the Task Hub agent kit into an OpenCode config directory.
 *
 * Copies integrations/opencode/agents/*.md into <config>/agent/ and
 * integrations/opencode/skills/* into <config>/skills/.
 *
 * Presets:
 *   core (default) -> agents/ + skills/ only: the coordination crew
 *                     (看板操作 / 信箱调度 / 看板管家 / worktree-builder) and task-board.
 *   full           -> core + agents-full/: the general S/M/L pipeline agents
 *                     (分档开发主代理, code-scout, solution-designer,
 *                     design-reviewer, implementer, code-reviewer,
 *                     commit-reviewer, explore, general).
 *
 * Placeholders replaced on the way out:
 *   {{MAIN_AGENT}}    --main-agent
 *   {{TASK_HUB_HOME}} --task-hub-home
 *   {{CONFIG_DIR}}    the --config-dir being installed into
 *   {{WORKSPACE}}     --workspace (where business repos live)
 *   {{EXPLAIN_CLI}}   --explain-cli (read-only schema/query CLI)
 *
 * Usage:
 *   node scripts/install-integrations.mjs
 *   node scripts/install-integrations.mjs --preset full --main-agent "build" --dry-run
 *   node scripts/install-integrations.mjs --config-dir "C:\Users\me\.config\opencode" --force
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const sourceRoot = path.join(repoRoot, "integrations", "opencode");

const PRESETS = ["core", "full"];

const HELP = `usage: node scripts/install-integrations.mjs [--preset core|full] [--main-agent NAME]
       [--config-dir DIR] [--workspace DIR] [--task-hub-home DIR]
       [--explain-cli CMD] [--dry-run] [--force]

presets:
  core  (default)  coordination crew + task-board skill:
                   看板操作 / 信箱调度 / 看板管家 / worktree-builder + skills/task-board
  full             core + the general development pipeline agents:
                   分档开发主代理 / code-scout / solution-designer / design-reviewer /
                   implementer / code-reviewer / commit-reviewer / explore / general

placeholders written into the installed files:
  {{MAIN_AGENT}}     --main-agent, the primary agent name (default: build)
  {{CONFIG_DIR}}     the --config-dir being installed into
  {{WORKSPACE}}      --workspace, where your business repos live (default: ~/work)
  {{TASK_HUB_HOME}}  --task-hub-home (default: ~/.task-hub)
  {{EXPLAIN_CLI}}    --explain-cli, a read-only schema/query CLI (default: explain)

other flags:
  --dry-run   print the file list, write nothing
  --force     overwrite existing files (a .bak-<timestamp> copy is kept)`;

function parseArgs(argv) {
  const out = {
    preset: "core",
    mainAgent: "build",
    configDir: "",
    taskHubHome: "",
    workspace: "",
    explainCli: "explain",
    dryRun: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--preset") out.preset = argv[++i] || out.preset;
    else if (a === "--main-agent") out.mainAgent = argv[++i] || out.mainAgent;
    else if (a === "--config-dir") out.configDir = argv[++i] || "";
    else if (a === "--task-hub-home") out.taskHubHome = argv[++i] || "";
    else if (a === "--workspace") out.workspace = argv[++i] || "";
    else if (a === "--explain-cli") out.explainCli = argv[++i] || out.explainCli;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--force") out.force = true;
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else {
      console.error(`unknown argument: ${a}\n\n${HELP}`);
      process.exit(1);
    }
  }
  if (!PRESETS.includes(out.preset)) {
    console.error(`unknown preset: ${out.preset} (expected one of: ${PRESETS.join(", ")})`);
    process.exit(1);
  }
  return out;
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function configDirFor(arg) {
  if (arg) return path.resolve(arg);
  if (process.env.OPENCODE_CONFIG_DIR) return path.resolve(process.env.OPENCODE_CONFIG_DIR);
  return path.join(os.homedir(), ".config", "opencode");
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true });
}

function installFile(src, dest, vars, { dryRun, force }) {
  let text = fs.readFileSync(src, "utf8");
  for (const [key, value] of Object.entries(vars)) text = text.replaceAll(key, value);
  const exists = fs.existsSync(dest);
  if (exists && !force) {
    const same = fs.readFileSync(dest, "utf8") === text;
    if (same) return { dest, state: "unchanged" };
    return { dest, state: "skipped (exists, use --force)" };
  }
  if (dryRun) return { dest, state: exists ? "would overwrite" : "would create" };
  if (exists) fs.copyFileSync(dest, `${dest}.bak-${timestamp()}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, "utf8");
  return { dest, state: exists ? "overwritten (backup kept)" : "created" };
}

function installAgentDir(dir, configDir, vars, opts, results) {
  if (!fs.existsSync(dir)) {
    console.error(`missing source: ${dir}`);
    process.exit(1);
  }
  for (const entry of listFiles(dir)) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    results.push(installFile(path.join(dir, entry.name), path.join(configDir, "agent", entry.name), vars, opts));
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const configDir = configDirFor(opts.configDir);
  const taskHubHome = path.resolve(opts.taskHubHome || path.join(os.homedir(), ".task-hub"));
  const workspace = path.resolve(opts.workspace || path.join(os.homedir(), "work"));
  const slash = (p) => p.replaceAll("\\", "/");
  const vars = {
    "{{MAIN_AGENT}}": opts.mainAgent,
    "{{TASK_HUB_HOME}}": slash(taskHubHome),
    "{{CONFIG_DIR}}": slash(configDir),
    "{{WORKSPACE}}": slash(workspace),
    "{{EXPLAIN_CLI}}": opts.explainCli,
  };
  if (!fs.existsSync(sourceRoot)) {
    console.error(`missing source: ${sourceRoot}`);
    process.exit(1);
  }
  console.log(`config: ${configDir}`);
  console.log(`preset: ${opts.preset}`);
  console.log(`main agent: ${opts.mainAgent}`);
  console.log(`workspace: ${workspace}`);
  console.log(`task hub home: ${taskHubHome}`);
  console.log(`explain cli: ${opts.explainCli}`);
  if (opts.dryRun) console.log("dry run, nothing written");

  const results = [];
  installAgentDir(path.join(sourceRoot, "agents"), configDir, vars, opts, results);
  if (opts.preset === "full") {
    installAgentDir(path.join(sourceRoot, "agents-full"), configDir, vars, opts, results);
  }

  const skillsDir = path.join(sourceRoot, "skills");
  for (const entry of listFiles(skillsDir)) {
    if (!entry.isDirectory()) continue;
    const src = path.join(skillsDir, entry.name, "SKILL.md");
    if (!fs.existsSync(src)) continue;
    results.push(installFile(src, path.join(configDir, "skills", entry.name, "SKILL.md"), vars, opts));
  }

  for (const r of results) console.log(`${r.state.padEnd(26)} ${r.dest}`);
  const changed = results.filter((r) => !r.state.startsWith("skipped") && r.state !== "unchanged").length;
  console.log(`\n${results.length} file(s), ${changed} to write`);

  if (!opts.dryRun) {
    console.log("\nnext:");
    console.log("  1. restart OpenChamber (agents and skills load at session start)");
    console.log('  2. run: taskhub task-create --title "first task" --goal "..." --accept "..." --repos <alias>');
    console.log("  3. open the Task Hub panel and check the three-level groups");
  }
}

main();
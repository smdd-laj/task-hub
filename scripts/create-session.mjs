/**
 * 共享建会话模块：CLI（task-create / session-create / worker-add）与只读状态服务（/task-worker）共用。
 *
 * 优先级：本机 opencode CLI `api POST /api/session` → 宿主本机 HTTP `POST /api/session` 回退。
 * 参数校验（AGENTS 白名单）与返回形状（{sessionId, via} / {error, detail}）保持 CLI 既有口径。
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

export const AGENTS = new Set(["信箱调度", "分档开发主代理", "值班调度", "看板管家"])

export function homeDir() {
  return process.env.USERPROFILE || os.homedir()
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
  } catch {
    return fallback
  }
}

export function findOpencode(home = homeDir()) {
  const known = path.join(
    home,
    "AppData", "Local", "Programs", "@openchamberelectron", "resources", "opencode-cli", "opencode.exe"
  )
  if (fs.existsSync(known)) return known
  const dirs = String(process.env.PATH || "").split(";")
  for (const d of dirs) {
    for (const name of ["opencode.exe", "opencode.cmd", "opencode"]) {
      const p = path.join(d, name)
      if (fs.existsSync(p)) return p
    }
  }
  // 修复(2026-12-07)：以前这里返回字符串 "opencode"，shell:false 下必然 spawnSync ENOENT，
  // 报错只剩一句「create-failed」，看不出是缺 CLI。现在显式返回 null，交调用方决定走 HTTP。
  return null
}

function defaultRun(cmdPath, args, opts = {}) {
  const res = spawnSync(cmdPath, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: opts.timeout || 30000,
    cwd: opts.cwd,
    shell: false
  })
  return {
    ok: res.status === 0,
    status: res.status,
    out: String(res.stdout || ""),
    err: String(res.stderr || ""),
    message: res.error ? String(res.error.message) : ""
  }
}

function endpointFor(opts = {}) {
  if (typeof opts.getEndpoint === "function") return opts.getEndpoint() || {}
  const home = opts.home || homeDir()
  const settingsFile = opts.settingsFile || path.join(home, ".config", "openchamber", "settings.json")
  const settings = readJson(settingsFile, null)
  const port = Number(settings && settings.desktopLocalPort)
  return { port: Number.isFinite(port) && port > 0 ? port : 0, token: "" }
}

async function httpCreateSession(directory, title, agent, opts = {}) {
  const ep = endpointFor(opts)
  const port = Number(ep.port) || 0
  if (!port) return { error: "no-port", detail: "settings.json 里没有 desktopLocalPort，且本机没有 opencode CLI" }
  const url = `http://127.0.0.1:${port}/api/session`
  const headers = { "content-type": "application/json" }
  if (ep.token) headers.Authorization = `Bearer ${ep.token}`
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ title, location: { directory }, agent })
    })
    const text = await res.text()
    if (!res.ok) return { error: "create-failed", detail: `HTTP ${res.status} ${text}`.slice(0, 400) }
    const data = JSON.parse(text)
    const id = String((data.data || data).id || "")
    if (!/^ses_[A-Za-z0-9]+$/.test(id)) return { error: "create-failed", detail: "no session id" }
    return { sessionId: id, via: "http" }
  } catch (error) {
    return { error: "create-failed", detail: `HTTP ${url}: ${String((error && error.message) || error)}`.slice(0, 400) }
  }
}

export async function createSession(directory, title, agent, opts = {}) {
  if (!AGENTS.has(agent)) return { error: "bad-agent", detail: agent }
  const opencode = opts.opencode !== undefined ? opts.opencode : findOpencode(opts.home)
  const runCli = typeof opts.runCli === "function" ? opts.runCli : defaultRun
  if (opencode) {
    const payload = JSON.stringify({ title, location: { directory }, agent })
    const out = await runCli(opencode, ["api", "POST", "/api/session", "-d", payload], { timeout: 60000 })
    if (out && out.ok) {
      try {
        const data = JSON.parse(out.out || "")
        const id = String((data.data || data).id || "")
        if (/^ses_[A-Za-z0-9]+$/.test(id)) return { sessionId: id, via: "cli" }
      } catch {}
      // 修复(2026-12-23)：CLI 退出码 0 但输出不是合法 JSON 或没有合法 session id 时，同样回退宿主 HTTP。
    }
    // CLI 存在但失败（如内置 server 不支持 api 子命令）时，不直接判死，回退 HTTP 再试一次。
  }
  return httpCreateSession(directory, title, agent, opts)
}

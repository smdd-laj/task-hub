window.__ModuleLoader__.load({
  id: 'dsh-taskhub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const ROUTE_SEGMENT = '/taskhub-kanban'
    const STYLE_ID = 'dsh-taskhub-style'
    const TAB_TYPE = 'taskhub-kanban'
    const SETTINGS_SECTION_ID = 'taskhub-kanban'
    /** 与 index.js 的 defaultConfig() 保持一致（测试会核对）；dataDir 默认值由服务端按 ~/.dsh 计算后下发。 */
    const CONFIG_DEFAULTS = Object.freeze({
      dataDir: '',
      showDone: true,
      showDropped: true,
      collapseFinished: false,
      showMeta: true,
      layout: 'auto',
      pollMs: 15000,
    })
    /** 纯显示偏好键：恢复默认时只重置这些，不动 dataDir。 */
    const PREFERENCE_KEYS = ['showDone', 'showDropped', 'collapseFinished', 'showMeta', 'layout', 'pollMs']
    function preferenceDefaults() {
      const out = {}
      PREFERENCE_KEYS.forEach((key) => {
        out[key] = CONFIG_DEFAULTS[key]
      })
      return out
    }
    const POLL_MIN = 5000
    const POLL_MAX = 120000
    const STATUS_ORDER = ['active', 'blocked', 'done', 'dropped']
    const STATUS_META = {
      active: { label: '进行中', dot: 'var(--dth-brand)', text: 'var(--dth-brand)' },
      blocked: { label: '阻塞', dot: 'var(--dth-warn)', text: 'var(--dth-warn)' },
      done: { label: '已完成', dot: 'var(--dth-success)', text: 'var(--dth-success)' },
      dropped: { label: '已丢弃', dot: 'var(--dth-muted)', text: 'var(--dth-muted)' },
    }
    const LAYOUT_OPTIONS = [
      { value: 'auto', label: '自动（窄栏泳道 / 宽栏四列）' },
      { value: 'lanes', label: '纵向泳道' },
      { value: 'columns', label: '四列看板' },
    ]

    /* ---------------- URL 与请求 ---------------- */

    /** 取当前页面的挂载前缀（与 DSH 其他客户端插件一致：document.baseURI 的 pathname，去掉末尾斜杠）。 */
    function mountPrefixOf(baseURI) {
      try {
        const pathname = new URL(baseURI || (typeof document !== 'undefined' ? document.baseURI : 'http://127.0.0.1/')).pathname
        return pathname.replace(/\/+$/, '')
      } catch (error) {
        return ''
      }
    }

    function endpointUrl(suffix) {
      return mountPrefixOf() + ROUTE_SEGMENT + suffix
    }

    function boardUrl() {
      return endpointUrl('/board')
    }

    function configUrl() {
      return endpointUrl('/config')
    }

    function taskStatusUrl() {
      return endpointUrl('/task-status')
    }

    function taskOrderUrl() {
      return endpointUrl('/task-order')
    }

    /** 成员 / 链接相关的受控写入口（Host 侧由协调者同步实现，字段约定见派单契约）。 */
    function taskLeadUrl() {
      return endpointUrl('/task-lead')
    }

    function taskWorkerUpdateUrl() {
      return endpointUrl('/task-worker-update')
    }

    function taskWorkerRemoveUrl() {
      return endpointUrl('/task-worker-remove')
    }

    function taskWorkersOrderUrl() {
      return endpointUrl('/task-workers-order')
    }

    function taskLinksUrl() {
      return endpointUrl('/task-links')
    }

    function taskWorkerUrl() {
      return endpointUrl('/task-worker')
    }

    async function requestJson(url, options) {
      const init = Object.assign({ credentials: 'same-origin', headers: { accept: 'application/json' } }, options || {})
      const res = await fetch(url, init)
      let payload = null
      try {
        payload = await res.json()
      } catch (error) {
        payload = null
      }
      if (!res.ok) {
        const code = payload && payload.error ? payload.error : ''
        const detail = payload && payload.detail ? payload.detail : ''
        const error = new Error('HTTP ' + res.status + (code ? ' · ' + code : '') + (detail ? ' · ' + detail : ''))
        error.status = res.status
        error.code = code
        error.payload = payload
        throw error
      }
      return payload
    }

    function getJson(url) {
      return requestJson(url)
    }

    function postJson(url, body) {
      return requestJson(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    }

    /* ---------------- 状态 ---------------- */

    const state = {
      data: null,
      error: null,
      loading: false,
      lastLoadedAt: 0,
      config: Object.assign({}, CONFIG_DEFAULTS),
      configError: null,
      configFile: null,
      selectedId: null,
      query: '',
      mutating: false,
      actionError: null,
    }
    const listeners = new Set()
    let inflight = null
    let pollTimer = null
    let pollMs = CONFIG_DEFAULTS.pollMs
    let pollSubscribers = 0

    function emit() {
      listeners.forEach((fn) => {
        try {
          fn()
        } catch (error) {
          /* 单个订阅者异常不影响其它订阅者 */
        }
      })
    }

    function patch(next) {
      Object.assign(state, next)
      emit()
    }

    function subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    }

    function useStore() {
      const [value, setValue] = useState(() => Object.assign({}, state))
      useEffect(() => {
        const unsubscribe = subscribe(() => setValue(Object.assign({}, state)))
        setValue(Object.assign({}, state))
        return unsubscribe
      }, [])
      return value
    }

    /* ---------------- 轮询 ---------------- */

    function syncPolling() {
      const want = pollSubscribers > 0
      if (!want) {
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
        return
      }
      const targetMs = state.config && Number.isInteger(state.config.pollMs) ? state.config.pollMs : CONFIG_DEFAULTS.pollMs
      if (pollTimer && pollMs === targetMs) return
      if (pollTimer) clearInterval(pollTimer)
      pollMs = targetMs
      pollTimer = setInterval(() => {
        loadBoard()
      }, pollMs)
    }

    function startPolling() {
      pollSubscribers += 1
      syncPolling()
    }

    function stopPolling() {
      pollSubscribers = Math.max(0, pollSubscribers - 1)
      syncPolling()
    }

    /* ---------------- 读 ---------------- */

    function loadBoard() {
      if (inflight) return inflight
      patch({ loading: true })
      inflight = getJson(boardUrl())
        .then((data) => {
          patch({ data, error: null, loading: false, lastLoadedAt: Date.now() })
        })
        .catch((error) => {
          patch({ error: error && error.message ? error.message : String(error), loading: false })
        })
        .finally(() => {
          inflight = null
        })
      return inflight
    }

    function loadConfig() {
      return getJson(configUrl())
        .then((res) => {
          patch({ config: Object.assign({}, CONFIG_DEFAULTS, res && res.config), configError: null, configFile: (res && res.file) || null })
          syncPolling()
        })
        .catch((error) => {
          patch({ configError: error && error.message ? error.message : String(error) })
        })
    }

    function saveConfig(next) {
      return postJson(configUrl(), next).then((res) => {
        patch({ config: Object.assign({}, CONFIG_DEFAULTS, res && res.config), configError: null, configFile: (res && res.file) || state.configFile })
        syncPolling()
        return res
      })
    }

    /* ---------------- 会话跳转（点任务 → 打开 DSH 协调会话） ---------------- */

    /** 宿主客户端服务在 apply 时解析并存入；解不到时跳转函数给出明确提示，不静默失败。 */
    const runtime = { uiWorkspace: null, sessions: null, ctx: null }

    function resolveClientService(ctx, name) {
      try {
        if (ctx && typeof ctx.get === 'function') {
          const svc = ctx.get(name)
          if (svc) return svc
        }
      } catch (error) {
        /* 服务未提供时不阻断插件挂载 */
      }
      try {
        return (ctx && ctx[name]) || null
      } catch (error) {
        return null
      }
    }

    /**
     * 打开任务对应的 DSH 会话（uiWorkspace.openSession）。只接受 DSH 会话 id（session-<uuid>）；
     * opencode 的 ses_ 会话不会出现在 DSH 看板数据里（数据目录隔离）。
     */
    function openTaskSession(sessionId, options) {
      const target = String(sessionId || '').trim()
      const keepSelection = !!(options && options.keepSelection)
      if (!target) {
        patch({ actionError: '这条任务没有负责人会话 id，无法跳转。' })
        return false
      }
      const ws = runtime.uiWorkspace
      if (!ws || typeof ws.openSession !== 'function') {
        patch({ actionError: '当前宿主未提供会话跳转能力（uiWorkspace.openSession），无法打开 ' + target })
        return false
      }
      try {
        ws.openSession(target)
        // 看板/详情发起的跳转（标题单击、卡片双击、成员 / 执行图）保留当前详情，方便看完会话再回来；其它入口沿用「跳走即回看板」。
        patch(keepSelection ? { actionError: null } : { actionError: null, selectedId: null })
        return true
      } catch (error) {
        patch({ actionError: '打开会话 ' + target + ' 失败：' + (error && error.message ? error.message : String(error)) })
        return false
      }
    }

    /* ---------------- 受控写 ---------------- */

    function refreshAfterMutation() {
      const wait = inflight
      if (wait) {
        return wait.then(() => loadBoard())
      }
      return loadBoard()
    }

    function changeStatus(task, nextStatus) {
      if (!task || state.mutating) return
      if (nextStatus === task.status) return
      if (task.rev === null || task.rev === undefined) {
        patch({ actionError: '任务 ' + task.id + ' 缺少 rev，无法切换状态（记录可能不是 task-hub 生成的）。' })
        return
      }
      patch({ mutating: true, actionError: null })
      postJson(taskStatusUrl(), { taskId: task.id, status: nextStatus, expectRev: task.rev })
        .then(() => {
          patch({ mutating: false })
          return refreshAfterMutation()
        })
        .catch((error) => {
          const code = error && error.code ? error.code : ''
          const text = error && error.message ? error.message : String(error)
          patch({
            mutating: false,
            actionError: code === 'rev-conflict' ? '状态切换冲突：' + text + '（已重新读取，请再试一次）' : '状态切换失败：' + text,
          })
          refreshAfterMutation()
        })
    }

    function saveOrder(ids) {
      if (state.mutating) return
      patch({ mutating: true, actionError: null })
      postJson(taskOrderUrl(), { ids })
        .then(() => {
          patch({ mutating: false })
          return refreshAfterMutation()
        })
        .catch((error) => {
          patch({ mutating: false, actionError: '保存排序失败：' + (error && error.message ? error.message : String(error)) })
          refreshAfterMutation()
        })
    }

    /**
     * 任务写操作统一入口（成员 / 链接 / 负责人）：成功与失败都刷新看板
     * （失败时刷新是为了拿到最新 rev，rev-conflict 才能重试），错误原样抛给调用方，
     * 由调用方决定显示在弹窗内还是全局横幅。
     */
    function mutateTask(url, body) {
      patch({ mutating: true })
      return postJson(url, body)
        .then((res) => {
          patch({ mutating: false })
          return refreshAfterMutation().then(() => res)
        })
        .catch((error) => {
          patch({ mutating: false })
          return refreshAfterMutation().then(() => {
            throw error
          })
        })
    }

    function errorText(error) {
      const text = error && error.message ? error.message : String(error)
      return error && error.code === 'rev-conflict' ? '记录已被他人修改（rev 冲突），已刷新，请确认后重试：' + text : text
    }

    /** expectRev 是乐观锁；没有 rev 的记录（不是 task-hub 生成的）不允许提交。 */
    function requireRev(task) {
      if (!task || task.rev === null || task.rev === undefined) {
        return '任务 ' + (task && task.id ? task.id : '') + ' 缺少 rev，无法提交（记录可能不是 task-hub 生成的）。'
      }
      return null
    }

    function validateWorkerPatch(draft) {
      const label = typeof draft.label === 'string' ? draft.label.trim() : ''
      const project = typeof draft.project === 'string' ? draft.project.trim() : ''
      const directory = typeof draft.directory === 'string' ? draft.directory.trim() : ''
      if (!label) return { error: '显示名不能为空。' }
      if (label.length > 120) return { error: '显示名最多 120 个字符。' }
      if (project.length > 80) return { error: '项目最多 80 个字符。' }
      if (directory.length > 500) return { error: '目录最多 500 个字符。' }
      if (directory && !/^([A-Za-z]:[\\/]|\/)/.test(directory)) {
        return { error: '目录必须是绝对路径（如 D:\\work\\repo 或 /home/me/repo），留空表示清空。' }
      }
      return { value: { label, project, directory } }
    }

    /** 与 opencode 面板一致：只允许 http(s):// 或站内单斜线路径（拒绝 //、/\、javascript:）。 */
    function validLinkHref(href) {
      const value = typeof href === 'string' ? href.trim() : ''
      if (!value) return false
      if (/^https?:\/\//i.test(value)) return true
      return value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
    }

    function validateLinks(links) {
      if (links.length > 20) return '链接最多 20 条。'
      for (let i = 0; i < links.length; i += 1) {
        const label = typeof links[i].label === 'string' ? links[i].label.trim() : ''
        const href = typeof links[i].href === 'string' ? links[i].href.trim() : ''
        const no = '第 ' + (i + 1) + ' 条链接'
        if (!label) return no + '缺少标签。'
        if (label.length > 80) return no + '的标签超过 80 个字符。'
        if (!href) return no + '缺少地址。'
        if (href.length > 1000) return no + '的地址超过 1000 个字符。'
        if (!validLinkHref(href)) return no + '的地址只允许 http(s):// 或站内单斜线路径。'
      }
      return null
    }

    /* ---------------- DSH 会话快照（执行图 / 添加成员用，纯客户端只读） ---------------- */

    /** 服务可能晚于插件 apply 注册，所以每次读取都允许重新解析一次。 */
    function sessionsService() {
      if (runtime.sessions) return runtime.sessions
      const svc = resolveClientService(runtime.ctx, 'sessions')
      if (svc) runtime.sessions = svc
      return svc
    }

    /**
     * 读取 ctx.sessions.list.getSnapshot()；宿主未提供或结构不符时返回 null，由调用方给出明确提示。
     * 约定形态：{ ids: string[], byId: Record<sessionId, summary> }；summary 字段未知，读取全部防御式。
     */
    function readSessionSnapshot() {
      const svc = sessionsService()
      if (!svc) return null
      const list = svc.list
      if (!list || typeof list.getSnapshot !== 'function') return null
      try {
        const snap = list.getSnapshot()
        return snap && typeof snap === 'object' ? snap : null
      } catch (error) {
        return null
      }
    }

    function snapshotIndex(snap) {
      if (!snap) return null
      const byId = snap.byId
      if (byId && typeof byId === 'object') return byId
      return null
    }

    function snapshotEntry(snap, id) {
      const byId = snapshotIndex(snap)
      if (!byId || !id) return null
      try {
        const raw = typeof byId.get === 'function' ? byId.get(id) : byId[id]
        return raw && typeof raw === 'object' ? raw : null
      } catch (error) {
        return null
      }
    }

    function snapshotIds(snap) {
      if (!snap) return []
      if (Array.isArray(snap.ids)) {
        return snap.ids.map((item) => (typeof item === 'string' ? item : item && typeof item.id === 'string' ? item.id : '')).filter(Boolean)
      }
      const byId = snapshotIndex(snap)
      if (!byId) return []
      try {
        const keys = typeof byId.keys === 'function' ? Array.from(byId.keys()) : Object.keys(byId)
        return keys.filter((id) => typeof id === 'string' && id)
      } catch (error) {
        return []
      }
    }

    /** 宿主若提供 subscribe 就跟随快照变化刷新；没有就只靠「刷新」按钮，不假设 API 一定存在。 */
    function subscribeSessionSnapshot(onChange) {
      const svc = sessionsService()
      const list = svc && svc.list
      if (!list || typeof list.subscribe !== 'function') return () => {}
      try {
        const off = list.subscribe(onChange)
        return typeof off === 'function' ? off : () => {}
      } catch (error) {
        return () => {}
      }
    }

    function summaryText(summary, key) {
      if (!summary || typeof summary !== 'object') return ''
      const value = summary[key]
      if (typeof value === 'string') return value.trim()
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
      return ''
    }

    function summaryTime(summary) {
      if (!summary || typeof summary !== 'object') return 0
      const candidates = [summary.updatedAt, summary.lastActiveAt, summary.lastActivityAt, summary.time, summary.createdAt]
      for (const value of candidates) {
        const ms = timestampOf(value)
        if (ms) return ms
      }
      return 0
    }

    const GRAPH_STATUS_META = {
      run: { label: '运行中', dot: 'var(--dth-brand)' },
      wait: { label: '等待中', dot: 'var(--dth-warn)' },
      idle: { label: '空闲', dot: 'var(--dth-muted)' },
      done: { label: '已结束', dot: 'var(--dth-success)' },
      failed: { label: '失败', dot: 'var(--dth-danger)' },
      unknown: { label: '未知', dot: 'var(--dth-border-strong)' },
    }

    /**
     * 会话状态防御式推断：只读 summary 上实际存在的字段，取不到一律落「未知」，不假设宿主 API。
     * 顺序：显式 status/state 字符串 → running 布尔 → 错误字段 → 待提交队列 → openState → blank。
     */
    function inferSessionStatus(summary) {
      if (!summary || typeof summary !== 'object') return 'unknown'
      const raw = (
        summaryText(summary, 'status') ||
        summaryText(summary, 'state') ||
        summaryText(summary, 'runState') ||
        summaryText(summary, 'activity')
      ).toLowerCase()
      if (raw) {
        if (/^(run|running|active|busy|streaming|in[_-]?progress|working|executing)$/.test(raw)) return 'run'
        if (/^(wait|waiting|queued|pending|queue)$/.test(raw)) return 'wait'
        if (/^(idle|blank|new|empty)$/.test(raw)) return 'idle'
        if (/^(done|complete|completed|finished|success|succeeded|ended|closed)$/.test(raw)) return 'done'
        if (/^(fail|failed|error|errored|crash|crashed|abort|aborted|cancel|cancelled|canceled)$/.test(raw)) return 'failed'
      }
      if (summary.running === true || summary.busy === true || summary.active === true) return 'run'
      if (summary.openError || summary.lastAgentError || summaryText(summary, 'openState') === 'error') return 'failed'
      if (summary.removed === true) return 'done'
      if (Array.isArray(summary.pendingSubmissions) && summary.pendingSubmissions.length > 0) return 'wait'
      if (summaryText(summary, 'openState') === 'loading') return 'wait'
      if (summary.running === false) return summary.blank === true || summary.awaitingFirstTurn === true ? 'idle' : 'done'
      if (summary.blank === true) return 'idle'
      return 'unknown'
    }

    /* ---------------- 展示辅助 ---------------- */

    function timestampOf(value) {
      if (!value) return 0
      const ms = typeof value === 'number' ? value : Date.parse(String(value))
      return Number.isFinite(ms) ? ms : 0
    }

    function relativeTime(value) {
      const ms = timestampOf(value)
      if (!ms) return ''
      const diff = Date.now() - ms
      if (diff < 0) return '刚刚'
      const sec = Math.floor(diff / 1000)
      if (sec < 60) return '刚刚'
      const min = Math.floor(sec / 60)
      if (min < 60) return min + ' 分钟前'
      const hour = Math.floor(min / 60)
      if (hour < 24) return hour + ' 小时前'
      const day = Math.floor(hour / 24)
      if (day < 30) return day + ' 天前'
      return new Date(ms).toLocaleDateString()
    }

    function clockTime(value) {
      const ms = timestampOf(value)
      if (!ms) return ''
      const d = new Date(ms)
      const pad = (n) => (n < 10 ? '0' + n : String(n))
      return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    }

    function shortSession(id) {
      const text = typeof id === 'string' ? id : ''
      if (!text) return ''
      return text.length > 14 ? text.slice(0, 10) + '…' + text.slice(-3) : text
    }

    function safeHref(href) {
      const text = typeof href === 'string' ? href.trim() : ''
      if (!/^https?:\/\//i.test(text)) return null
      try {
        return new URL(text).href
      } catch (error) {
        return null
      }
    }

    function copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(() => {})
          return
        }
      } catch (error) {
        /* 回退到 execCommand */
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      } catch (error) {
        /* 忽略复制失败 */
      }
    }

    function activeCount(data) {
      if (!data || !Array.isArray(data.tasks)) return 0
      return data.tasks.filter((task) => task.status === 'active' || task.status === 'blocked').length
    }

    function matchesQuery(task, query) {
      const q = String(query || '').trim().toLowerCase()
      if (!q) return true
      const haystack = [
        task.title,
        task.id,
        task.statusLine,
        task.goal,
        task.acceptance,
        task.leadSessionId,
        ...(task.constraints || []),
        ...(task.workers || []).flatMap((w) => [w.label, w.role, w.project, w.sessionId]),
        ...(task.links || []).map((l) => l.label),
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
      return haystack.includes(q)
    }

    function IconBoard(props) {
      const size = props && props.size ? props.size : 16
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 2, y: 2.5, width: 3.4, height: 11, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('rect', { x: 6.3, y: 2.5, width: 3.4, height: 7.5, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('rect', { x: 10.6, y: 2.5, width: 3.4, height: 5, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
      )
    }

    /* ---------------- 样式 ---------------- */

    const CSS_TEXT = `
.dth-tab,.dth-settings{
  --dth-surface:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));
  --dth-border:var(--dsw-alias-border-l2,rgba(128,128,128,.28));
  --dth-border-strong:var(--dsw-alias-border-l3,rgba(128,128,128,.45));
  --dth-text:var(--dsw-alias-label-primary,inherit);
  --dth-muted:var(--dsw-alias-label-secondary,rgba(128,128,128,.95));
  --dth-brand:var(--dsw-alias-brand-primary,#4d8dff);
  --dth-brand-soft:color-mix(in srgb,var(--dth-brand) 16%,transparent);
  --dth-warn:var(--dsw-alias-state-warn-primary,#e0a030);
  --dth-success:var(--dsw-alias-state-success-primary,#35b56a);
  --dth-danger:var(--dsw-alias-state-error-primary,#e05a5a);
  --dth-chip:color-mix(in srgb,var(--dth-text) 8%,transparent);
}
.dth-tab *,.dth-settings *{box-sizing:border-box}
.dth-tab button,.dth-settings button{font-family:inherit}
.dth-tab{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;width:100%;min-width:0;overflow:hidden;container:dth / inline-size;color:var(--dth-text);font-size:13px;line-height:1.5;background:transparent}
.dth-tabhead{display:flex;align-items:center;gap:8px;padding:10px 12px 6px;flex:0 0 auto;min-width:0}
.dth-tablogo{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:7px;background:var(--dth-brand-soft);color:var(--dth-brand);flex:0 0 auto}
.dth-tabtitle{font-size:13px;font-weight:600;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dth-tabcount{font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;background:var(--dth-brand-soft);color:var(--dth-brand);font-variant-numeric:tabular-nums;flex:0 0 auto}
.dth-tabspacer{flex:1 1 auto}
.dth-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dth-muted);cursor:pointer;font-size:14px;line-height:1;flex:0 0 auto}
.dth-iconbtn:hover:not(:disabled){background:var(--dth-surface);color:var(--dth-text)}
.dth-iconbtn:disabled{opacity:.45;cursor:default}
.dth-tabbar{display:flex;align-items:center;gap:8px;padding:0 12px 8px;flex:0 0 auto;min-width:0}
.dth-search{flex:1 1 auto;min-width:0;height:28px;padding:0 9px;border-radius:7px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);font-size:12px;outline:none;font-family:inherit}
.dth-search:focus{border-color:var(--dth-brand)}
.dth-search::placeholder{color:var(--dth-muted)}
.dth-meta{font-size:11px;color:var(--dth-muted);white-space:nowrap;flex:0 0 auto;font-variant-numeric:tabular-nums}
.dth-banner{margin:0 12px 8px;padding:7px 9px;border-radius:8px;font-size:11.5px;line-height:1.45;border:1px solid transparent;display:flex;gap:8px;align-items:flex-start;flex:0 0 auto}
.dth-banner.is-error{background:color-mix(in srgb,var(--dth-danger) 12%,transparent);border-color:color-mix(in srgb,var(--dth-danger) 35%,transparent);color:var(--dth-text)}
.dth-banner.is-info{background:color-mix(in srgb,var(--dth-brand) 10%,transparent);border-color:color-mix(in srgb,var(--dth-brand) 28%,transparent);color:var(--dth-text)}
.dth-banner-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.dth-banner .dth-iconbtn{width:20px;height:20px;font-size:12px;flex:0 0 auto}
.dth-board{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:2px 12px 16px;display:flex;flex-direction:column;gap:10px;scrollbar-width:thin}
.dth-lane{display:flex;flex-direction:column;gap:7px;min-width:0}
.dth-lanehead{display:flex;align-items:center;gap:7px;width:100%;padding:6px 8px;border-radius:8px;border:1px solid var(--dth-border);background:color-mix(in srgb,var(--dth-surface) 62%,transparent);color:var(--dth-text);cursor:pointer;font-size:12px;font-weight:600;text-align:left}
.dth-lanehead:hover{border-color:var(--dth-border-strong)}
.dth-lanehead:focus-visible{outline:2px solid var(--dth-brand);outline-offset:1px}
.dth-lanechev{display:inline-flex;transition:transform .15s ease;color:var(--dth-muted);font-size:10px;width:10px;justify-content:center;flex:0 0 auto}
.dth-lane.is-collapsed .dth-lanechev{transform:rotate(-90deg)}
.dth-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;display:inline-block}
.dth-lanelabel{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-lanecount{font-size:11px;font-weight:600;color:var(--dth-muted);font-variant-numeric:tabular-nums;background:var(--dth-surface);border-radius:999px;padding:1px 7px;flex:0 0 auto}
.dth-lanebody{display:flex;flex-direction:column;gap:7px}
.dth-lane.is-collapsed .dth-lanebody{display:none}
.dth-empty{font-size:11px;color:var(--dth-muted);padding:6px 9px;border:1px dashed var(--dth-border);border-radius:8px;text-align:center}
.dth-tab.dth-mode-columns .dth-board{flex-direction:row;align-items:flex-start;overflow-x:auto;overflow-y:auto;gap:10px}
.dth-tab.dth-mode-columns .dth-lane{flex:1 1 0;min-width:200px}
@container dth (min-width:640px){
  .dth-tab.dth-mode-auto .dth-board{flex-direction:row;align-items:flex-start;overflow-x:auto;overflow-y:auto;gap:10px}
  .dth-tab.dth-mode-auto .dth-lane{flex:1 1 0;min-width:200px}
}
.dth-card{position:relative;display:flex;flex-direction:column;gap:5px;padding:9px 10px 8px;border-radius:9px;border:1px solid var(--dth-border);background:var(--dth-surface);cursor:pointer;transition:border-color .12s ease,box-shadow .12s ease,opacity .12s ease;text-align:left;min-width:0}
.dth-card:hover{border-color:var(--dth-border-strong);box-shadow:0 1px 6px rgba(0,0,0,.12)}
.dth-card:focus-visible{outline:2px solid var(--dth-brand);outline-offset:1px}
.dth-card.is-draggable{cursor:grab}
.dth-card.is-dragging{opacity:.42;cursor:grabbing}
.dth-card.is-drop-before{box-shadow:0 -2px 0 0 var(--dth-brand)}
.dth-card.is-drop-after{box-shadow:0 2px 0 0 var(--dth-brand)}
.dth-cardtitle{font-size:12.5px;font-weight:600;line-height:1.4;color:var(--dth-text);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dth-cardtitle.is-link{cursor:pointer;transition:color .12s}
.dth-cardtitle.is-link:hover{color:var(--dth-brand);text-decoration:underline;text-underline-offset:2px}
.dth-statusline{font-size:11.5px;color:var(--dth-muted);line-height:1.45;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dth-chips{display:flex;flex-wrap:wrap;gap:5px;min-width:0}
.dth-chip{font-size:10.5px;line-height:1.55;padding:0 6px;border-radius:999px;background:var(--dth-chip);color:var(--dth-muted);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.dth-cardfoot{display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--dth-muted);font-variant-numeric:tabular-nums;min-width:0}
.dth-cardid{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto;opacity:.8}
.dth-time{flex:0 0 auto}
.dth-detail{flex:1 1 auto;min-height:0;overflow-y:auto;padding:2px 12px 18px;display:flex;flex-direction:column;gap:12px;scrollbar-width:thin}
.dth-detailtop{display:flex;align-items:center;gap:6px}
.dth-back{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px 0 6px;border-radius:7px;border:1px solid var(--dth-border);background:transparent;color:var(--dth-muted);font-size:12px;cursor:pointer}
.dth-back:hover{color:var(--dth-text);border-color:var(--dth-border-strong)}
.dth-detailtitle{font-size:15px;font-weight:650;line-height:1.4;margin:0;overflow-wrap:anywhere}
.dth-detailid{display:flex;align-items:center;gap:6px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:var(--dth-muted);min-width:0}
.dth-detailid span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-statusrow{display:flex;flex-wrap:wrap;gap:6px}
.dth-statusbtn{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border-radius:999px;border:1px solid var(--dth-border);background:transparent;color:var(--dth-text);font-size:11.5px;font-weight:500;cursor:pointer}
.dth-statusbtn:hover:not(:disabled){border-color:var(--dth-border-strong)}
.dth-statusbtn.is-active{border-color:currentColor;font-weight:600;cursor:default}
.dth-statusbtn:disabled:not(.is-active){opacity:.5;cursor:default}
.dth-detailmeta{font-size:11px;color:var(--dth-muted);font-variant-numeric:tabular-nums}
.dth-section{border:1px solid var(--dth-border);border-radius:10px;padding:9px 10px;background:color-mix(in srgb,var(--dth-surface) 55%,transparent);display:flex;flex-direction:column;gap:5px;min-width:0}
.dth-sectionlabel{font-size:11px;font-weight:600;color:var(--dth-muted);letter-spacing:.02em}
.dth-sectionbody{font-size:12.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dth-text);min-width:0}
.dth-list{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:3px;white-space:normal}
.dth-link{color:var(--dth-brand);text-decoration:none;overflow-wrap:anywhere;white-space:normal}
.dth-link:hover{text-decoration:underline}
.dth-workers{display:flex;flex-direction:column;gap:6px;white-space:normal}
.dth-worker{display:flex;flex-direction:column;gap:1px;min-width:0}
.dth-workerrow{display:flex;align-items:center;gap:8px;min-width:0}
.dth-workerinfo{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto}
.dth-workername{font-size:12px;font-weight:500;overflow-wrap:anywhere}
.dth-workermeta{font-size:11px;color:var(--dth-muted);overflow-wrap:anywhere}
.dth-links{display:flex;flex-direction:column;gap:4px;white-space:normal}
.dth-detailfoot{font-size:11px;color:var(--dth-muted);line-height:1.5}
.dth-copy{width:22px;height:22px;font-size:11px}
.dth-footerbtn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:7px;border:0;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);cursor:pointer;padding:0}
.dth-footerbtn:hover{background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,currentColor)}
.dth-footerbadge{position:absolute;top:-3px;right:-4px;min-width:14px;height:14px;padding:0 3px;border-radius:999px;background:var(--dsw-alias-brand-primary,#4d8dff);color:#fff;font-size:9px;font-weight:700;line-height:14px;text-align:center;font-variant-numeric:tabular-nums}
.dth-settings{display:flex;flex-direction:column;gap:18px;max-width:760px;padding:4px 0 28px;color:var(--dth-text);font-size:13px;line-height:1.5}
.dth-settings h2{margin:0;font-size:18px;font-weight:650}
.dth-settings-lead{margin:6px 0 0;font-size:12.5px;color:var(--dth-muted);line-height:1.6}
.dth-settings .dth-banner{margin:0}
.dth-setgroup{display:flex;flex-direction:column;border:1px solid var(--dth-border);border-radius:10px;background:color-mix(in srgb,var(--dth-surface) 45%,transparent);overflow:hidden}
.dth-setgroup h3{margin:0;padding:10px 14px 6px;font-size:12px;font-weight:600;color:var(--dth-muted);letter-spacing:.02em}
.dth-setrow{display:flex;align-items:center;gap:16px;padding:11px 14px;border-top:1px solid color-mix(in srgb,var(--dth-border) 70%,transparent)}
.dth-setrowtext{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.dth-setrowlabel{font-size:13px;font-weight:500}
.dth-setrowdesc{font-size:12px;color:var(--dth-muted);line-height:1.5}
.dth-switch{position:relative;flex:0 0 auto;width:36px;height:20px;border-radius:999px;border:1px solid var(--dth-border-strong);background:var(--dth-chip);cursor:pointer;padding:0;transition:background .15s ease,border-color .15s ease}
.dth-switch.is-on{background:var(--dth-brand);border-color:var(--dth-brand)}
.dth-switch:focus-visible{outline:2px solid var(--dth-brand);outline-offset:2px}
.dth-switchknob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s ease}
.dth-switch.is-on .dth-switchknob{transform:translateX(16px)}
.dth-select,.dth-number{height:30px;border-radius:7px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);font-size:12.5px;padding:0 8px;font-family:inherit;outline:none}
.dth-select{min-width:200px;max-width:100%}
.dth-number{width:110px;text-align:right}
.dth-select:focus,.dth-number:focus{border-color:var(--dth-brand)}
.dth-settingsfoot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dth-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 14px;border-radius:8px;font-size:12.5px;font-weight:550;cursor:pointer;font-family:inherit;border:1px solid var(--dth-border);background:transparent;color:var(--dth-text)}
.dth-btn:hover:not(:disabled){border-color:var(--dth-border-strong)}
.dth-btn.is-primary{background:var(--dth-brand);border-color:var(--dth-brand);color:#fff}
.dth-btn.is-primary:hover:not(:disabled){filter:brightness(1.06)}
.dth-btn:disabled{opacity:.55;cursor:default}
.dth-openbtn{height:26px;padding:0 10px;font-size:11.5px;flex:0 0 auto}
.dth-carddetail{height:20px;padding:0 7px;border-radius:5px;border:1px solid var(--dth-border);background:transparent;color:var(--dth-muted);font-size:10px;font-family:inherit;cursor:pointer;flex:0 0 auto}
.dth-carddetail:hover{border-color:var(--dth-border-strong);color:var(--dth-text)}
.dth-textinput{height:30px;border-radius:7px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);font-size:12.5px;padding:0 8px;font-family:inherit;outline:none;min-width:240px;max-width:100%}
.dth-textinput:focus{border-color:var(--dth-brand)}
.dth-settings-path{font-size:11.5px;color:var(--dth-muted);line-height:1.5;overflow-wrap:anywhere}
.dth-settingsnote{font-size:12px;color:var(--dth-muted);margin-left:auto}
.dth-settingsnote.is-ok{color:var(--dth-success)}
.dth-settingsnote.is-error{color:var(--dth-danger)}
.dth-detailbody{display:flex;flex-direction:column;gap:12px;min-width:0}
.dth-subtabs{display:flex;gap:6px;padding-bottom:6px;border-bottom:1px solid var(--dth-border)}
.dth-subtab{height:26px;padding:0 11px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dth-muted);font-size:12px;font-weight:550;cursor:pointer;font-family:inherit}
.dth-subtab:hover{color:var(--dth-text);background:var(--dth-surface)}
.dth-subtab.is-active{border-color:var(--dth-border-strong);background:var(--dth-surface);color:var(--dth-text)}
.dth-minibtn{display:inline-flex;align-items:center;justify-content:center;height:22px;padding:0 8px;border-radius:6px;border:1px solid var(--dth-border);background:transparent;color:var(--dth-muted);font-size:11px;font-family:inherit;cursor:pointer;flex:0 0 auto;white-space:nowrap}
.dth-minibtn:hover:not(:disabled){border-color:var(--dth-border-strong);color:var(--dth-text)}
.dth-minibtn:disabled{opacity:.5;cursor:default}
.dth-minibtn.is-danger{color:var(--dth-danger);border-color:color-mix(in srgb,var(--dth-danger) 40%,transparent)}
.dth-minibtn.is-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dth-danger) 12%,transparent);color:var(--dth-danger)}
.dth-sectionhead{display:flex;align-items:center;gap:8px;min-width:0}
.dth-sectionhead .dth-sectionlabel{flex:1 1 auto;min-width:0}
.dth-rowbtn{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto;padding:3px 5px;border-radius:6px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dth-rowbtn:hover{background:var(--dth-chip)}
.dth-rowbtn:focus-visible{outline:2px solid var(--dth-brand);outline-offset:1px}
.dth-member{display:flex;align-items:center;gap:6px;min-width:0;padding:2px 2px;border-radius:8px;border:1px solid transparent}
.dth-member:hover{border-color:var(--dth-border)}
.dth-member.is-draggable{cursor:default}
.dth-member.is-dragging{opacity:.42}
.dth-member.is-drop-before{box-shadow:0 -2px 0 0 var(--dth-brand)}
.dth-member.is-drop-after{box-shadow:0 2px 0 0 var(--dth-brand)}
.dth-grip{color:var(--dth-muted);font-size:11px;line-height:1;padding:0 2px;flex:0 0 auto;user-select:none}
.dth-member.is-draggable .dth-grip{cursor:grab}
.dth-grip.is-off{opacity:.35}
.dth-form{display:flex;flex-direction:column;gap:8px;min-width:0;white-space:normal}
.dth-sectionbody .dth-form,.dth-sectionbody .dth-linkedit{white-space:normal}
.dth-formrow{display:flex;flex-direction:column;gap:3px;min-width:0}
.dth-formlabel{font-size:11px;color:var(--dth-muted)}
.dth-input{width:100%;min-width:0;height:28px;border-radius:7px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);font-size:12px;padding:0 8px;font-family:inherit;outline:none}
.dth-input:focus{border-color:var(--dth-brand)}
.dth-input:disabled{opacity:.6}
.dth-formhint{font-size:10.5px;color:var(--dth-muted);line-height:1.45;overflow-wrap:anywhere}
.dth-formerror{font-size:11.5px;color:var(--dth-danger);line-height:1.45;overflow-wrap:anywhere}
.dth-formactions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dth-spacer{flex:1 1 auto}
.dth-picklist{display:flex;flex-direction:column;gap:2px;max-height:150px;overflow-y:auto;padding:4px;border-radius:8px;border:1px solid var(--dth-border);background:var(--dth-surface)}
.dth-pickitem{display:flex;flex-direction:column;gap:1px;min-width:0;padding:4px 6px;border-radius:6px;border:0;background:transparent;color:var(--dth-text);font:inherit;text-align:left;cursor:pointer}
.dth-pickitem:hover{background:var(--dth-chip)}
.dth-pickitem.is-selected{background:var(--dth-brand-soft)}
.dth-pickitem-name{font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-pickitem-meta{font-size:10.5px;color:var(--dth-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-modal-mask{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.4)}
.dth-modal{width:100%;max-width:420px;max-height:86vh;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:12px;border:1px solid var(--dth-border-strong);background:var(--dsw-alias-bg-layer-1,#262626);color:var(--dth-text);box-shadow:0 12px 40px rgba(0,0,0,.35);font-size:12.5px;line-height:1.5}
.dth-modalhead{display:flex;align-items:center;gap:8px}
.dth-modaltitle{font-size:13px;font-weight:600;flex:1 1 auto;min-width:0}
.dth-modalsub{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;color:var(--dth-muted);overflow-wrap:anywhere}
.dth-modalsep{height:1px;background:var(--dth-border)}
.dth-linkedit{display:flex;flex-direction:column;gap:6px;min-width:0}
.dth-linkeditrow{display:flex;align-items:center;gap:5px;min-width:0}
.dth-linkeditrow .dth-input{flex:1 1 0;min-width:0}
.dth-linkeditrow .dth-input.is-label{flex:0 0 34%;max-width:120px}
.dth-graph{--g-brand:var(--dth-brand);--g-brand-soft:var(--dth-brand-soft);--g-line:color-mix(in srgb,var(--dth-muted) 72%,transparent);--g-dot:color-mix(in srgb,var(--dth-text) 14%,transparent);display:flex;flex-direction:column;gap:10px;min-width:0}
.dth-gtoolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dth-check{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dth-muted);cursor:pointer;user-select:none}
.dth-check input{margin:0}
.dth-gseg{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dth-border);border-radius:7px;background:var(--dth-surface)}
.dth-gseg-label{font-size:10.5px;color:var(--dth-muted);padding:0 4px 0 5px}
.dth-gsegbtn{appearance:none;border:1px solid transparent;background:transparent;color:var(--dth-muted);font-size:11px;padding:2px 8px;border-radius:5px;cursor:pointer}
.dth-gsegbtn:hover{color:var(--dth-text)}
.dth-gsegbtn.is-on{background:var(--dth-brand);border-color:var(--dth-brand);color:#fff;font-weight:600}
.dth-gzoom{display:inline-flex;align-items:center;gap:3px}
.dth-gzoomlevel{min-width:38px;text-align:center;font-variant-numeric:tabular-nums}
.dth-gwrap{position:relative;min-width:0}
.dth-gcanvas{position:relative;height:clamp(340px,56vh,600px);overflow:auto;border:1px solid var(--dth-border);border-radius:10px;background-color:var(--dth-surface);background-image:radial-gradient(circle,var(--g-dot) 1px,transparent 1.2px);background-size:18px 18px;cursor:grab;user-select:none}
.dth-gsizer{position:relative;min-width:100%;min-height:100%}
.dth-ginner{position:absolute;left:0;top:0;transform-origin:0 0}
.dth-gedges{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.dth-gedge{fill:none;stroke:var(--g-line);stroke-width:1.5;stroke-dasharray:5 4;stroke-linecap:round;opacity:.75}
.dth-gedge.is-active{stroke:var(--g-brand);stroke-width:2;opacity:1}
.dth-gedge.is-dim{opacity:.35}
.dth-gport{fill:var(--dth-surface);stroke:var(--g-line);stroke-width:1.5}
.dth-gport.is-active{stroke:var(--g-brand);fill:var(--g-brand)}
.dth-gempty{padding:26px 14px;border:1px dashed var(--dth-border);border-radius:10px;text-align:center;font-size:12px;color:var(--dth-muted);background:var(--dth-surface)}
.dth-gnode{position:absolute;width:300px;box-sizing:border-box;display:flex;flex-direction:column;min-width:0;border-radius:10px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);cursor:pointer;text-align:left;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.06);transition:border-color .12s,box-shadow .12s,opacity .12s}
.dth-gnode:hover{border-color:var(--dth-border-strong);box-shadow:0 2px 8px rgba(0,0,0,.10)}
.dth-gnode:focus-visible{outline:2px solid var(--g-brand);outline-offset:2px}
.dth-gnode.depth0{border-left:3px solid var(--g-brand)}
.dth-gnode.is-selected{border-color:var(--g-brand);box-shadow:0 0 0 1px var(--g-brand) inset,0 4px 14px rgba(0,0,0,.12)}
.dth-gnode.is-missing{border-style:dashed}
.dth-gnode.is-dimmed{opacity:.62}
.dth-gcardtop{display:flex;flex-direction:column;gap:5px;min-width:0;padding:9px 11px 8px}
.dth-gbadges{display:flex;align-items:center;gap:5px;min-width:0}
.dth-gbadge{flex:0 0 auto;font-size:10px;font-weight:600;line-height:1;letter-spacing:.02em;padding:3px 6px;border-radius:5px;border:1px solid var(--g-brand);color:var(--g-brand);background:var(--g-brand-soft)}
.dth-gnode.depth0 .dth-gbadge{background:var(--g-brand);color:#fff}
.dth-gchip{flex:0 0 auto;font-size:10px;line-height:1;padding:3px 6px;border-radius:5px;border:1px solid var(--dth-border);color:var(--dth-muted);background:var(--dth-surface)}
.dth-gname{font-size:12.5px;font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-gmodel{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px;color:var(--dth-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-gpreview{font-size:11px;line-height:1.45;color:var(--dth-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-gcardbar{display:flex;align-items:center;gap:6px;min-width:0;padding:6px 11px;border-top:1px solid var(--dth-border);font-size:11px}
.dth-gdot{flex:0 0 auto;width:7px;height:7px;border-radius:50%}
.dth-gbartext{flex:1 1 auto;min-width:0;color:var(--dth-text);font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-gnode[data-running="true"] .dth-gbartext{color:var(--dth-brand)}
.dth-gfold{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;color:var(--dth-muted);cursor:pointer}
.dth-gfold:hover{background:var(--dth-chip);color:var(--dth-text)}
.dth-gfold svg{transition:transform .12s}
.dth-gfold.is-collapsed svg{transform:rotate(-90deg)}
.dth-gplaceholder{position:absolute;width:300px;box-sizing:border-box;padding:8px 11px;border-radius:10px;border:1px dashed var(--dth-border);color:var(--dth-muted);font-size:11px;line-height:1.45;text-align:center;background:transparent}
.dth-gtoast{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);max-width:86%;padding:6px 11px;border-radius:7px;border:1px solid var(--dth-border);background:var(--dth-surface);color:var(--dth-text);font-size:11px;box-shadow:0 4px 14px rgba(0,0,0,.16);opacity:0;pointer-events:none;transition:opacity .15s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dth-gtoast.is-show{opacity:1}
.dth-gnote{font-size:11px;color:var(--dth-muted);line-height:1.5}
`

    function ensureStyle() {
      if (typeof document === 'undefined') return
      let style = document.getElementById(STYLE_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = STYLE_ID
        document.head.appendChild(style)
      }
      // 修复(2026-12-31)：插件热重载时旧 style 节点会残留，之前直接 return 导致新样式不生效；改为每次都同步最新 CSS 文本。
      if (style.textContent !== CSS_TEXT) style.textContent = CSS_TEXT
    }

    /* ---------------- 通用小组件 ---------------- */

    function Banner(props) {
      const tone = props.tone === 'error' ? 'is-error' : 'is-info'
      return h(
        'div',
        { className: 'dth-banner ' + tone, role: props.tone === 'error' ? 'alert' : 'status' },
        h('div', { className: 'dth-banner-text' }, props.text),
        props.onDismiss
          ? h('button', { type: 'button', className: 'dth-iconbtn', title: '关闭提示', 'aria-label': '关闭提示', onClick: props.onDismiss }, '×')
          : null,
      )
    }

    function CopyButton(props) {
      const [copied, setCopied] = useState(false)
      const onClick = (event) => {
        event.stopPropagation()
        copyText(props.text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }
      return h(
        'button',
        {
          type: 'button',
          className: 'dth-iconbtn dth-copy',
          title: copied ? '已复制' : props.label || '复制',
          'aria-label': props.label || '复制',
          onClick,
          // 详情行支持双击跳转，复制按钮上的双击不应冒泡成「打开会话」。
          onDoubleClick: (event) => event.stopPropagation(),
        },
        copied ? '✓' : '⧉',
      )
    }

    function Switch(props) {
      const checked = props.checked === true
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': props.label,
          className: 'dth-switch' + (checked ? ' is-on' : ''),
          onClick: () => props.onChange(!checked),
        },
        h('span', { className: 'dth-switchknob', 'aria-hidden': true }),
      )
    }

    function ConfigRow(props) {
      return h(
        'div',
        { className: 'dth-setrow' },
        h(
          'div',
          { className: 'dth-setrowtext' },
          h('div', { className: 'dth-setrowlabel' }, props.label),
          props.desc ? h('div', { className: 'dth-setrowdesc' }, props.desc) : null,
        ),
        props.children,
      )
    }

    function Section(props) {
      return h(
        'div',
        { className: 'dth-section' },
        h('div', { className: 'dth-sectionlabel' }, props.label),
        h('div', { className: 'dth-sectionbody' }, props.children),
      )
    }

    /* ---------------- 右侧栏页脚入口 ---------------- */

    function FooterLauncher(props) {
      const store = useStore()
      const count = activeCount(store.data)
      const open = () => {
        if (props && typeof props.openKanban === 'function') props.openKanban()
      }
      return h(
        'button',
        {
          type: 'button',
          className: 'dth-footerbtn',
          title: '打开 Task Hub 看板',
          'aria-label': '打开 Task Hub 看板',
          onClick: open,
        },
        h(IconBoard, { size: 15 }),
        count > 0 ? h('span', { className: 'dth-footerbadge' }, count > 99 ? '99+' : String(count)) : null,
      )
    }

    /* ---------------- 看板卡片 ---------------- */

    function TaskCard(props) {
      const { task, cfg, drag, dropHint, dragging, onClick, onDoubleClick, onDetail, onTitleClick } = props
      const showMeta = cfg.showMeta !== false
      const workerCount = (task.workers || []).length
      const linkCount = (task.links || []).length
      const onKeyDown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onClick()
        }
      }
      const classes =
        'dth-card' +
        (drag && drag.draggable ? ' is-draggable' : '') +
        (dragging ? ' is-dragging' : '') +
        (dropHint ? (dropHint.before ? ' is-drop-before' : ' is-drop-after') : '')
      return h(
        'article',
        Object.assign(
          {
            className: classes,
            role: 'button',
            tabIndex: 0,
            title: task.leadSessionId
              ? '单击标题打开协调会话 ' + shortSession(task.leadSessionId) + '，单击卡片其它区域查看详情'
              : '单击查看任务详情',
            onClick,
            onDoubleClick,
            onKeyDown,
          },
          drag || {},
        ),
        h(
          'div',
          {
            className: 'dth-cardtitle' + (onTitleClick ? ' is-link' : ''),
            role: onTitleClick ? 'link' : undefined,
            tabIndex: onTitleClick ? 0 : undefined,
            title: onTitleClick ? '打开协调会话 ' + shortSession(task.leadSessionId) : undefined,
            onClick: onTitleClick
              ? (event) => {
                  event.stopPropagation()
                  onTitleClick()
                }
              : undefined,
            onDoubleClick: onTitleClick ? (event) => event.stopPropagation() : undefined,
            onKeyDown: onTitleClick
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    event.stopPropagation()
                    onTitleClick()
                  }
                }
              : undefined,
          },
          task.title || task.id,
        ),
        task.statusLine ? h('div', { className: 'dth-statusline' }, task.statusLine) : null,
        showMeta && (task.leadSessionId || workerCount || linkCount)
          ? h(
              'div',
              { className: 'dth-chips' },
              task.leadSessionId ? h('span', { className: 'dth-chip' }, '负责人 ' + shortSession(task.leadSessionId) + ' ↗') : null,
              workerCount ? h('span', { className: 'dth-chip' }, '成员 ' + workerCount) : null,
              linkCount ? h('span', { className: 'dth-chip' }, '链接 ' + linkCount) : null,
            )
          : null,
        h(
          'div',
          { className: 'dth-cardfoot' },
          h('span', { className: 'dth-cardid' }, task.id),
          showMeta ? h('span', { className: 'dth-time', title: timestampOf(task.updatedAt) ? new Date(timestampOf(task.updatedAt)).toLocaleString() : '' }, relativeTime(task.updatedAt)) : null,
          h(
            'button',
            {
              type: 'button',
              className: 'dth-carddetail',
              title: '查看任务详情',
              onClick: (event) => {
                event.stopPropagation()
                if (onDetail) onDetail()
              },
              // 「详情」按钮上的双击只进详情，不触发卡片的「双击打开协调会话」。
              onDoubleClick: (event) => event.stopPropagation(),
              onKeyDown: (event) => event.stopPropagation(),
            },
            '详情',
          ),
        ),
      )
    }

    /* ---------------- 详情页：成员会话（添加 / 编辑 / 拖拽排序） ---------------- */

    function FieldRow(props) {
      return h(
        'label',
        { className: 'dth-formrow' },
        h('span', { className: 'dth-formlabel' }, props.label),
        h('input', {
          className: 'dth-input',
          type: 'text',
          value: props.value,
          placeholder: props.placeholder || '',
          disabled: props.disabled === true,
          onChange: (event) => props.onChange(event.target.value),
        }),
        props.hint ? h('span', { className: 'dth-formhint' }, props.hint) : null,
      )
    }

    /**
     * 成员编辑弹窗：显示名 / 项目 / 目录 + 设为负责人 + 两步确认移出。
     * 错误显示在弹窗内（rev 冲突时 mutateTask 已刷新看板，重新提交即可）。
     */
    function WorkerModal(props) {
      const { task, member, onClose } = props
      const sessionId = member && member.sessionId ? member.sessionId : ''
      const [label, setLabel] = useState(() => (member && member.label) || '')
      const [project, setProject] = useState(() => (member && member.project) || '')
      const [directory, setDirectory] = useState(() => (member && member.directory) || '')
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [confirmRemove, setConfirmRemove] = useState(false)

      useEffect(() => {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape' && !busy) onClose()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [busy])

      const close = () => {
        if (!busy) onClose()
      }

      const submit = (url, body) => {
        if (busy) return
        const revError = requireRev(task)
        if (revError) {
          setError(revError)
          return
        }
        setBusy(true)
        setError(null)
        mutateTask(url, body)
          .then(() => {
            setBusy(false)
            onClose()
          })
          .catch((err) => {
            setBusy(false)
            setError(errorText(err))
          })
      }

      const onSave = () => {
        const checked = validateWorkerPatch({ label, project, directory })
        if (checked.error) {
          setError(checked.error)
          return
        }
        submit(taskWorkerUpdateUrl(), { taskId: task.id, expectRev: task.rev, workerId: sessionId, patch: checked.value })
      }
      const onSetLead = () => submit(taskLeadUrl(), { taskId: task.id, expectRev: task.rev, leadSessionId: sessionId })
      const onRemove = () => {
        if (!confirmRemove) {
          setConfirmRemove(true)
          return
        }
        submit(taskWorkerRemoveUrl(), { taskId: task.id, expectRev: task.rev, workerId: sessionId })
      }

      return h(
        'div',
        {
          className: 'dth-modal-mask',
          onClick: (event) => {
            if (event.target === event.currentTarget) close()
          },
        },
        h(
          'div',
          { className: 'dth-modal', role: 'dialog', 'aria-modal': true, 'aria-label': '编辑成员' },
          h(
            'div',
            { className: 'dth-modalhead' },
            h('div', { className: 'dth-modaltitle' }, '编辑成员'),
            h('button', { type: 'button', className: 'dth-iconbtn', title: '关闭', 'aria-label': '关闭', disabled: busy, onClick: close }, '×'),
          ),
          h('div', { className: 'dth-modalsub' }, sessionId || '（缺少会话 id）'),
          h(
            'div',
            { className: 'dth-form' },
            h(FieldRow, { label: '显示名', value: label, onChange: setLabel, hint: '必填，最多 120 个字符。', disabled: busy }),
            h(FieldRow, { label: '项目', value: project, onChange: setProject, hint: '可空，最多 80 个字符。', disabled: busy }),
            h(FieldRow, {
              label: '目录',
              value: directory,
              onChange: setDirectory,
              hint: '可空；填写须为绝对路径（如 D:\\work\\repo 或 /home/me/repo），留空表示清空。',
              disabled: busy,
            }),
          ),
          error ? h('div', { className: 'dth-formerror', role: 'alert' }, error) : null,
          h(
            'div',
            { className: 'dth-formactions' },
            h('button', { type: 'button', className: 'dth-btn is-primary', disabled: busy, onClick: onSave }, busy ? '提交中…' : '保存'),
            h('button', { type: 'button', className: 'dth-btn', disabled: busy, onClick: close }, '取消'),
          ),
          h('div', { className: 'dth-modalsep' }),
          h(
            'div',
            { className: 'dth-formactions' },
            h(
              'button',
              { type: 'button', className: 'dth-minibtn', disabled: busy || !sessionId, title: '把该成员会话设为任务负责人', onClick: onSetLead },
              '设为负责人',
            ),
            h('span', { className: 'dth-spacer' }),
            confirmRemove
              ? h(
                  React.Fragment,
                  null,
                  h('button', { type: 'button', className: 'dth-minibtn is-danger', disabled: busy, onClick: onRemove }, '确认移出'),
                  h('button', { type: 'button', className: 'dth-minibtn', disabled: busy, onClick: () => setConfirmRemove(false) }, '取消'),
                )
              : h('button', { type: 'button', className: 'dth-minibtn is-danger', disabled: busy || !sessionId, onClick: onRemove }, '移出任务'),
          ),
        ),
      )
    }

    /** 添加成员：手填会话 id，或从会话快照里挑（已在成员里 / 是本任务负责人的会话会被过滤掉）。 */
    function AddWorkerForm(props) {
      const { task, onClose } = props
      const [sessionId, setSessionId] = useState('')
      const [label, setLabel] = useState('')
      const [filter, setFilter] = useState('')
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const snap = readSessionSnapshot()
      const taken = new Set([task.leadSessionId].concat((task.workers || []).map((worker) => worker.sessionId)).filter(Boolean))
      const keyword = filter.trim().toLowerCase()
      const allIds = snapshotIds(snap)
      const candidates = allIds
        .filter((id) => !taken.has(id))
        .map((id) => ({ id, summary: snapshotEntry(snap, id) }))
        .filter((item) => {
          if (!keyword) return true
          return item.id.toLowerCase().includes(keyword) || summaryText(item.summary, 'title').toLowerCase().includes(keyword)
        })
        .slice(0, 60)

      const submit = () => {
        if (busy) return
        const id = sessionId.trim()
        if (!id) {
          setError('请填写或从下方选择一个 DSH 会话 id。')
          return
        }
        const name = label.trim()
        if (name.length > 120) {
          setError('显示名最多 120 个字符。')
          return
        }
        const revError = requireRev(task)
        if (revError) {
          setError(revError)
          return
        }
        const body = { taskId: task.id, expectRev: task.rev, sessionId: id }
        if (name) body.label = name
        setBusy(true)
        setError(null)
        mutateTask(taskWorkerUrl(), body)
          .then(() => {
            setBusy(false)
            onClose()
          })
          .catch((err) => {
            setBusy(false)
            setError(errorText(err))
          })
      }

      return h(
        'div',
        { className: 'dth-form' },
        h(FieldRow, {
          label: '会话 id',
          value: sessionId,
          onChange: setSessionId,
          placeholder: 'session-…',
          hint: '粘贴 DSH 会话 id，或从下方快照候选里点选。',
          disabled: busy,
        }),
        h(FieldRow, { label: '显示名（可选）', value: label, onChange: setLabel, hint: '留空则沿用会话标题。', disabled: busy }),
        h(
          'div',
          { className: 'dth-formrow' },
          h('span', { className: 'dth-formlabel' }, '会话快照候选'),
          h('input', {
            className: 'dth-input',
            type: 'text',
            value: filter,
            placeholder: '按标题或 id 过滤',
            'aria-label': '过滤候选会话',
            onChange: (event) => setFilter(event.target.value),
          }),
          snap === null
            ? h('div', { className: 'dth-formhint' }, '当前宿主未提供会话快照（sessions.list.getSnapshot），只能手工填写会话 id。')
            : candidates.length === 0
              ? h('div', { className: 'dth-formhint' }, allIds.length ? '没有可选候选（可能都已在任务里，或被过滤掉了）。' : '会话快照为空。')
              : h(
                  'div',
                  { className: 'dth-picklist' },
                  candidates.map((item) =>
                    h(
                      'button',
                      {
                        key: item.id,
                        type: 'button',
                        className: 'dth-pickitem' + (sessionId.trim() === item.id ? ' is-selected' : ''),
                        onClick: () => setSessionId(item.id),
                      },
                      h('span', { className: 'dth-pickitem-name' }, summaryText(item.summary, 'title') || shortSession(item.id)),
                      h(
                        'span',
                        { className: 'dth-pickitem-meta' },
                        [summaryText(item.summary, 'agentPreset'), summaryText(item.summary, 'cwd'), shortSession(item.id)].filter(Boolean).join(' · '),
                      ),
                    ),
                  ),
                ),
        ),
        error ? h('div', { className: 'dth-formerror', role: 'alert' }, error) : null,
        h(
          'div',
          { className: 'dth-formactions' },
          h('button', { type: 'button', className: 'dth-btn is-primary', disabled: busy, onClick: submit }, busy ? '提交中…' : '添加'),
          h('button', { type: 'button', className: 'dth-btn', disabled: busy, onClick: onClose }, '取消'),
        ),
      )
    }

    /** 成员区块：行内编辑入口 + 成员间拖拽重排 + 添加成员。负责人不在 workers 里属正常。 */
    function MembersBlock(props) {
      const { task } = props
      const store = useStore()
      const workers = Array.isArray(task.workers) ? task.workers : []
      const [modal, setModal] = useState(null)
      const [addOpen, setAddOpen] = useState(false)
      const [dragId, setDragId] = useState(null)
      const [dropHint, setDropHint] = useState(null)
      const [orderError, setOrderError] = useState(null)
      const dragEndAt = useRef(0)
      const canDrag = workers.length > 1 && !store.mutating

      const openModal = (worker) => {
        setModal({ sessionId: worker.sessionId, label: worker.label, project: worker.project, directory: worker.directory, role: worker.role })
      }
      const liveMember = modal ? workers.find((worker) => worker.sessionId === modal.sessionId) || modal : null

      const reorder = (fromId, targetId, before) => {
        const ids = workers.map((worker) => worker.sessionId).filter(Boolean)
        const from = ids.indexOf(fromId)
        if (from < 0) return
        ids.splice(from, 1)
        let at = ids.indexOf(targetId)
        if (at < 0) at = ids.length
        if (targetId && !before) at += 1
        ids.splice(at, 0, fromId)
        const revError = requireRev(task)
        if (revError) {
          setOrderError(revError)
          return
        }
        setOrderError(null)
        mutateTask(taskWorkersOrderUrl(), { taskId: task.id, expectRev: task.rev, workerIds: ids }).catch((error) => {
          setOrderError('保存成员顺序失败：' + errorText(error))
        })
      }

      const rowProps = (worker) => {
        if (!canDrag) return {}
        const id = worker.sessionId
        return {
          draggable: true,
          onDragStart: (event) => {
            setDragId(id)
            try {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', id || '')
            } catch (error) {
              /* 部分环境不支持 dataTransfer */
            }
          },
          onDragEnd: () => {
            dragEndAt.current = Date.now()
            setDragId(null)
            setDropHint(null)
          },
          onDragOver: (event) => {
            if (!dragId || dragId === id) return
            event.preventDefault()
            try {
              event.dataTransfer.dropEffect = 'move'
            } catch (error) {
              /* 忽略 */
            }
            const rect = event.currentTarget.getBoundingClientRect()
            const before = event.clientY < rect.top + rect.height / 2
            setDropHint((prev) => (prev && prev.id === id && prev.before === before ? prev : { id, before }))
          },
          onDrop: (event) => {
            event.preventDefault()
            const from = dragId
            const hint = dropHint && dropHint.id === id ? dropHint : null
            dragEndAt.current = Date.now()
            setDragId(null)
            setDropHint(null)
            if (!from || from === id) return
            reorder(from, id, hint ? hint.before : true)
          },
        }
      }

      return h(
        'div',
        { className: 'dth-section' },
        h(
          'div',
          { className: 'dth-sectionhead' },
          h('div', { className: 'dth-sectionlabel' }, '成员会话' + (workers.length ? '（' + workers.length + '）' : '')),
          h('button', { type: 'button', className: 'dth-minibtn', onClick: () => setAddOpen((open) => !open) }, addOpen ? '收起' : '＋ 添加成员'),
        ),
        h(
          'div',
          { className: 'dth-sectionbody' },
          workers.length
            ? h(
                'div',
                { className: 'dth-workers' },
                workers.map((worker, index) => {
                  const id = worker.sessionId || ''
                  const hint = dropHint && dropHint.id === id ? dropHint : null
                  const classes =
                    'dth-member' +
                    (canDrag ? ' is-draggable' : '') +
                    (dragId === id ? ' is-dragging' : '') +
                    (hint ? (hint.before ? ' is-drop-before' : ' is-drop-after') : '')
                  return h(
                    'div',
                    Object.assign({ key: (id || 'worker') + '-' + index, className: classes }, rowProps(worker)),
                    h(
                      'span',
                      { className: 'dth-grip' + (canDrag ? '' : ' is-off'), title: canDrag ? '拖拽调整成员顺序' : '', 'aria-hidden': true },
                      '⠿',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dth-rowbtn',
                        title: '编辑成员：显示名 / 项目 / 目录 / 设为负责人 / 移出任务',
                        onClick: () => {
                          // 拖拽结束后的尾随 click 不应打开弹窗。
                          if (Date.now() - dragEndAt.current < 250) return
                          openModal(worker)
                        },
                      },
                      h('span', { className: 'dth-workername' }, worker.label || '成员'),
                      h(
                        'span',
                        { className: 'dth-workermeta' },
                        [worker.role, worker.project, shortSession(id), worker.directory].filter(Boolean).join(' · '),
                      ),
                    ),
                    id
                      ? h(
                          'button',
                          { type: 'button', className: 'dth-btn dth-openbtn', onClick: () => openTaskSession(id, { keepSelection: true }) },
                          '打开会话',
                        )
                      : null,
                    h(
                      'button',
                      { type: 'button', className: 'dth-minibtn', title: '编辑成员', 'aria-label': '编辑成员', onClick: () => openModal(worker) },
                      '⋯',
                    ),
                  )
                }),
              )
            : h('div', { className: 'dth-empty' }, '暂无成员会话（负责人不在成员列表里属正常）。'),
          orderError ? h('div', { className: 'dth-formerror', role: 'alert' }, orderError) : null,
          addOpen ? h(AddWorkerForm, { task, onClose: () => setAddOpen(false) }) : null,
        ),
        modal ? h(WorkerModal, { task, member: liveMember, onClose: () => setModal(null) }) : null,
      )
    }

    /* ---------------- 详情页：链接（显示 / 编辑） ---------------- */

    function LinksBlock(props) {
      const { task } = props
      const links = Array.isArray(task.links) ? task.links : []
      const [editing, setEditing] = useState(false)
      const [draft, setDraft] = useState([])
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)

      const startEdit = () => {
        setDraft(links.map((link) => ({ label: link.label || '', href: link.href || '' })))
        setError(null)
        setEditing(true)
      }
      const cancel = () => {
        setEditing(false)
        setError(null)
        setDraft([])
      }
      const updateRow = (index, key, value) => {
        setDraft((prev) => prev.map((row, i) => (i === index ? Object.assign({}, row, { [key]: value }) : row)))
      }
      const removeRow = (index) => setDraft((prev) => prev.filter((_, i) => i !== index))
      const addRow = () => setDraft((prev) => prev.concat([{ label: '', href: '' }]))
      const save = () => {
        if (busy) return
        const checked = draft.map((row) => ({ label: String(row.label || '').trim(), href: String(row.href || '').trim() }))
        const invalid = validateLinks(checked)
        if (invalid) {
          setError(invalid)
          return
        }
        const revError = requireRev(task)
        if (revError) {
          setError(revError)
          return
        }
        setBusy(true)
        setError(null)
        mutateTask(taskLinksUrl(), { taskId: task.id, expectRev: task.rev, links: checked })
          .then(() => {
            setBusy(false)
            setEditing(false)
            setDraft([])
          })
          .catch((err) => {
            setBusy(false)
            setError(errorText(err))
          })
      }

      return h(
        'div',
        { className: 'dth-section' },
        h(
          'div',
          { className: 'dth-sectionhead' },
          h('div', { className: 'dth-sectionlabel' }, '链接' + (links.length ? '（' + links.length + '）' : '')),
          editing ? null : h('button', { type: 'button', className: 'dth-minibtn', onClick: startEdit }, '编辑链接'),
        ),
        h(
          'div',
          { className: 'dth-sectionbody' },
          editing
            ? h(
                'div',
                { className: 'dth-linkedit' },
                draft.length === 0 ? h('div', { className: 'dth-empty' }, '还没有链接，点「＋ 添加链接」新增一条。') : null,
                draft.map((row, index) =>
                  h(
                    'div',
                    { key: 'link-' + index, className: 'dth-linkeditrow' },
                    h('input', {
                      className: 'dth-input is-label',
                      type: 'text',
                      value: row.label,
                      placeholder: '标签',
                      'aria-label': '链接标签',
                      onChange: (event) => updateRow(index, 'label', event.target.value),
                    }),
                    h('input', {
                      className: 'dth-input',
                      type: 'text',
                      value: row.href,
                      placeholder: 'https://… 或 /站内路径',
                      'aria-label': '链接地址',
                      onChange: (event) => updateRow(index, 'href', event.target.value),
                    }),
                    h(
                      'button',
                      { type: 'button', className: 'dth-minibtn is-danger', title: '移除这条链接', onClick: () => removeRow(index) },
                      '移除',
                    ),
                  ),
                ),
                error ? h('div', { className: 'dth-formerror', role: 'alert' }, error) : null,
                h(
                  'div',
                  { className: 'dth-formactions' },
                  h(
                    'button',
                    { type: 'button', className: 'dth-minibtn', disabled: busy || draft.length >= 20, title: '最多 20 条', onClick: addRow },
                    '＋ 添加链接',
                  ),
                  h('span', { className: 'dth-spacer' }),
                  h('button', { type: 'button', className: 'dth-btn is-primary', disabled: busy, onClick: save }, busy ? '保存中…' : '保存'),
                  h('button', { type: 'button', className: 'dth-btn', disabled: busy, onClick: cancel }, '取消'),
                ),
                h('div', { className: 'dth-formhint' }, '地址只允许 http(s):// 或站内单斜线路径（如 /docs/x）；标签 1–80 字符，最多 20 条。'),
              )
            : links.length
              ? h(
                  'div',
                  { className: 'dth-links' },
                  links.map((link, i) => {
                    const href = safeHref(link.href)
                    return h(
                      'div',
                      { key: i },
                      href
                        ? h('a', { className: 'dth-link', href, target: '_blank', rel: 'noreferrer noopener' }, link.label || link.href)
                        : h('span', null, (link.label || '') + '：' + link.href),
                    )
                  }),
                )
              : h('div', { className: 'dth-empty' }, '暂无链接。'),
        ),
      )
    }

    /* ---------------- 执行图：节点式连线图（v0.6.0 按原型改写） ---------------- */

    const GRAPH_KIND_LABEL = { lead: '主代理', member: '成员', sub: '子代理' }
    const GRAPH_NODE_W = 300
    const GRAPH_GAP_X = 40
    const GRAPH_GAP_Y = 64
    const GRAPH_PAD = 48
    const GRAPH_EDGE_STUB = 14
    const GRAPH_ZOOM_MIN = 0.4
    const GRAPH_ZOOM_MAX = 1.6
    const GRAPH_DAY = 24 * 60 * 60 * 1000
    const GRAPH_EMPTY_TEXT = {
      'no-service': '当前宿主未提供会话服务（ctx.sessions），无法渲染执行图；可改用「详情」页签里的负责人与成员入口。',
      'no-list': '当前宿主未提供会话快照（sessions.list.getSnapshot），无法渲染执行图。',
      'no-snapshot': '会话快照为空（当前没有可见会话）。',
      'no-lead': '该任务没有负责人会话 id。',
    }
    const GRAPH_PLACEHOLDER_TEXT = {
      members: '暂无成员会话（task.workers 为空）',
      subagents: '快照中没有 parentId 指向负责人或成员的子会话',
    }

    function graphClampZoom(value) {
      return Math.min(GRAPH_ZOOM_MAX, Math.max(GRAPH_ZOOM_MIN, Math.round(value * 100) / 100))
    }

    /** 尽力从 summary 取模型路由（宿主若投影出来就显示；取不到返回空串，卡片隐藏该行）。 */
    function graphModelText(summary) {
      if (!summary || typeof summary !== 'object') return ''
      const candidates = [
        summary.modelSelection,
        summary.model,
        summary.modelRoute,
        summary.projectionValues && typeof summary.projectionValues === 'object' ? summary.projectionValues.modelSelection : null,
      ]
      for (const cand of candidates) {
        if (!cand) continue
        if (typeof cand === 'string') {
          const text = cand.trim()
          if (text) return text
          continue
        }
        if (typeof cand !== 'object') continue
        const provider = summaryText(cand, 'provider') || summaryText(cand, 'providerId')
        const model = summaryText(cand, 'model') || summaryText(cand, 'modelId') || summaryText(cand, 'name')
        const effort = summaryText(cand, 'reasoningEffort') || summaryText(cand, 'effort')
        if (!provider && !model) continue
        const route = provider && model ? provider + '/' + model : model || provider
        return route + (effort ? ' (' + effort + ')' : '')
      }
      return ''
    }

    /** 尽力从 summary 取最近消息/活动预览；取不到返回空串，卡片隐藏该行。 */
    function graphPreviewText(summary) {
      if (!summary || typeof summary !== 'object') return ''
      const keys = ['preview', 'lastMessagePreview', 'lastMessage', 'lastPromptPreview', 'activityPreview']
      for (const key of keys) {
        const value = summaryText(summary, key)
        if (value) return value
      }
      return ''
    }

    /** 尽力从 summary 取工具活动文字（如「已调用工具」）；取不到返回空串。 */
    function graphActivityText(summary) {
      if (!summary || typeof summary !== 'object') return ''
      return summaryText(summary, 'activityLabel') || summaryText(summary, 'toolActivity')
    }

    /** 建树：负责人为根；成员是负责人的子节点；子代理按 parentId 递归挂到所属节点下（深度上限 4）。 */
    function buildGraphTree(task, snap, ids) {
      const leadId = task.leadSessionId || ''
      if (!leadId) return null
      const workers = (Array.isArray(task.workers) ? task.workers : []).filter((worker) => worker && worker.sessionId)
      const workerIds = new Set(workers.map((worker) => worker.sessionId))
      const childrenMap = new Map()
      ids.forEach((id) => {
        const summary = snapshotEntry(snap, id)
        const parent = summary && typeof summary.parentId === 'string' ? summary.parentId : ''
        if (!parent) return
        if (!childrenMap.has(parent)) childrenMap.set(parent, [])
        childrenMap.get(parent).push(id)
      })
      const visited = new Set()
      const collect = (parentId, depth) => {
        if (depth > 4) return []
        return (childrenMap.get(parentId) || []).reduce((acc, id) => {
          if (visited.has(id) || id === leadId || workerIds.has(id)) return acc
          visited.add(id)
          acc.push({ id, kind: 'sub', children: collect(id, depth + 1) })
          return acc
        }, [])
      }
      const memberNode = (worker) => {
        if (visited.has(worker.sessionId)) return null
        visited.add(worker.sessionId)
        return { id: worker.sessionId, kind: 'member', fallback: worker.label || '', children: collect(worker.sessionId, 1) }
      }
      const kids = workers.map(memberNode).filter(Boolean).concat(collect(leadId, 1))
      const hasSub = (nodes) => nodes.some((node) => node.kind === 'sub' || hasSub(node.children))
      if (!workers.length) kids.push({ id: '__members__', kind: 'placeholder', placeholder: 'members', children: [] })
      if (!hasSub(kids)) kids.push({ id: '__subagents__', kind: 'placeholder', placeholder: 'subagents', children: [] })
      return { id: leadId, kind: 'lead', children: kids }
    }

    /** 过滤规则与旧版一致：成员只按运行状态过滤；子代理另按 24 小时历史过滤；占位节点恒显示。 */
    function graphNodePasses(node, snap, onlyRunning, showHistory) {
      if (node.kind === 'placeholder') return true
      const summary = snapshotEntry(snap, node.id)
      const statusKey = summary ? inferSessionStatus(summary) : 'unknown'
      if (onlyRunning && statusKey !== 'run') return false
      if (node.kind === 'member') return true
      if (showHistory || statusKey === 'run' || statusKey === 'wait') return true
      const ms = summaryTime(summary)
      return !ms || Date.now() - ms <= GRAPH_DAY
    }

    function graphSubtreePasses(node, snap, onlyRunning, showHistory) {
      return graphNodePasses(node, snap, onlyRunning, showHistory) || node.children.some((child) => graphSubtreePasses(child, snap, onlyRunning, showHistory))
    }

    /** 剪出要画的树：负责人始终保留；自身不通过但子孙通过的祖先保留并标 dimmed；折叠节点不展开子节点。 */
    function graphPrune(node, snap, onlyRunning, showHistory, collapsed) {
      const passes = graphNodePasses(node, snap, onlyRunning, showHistory)
      if (node.kind !== 'lead' && !passes && !graphSubtreePasses(node, snap, onlyRunning, showHistory)) return null
      const hasChildren = node.children.length > 0
      const children = collapsed.has(node.id)
        ? []
        : node.children.map((child) => graphPrune(child, snap, onlyRunning, showHistory, collapsed)).filter(Boolean)
      return {
        id: node.id,
        kind: node.kind,
        fallback: node.fallback || '',
        placeholder: node.placeholder || '',
        dimmed: !passes,
        hasChildren,
        children,
      }
    }

    /** tidy tree 行对齐布局：先自底向上量子树宽度，再自顶向下放置，父节点在子树槽位里居中。 */
    function graphLayout(tree, heights) {
      const rowH = []
      const widths = new Map()
      const measure = (node, depth) => {
        rowH[depth] = Math.max(rowH[depth] || 0, heights.get(node.id) || 0)
        let width = GRAPH_NODE_W
        if (node.children.length) {
          let sum = GRAPH_GAP_X * (node.children.length - 1)
          node.children.forEach((child) => {
            measure(child, depth + 1)
            sum += widths.get(child.id)
          })
          width = Math.max(width, sum)
        }
        widths.set(node.id, width)
      }
      measure(tree, 0)

      const rowY = []
      let y = GRAPH_PAD
      for (let d = 0; d < rowH.length; d += 1) {
        rowY[d] = y
        y += rowH[d] + GRAPH_GAP_Y
      }

      const boxes = new Map()
      const place = (node, depth, left) => {
        const width = widths.get(node.id)
        boxes.set(node.id, {
          x: Math.round(left + (width - GRAPH_NODE_W) / 2),
          y: rowY[depth],
          w: GRAPH_NODE_W,
          h: heights.get(node.id) || 0,
          depth,
        })
        let cursor = left
        node.children.forEach((child) => {
          place(child, depth + 1, cursor)
          cursor += widths.get(child.id) + GRAPH_GAP_X
        })
      }
      place(tree, 0, GRAPH_PAD)

      const last = rowH.length - 1
      return { boxes, width: GRAPH_PAD * 2 + widths.get(tree.id), height: rowY[last] + rowH[last] + GRAPH_PAD }
    }

    function graphLayoutSame(a, b) {
      if (!a || !b) return false
      if (a.key !== b.key || a.width !== b.width || a.height !== b.height) return false
      if (a.boxes.size !== b.boxes.size) return false
      for (const entry of a.boxes) {
        const id = entry[0]
        const box = entry[1]
        const other = b.boxes.get(id)
        if (!other || other.x !== box.x || other.y !== box.y || other.w !== box.w || other.h !== box.h) return false
      }
      return true
    }

    /** 父底中 → 子顶中：两端各留一小段竖直 stub，中间一条三次贝塞尔（单子节点时退化为竖直线）。 */
    function graphEdgePath(from, to, style) {
      const x1 = from.x + from.w / 2
      const y1 = from.y + from.h
      const x2 = to.x + to.w / 2
      const y2 = to.y
      if (Math.abs(x1 - x2) < 1) return 'M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2
      if (style === 'ortho') {
        const ym = Math.round((y1 + y2) / 2)
        const dir = x2 > x1 ? 1 : -1
        const r = Math.min(10, Math.abs(x2 - x1) / 2, (y2 - y1) / 2)
        return (
          'M ' + x1 + ' ' + y1 +
          ' L ' + x1 + ' ' + (ym - r) +
          ' Q ' + x1 + ' ' + ym + ' ' + (x1 + dir * r) + ' ' + ym +
          ' L ' + (x2 - dir * r) + ' ' + ym +
          ' Q ' + x2 + ' ' + ym + ' ' + x2 + ' ' + (ym + r) +
          ' L ' + x2 + ' ' + y2
        )
      }
      const span = Math.max(0, y2 - y1)
      const stub = Math.min(GRAPH_EDGE_STUB, span / 3)
      const dy = Math.max(16, (span - stub * 2) / 2)
      return (
        'M ' + x1 + ' ' + y1 +
        ' L ' + x1 + ' ' + (y1 + stub) +
        ' C ' + x1 + ' ' + (y1 + stub + dy) + ' ' + x2 + ' ' + (y2 - stub - dy) + ' ' + x2 + ' ' + (y2 - stub) +
        ' L ' + x2 + ' ' + y2
      )
    }

    /**
     * 执行图（节点式连线图，v0.6.0 按原型改写）：以 task.leadSessionId 为根，
     * 成员与子代理组成 tidy tree，点阵画布 + 卡片节点 + 虚线连线。
     * 只读 ctx.sessions.list.getSnapshot()，字段全部防御式；模型/预览/活动取不到时隐藏对应行。
     */
    function ExecGraph(props) {
      const { task } = props
      const [, setTick] = useState(0)
      const [onlyRunning, setOnlyRunning] = useState(false)
      const [showHistory, setShowHistory] = useState(false)
      const [selected, setSelected] = useState(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [zoom, setZoom] = useState(1)
      const [edgeStyle, setEdgeStyle] = useState('curve')
      const [layout, setLayout] = useState(null)
      const [toast, setToast] = useState('')
      const canvasRef = useRef(null)
      const nodeElsRef = useRef(new Map())
      const dragRef = useRef(null)
      const suppressClickRef = useRef(false)
      const toastTimerRef = useRef(0)
      const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect

      useEffect(() => subscribeSessionSnapshot(() => setTick((n) => n + 1)), [])
      useEffect(() => {
        setSelected(null)
        setCollapsed(new Set())
        setZoom(1)
        setLayout(null)
      }, [task.id])
      useEffect(() => {
        const onResize = () => setTick((n) => n + 1)
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])
      useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      }, [])

      const svc = sessionsService()
      const hasList = !!(svc && svc.list && typeof svc.list.getSnapshot === 'function')
      const snap = readSessionSnapshot()
      const ids = snapshotIds(snap)
      const leadId = task.leadSessionId || ''
      const emptyKind = !svc ? 'no-service' : !hasList ? 'no-list' : ids.length === 0 ? 'no-snapshot' : !leadId ? 'no-lead' : ''
      const tree = emptyKind ? null : buildGraphTree(task, snap, ids)
      const visible = tree ? graphPrune(tree, snap, onlyRunning, showHistory, collapsed) : null
      const visibleNodes = []
      const depthOf = new Map()
      const walkVisible = (node, depth) => {
        if (!node) return
        visibleNodes.push(node)
        depthOf.set(node.id, depth)
        node.children.forEach((child) => walkVisible(child, depth + 1))
      }
      walkVisible(visible, 0)
      const visibleKey = visibleNodes.map((node) => node.id).join('|')

      // 先渲染卡片量真实高度，再按 tidy tree 排版；布局没变就复用旧对象，避免 setState 死循环。
      useIsoLayoutEffect(() => {
        if (!visible) {
          setLayout((prev) => (prev === null ? prev : null))
          return
        }
        const heights = new Map()
        visibleNodes.forEach((node) => {
          const el = nodeElsRef.current.get(node.id)
          heights.set(node.id, el ? Math.max(20, el.offsetHeight) : 56)
        })
        const next = graphLayout(visible, heights)
        next.key = visibleKey
        setLayout((prev) => (prev && graphLayoutSame(prev, next) ? prev : next))
      })

      // Ctrl+滚轮缩放需要非 passive 监听才能 preventDefault。
      useEffect(() => {
        const el = canvasRef.current
        if (!el) return undefined
        const onWheel = (event) => {
          if (!event.ctrlKey) return
          event.preventDefault()
          setZoom((prev) => graphClampZoom(prev + (event.deltaY < 0 ? 0.1 : -0.1)))
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      })

      function showToast(message) {
        setToast(message)
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => {
          toastTimerRef.current = 0
          setToast('')
        }, 2600)
      }

      function toggleCollapsed(id) {
        setCollapsed((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      function zoomFit() {
        const el = canvasRef.current
        if (!el || !layout || !layout.width || !layout.height) return
        const k = Math.min((el.clientWidth - 32) / layout.width, (el.clientHeight - 32) / layout.height, 1)
        setZoom(graphClampZoom(k))
        el.scrollLeft = 0
        el.scrollTop = 0
      }

      // 画布拖拽平移与点空白取消选中（拖拽后抑制一次 click，避免误清选中）。
      function onCanvasMouseDown(event) {
        if (event.button !== 0) return
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('.dth-gnode')) return
        const el = canvasRef.current
        if (!el) return
        dragRef.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
        el.style.cursor = 'grabbing'
      }
      function onCanvasMouseMove(event) {
        const drag = dragRef.current
        const el = canvasRef.current
        if (!drag || !el) return
        const dx = event.clientX - drag.x
        const dy = event.clientY - drag.y
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true
        if (drag.moved) {
          el.scrollLeft = drag.left - dx
          el.scrollTop = drag.top - dy
        }
      }
      function endCanvasDrag() {
        const drag = dragRef.current
        const el = canvasRef.current
        if (!drag) return
        if (drag.moved) suppressClickRef.current = true
        dragRef.current = null
        if (el) el.style.cursor = ''
      }
      function onCanvasClick(event) {
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('.dth-gnode')) return
        if (suppressClickRef.current) {
          suppressClickRef.current = false
          return
        }
        setSelected(null)
      }

      const realNodeCount = visibleNodes.filter((node) => node.kind !== 'placeholder').length
      const toolbar = h(
        'div',
        { className: 'dth-gtoolbar' },
        h('button', { type: 'button', className: 'dth-minibtn', title: '重新读取会话快照', onClick: () => setTick((n) => n + 1) }, '↻ 刷新'),
        h(
          'label',
          { className: 'dth-check' },
          h('input', { type: 'checkbox', checked: onlyRunning, onChange: (event) => setOnlyRunning(event.target.checked) }),
          '只看运行中',
        ),
        h(
          'label',
          { className: 'dth-check' },
          h('input', { type: 'checkbox', checked: showHistory, onChange: (event) => setShowHistory(event.target.checked) }),
          '显示历史',
        ),
        h('span', { className: 'dth-meta' }, '节点 ' + realNodeCount + ' · 快照 ' + ids.length),
        h(
          'span',
          { className: 'dth-gseg', role: 'group', 'aria-label': '连线样式' },
          h('span', { className: 'dth-gseg-label' }, '连线'),
          h('button', { type: 'button', className: 'dth-gsegbtn' + (edgeStyle === 'curve' ? ' is-on' : ''), onClick: () => setEdgeStyle('curve') }, '平滑'),
          h('button', { type: 'button', className: 'dth-gsegbtn' + (edgeStyle === 'ortho' ? ' is-on' : ''), onClick: () => setEdgeStyle('ortho') }, '折线'),
        ),
        h(
          'span',
          { className: 'dth-gzoom', role: 'group', 'aria-label': '缩放' },
          h('button', { type: 'button', className: 'dth-minibtn', title: '缩小', onClick: () => setZoom((prev) => graphClampZoom(prev - 0.1)) }, '−'),
          h('span', { className: 'dth-meta dth-gzoomlevel' }, Math.round(zoom * 100) + '%'),
          h('button', { type: 'button', className: 'dth-minibtn', title: '放大', onClick: () => setZoom((prev) => graphClampZoom(prev + 0.1)) }, '＋'),
          h('button', { type: 'button', className: 'dth-minibtn', title: '缩放到刚好放下整张图', onClick: zoomFit }, '适应画布'),
        ),
      )

      const note = h(
        'div',
        { className: 'dth-gnote' },
        '状态为防御式推断：依次尝试 summary 的 status/state、running、错误字段、待提交队列、openState、blank，取不到显示「未知」。负责人始终显示；勾选「只看运行中」后，自身未通过但子孙通过的祖先节点变淡保留；成员只按运行状态过滤；24 小时前已结束的历史子会话默认隐藏，勾选「显示历史」可看。单击节点高亮，双击打开会话；节点可 Tab 聚焦，Enter/空格选中，已选中时再按 Enter 等同双击。模型路由、消息预览、工具活动只有宿主快照提供时才显示，取不到即隐藏。',
      )

      if (emptyKind) {
        return h('div', { className: 'dth-graph' }, toolbar, h('div', { className: 'dth-gempty' }, GRAPH_EMPTY_TEXT[emptyKind] || ''), note)
      }

      const laidOut = !!(layout && layout.key === visibleKey)

      const renderNode = (node, depth) => {
        const box = laidOut ? layout.boxes.get(node.id) : null
        const style = { left: (box ? box.x : 0) + 'px', top: (box ? box.y : 0) + 'px', visibility: box ? 'visible' : 'hidden' }
        const setNodeRef = (el) => {
          if (el) nodeElsRef.current.set(node.id, el)
          else nodeElsRef.current.delete(node.id)
        }
        if (node.kind === 'placeholder') {
          return h('div', { key: node.id, ref: setNodeRef, className: 'dth-gplaceholder', style }, GRAPH_PLACEHOLDER_TEXT[node.placeholder] || '')
        }
        const summary = snapshotEntry(snap, node.id)
        const missing = !summary
        const statusKey = missing ? 'unknown' : inferSessionStatus(summary)
        const meta = GRAPH_STATUS_META[statusKey] || GRAPH_STATUS_META.unknown
        const name = summaryText(summary, 'title') || summaryText(summary, 'displayTitle') || node.fallback || shortSession(node.id) || node.id
        const retained = summary && summary.retainedBy && typeof summary.retainedBy === 'object' ? summary.retainedBy : null
        const modelText = graphModelText(summary)
        const previewText = missing ? '' : graphPreviewText(summary)
        const activity = missing ? '' : graphActivityText(summary)
        let barText = meta.label
        if (activity) barText = statusKey === 'failed' || statusKey === 'idle' || statusKey === 'unknown' ? meta.label + ' · ' + activity : activity
        const tip = missing
          ? '会话快照中未找到 ' + node.id + '；双击仍可尝试打开'
          : '会话 ' + node.id + '\n工作目录 ' + (summaryText(summary, 'cwd') || '—') + '\n更新于 ' + (relativeTime(summaryTime(summary)) || '—') + '\n单击高亮，双击打开会话'
        const classes =
          'dth-gnode depth' +
          Math.min(3, depth) +
          (missing ? ' is-missing' : '') +
          (node.dimmed ? ' is-dimmed' : '') +
          (selected === node.id ? ' is-selected' : '')
        const foldLabel = collapsed.has(node.id) ? '展开子节点' : '折叠子节点'
        const foldBtn = node.hasChildren
          ? h(
              'span',
              {
                className: 'dth-gfold' + (collapsed.has(node.id) ? ' is-collapsed' : ''),
                role: 'button',
                tabIndex: 0,
                title: foldLabel,
                'aria-label': foldLabel,
                onClick: (event) => {
                  event.stopPropagation()
                  toggleCollapsed(node.id)
                },
                onDoubleClick: (event) => event.stopPropagation(),
                onKeyDown: (event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  toggleCollapsed(node.id)
                },
              },
              h(
                'svg',
                { viewBox: '0 0 10 10', width: 10, height: 10, 'aria-hidden': 'true' },
                h('path', { d: 'M2.2 3.6 L5 6.4 L7.8 3.6', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
              ),
            )
          : null
        return h(
          'div',
          {
            key: node.id,
            ref: setNodeRef,
            className: classes,
            role: 'button',
            tabIndex: 0,
            title: tip,
            'data-running': statusKey === 'run' ? 'true' : 'false',
            style,
            onClick: (event) => {
              event.stopPropagation()
              setSelected(node.id)
            },
            onDoubleClick: (event) => {
              event.stopPropagation()
              setSelected(node.id)
              openTaskSession(node.id, { keepSelection: true })
              showToast('打开会话 ' + node.id)
            },
            onKeyDown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              if (event.key === 'Enter' && selected === node.id) {
                openTaskSession(node.id, { keepSelection: true })
                showToast('打开会话 ' + node.id)
              } else setSelected(node.id)
            },
          },
          h(
            'div',
            { className: 'dth-gcardtop' },
            h(
              'div',
              { className: 'dth-gbadges' },
              h('span', { className: 'dth-gbadge' }, GRAPH_KIND_LABEL[node.kind] || '会话'),
              retained && retained.mainView ? h('span', { className: 'dth-gchip', title: 'retainedBy.mainView' }, '主视图') : null,
              missing ? h('span', { className: 'dth-gchip' }, '快照中未找到') : null,
            ),
            h('div', { className: 'dth-gname', title: name }, name),
            modelText ? h('div', { className: 'dth-gmodel', title: modelText }, modelText) : null,
            previewText ? h('div', { className: 'dth-gpreview', title: previewText }, previewText) : null,
            missing ? h('div', { className: 'dth-gpreview' }, '会话快照中未找到 ' + shortSession(node.id) + '；双击仍可尝试打开。') : null,
          ),
          h(
            'div',
            { className: 'dth-gcardbar' },
            h('span', { className: 'dth-gdot', style: { background: meta.dot } }),
            h('span', { className: 'dth-gbartext', title: barText }, barText),
            foldBtn,
          ),
        )
      }

      const innerChildren = []
      if (laidOut) {
        const edgeChildren = []
        const walkEdges = (node) => {
          const from = layout.boxes.get(node.id)
          node.children.forEach((child) => {
            const to = layout.boxes.get(child.id)
            if (!from || !to) return
            const active = selected === node.id || selected === child.id
            const dim = node.dimmed && child.dimmed
            edgeChildren.push(
              h('path', {
                key: 'e-' + node.id + '-' + child.id,
                className: 'dth-gedge' + (dim ? ' is-dim' : '') + (active ? ' is-active' : ''),
                d: graphEdgePath(from, to, edgeStyle),
              }),
            )
            edgeChildren.push(
              h('circle', {
                key: 'p-' + node.id + '-' + child.id,
                className: 'dth-gport' + (active ? ' is-active' : ''),
                cx: to.x + to.w / 2,
                cy: to.y,
                r: 2.6,
              }),
            )
            walkEdges(child)
          })
        }
        walkEdges(visible)
        innerChildren.push(h('svg', { key: '__edges__', className: 'dth-gedges', width: layout.width, height: layout.height, 'aria-hidden': 'true' }, edgeChildren))
      }
      visibleNodes.forEach((node) => innerChildren.push(renderNode(node, depthOf.get(node.id) || 0)))

      const canvasEl = canvasRef.current
      const cw = canvasEl ? canvasEl.clientWidth : 0
      const ch = canvasEl ? canvasEl.clientHeight : 0
      const k = zoom
      const lw = laidOut ? layout.width : 0
      const lh = laidOut ? layout.height : 0
      const scaledW = Math.ceil(lw * k)
      const scaledH = Math.ceil(lh * k)
      const offX = Math.max(0, Math.round((cw - scaledW) / 2))
      const offY = Math.max(0, Math.round((ch - scaledH) / 2))
      const sizerStyle = { width: Math.max(cw, scaledW) + 'px', height: Math.max(ch, scaledH) + 'px' }
      const innerStyle = {
        transform: 'translate(' + offX + 'px,' + offY + 'px) scale(' + k + ')',
        width: lw ? lw + 'px' : undefined,
        height: lh ? lh + 'px' : undefined,
      }

      return h(
        'div',
        { className: 'dth-graph' },
        toolbar,
        h(
          'div',
          { className: 'dth-gwrap' },
          h(
            'div',
            {
              ref: canvasRef,
              className: 'dth-gcanvas',
              role: 'group',
              'aria-label': '执行图画布',
              onMouseDown: onCanvasMouseDown,
              onMouseMove: onCanvasMouseMove,
              onMouseUp: endCanvasDrag,
              onMouseLeave: endCanvasDrag,
              onClick: onCanvasClick,
            },
            h('div', { className: 'dth-gsizer', style: sizerStyle }, h('div', { className: 'dth-ginner', style: innerStyle }, innerChildren)),
          ),
          h('div', { className: 'dth-gtoast' + (toast ? ' is-show' : ''), role: 'status', 'aria-live': 'polite' }, toast),
        ),
        note,
      )
    }

    function TaskDetail(props) {
      const { task, onBack } = props
      const [tab, setTab] = useState('detail')
      const meta = STATUS_META[task.status] || STATUS_META.active
      const tabButton = (key, text) =>
        h(
          'button',
          {
            key,
            type: 'button',
            role: 'tab',
            'aria-selected': tab === key,
            className: 'dth-subtab' + (tab === key ? ' is-active' : ''),
            onClick: () => setTab(key),
          },
          text,
        )
      return h(
        'div',
        { className: 'dth-detail' },
        h(
          'div',
          { className: 'dth-detailtop' },
          h('button', { type: 'button', className: 'dth-back', onClick: onBack }, '‹ 返回看板'),
          h('span', { className: 'dth-tabspacer' }),
          h('span', { className: 'dth-chip', style: { color: meta.text, background: 'transparent', border: '1px solid currentColor' } }, meta.label),
        ),
        h('h2', { className: 'dth-detailtitle' }, task.title || task.id),
        h(
          'div',
          { className: 'dth-detailid' },
          h('span', null, task.id + (task.rev !== null && task.rev !== undefined ? ' · rev ' + task.rev : '')),
          h(CopyButton, { text: task.id, label: '复制任务 ID' }),
        ),
        h('div', { className: 'dth-subtabs', role: 'tablist' }, tabButton('detail', '详情'), tabButton('graph', '执行图')),
        tab === 'graph' ? h(ExecGraph, { task }) : h(DetailTabBody, { task }),
      )
    }

    /** 「详情」页签内容：状态切换、进展/目标/验收/约束、负责人、成员、链接、页脚说明。 */
    function DetailTabBody(props) {
      const { task } = props
      const store = useStore()
      return h(
        'div',
        { className: 'dth-detailbody' },
        h(
          'div',
          { className: 'dth-statusrow' },
          STATUS_ORDER.map((status) => {
            const m = STATUS_META[status]
            const active = status === task.status
            return h(
              'button',
              {
                key: status,
                type: 'button',
                className: 'dth-statusbtn' + (active ? ' is-active' : ''),
                style: active ? { color: m.text } : null,
                disabled: store.mutating || active,
                onClick: () => changeStatus(task, status),
              },
              h('span', { className: 'dth-dot', style: { background: m.dot } }),
              m.label,
            )
          }),
        ),
        h('div', { className: 'dth-detailmeta' }, '更新于 ' + (clockTime(task.updatedAt) || '—') + (store.mutating ? ' · 正在提交…' : '')),
        task.statusLine ? h(Section, { label: '当前进展' }, task.statusLine) : null,
        task.goal ? h(Section, { label: '目标' }, task.goal) : null,
        task.acceptance ? h(Section, { label: '验收标准' }, task.acceptance) : null,
        task.constraints && task.constraints.length
          ? h(Section, { label: '约束' }, h('ul', { className: 'dth-list' }, task.constraints.map((item, i) => h('li', { key: i }, item))))
          : null,
        task.leadSessionId
          ? h(
              Section,
              { label: '负责人会话' },
              h(
                'div',
                {
                  className: 'dth-detailid',
                  title: '双击这一行打开协调会话',
                  onDoubleClick: () => openTaskSession(task.leadSessionId, { keepSelection: true }),
                },
                h('span', null, task.leadSessionId),
                h(CopyButton, { text: task.leadSessionId, label: '复制会话 ID' }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dth-btn is-primary dth-openbtn',
                    onClick: () => openTaskSession(task.leadSessionId, { keepSelection: true }),
                    onDoubleClick: (event) => event.stopPropagation(),
                  },
                  '打开协调会话',
                ),
              ),
            )
          : null,
        h(MembersBlock, { task }),
        h(LinksBlock, { task }),
        h(
          'div',
          { className: 'dth-detailfoot' },
          '任务内容来自 DSH 独立看板数据目录 ' +
            ((store.data && store.data.home) || '（未读取到）') +
            '（与 opencode 的 ~/.task-hub 隔离）；配置文件 ' +
            (store.configFile || (store.data && store.data.configFile) || '~/.dsh/taskhub-kanban.json') +
            '。单击标题直接跳到负责人会话，单击卡片其它区域查看详情；成员可添加、编辑、拖拽排序，链接可编辑；「执行图」页签按会话快照展示负责人、成员与子代理。拖拽排序仅在「进行中」「阻塞」分组生效。',
        ),
      )
    }

    function TabHeader(props) {
      const { data, loading, onRefresh } = props
      const count = data ? data.tasks.length : null
      const updated = data && data.generatedAt ? clockTime(data.generatedAt) : ''
      return h(
        'header',
        { className: 'dth-tabhead' },
        h('span', { className: 'dth-tablogo' }, h(IconBoard, { size: 15 })),
        h('span', { className: 'dth-tabtitle' }, 'Task Hub 看板'),
        count !== null ? h('span', { className: 'dth-tabcount' }, String(count)) : null,
        h('span', { className: 'dth-tabspacer' }),
        updated ? h('span', { className: 'dth-meta', title: '最近刷新时间' }, updated) : null,
        h(
          'button',
          { type: 'button', className: 'dth-iconbtn', title: '刷新看板', 'aria-label': '刷新看板', disabled: loading, onClick: onRefresh },
          '↻',
        ),
      )
    }

    function BoardBody(props) {
      const { data, loading, query, cfg, collapsed, onToggleLane, mutating } = props
      const [dragId, setDragId] = useState(null)
      const [dropHint, setDropHint] = useState(null)
      // 修复(2026-12-31)：标题单击直接跳协调会话（不再先延时进详情）；卡片其它区域单击直接进详情。
      const openDetail = (task) => patch({ selectedId: task.id, actionError: null })

      if (!data) {
        return h('div', { className: 'dth-board' }, h('div', { className: 'dth-empty' }, loading ? '正在读取看板…' : '暂无数据'))
      }

      const statuses = STATUS_ORDER.filter(
        (status) =>
          status === 'active' ||
          status === 'blocked' ||
          (status === 'done' && cfg.showDone !== false) ||
          (status === 'dropped' && cfg.showDropped !== false),
      )

      const orderIndex = new Map()
      ;(data.order || []).forEach((id, index) => {
        if (!orderIndex.has(id)) orderIndex.set(id, index)
      })

      const sortFor = (status) =>
        data.tasks
          .filter((task) => task.status === status)
          .sort((a, b) => {
            if (status === 'active' || status === 'blocked') {
              const ai = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER
              const bi = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER
              if (ai !== bi) return ai - bi
            }
            return timestampOf(b.updatedAt) - timestampOf(a.updatedAt)
          })

      const reorderColumn = (status, draggedTaskId, targetId, before) => {
        const ids = sortFor(status).map((task) => task.id)
        const from = ids.indexOf(draggedTaskId)
        if (from < 0) return
        ids.splice(from, 1)
        let insertAt = targetId ? ids.indexOf(targetId) : ids.length
        if (insertAt < 0) insertAt = ids.length
        if (targetId && !before) insertAt += 1
        ids.splice(insertAt, 0, draggedTaskId)
        // 把该列的新顺序写回全局 order 中原属于该列的槽位，其余任务位置不动；新出现的 id 追加到末尾。
        const merged = (data.order || []).slice()
        const slots = []
        merged.forEach((id, index) => {
          if (ids.includes(id)) slots.push(index)
        })
        const remaining = ids.slice()
        for (const slot of slots) merged[slot] = remaining.shift()
        if (remaining.length) merged.push(...remaining)
        saveOrder(merged)
      }

      const dragEnabled = query === '' && !mutating
      const dragPropsFor = (task, status) => {
        if (!dragEnabled || (status !== 'active' && status !== 'blocked')) return {}
        return {
          draggable: true,
          onDragStart: (event) => {
            setDragId(task.id)
            try {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', task.id)
            } catch (error) {
              /* 部分环境不支持 dataTransfer */
            }
          },
          onDragEnd: () => {
            setDragId(null)
            setDropHint(null)
          },
          onDragOver: (event) => {
            if (!dragId || dragId === task.id) return
            const dragged = data.tasks.find((t) => t.id === dragId)
            if (!dragged || dragged.status !== status) return
            event.preventDefault()
            try {
              event.dataTransfer.dropEffect = 'move'
            } catch (error) {
              /* 忽略 */
            }
            const rect = event.currentTarget.getBoundingClientRect()
            const before = event.clientY < rect.top + rect.height / 2
            setDropHint((prev) => (prev && prev.id === task.id && prev.before === before ? prev : { id: task.id, before }))
          },
          onDrop: (event) => {
            event.preventDefault()
            if (!dragId || dragId === task.id) {
              setDragId(null)
              setDropHint(null)
              return
            }
            const dragged = data.tasks.find((t) => t.id === dragId)
            if (!dragged || dragged.status !== status) {
              setDragId(null)
              setDropHint(null)
              return
            }
            const before = dropHint && dropHint.id === task.id ? dropHint.before : true
            reorderColumn(status, dragId, task.id, before)
            setDragId(null)
            setDropHint(null)
          },
        }
      }

      return h(
        'div',
        { className: 'dth-board' },
        statuses.map((status) => {
          const meta = STATUS_META[status]
          const tasks = sortFor(status)
          const shown = query ? tasks.filter((task) => matchesQuery(task, query)) : tasks
          const isCollapsed = collapsed.has(status)
          return h(
            'section',
            { key: status, className: 'dth-lane' + (isCollapsed ? ' is-collapsed' : ''), 'aria-label': meta.label, 'data-status': status },
            h(
              'button',
              { type: 'button', className: 'dth-lanehead', 'aria-expanded': !isCollapsed, onClick: () => onToggleLane(status) },
              h('span', { className: 'dth-lanechev', 'aria-hidden': true }, '▾'),
              h('span', { className: 'dth-dot', style: { background: meta.dot } }),
              h('span', { className: 'dth-lanelabel' }, meta.label),
              h('span', { className: 'dth-lanecount' }, String(shown.length)),
            ),
            h(
              'div',
              { className: 'dth-lanebody' },
              shown.length === 0
                ? h('div', { className: 'dth-empty' }, query ? '无匹配任务' : status === 'active' ? '暂无进行中任务' : '暂无任务')
                : shown.map((task) =>
                    h(TaskCard, {
                      key: task.id,
                      task,
                      cfg,
                      drag: dragPropsFor(task, status),
                      dropHint: dropHint && dropHint.id === task.id ? dropHint : null,
                      dragging: dragId === task.id,
                      onClick: (event) => {
                        if (event && event.detail >= 2) return
                        openDetail(task)
                      },
                      onTitleClick: () => {
                        if (task.leadSessionId) openTaskSession(task.leadSessionId, { keepSelection: true })
                        else openDetail(task)
                      },
                      onDoubleClick: () => {
                        if (task.leadSessionId) openTaskSession(task.leadSessionId, { keepSelection: true })
                      },
                      onDetail: () => {
                        openDetail(task)
                      },
                    }),
                  ),
            ),
          )
        }),
      )
    }

    /* ---------------- 右侧栏看板标签页 ---------------- */

    function KanbanTab() {
      const store = useStore()
      const cfg = store.config || CONFIG_DEFAULTS
      const [collapsed, setCollapsed] = useState(() => new Set(cfg.collapseFinished === true ? ['done', 'dropped'] : []))
      const prevCollapse = useRef(cfg.collapseFinished === true)

      useEffect(() => {
        loadConfig()
        loadBoard()
        startPolling()
        return () => stopPolling()
      }, [])

      useEffect(() => {
        const flag = cfg.collapseFinished === true
        if (prevCollapse.current !== flag) {
          prevCollapse.current = flag
          setCollapsed((prev) => {
            const next = new Set(prev)
            for (const status of ['done', 'dropped']) {
              if (flag) next.add(status)
              else next.delete(status)
            }
            return next
          })
        }
      }, [cfg.collapseFinished])

      const toggleLane = (status) => {
        setCollapsed((prev) => {
          const next = new Set(prev)
          if (next.has(status)) next.delete(status)
          else next.add(status)
          return next
        })
      }

      const data = store.data
      const selected = data && store.selectedId ? data.tasks.find((task) => task.id === store.selectedId) : null
      const mode = cfg.layout === 'lanes' || cfg.layout === 'columns' ? cfg.layout : 'auto'
      const query = store.query
      const matched = data && query ? data.tasks.filter((task) => matchesQuery(task, query)).length : data ? data.tasks.length : 0

      return h(
        'div',
        { className: 'dth-tab dth-mode-' + mode, 'data-taskhub-tab': true },
        h(TabHeader, { data, loading: store.loading, onRefresh: () => loadBoard() }),
        store.error
          ? h(Banner, { tone: 'error', text: '看板刷新失败：' + store.error, onDismiss: () => patch({ error: null }) })
          : null,
        store.actionError
          ? h(Banner, { tone: 'error', text: store.actionError, onDismiss: () => patch({ actionError: null }) })
          : null,
        data && data.errors && data.errors.length
          ? h(Banner, { tone: 'info', text: data.errors.length + ' 条记录读取异常：' + data.errors.slice(0, 3).join('；') })
          : null,
        selected
          ? h(TaskDetail, { key: selected.id, task: selected, onBack: () => patch({ selectedId: null }) })
          : h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'dth-tabbar' },
                h('input', {
                  className: 'dth-search',
                  type: 'text',
                  placeholder: '搜索标题、目标、负责人…',
                  value: query,
                  'aria-label': '搜索任务',
                  onChange: (event) => patch({ query: event.target.value }),
                }),
                query
                  ? h(
                      'button',
                      { type: 'button', className: 'dth-iconbtn', title: '清除搜索', 'aria-label': '清除搜索', onClick: () => patch({ query: '' }) },
                      '×',
                    )
                  : null,
                h('span', { className: 'dth-meta' }, data ? (query ? matched + '/' + data.tasks.length + ' 个' : '共 ' + data.tasks.length + ' 个') : store.loading ? '加载中…' : '—'),
              ),
              h(BoardBody, {
                data,
                loading: store.loading,
                query,
                cfg,
                collapsed,
                onToggleLane: toggleLane,
                mutating: store.mutating,
              }),
            ),
      )
    }

    /* ---------------- 专属设置页（左侧栏「设置 → 看板」） ---------------- */

    function TaskHubSettings() {
      const store = useStore()
      const cfg = store.config || CONFIG_DEFAULTS
      const [draft, setDraft] = useState(() => Object.assign({}, CONFIG_DEFAULTS, cfg))
      const [pollText, setPollText] = useState(() => String(cfg.pollMs))
      const [dirty, setDirty] = useState(false)
      const [saving, setSaving] = useState(false)
      const [notice, setNotice] = useState(null)

      useEffect(() => {
        loadConfig()
        startPolling()
        return () => stopPolling()
      }, [])

      // 配置从磁盘到达或保存成功（dirty=false）时，把草稿同步为最新值；用户正在编辑时不覆盖。
      useEffect(() => {
        if (dirty) return
        setDraft(Object.assign({}, CONFIG_DEFAULTS, cfg))
        setPollText(String(cfg.pollMs))
      }, [cfg.dataDir, cfg.showDone, cfg.showDropped, cfg.collapseFinished, cfg.showMeta, cfg.layout, cfg.pollMs, dirty])

      const setField = (key, value) => {
        setDraft((prev) => Object.assign({}, prev, { [key]: value }))
        setDirty(true)
        setNotice(null)
      }

      const handleSave = () => {
        const parsed = Number(String(pollText).trim())
        if (!Number.isInteger(parsed) || parsed < POLL_MIN || parsed > POLL_MAX) {
          setNotice({ tone: 'error', text: '自动刷新间隔需为 ' + POLL_MIN + '–' + POLL_MAX + ' 之间的整数（毫秒）' })
          return
        }
        const dataDir = String(draft.dataDir || '').trim()
        if (!dataDir) {
          setNotice({ tone: 'error', text: '看板数据目录不能为空（默认 ~/.dsh/taskhub-kanban）' })
          return
        }
        const next = Object.assign({}, draft, { pollMs: parsed, dataDir })
        setSaving(true)
        saveConfig(next)
          .then(() => {
            setDirty(false)
            setNotice({ tone: 'ok', text: '已保存，已生效' })
          })
          .catch((error) => {
            setNotice({ tone: 'error', text: '保存失败：' + (error && error.message ? error.message : String(error)) })
          })
          .finally(() => setSaving(false))
      }

      const handleReset = () => {
        setSaving(true)
        saveConfig(preferenceDefaults())
          .then(() => {
            setDraft((prev) => Object.assign({}, prev, preferenceDefaults()))
            setPollText(String(CONFIG_DEFAULTS.pollMs))
            setDirty(false)
            setNotice({ tone: 'ok', text: '已恢复默认设置' })
          })
          .catch((error) => {
            setNotice({ tone: 'error', text: '恢复默认失败：' + (error && error.message ? error.message : String(error)) })
          })
          .finally(() => setSaving(false))
      }

      const noteClass = 'dth-settingsnote' + (notice ? (notice.tone === 'ok' ? ' is-ok' : ' is-error') : '')

      return h(
        'div',
        { className: 'dth-settings', 'data-taskhub-settings': true },
        // 修复(2026-12-31)：设置弹窗的内容渲染上下文与右侧栏标签不同（独立文档/影子根），全局 head 样式可能不生效；在组件内再内联一份样式，确保「设置 → 看板」始终有样式。
        h('style', null, CSS_TEXT),
        h(
          'div',
          null,
          h('h2', null, '看板'),
          h(
            'p',
            { className: 'dth-settings-lead' },
            'Task Hub 看板在右侧栏的显示方式与数据位置。这些设置保存在 DSH 专属配置文件 ' +
              (store.configFile || '~/.dsh/taskhub-kanban.json') +
              '（与 opencode 的 ~/.task-hub 隔离）；左侧栏「设置」里可随时回来调整。',
          ),
        ),
        store.configError ? h(Banner, { tone: 'error', text: '读取配置失败：' + store.configError }) : null,
        h(
          'section',
          { className: 'dth-setgroup' },
          h('h3', null, '数据（DSH 独立）'),
          h(
            ConfigRow,
            {
              label: '看板数据目录',
              desc: '默认 ~/.dsh/taskhub-kanban，与 opencode 的 ~/.task-hub 完全隔离；支持 ~/ 开头的路径，保存后立即改读该目录。',
            },
            h('input', {
              className: 'dth-textinput',
              type: 'text',
              value: draft.dataDir || '',
              placeholder: '~/.dsh/taskhub-kanban',
              'aria-label': '看板数据目录',
              onChange: (event) => setField('dataDir', event.target.value),
            }),
          ),
          h('div', { className: 'dth-settings-path' }, '配置文件：' + (store.configFile || '~/.dsh/taskhub-kanban.json')),
        ),
        h(
          'section',
          { className: 'dth-setgroup' },
          h('h3', null, '显示'),
          h(
            ConfigRow,
            { label: '显示「已完成」列', desc: '关闭后看板不展示已完成任务，数据仍保留在 board 中。' },
            h(Switch, { checked: draft.showDone !== false, label: '显示已完成列', onChange: (value) => setField('showDone', value) }),
          ),
          h(
            ConfigRow,
            { label: '显示「已丢弃」列', desc: '关闭后看板不展示已丢弃任务。' },
            h(Switch, { checked: draft.showDropped !== false, label: '显示已丢弃列', onChange: (value) => setField('showDropped', value) }),
          ),
          h(
            ConfigRow,
            { label: '默认折叠已结束分组', desc: '打开后「已完成」「已丢弃」分组默认收起，点分组标题可展开。' },
            h(Switch, { checked: draft.collapseFinished === true, label: '默认折叠已结束分组', onChange: (value) => setField('collapseFinished', value) }),
          ),
          h(
            ConfigRow,
            { label: '卡片显示元信息', desc: '在卡片上显示负责人、成员数、链接数和更新时间。' },
            h(Switch, { checked: draft.showMeta !== false, label: '卡片显示元信息', onChange: (value) => setField('showMeta', value) }),
          ),
        ),
        h(
          'section',
          { className: 'dth-setgroup' },
          h('h3', null, '布局'),
          h(
            ConfigRow,
            { label: '看板布局', desc: '自动：右侧栏较窄时用纵向泳道（分组），较宽时用四列看板。' },
            h(
              'select',
              {
                className: 'dth-select',
                value: draft.layout || 'auto',
                'aria-label': '看板布局',
                onChange: (event) => setField('layout', event.target.value),
              },
              LAYOUT_OPTIONS.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
            ),
          ),
        ),
        h(
          'section',
          { className: 'dth-setgroup' },
          h('h3', null, '刷新'),
          h(
            ConfigRow,
            { label: '自动刷新间隔（毫秒）', desc: '最小 ' + POLL_MIN + '，最大 ' + POLL_MAX + '；默认 ' + CONFIG_DEFAULTS.pollMs + '。保存后立即按新间隔轮询。' },
            h('input', {
              className: 'dth-number',
              type: 'number',
              min: POLL_MIN,
              max: POLL_MAX,
              step: 1000,
              value: pollText,
              'aria-label': '自动刷新间隔（毫秒）',
              onChange: (event) => {
                setPollText(event.target.value)
                setDirty(true)
                setNotice(null)
              },
            }),
          ),
        ),
        h(
          'div',
          { className: 'dth-settingsfoot' },
          h('button', { type: 'button', className: 'dth-btn is-primary', disabled: saving || !dirty, onClick: handleSave }, saving ? '保存中…' : '保存'),
          h('button', { type: 'button', className: 'dth-btn', disabled: saving, onClick: handleReset }, '恢复默认'),
          h('span', { className: noteClass }, notice ? notice.text : dirty ? '有未保存的更改' : ''),
        ),
      )
    }

    /* ---------------- 挂载 ---------------- */

    function apply(ctx) {
      ensureStyle()
      // 修复(2026-12-31)：点任务卡片/详情里的会话按钮时，用 DSH 客户端 uiWorkspace.openSession 跳转到对应协调会话。
      runtime.uiWorkspace = resolveClientService(ctx, 'uiWorkspace')
      // 执行图与「添加成员」需要会话快照；服务可能晚于插件注册，读取时会再解析一次（见 sessionsService）。
      runtime.ctx = ctx
      runtime.sessions = resolveClientService(ctx, 'sessions')
      const betterSidebar = ctx.betterSidebar
      ctx.effect(() =>
        betterSidebar.registerTab({
          id: TAB_TYPE,
          title: '看板',
          description: 'Task Hub 任务看板：按状态分组的本地任务，支持状态切换与拖拽排序',
          icon: (size) => h(IconBoard, { size }),
          order: 30,
          single: true,
          component: KanbanTab,
        }),
      )
      ctx.slots.inject('sidebar.footer.action', () =>
        ctx.slots.register(
          {
            name: 'sidebar.footer.action',
            id: 'dsh-taskhub-footer',
            order: 40,
            label: 'Task Hub 看板',
            inject: () => ({ openKanban: () => betterSidebar.openTab({ type: TAB_TYPE, target: 'right', reveal: true }) }),
          },
          FooterLauncher,
        ),
      )
      ctx.slots.inject('settings.section.icon', () =>
        ctx.slots.register(
          { name: 'settings.section.icon', id: SETTINGS_SECTION_ID, order: 110, label: '看板' },
          (props) => h(IconBoard, { size: props && props.size ? props.size : 16 }),
        ),
      )
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register({ name: 'settings.section', id: SETTINGS_SECTION_ID, order: 110, label: '看板' }, TaskHubSettings),
      )
      loadConfig()
      loadBoard()
    }

    return { inject: ['slots', 'betterSidebar'], apply }
  },
})

/**
 * dsh-taskhub —— Client 半侧（DSH Web 壳的浏览器模块）。
 *
 * 不打包、不依赖外部库：以 window.__ModuleLoader__.load 注册，require('react') 由宿主提供。
 * UI 三处：
 * - shell.overlay：看板全屏浮层（四列：进行中 / 阻塞 / 已完成 / 已丢弃 + 任务详情，支持切状态与拖拽排序）
 * - sidebar.footer.action：侧栏底部图标入口（带活跃计数）
 * - conversation.session.header.utilities：会话标题右侧「看板」入口
 * 数据：同源 GET <mountPrefix>/taskhub-kanban/board 只读拉取；写：POST .../task-status（带 expectRev）与
 * POST .../task-order，两个受控写入口由 Host 半侧 index.js 注册并复用 board-store 的校验/原子写。
 */
window.__ModuleLoader__.load({
  id: 'dsh-taskhub',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect } = React;

    // ------------------------------------------------------------------ 常量

    const ROUTE_SEGMENT = '/taskhub-kanban';
    const POLL_MS = 15000;
    const STYLE_ID = 'dsh-taskhub-style';

    const STATUS_ORDER = ['active', 'blocked', 'done', 'dropped'];
    const STATUS_META = {
      active: { label: '进行中', color: 'var(--dsw-alias-brand-primary, #4c8dff)' },
      blocked: { label: '阻塞', color: 'var(--dsw-alias-state-warn-primary, #f0a020)' },
      done: { label: '已完成', color: 'var(--dsw-alias-state-success-primary, #2ea36b)' },
      dropped: { label: '已丢弃', color: 'var(--dsw-alias-state-idle-primary, #8a8a93)' },
    };

    function mountPrefixOf(baseURI) {
      if (baseURI === undefined || baseURI === '') return '';
      try {
        const url = new URL(baseURI);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
        return url.pathname.replace(/\/+$/, '');
      } catch (error) {
        return '';
      }
    }

    function boardUrl() {
      const base = typeof document === 'undefined' ? '' : mountPrefixOf(document.baseURI);
      return base + ROUTE_SEGMENT + '/board';
    }

    function endpointUrl(segment) {
      const base = typeof document === 'undefined' ? '' : mountPrefixOf(document.baseURI);
      return base + ROUTE_SEGMENT + segment;
    }

    async function postJson(url, body) {
      const response = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch (error) {
        payload = null;
      }
      if (!response.ok) {
        const code = payload && payload.error ? String(payload.error) : 'HTTP ' + response.status;
        const detail = payload && payload.detail ? String(payload.detail) : '';
        const error = new Error('HTTP ' + response.status + ' · ' + code + (detail ? ' · ' + detail : ''));
        error.status = response.status;
        error.code = code;
        error.payload = payload;
        throw error;
      }
      return payload;
    }

    // ------------------------------------------------------------------ 样式

    const CSS_TEXT = `
.dth-root{--dth-bg:var(--dsw-alias-bg-overlay,#1f1f24);--dth-surface:var(--dsw-alias-bg-layer-1,#26262c);--dth-surface2:var(--dsw-alias-bg-layer-2,#2e2e36);--dth-border:var(--dsw-alias-border-l1,rgba(127,127,127,.25));--dth-border2:var(--dsw-alias-border-l2,rgba(127,127,127,.45));--dth-text:var(--dsw-alias-label-primary,#e8e8ea);--dth-muted:var(--dsw-alias-label-secondary,#a0a0a8);--dth-brand:var(--dsw-alias-brand-primary,#4c8dff);--dth-warn:var(--dsw-alias-state-warn-primary,#f0a020);--dth-ok:var(--dsw-alias-state-success-primary,#2ea36b);--dth-err:var(--dsw-alias-state-error-primary,#e5484d);position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.45);pointer-events:auto;font-family:inherit;color:var(--dth-text)}
.dth-dialog{width:min(1280px,96vw);height:min(840px,92vh);display:flex;flex-direction:column;background:var(--dth-bg);color:var(--dth-text);border:1px solid var(--dth-border2);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.45);overflow:hidden;font-size:13px;line-height:1.5}
.dth-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--dth-border);background:linear-gradient(180deg,color-mix(in srgb,var(--dth-brand) 10%,transparent),transparent);flex:none}
.dth-brand{display:flex;align-items:center;gap:12px;min-width:0}
.dth-logo{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--dth-brand) 18%,transparent);color:var(--dth-brand);flex:none}
.dth-title{font-size:15px;font-weight:650;line-height:1.3}
.dth-sub{font-size:11.5px;color:var(--dth-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dth-actions{display:flex;align-items:center;gap:8px;flex:none}
.dth-btn{appearance:none;border:1px solid var(--dth-border2);background:var(--dth-surface);color:var(--dth-text);border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;line-height:1.4;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.dth-btn:hover:not(:disabled){border-color:var(--dth-brand);color:var(--dth-brand)}
.dth-btn:disabled{opacity:.55;cursor:default}
.dth-iconbtn{appearance:none;border:1px solid transparent;background:transparent;color:var(--dth-muted);width:30px;height:30px;border-radius:8px;font-size:20px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.dth-iconbtn:hover{background:var(--dth-surface2);color:var(--dth-text)}
.dth-banner{margin:10px 18px 0;padding:8px 12px;border-radius:8px;font-size:12px;background:color-mix(in srgb,var(--dth-warn) 14%,transparent);border:1px solid color-mix(in srgb,var(--dth-warn) 45%,transparent);display:flex;gap:12px;align-items:center;justify-content:space-between;flex:none}
.dth-banner-err{background:color-mix(in srgb,var(--dth-err) 14%,transparent);border-color:color-mix(in srgb,var(--dth-err) 45%,transparent)}
.dth-toolbar{display:flex;align-items:center;gap:12px;padding:12px 18px 0;flex:none}
.dth-search{flex:1;max-width:380px;background:var(--dth-surface);border:1px solid var(--dth-border);border-radius:8px;padding:7px 10px;color:var(--dth-text);font:inherit;font-size:12.5px;outline:none}
.dth-search:focus{border-color:var(--dth-brand)}
.dth-search::placeholder{color:var(--dth-muted)}
.dth-meta{margin-left:auto;font-size:11.5px;color:var(--dth-muted);white-space:nowrap}
.dth-columns{flex:1;min-height:0;display:grid;grid-template-columns:repeat(4,minmax(236px,1fr));gap:12px;padding:12px 18px 18px;overflow-x:auto}
.dth-col{display:flex;flex-direction:column;min-height:0;min-width:0;background:color-mix(in srgb,var(--dth-surface) 65%,transparent);border:1px solid var(--dth-border);border-radius:12px;overflow:hidden}
.dth-colhead{display:flex;align-items:center;gap:8px;padding:10px 12px;font-weight:600;font-size:12.5px;border-bottom:1px solid var(--dth-border);background:color-mix(in srgb,var(--dth-surface2) 55%,transparent);flex:none}
.dth-dot{width:8px;height:8px;border-radius:50%;flex:none;box-shadow:0 0 0 3px color-mix(in srgb,currentColor 18%,transparent)}
.dth-count{margin-left:auto;font-size:11.5px;color:var(--dth-muted);font-weight:500;background:var(--dth-surface2);padding:1px 8px;border-radius:10px}
.dth-colbody{flex:1;min-height:0;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:10px}
.dth-card{background:var(--dth-surface);border:1px solid var(--dth-border);border-radius:10px;padding:10px 12px;cursor:pointer;transition:border-color .12s,transform .12s,box-shadow .12s;outline:none;flex:none}
.dth-card:hover,.dth-card:focus-visible{border-color:var(--dth-brand);box-shadow:0 4px 14px rgba(0,0,0,.18);transform:translateY(-1px)}
.dth-cardtitle{font-size:13px;font-weight:600;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.dth-cardid{margin-top:4px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--dth-muted)}
.dth-statusline{margin-top:6px;font-size:12px;line-height:1.5;color:var(--dth-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;white-space:pre-line}
.dth-cardmeta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px;font-size:11px;color:var(--dth-muted)}
.dth-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:5px;background:var(--dth-surface2);border:1px solid var(--dth-border);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dth-time{margin-left:auto;white-space:nowrap}
.dth-empty{padding:20px 8px;text-align:center;color:var(--dth-muted);font-size:12px;border:1px dashed var(--dth-border);border-radius:10px}
.dth-center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:var(--dth-muted);font-size:12.5px;padding:24px;text-align:center}
.dth-detail{flex:1;min-height:0;overflow-y:auto;padding:16px 20px 24px}
.dth-detailhead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.dth-pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;border:1px solid var(--dth-border);background:var(--dth-surface);white-space:nowrap}
.dth-h2{font-size:17px;font-weight:650;line-height:1.5;margin:0 0 4px;word-break:break-word}
.dth-section{margin-top:12px;background:color-mix(in srgb,var(--dth-surface) 75%,transparent);border:1px solid var(--dth-border);border-radius:10px;padding:10px 14px}
.dth-label{font-size:11.5px;font-weight:600;color:var(--dth-muted);letter-spacing:.02em;margin-bottom:4px}
.dth-text{font-size:13px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
.dth-list{margin:0;padding-left:18px;font-size:13px;line-height:1.65}
.dth-dash{color:var(--dth-muted)}
.dth-row{display:flex;align-items:flex-start;gap:8px;padding:6px 0;border-top:1px dashed var(--dth-border);font-size:12.5px}
.dth-row:first-child{border-top:none;padding-top:2px}
.dth-rowmain{flex:1;min-width:0}
.dth-rowtitle{font-weight:600;word-break:break-word}
.dth-subline{color:var(--dth-muted);font-size:11.5px;word-break:break-word}
.dth-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;word-break:break-all;color:var(--dth-text)}
.dth-copy{appearance:none;border:1px solid var(--dth-border);background:transparent;color:var(--dth-muted);border-radius:6px;padding:2px 7px;font:inherit;font-size:11px;line-height:1.4;cursor:pointer;white-space:nowrap;flex:none}
.dth-copy:hover{color:var(--dth-brand);border-color:var(--dth-brand)}
.dth-link{color:var(--dth-brand);text-decoration:none;word-break:break-word}
.dth-link:hover{text-decoration:underline}
.dth-foot{margin-top:14px;font-size:11.5px;color:var(--dth-muted);line-height:1.6}
.dth-launch{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;flex:none}
.dth-launch:hover{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.14));border-color:var(--dsw-alias-border-l1,transparent)}
.dth-launch-icon{width:30px;height:30px;padding:0;justify-content:center;position:relative}
.dth-badge{min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--dsw-alias-brand-primary,#4c8dff);color:#fff;font-size:10.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;line-height:1}
.dth-badge-icon{position:absolute;top:1px;right:1px;min-width:14px;height:14px;font-size:9.5px;padding:0 3px}
.dth-spin{width:16px;height:16px;border-radius:50%;border:2px solid var(--dth-border2);border-top-color:var(--dth-brand);animation:dth-rot .8s linear infinite}
@keyframes dth-rot{to{transform:rotate(360deg)}}
.dth-card[draggable="true"]{cursor:grab}
.dth-card[draggable="true"]:active{cursor:grabbing}
.dth-card-dragging{opacity:.45}
.dth-drop-before{box-shadow:0 -2px 0 0 var(--dth-brand)}
.dth-drop-after{box-shadow:0 2px 0 0 var(--dth-brand)}
.dth-statusbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dth-statusbtn{appearance:none;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dth-border2);background:var(--dth-surface);color:var(--dth-text);border-radius:999px;padding:4px 12px;font:inherit;font-size:12.5px;line-height:1.5;cursor:pointer}
.dth-statusbtn:hover:not(:disabled){border-color:var(--dth-brand);color:var(--dth-brand)}
.dth-statusbtn:disabled{opacity:.55;cursor:default}
.dth-statusbtn.is-active{font-weight:600}
.dth-statusbtn.is-active:disabled{opacity:1}
.dth-mutating{font-size:11.5px;color:var(--dth-muted)}
`;

    function ensureStyle() {
      if (typeof document === 'undefined' || !document.head) return;
      if (document.getElementById(STYLE_ID)) return;
      const el = document.createElement('style');
      el.id = STYLE_ID;
      el.textContent = CSS_TEXT;
      document.head.appendChild(el);
    }

    // ------------------------------------------------------------------ 状态仓库（launcher 与浮层共享）

    const state = {
      open: false,
      data: null,
      error: null,
      loading: false,
      selectedId: null,
      query: '',
      mutating: false,
      actionError: null,
    };
    const listeners = new Set();
    let pollTimer = null;
    let inflight = null;

    function emit() {
      for (const fn of Array.from(listeners)) {
        try {
          fn();
        } catch (error) {
          /* 单个订阅者出错不影响其它入口 */
        }
      }
    }

    function patch(next) {
      Object.assign(state, next);
      emit();
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function useStore() {
      const [, setTick] = useState(0);
      useEffect(() => subscribe(() => setTick((tick) => tick + 1)), []);
      return state;
    }

    function loadBoard() {
      if (inflight) return inflight;
      patch({ loading: true });
      inflight = fetch(boardUrl(), { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } })
        .then(async (response) => {
          if (!response.ok) {
            let detail = '';
            try {
              const body = await response.json();
              detail = body && (body.detail || body.error) ? String(body.detail || body.error) : '';
            } catch (error) {
              /* 响应不是 JSON，只用状态码 */
            }
            throw new Error('HTTP ' + response.status + (detail ? ' · ' + detail : ''));
          }
          const payload = await response.json();
          patch({ data: payload, error: null });
        })
        .catch((error) => {
          patch({ error: error && error.message ? error.message : String(error) });
        })
        .finally(() => {
          inflight = null;
          patch({ loading: false });
        });
      return inflight;
    }

    function setOpen(open) {
      if (state.open === open) return;
      patch({ open, selectedId: open ? state.selectedId : null });
      if (open) {
        loadBoard();
        if (!pollTimer) {
          pollTimer = setInterval(() => {
            if (state.open) loadBoard();
          }, POLL_MS);
        }
      } else if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }

    // ------------------------------------------------------------------ 受控写（状态切换 / 拖拽排序）

    /** 写后重拉：若有早于写操作的轮询在飞，先等它结束再拉一次，避免把旧快照当新数据。 */
    async function refreshAfterMutation() {
      if (inflight) {
        try {
          await inflight;
        } catch (error) {
          /* loadBoard 内部已记录错误 */
        }
      }
      await loadBoard();
    }

    async function changeStatus(task, nextStatus) {
      if (state.mutating || !task || task.status === nextStatus) return;
      if (task.rev === null) {
        patch({ actionError: '任务 ' + task.id + ' 缺少 rev，无法安全切换状态，请先用 taskhub doctor 检查。' });
        return;
      }
      patch({ mutating: true, actionError: null });
      try {
        await postJson(endpointUrl('/task-status'), { taskId: task.id, status: nextStatus, expectRev: task.rev });
        await refreshAfterMutation();
      } catch (error) {
        patch({ actionError: '切换状态失败：' + ((error && error.message) || String(error)) });
        await refreshAfterMutation();
      } finally {
        patch({ mutating: false });
      }
    }

    async function saveOrder(ids) {
      if (state.mutating) return;
      patch({ mutating: true, actionError: null });
      try {
        await postJson(endpointUrl('/task-order'), { ids });
        await refreshAfterMutation();
      } catch (error) {
        patch({ actionError: '保存排序失败：' + ((error && error.message) || String(error)) });
        await refreshAfterMutation();
      } finally {
        patch({ mutating: false });
      }
    }

    // ------------------------------------------------------------------ 格式化工具

    function timestampOf(value) {
      if (value === null || value === undefined || value === '') return NaN;
      if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
      return Date.parse(value);
    }

    function relativeTime(value) {
      const ts = timestampOf(value);
      if (!Number.isFinite(ts)) return '';
      const diff = Date.now() - ts;
      if (diff < 0) return '刚刚';
      const minute = 60000;
      const hour = 3600000;
      const day = 86400000;
      if (diff < minute) return '刚刚';
      if (diff < hour) return Math.floor(diff / minute) + ' 分钟前';
      if (diff < day) return Math.floor(diff / hour) + ' 小时前';
      if (diff < 30 * day) return Math.floor(diff / day) + ' 天前';
      const date = new Date(ts);
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }

    function clockTime(ts) {
      if (!ts) return '';
      const date = new Date(ts);
      return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0') + ':' + String(date.getSeconds()).padStart(2, '0');
    }

    function shortSession(id) {
      if (!id) return '';
      if (id.length <= 14) return id;
      return id.slice(0, 8) + '…' + id.slice(-4);
    }

    function safeHref(href) {
      try {
        const url = new URL(href);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
      } catch (error) {
        return null;
      }
    }

    function copyText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text);
      }
      return new Promise((resolve, reject) => {
        try {
          const area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          document.execCommand('copy');
          area.remove();
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    }

    // ------------------------------------------------------------------ 图标

    function IconBoard(props) {
      const size = props && props.size ? props.size : 16;
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }),
        h('path', { d: 'M9 4v16' }),
        h('path', { d: 'M15 4v16' }),
        h('path', { d: 'M5.3 8.5h1.4' }),
        h('path', { d: 'M11.3 8.5h1.4' }),
        h('path', { d: 'M17.3 8.5h1.4' }),
      );
    }

    // ------------------------------------------------------------------ 入口（launcher）

    function activeCount(data) {
      if (!data || !Array.isArray(data.tasks)) return 0;
      return data.tasks.filter((task) => task.status === 'active' || task.status === 'blocked').length;
    }

    function HeaderLauncher() {
      const snapshot = useStore();
      const count = activeCount(snapshot.data);
      return h(
        'button',
        {
          type: 'button',
          className: 'dth-launch',
          title: 'Task Hub 看板 · 本地薄记录',
          'aria-label': '打开 Task Hub 看板',
          onClick: () => setOpen(true),
        },
        h(IconBoard, { size: 15 }),
        h('span', null, '看板'),
        snapshot.data ? h('span', { className: 'dth-badge', title: count + ' 个进行中/阻塞任务' }, String(count)) : null,
      );
    }

    function FooterLauncher() {
      const snapshot = useStore();
      const count = activeCount(snapshot.data);
      return h(
        'button',
        {
          type: 'button',
          className: 'dth-launch dth-launch-icon',
          title: 'Task Hub 看板（' + count + ' 个进行中/阻塞）',
          'aria-label': '打开 Task Hub 看板',
          onClick: () => setOpen(true),
        },
        h(IconBoard, { size: 16 }),
        snapshot.data && count > 0 ? h('span', { className: 'dth-badge dth-badge-icon' }, String(count)) : null,
      );
    }

    // ------------------------------------------------------------------ 看板视图

    function matchesQuery(task, query) {
      if (!query) return true;
      const haystack = [task.id, task.title, task.goal, task.acceptance, task.statusLine]
        .concat(task.workers.map((worker) => worker.label + ' ' + worker.project))
        .join('\n')
        .toLowerCase();
      return haystack.includes(query);
    }

    function TaskCard(props) {
      const task = props.task;
      const drag = props.drag || null;
      const open = () => patch({ selectedId: task.id });
      const onKeyDown = (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      };
      const updated = relativeTime(task.updatedAt);
      return h(
        'article',
        {
          className:
            'dth-card' +
            (drag && drag.dragging ? ' dth-card-dragging' : '') +
            (drag && drag.before ? ' dth-drop-before' : '') +
            (drag && drag.after ? ' dth-drop-after' : ''),
          tabIndex: 0,
          role: 'button',
          'aria-label': task.title + '，' + STATUS_META[task.status].label,
          onClick: open,
          onKeyDown,
          draggable: Boolean(drag && drag.enabled),
          onDragStart: drag ? drag.onDragStart : undefined,
          onDragEnd: drag ? drag.onDragEnd : undefined,
          onDragOver: drag ? drag.onDragOver : undefined,
          onDrop: drag ? drag.onDrop : undefined,
        },
        h('div', { className: 'dth-cardtitle', title: task.title }, task.title),
        h('div', { className: 'dth-cardid' }, task.id + (task.rev !== null ? ' · rev ' + task.rev : '')),
        task.statusLine ? h('div', { className: 'dth-statusline', title: task.statusLine }, task.statusLine) : null,
        h(
          'div',
          { className: 'dth-cardmeta' },
          task.leadSessionId ? h('span', { className: 'dth-chip', title: '负责人 ' + task.leadSessionId }, '负责人 ' + shortSession(task.leadSessionId)) : null,
          task.workers.length > 0 ? h('span', { className: 'dth-chip' }, '成员 ' + task.workers.length) : null,
          task.links.length > 0 ? h('span', { className: 'dth-chip' }, '链接 ' + task.links.length) : null,
          updated ? h('span', { className: 'dth-time', title: String(task.updatedAt) }, '更新 ' + updated) : null,
        ),
      );
    }

    function BoardView() {
      const snapshot = useStore();
      const data = snapshot.data;
      const query = snapshot.query.trim().toLowerCase();
      const tasks = data && Array.isArray(data.tasks) ? data.tasks : [];
      const orderIndex = new Map((data && Array.isArray(data.order) ? data.order : []).map((id, index) => [id, index]));
      const filtered = tasks.filter((task) => matchesQuery(task, query));
      const [dragId, setDragId] = useState(null);
      const [dropHint, setDropHint] = useState(null);

      const sortFor = (status) => (a, b) => {
        if (status === 'active' || status === 'blocked') {
          const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
          const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
          if (ia !== ib) return ia - ib;
        }
        return (timestampOf(b.updatedAt) || 0) - (timestampOf(a.updatedAt) || 0);
      };

      /**
       * 列内拖动后的全局顺序：把该状态列的新次序写回这些任务在全局序中的原位置，
       * 其它状态任务的位置不动——保持 active/blocked 两列共享同一份 order.json 的既有语义。
       */
      const reorderColumn = (status, draggedIdValue, targetId, before) => {
        if (snapshot.mutating || draggedIdValue === targetId) return;
        const column = tasks.filter((task) => task.status === status).sort(sortFor(status));
        const columnIds = column.map((task) => task.id);
        if (!columnIds.includes(draggedIdValue) || !columnIds.includes(targetId)) return;
        const nextColumn = columnIds.filter((id) => id !== draggedIdValue);
        const targetAt = nextColumn.indexOf(targetId);
        nextColumn.splice(before ? targetAt : targetAt + 1, 0, draggedIdValue);
        if (nextColumn.join('|') === columnIds.join('|')) return;
        const effective = tasks.slice().sort((a, b) => {
          const ra = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
          const rb = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
          if (ra !== rb) return ra - rb;
          return (timestampOf(b.updatedAt) || 0) - (timestampOf(a.updatedAt) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        });
        const slots = [];
        effective.forEach((task, index) => {
          if (task.status === status) slots.push(index);
        });
        const merged = effective.map((task) => task.id);
        slots.forEach((slot, index) => {
          merged[slot] = nextColumn[index];
        });
        saveOrder(merged);
      };

      const dragPropsFor = (task, status) => {
        if (status !== 'active' && status !== 'blocked') return null;
        return {
          enabled: !snapshot.mutating,
          dragging: dragId === task.id,
          before: Boolean(dropHint && dropHint.id === task.id && dropHint.before),
          after: Boolean(dropHint && dropHint.id === task.id && !dropHint.before),
          onDragStart: (event) => {
            if (snapshot.mutating) {
              event.preventDefault();
              return;
            }
            try {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', task.id);
            } catch (error) {
              /* 某些环境不暴露 dataTransfer，降级用 state 里的 dragId */
            }
            setDragId(task.id);
          },
          onDragEnd: () => {
            setDragId(null);
            setDropHint(null);
          },
          onDragOver: (event) => {
            if (!dragId || dragId === task.id) return;
            const draggedTask = tasks.find((item) => item.id === dragId);
            if (!draggedTask || draggedTask.status !== status) return;
            event.preventDefault();
            try {
              event.dataTransfer.dropEffect = 'move';
            } catch (error) {
              /* 忽略 */
            }
            const rect = event.currentTarget.getBoundingClientRect();
            const before = event.clientY < rect.top + rect.height / 2;
            setDropHint((current) => (current && current.id === task.id && current.before === before ? current : { id: task.id, before }));
          },
          onDrop: (event) => {
            event.preventDefault();
            event.stopPropagation();
            let dragged = dragId;
            try {
              dragged = event.dataTransfer.getData('text/plain') || dragged;
            } catch (error) {
              /* 用 state 里的 dragId */
            }
            const rect = event.currentTarget.getBoundingClientRect();
            const before = dropHint && dropHint.id === task.id ? dropHint.before : event.clientY < rect.top + rect.height / 2;
            setDragId(null);
            setDropHint(null);
            if (dragged) reorderColumn(status, dragged, task.id, before);
          },
        };
      };

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'dth-toolbar' },
          h('input', {
            className: 'dth-search',
            type: 'search',
            placeholder: '搜索标题 / 目标 / 验收 / 状态行 / 任务 id',
            value: snapshot.query,
            onChange: (event) => patch({ query: event.target.value }),
            'aria-label': '搜索任务',
          }),
          h(
            'span',
            { className: 'dth-meta' },
            '共 ' + tasks.length + ' 个任务' + (query ? ' · 命中 ' + filtered.length : '') + (data && data.operators && data.operators.length ? ' · 看板管家 ' + data.operators.length : ''),
          ),
        ),
        h(
          'div',
          { className: 'dth-columns' },
          STATUS_ORDER.map((status) => {
            const meta = STATUS_META[status];
            const list = filtered.filter((task) => task.status === status).sort(sortFor(status));
            return h(
              'section',
              { className: 'dth-col', key: status, 'aria-label': meta.label },
              h(
                'div',
                { className: 'dth-colhead' },
                h('span', { className: 'dth-dot', style: { background: meta.color, color: meta.color } }),
                h('span', null, meta.label),
                h('span', { className: 'dth-count' }, String(list.length)),
              ),
              h(
                'div',
                { className: 'dth-colbody' },
                list.length === 0
                  ? h('div', { className: 'dth-empty' }, query ? '无匹配任务' : status === 'done' || status === 'dropped' ? '暂无任务' : '暂无任务')
                  : list.map((task) => h(TaskCard, { key: task.id, task, drag: dragPropsFor(task, status) })),
              ),
            );
          }),
        ),
        snapshot.mutating ? h('div', { className: 'dth-mutating', style: { padding: '0 18px 8px' }, role: 'status' }, '正在保存改动…') : null,
      );
    }

    // ------------------------------------------------------------------ 任务详情

    function CopyButton(props) {
      const [copied, setCopied] = useState(false);
      const timer = React.useRef(null);
      useEffect(() => () => clearTimeout(timer.current), []);
      const onClick = () => {
        copyText(props.text)
          .then(() => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => {});
      };
      return h('button', { type: 'button', className: 'dth-copy', onClick, title: '复制 ' + props.text }, copied ? '已复制' : '复制');
    }

    function TextBlock(props) {
      const value = props.value;
      if (!value) return h('div', { className: 'dth-dash' }, '—');
      return h('div', { className: 'dth-text' }, value);
    }

    function StatusSwitcher(props) {
      const snapshot = useStore();
      const task = props.task;
      const disabled = snapshot.mutating || task.rev === null;
      return h(
        'div',
        { className: 'dth-statusbar', role: 'group', 'aria-label': '切换任务状态' },
        STATUS_ORDER.map((status) => {
          const meta = STATUS_META[status];
          const active = status === task.status;
          return h(
            'button',
            {
              key: status,
              type: 'button',
              className: 'dth-statusbtn' + (active ? ' is-active' : ''),
              disabled: disabled || active,
              'aria-pressed': active,
              title: active ? '当前状态' : '切换为「' + meta.label + '」',
              style: active
                ? { color: meta.color, borderColor: meta.color, background: 'color-mix(in srgb, ' + meta.color + ' 14%, transparent)' }
                : undefined,
              onClick: () => changeStatus(task, status),
            },
            h('span', { className: 'dth-dot', style: { background: meta.color, color: meta.color, boxShadow: 'none' } }),
            meta.label,
          );
        }),
        snapshot.mutating ? h('span', { className: 'dth-mutating', role: 'status' }, '提交中…') : null,
      );
    }

    function TaskDetail(props) {
      const task = props.task;
      const meta = STATUS_META[task.status];
      const updated = relativeTime(task.updatedAt);
      const created = relativeTime(task.createdAt);
      return h(
        'div',
        { className: 'dth-detail' },
        h(
          'div',
          { className: 'dth-detailhead' },
          h('button', { type: 'button', className: 'dth-btn', onClick: () => patch({ selectedId: null }) }, '← 返回看板'),
          h(
            'span',
            { className: 'dth-pill', style: { color: meta.color, borderColor: 'color-mix(in srgb, ' + meta.color + ' 45%, transparent)' } },
            h('span', { className: 'dth-dot', style: { background: meta.color, color: meta.color, boxShadow: 'none' } }),
            meta.label,
          ),
          h('span', { className: 'dth-cardid' }, task.id + (task.rev !== null ? ' · rev ' + task.rev : '')),
          h(CopyButton, { text: task.id }),
          updated ? h('span', { className: 'dth-meta' }, '更新于 ' + updated + (created ? ' · 创建于 ' + created : '')) : null,
        ),
        h('h2', { className: 'dth-h2' }, task.title),
        h(
          'div',
          { className: 'dth-section' },
          h('div', { className: 'dth-label' }, '状态（status）· 点选切换，走本插件受控入口（expectRev 乐观锁）'),
          h(StatusSwitcher, { task }),
        ),
        task.statusLine ? h('div', { className: 'dth-section' }, h('div', { className: 'dth-label' }, '状态行（statusLine）'), h(TextBlock, { value: task.statusLine })) : null,
        h('div', { className: 'dth-section' }, h('div', { className: 'dth-label' }, '目标（goal）'), h(TextBlock, { value: task.goal })),
        h('div', { className: 'dth-section' }, h('div', { className: 'dth-label' }, '验收（acceptance）'), h(TextBlock, { value: task.acceptance })),
        h(
          'div',
          { className: 'dth-section' },
          h('div', { className: 'dth-label' }, '约束（constraints）'),
          task.constraints.length === 0
            ? h('div', { className: 'dth-dash' }, '—')
            : h(
                'ul',
                { className: 'dth-list' },
                task.constraints.map((item, index) => h('li', { key: index }, item)),
              ),
        ),
        h(
          'div',
          { className: 'dth-section' },
          h('div', { className: 'dth-label' }, '负责人（leadSessionId）'),
          task.leadSessionId
            ? h(
                'div',
                { className: 'dth-row' },
                h('div', { className: 'dth-rowmain' }, h('div', { className: 'dth-mono' }, task.leadSessionId)),
                h(CopyButton, { text: task.leadSessionId }),
              )
            : h('div', { className: 'dth-dash' }, '未登记负责人'),
        ),
        h(
          'div',
          { className: 'dth-section' },
          h('div', { className: 'dth-label' }, '成员（workers · ' + task.workers.length + '）'),
          task.workers.length === 0
            ? h('div', { className: 'dth-dash' }, '暂无成员登记')
            : task.workers.map((worker) =>
                h(
                  'div',
                  { className: 'dth-row', key: worker.sessionId },
                  h(
                    'div',
                    { className: 'dth-rowmain' },
                    h('div', { className: 'dth-rowtitle' }, worker.label || '（未命名成员）'),
                    worker.project || worker.directory
                      ? h('div', { className: 'dth-subline' }, (worker.project || '') + (worker.project && worker.directory ? ' · ' : '') + (worker.directory || ''))
                      : null,
                    h('div', { className: 'dth-mono' }, worker.sessionId),
                  ),
                  h(CopyButton, { text: worker.sessionId }),
                ),
              ),
        ),
        h(
          'div',
          { className: 'dth-section' },
          h('div', { className: 'dth-label' }, '链接（links · ' + task.links.length + '）'),
          task.links.length === 0
            ? h('div', { className: 'dth-dash' }, '暂无链接')
            : task.links.map((link, index) => {
                const href = safeHref(link.href);
                return h(
                  'div',
                  { className: 'dth-row', key: index },
                  h(
                    'div',
                    { className: 'dth-rowmain' },
                    href
                      ? h('a', { className: 'dth-link', href, target: '_blank', rel: 'noreferrer noopener' }, link.label || link.href)
                      : h('div', { className: 'dth-rowtitle' }, link.label || '（未命名链接）'),
                    h('div', { className: 'dth-subline dth-mono' }, link.href),
                  ),
                );
              }),
        ),
        h('div', { className: 'dth-foot' }, '写入范围：本插件只提供「切换 status」与「列内拖拽排序」两个受控写入口（带 expectRev 乐观锁 / 原子写 / 备份 / 回读，冲突不覆盖）。新增任务、改负责人、成员与链接维护仍走 taskhub CLI。'),
      );
    }

    // ------------------------------------------------------------------ 浮层

    function BoardOverlay() {
      const snapshot = useStore();
      const open = snapshot.open;

      useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return;
          if (state.selectedId) patch({ selectedId: null });
          else setOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [open]);

      if (!open) return null;

      const data = snapshot.data;
      const errors = data && Array.isArray(data.errors) ? data.errors : [];
      const selected = data && snapshot.selectedId ? data.tasks.find((task) => task.id === snapshot.selectedId) : null;
      const closeOnBackdrop = (event) => {
        if (event.target === event.currentTarget) setOpen(false);
      };
      const stop = (event) => event.stopPropagation();

      const banner = (text, kind, actionLabel, onAction) =>
        h(
          'div',
          { className: 'dth-banner' + (kind === 'error' ? ' dth-banner-err' : ''), role: 'status' },
          h('span', null, text),
          onAction ? h('button', { type: 'button', className: 'dth-btn', onClick: onAction }, actionLabel) : null,
        );

      let body = null;
      if (!data && snapshot.loading) {
        body = h('div', { className: 'dth-center' }, h('div', { className: 'dth-spin' }), h('div', null, '正在读取 ~/.task-hub/board …'));
      } else if (!data && snapshot.error) {
        body = h(
          'div',
          { className: 'dth-center' },
          h('div', null, '读取看板失败：' + snapshot.error),
          h('button', { type: 'button', className: 'dth-btn', onClick: () => loadBoard() }, '重试'),
        );
      } else if (selected) {
        body = h(TaskDetail, { task: selected });
      } else {
        body = h(BoardView, null);
      }

      return h(
        'div',
        { className: 'dth-root', onMouseDown: closeOnBackdrop },
        h(
          'div',
          { className: 'dth-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Task Hub 看板', onMouseDown: stop },
          h(
            'header',
            { className: 'dth-head' },
            h(
              'div',
              { className: 'dth-brand' },
              h('span', { className: 'dth-logo' }, h(IconBoard, { size: 18 })),
              h(
                'div',
                null,
                h('div', { className: 'dth-title' }, 'Task Hub 看板'),
                h(
                  'div',
                  { className: 'dth-sub', title: data ? data.home : undefined },
                  '本地薄记录 · 可切状态 / 拖拽排序' + (data ? ' · 刷新于 ' + clockTime(data.generatedAt ? Date.parse(data.generatedAt) : Date.now()) : ''),
                ),
              ),
            ),
            h(
              'div',
              { className: 'dth-actions' },
              h('button', { type: 'button', className: 'dth-btn', disabled: snapshot.loading, onClick: () => loadBoard() }, snapshot.loading ? '刷新中…' : '刷新'),
              h('button', { type: 'button', className: 'dth-iconbtn', 'aria-label': '关闭看板', title: '关闭（Esc）', onClick: () => setOpen(false) }, '×'),
            ),
          ),
          snapshot.error && data ? banner('刷新失败，展示上次数据：' + snapshot.error, 'error', '重试', () => loadBoard()) : null,
          snapshot.actionError ? banner(snapshot.actionError, 'error', '知道了', () => patch({ actionError: null })) : null,
          errors.length > 0 ? banner('有 ' + errors.length + ' 条记录未能读取：' + errors.slice(0, 2).join('；'), 'warn', null, null) : null,
          body,
        ),
      );
    }

    // ------------------------------------------------------------------ 挂载

    return {
      inject: ['slots'],
      apply(ctx) {
        ensureStyle();
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'dsh-taskhub-overlay', order: 120 }, BoardOverlay),
        );
        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register({ name: 'sidebar.footer.action', id: 'dsh-taskhub-footer', order: 40, label: 'Task Hub 看板' }, FooterLauncher),
        );
        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'dsh-taskhub-header', order: 40, label: 'Task Hub 看板' }, HeaderLauncher),
        );
        loadBoard();
      },
    };
  },
});

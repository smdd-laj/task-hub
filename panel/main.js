(() => {
  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/api-version.js
  var OPENCHAMBER_SDK_CHANNEL = "openchamber.sdk";
  var OPENCHAMBER_SDK_API_VERSION = 1;

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/scrollbar-style.js
  var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
  var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
  function installGuestScrollbarActivity(doc) {
    const root = doc.documentElement;
    if (root.hasAttribute("data-oc-scrollbar-activity"))
      return;
    root.setAttribute("data-oc-scrollbar-activity", "");
    const timers = /* @__PURE__ */ new WeakMap();
    doc.addEventListener("scroll", (event) => {
      const target = event.target === doc ? root : event.target;
      if (!(target instanceof Element))
        return;
      if (!target.hasAttribute("data-oc-scrolling"))
        target.setAttribute("data-oc-scrolling", "");
      const pending = timers.get(target);
      if (pending !== void 0)
        clearTimeout(pending);
      timers.set(target, setTimeout(() => {
        timers.delete(target);
        target.removeAttribute("data-oc-scrolling");
      }, 1e3));
    }, { capture: true, passive: true });
  }
  var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/workspace.js
  var GUEST_STORAGE_KEY_MAX = 128;
  var GUEST_STORAGE_VALUE_BYTES = 65536;

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/shells.js
  var GUEST_SHELL_ID_MAX = 128;
  var GUEST_SHELL_OUTPUT_TAIL_MAX = 65536;

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/status-controls.js
  var GUEST_STATUS_CONTROLS_MAX = 4;
  var GUEST_STATUS_CONTROL_ID = /^[a-z][a-z0-9-]{0,39}$/;
  var GUEST_STATUS_CONTROL_LABEL_MAX = 60;
  var GUEST_STATUS_CONTROL_OPTIONS_MAX = 16;
  var GUEST_STATUS_CONTROL_VALUE_MAX = 80;
  var isControlObject = (value) => Object(value) === value && !Array.isArray(value);
  var hasOnlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
  var isLabel = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_LABEL_MAX;
  var isValue = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_VALUE_MAX;
  var isGuestStatusControls = (controls) => {
    if (!Array.isArray(controls) || controls.length > GUEST_STATUS_CONTROLS_MAX)
      return false;
    const ids = /* @__PURE__ */ new Set();
    for (const control of controls) {
      if (!isControlObject(control) || !GUEST_STATUS_CONTROL_ID.test(control.id) || !isLabel(control.label))
        return false;
      if (control.disabled !== void 0 && control.disabled !== true && control.disabled !== false)
        return false;
      if (ids.has(control.id))
        return false;
      ids.add(control.id);
      if (control.kind === "button") {
        if (!hasOnlyKeys(control, ["kind", "id", "label", "disabled"]))
          return false;
        continue;
      }
      if (control.kind !== "select" || !hasOnlyKeys(control, ["kind", "id", "label", "value", "options", "disabled"]))
        return false;
      if (!isValue(control.value) || !Array.isArray(control.options) || control.options.length < 1 || control.options.length > GUEST_STATUS_CONTROL_OPTIONS_MAX)
        return false;
      const values = /* @__PURE__ */ new Set();
      for (const option of control.options) {
        if (!isControlObject(option) || !hasOnlyKeys(option, ["value", "label"]) || !isValue(option.value) || !isLabel(option.label) || values.has(option.value))
          return false;
        values.add(option.value);
      }
      if (!values.has(control.value))
        return false;
    }
    return true;
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/file-editor.js
  var GUEST_FILE_EDITOR_CONTENT_MAX = 2e7;
  var GUEST_FILE_EDITOR_VERSION_MAX = 256;
  var fileEditorPayloadSize = (value) => "bytes" in value ? value.bytes.byteLength : value.content.length;
  var sameFileEditorDocument = (left, right) => {
    if (left.path !== right.path || left.readOnly !== right.readOnly)
      return false;
    if (left.encoding === "text" || right.encoding === "text") {
      return left.encoding === "text" && right.encoding === "text" && left.content === right.content;
    }
    if (left.bytes.byteLength !== right.bytes.byteLength)
      return false;
    for (let index = 0; index < left.bytes.byteLength; index += 1) {
      if (left.bytes[index] !== right.bytes[index])
        return false;
    }
    return true;
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/popover.js
  var GUEST_POPOVER_ID = /^[A-Za-z0-9_-]{1,80}$/;
  var GUEST_POPOVER_COORDINATE_MAX = 1e5;
  var GUEST_POPOVER_WIDTH_MIN = 160;
  var GUEST_POPOVER_WIDTH_MAX = 640;
  var GUEST_POPOVER_HEIGHT_MIN = 48;
  var GUEST_POPOVER_HEIGHT_MAX = 480;
  var GUEST_POPOVER_DATA_MAX = 16e3;
  var GUEST_POPOVER_DATA_DEPTH_MAX = 32;
  var GUEST_POPOVER_SIDES = ["left", "right", "top", "bottom"];
  var hasBoundedJsonTree = (value, depth = 0, budget = { remaining: GUEST_POPOVER_DATA_MAX }) => {
    if (--budget.remaining < 0 || depth >= GUEST_POPOVER_DATA_DEPTH_MAX)
      return false;
    if (value === null)
      return true;
    const children = Array.isArray(value) ? value : Object(value) === value ? Object.values(value) : [];
    for (const item of children) {
      if (!hasBoundedJsonTree(item, depth + 1, budget))
        return false;
    }
    return true;
  };
  var isFiniteJson = (value) => {
    if (value === null || value === true || value === false)
      return true;
    if (Array.isArray(value))
      return Object.keys(value).every((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length) && value.every(isFiniteJson);
    if (Object(value) === value) {
      const prototype = Object.getPrototypeOf(value);
      return (prototype === null || prototype === Object.prototype) && Object.values(value).every(isFiniteJson);
    }
    return String(value) === value || Number.isFinite(value);
  };
  var isGuestPopoverRequest = (request) => {
    try {
      if (String(request.id) !== request.id || !GUEST_POPOVER_ID.test(request.id) || !Number.isFinite(request.anchor.x) || Math.abs(request.anchor.x) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.y) || Math.abs(request.anchor.y) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.width) || !Number.isFinite(request.anchor.height) || request.anchor.width <= 0 || request.anchor.height <= 0 || request.anchor.width > GUEST_POPOVER_COORDINATE_MAX || request.anchor.height > GUEST_POPOVER_COORDINATE_MAX || !Number.isInteger(request.width) || request.width < GUEST_POPOVER_WIDTH_MIN || request.width > GUEST_POPOVER_WIDTH_MAX || !Number.isInteger(request.height) || request.height < GUEST_POPOVER_HEIGHT_MIN || request.height > GUEST_POPOVER_HEIGHT_MAX || request.side !== void 0 && !GUEST_POPOVER_SIDES.includes(request.side) || request.focus !== void 0 && request.focus !== true && request.focus !== false || !hasBoundedJsonTree(request.data) || !isFiniteJson(request.data))
        return false;
      return JSON.stringify(request.data).length <= GUEST_POPOVER_DATA_MAX;
    } catch {
      return false;
    }
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/contract.js
  var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
  var isStartSessionResult = (value) => Boolean(value && "sessionId" in value);
  var isPromptResult = (value) => Boolean(value && "sent" in value && !("sessionId" in value));
  var GUEST_COMMIT_SHA = /^[0-9a-f]{7,64}$/i;
  var isGuestCommitSha = (value) => GUEST_COMMIT_SHA.test(value);
  var GUEST_TOAST_MAX = 500;
  var GUEST_CLIPBOARD_TEXT_MAX = 32e3;
  var GUEST_COMPOSE_TEXT_MAX = 16e3;
  var GUEST_ATTACH_ID_MAX = 128;
  var GUEST_ATTACH_TITLE_MAX = 200;
  var GUEST_ATTACH_URL_MAX = 2e3;
  var GUEST_ATTACH_TEXT_MAX = 16e3;
  var GUEST_ATTACH_AUTHOR_MAX = 80;
  var GUEST_ATTACH_BRANCH_MAX = 200;
  var GUEST_ATTACH_DATA_MAX = 16e3;
  var GUEST_REQUEST_PATH_MAX = 2e3;
  var GUEST_REQUEST_TIMEOUT_MS = 2e4;
  var GUEST_FILE_PATH_MAX = 1024;
  var GUEST_FILE_CONTENT_MAX = 2e6;
  var GUEST_GENERATE_PROMPT_MAX = 64e3;
  var GUEST_GENERATE_SYSTEM_MAX = 8e3;
  var GUEST_GENERATE_OUTPUT_TOKENS_MAX = 4e3;
  var GUEST_GENERATE_TIMEOUT_MS = 96e4;
  var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
  var GUEST_BADGE_MAX = 999;
  var GUEST_FRAME_HEIGHT_MAX = 1e4;
  var GUEST_RESOLVE_ERROR_MAX = 500;
  var HOST_REQUEST_ERROR_CODES = [
    "HOST_UNAVAILABLE",
    "HOST_TIMEOUT",
    "HOST_REJECTED",
    "DISCONNECTED",
    "DISABLED",
    "BAD_PATH",
    "NO_INTEGRATION",
    "NO_SERVICE",
    "SERVICE_FAILED",
    "REQUEST_FAILED",
    "RESPONSE_TOO_LARGE",
    "NO_SESSION",
    "SESSION_BUSY",
    "NOT_GRANTED",
    "NO_DIRECTORY",
    "NOT_FOUND",
    "FILE_TOO_LARGE",
    "DENIED",
    "NO_MODEL",
    "MODEL_FAILED",
    "UNSUPPORTED"
  ];
  var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
  var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
  var isHostRequestErrorCode = (value) => hostRequestErrorCodeSet.has(value);
  var resolveHostRequestErrorCode = (value) => value && isHostRequestErrorCode(value) ? value : "HOST_REJECTED";
  var isJsonValue = (value) => {
    if (value === void 0)
      return false;
    if (value === null || value === true || value === false)
      return true;
    if (String(value) === value)
      return true;
    if (Number(value) === value)
      return Number.isFinite(value);
    if (Array.isArray(value))
      return value.every(isJsonValue);
    if (Object(value) === value)
      return Object.values(value).every(isJsonValue);
    return false;
  };
  var isAttachData = (value) => isJsonValue(value) && JSON.stringify(value).length <= GUEST_ATTACH_DATA_MAX;
  var clampBranch = (value) => value?.trim().slice(0, GUEST_ATTACH_BRANCH_MAX) ?? "";
  var clampAttachRequest = (request) => {
    const id = request.id.trim().slice(0, GUEST_ATTACH_ID_MAX);
    const title = request.title.trim().slice(0, GUEST_ATTACH_TITLE_MAX);
    const url = request.url.trim().slice(0, GUEST_ATTACH_URL_MAX);
    const text = request.text?.trim().slice(0, GUEST_ATTACH_TEXT_MAX);
    const author = request.author?.trim().slice(0, GUEST_ATTACH_AUTHOR_MAX);
    const kind = request.kind === "pull" ? "pull" : "issue";
    const next = {
      providerId: request.providerId.trim(),
      id,
      title: title || id,
      url,
      kind
    };
    if (text) {
      next.text = text;
    }
    if (author) {
      next.author = author;
    }
    if (kind === "pull") {
      const head = clampBranch(request.branches?.head);
      const base = clampBranch(request.branches?.base);
      if (head && base) {
        next.branches = { head, base };
      }
    }
    if (isAttachData(request.data)) {
      next.data = request.data;
    }
    return next;
  };
  var clampStartSessionRequest = (request) => {
    const next = clampAttachRequest(request);
    if (request.projectId)
      next.projectId = request.projectId;
    if (request.navigation)
      next.navigation = request.navigation;
    if (request.worktree) {
      next.worktree = request.worktree;
    }
    return next;
  };
  var clampPromptRequest = (request) => {
    const next = {
      text: request.text.trim().slice(0, GUEST_COMPOSE_TEXT_MAX)
    };
    if (request.send) {
      next.send = true;
    }
    return next;
  };
  var clampBadgeCount = (count) => {
    if (count === null || !Number.isFinite(count))
      return null;
    return Math.min(GUEST_BADGE_MAX, Math.max(0, Math.round(count)));
  };
  var clampFrameHeight = (height) => {
    if (!Number.isFinite(height))
      return 0;
    return Math.min(GUEST_FRAME_HEIGHT_MAX, Math.max(0, Math.ceil(height)));
  };
  var isGuestFilePath = (value) => value.length > 0 && value.length <= GUEST_FILE_PATH_MAX && !value.includes("\0") && !value.includes("\\");
  var isGuestRequestPath = (value) => {
    if (!value.startsWith("/") || value.includes("\0") || value.includes("\\") || value.includes("://")) {
      return false;
    }
    if (value.length > GUEST_REQUEST_PATH_MAX) {
      return false;
    }
    const segments = value.split("/");
    return !segments.some((segment) => segment === "." || segment === "..");
  };
  var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
  var isServiceStatusResult = (value) => Boolean(value && "status" in value && serviceStatusSet.has(String(value.status)) && !("body" in value));
  var isGuestRequestResult = (value) => Boolean(value && "status" in value && "body" in value && Number.isInteger(value.status));
  var isFileReadResult = (value) => Boolean(value && "content" in value && String(value.content) === value.content);
  var isFileWriteResult = (value) => Boolean(value && "written" in value && value.written === true);
  var isFileListResult = (value) => Boolean(value && "entries" in value && Array.isArray(value.entries));
  var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
  var isFileStatResult = (value) => Boolean(value && "kind" in value && "size" in value && fileStatKindSet.has(String(value.kind)) && Number.isFinite(value.size));
  var isGenerateResult = (value) => Boolean(value && "text" in value && String(value.text) === value.text && !("status" in value));
  var HOST_PUSH_TYPES = /* @__PURE__ */ new Set([
    "workspace",
    "shells",
    "ready",
    "directory",
    "session",
    "connection",
    "settings",
    "session-lifecycle",
    "item",
    "resolve",
    "action",
    "status-control-event",
    "popover-closed",
    "file-open",
    "file-snapshot",
    "file-saved",
    "generate-late"
  ]);
  var asWireRecord = (data) => Object(data) === data ? data : null;
  var isNonEmptyString = (value) => String(value) === value && value.length > 0;
  var readResultMessage = (wire) => {
    if (!isNonEmptyString(wire.id))
      return null;
    if (wire.ok === true) {
      const message = {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: true
      };
      if (Object(wire.payload) === wire.payload) {
        message.payload = wire.payload;
      }
      return message;
    }
    if (wire.ok === false && isNonEmptyString(wire.error)) {
      return {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: false,
        error: wire.error,
        code: resolveHostRequestErrorCode(isNonEmptyString(wire.code) ? wire.code : void 0)
      };
    }
    return null;
  };
  var readHostMessage = (data) => {
    const wire = asWireRecord(data);
    if (!wire || wire.channel !== OPENCHAMBER_SDK_CHANNEL || wire.v !== OPENCHAMBER_SDK_API_VERSION)
      return null;
    if (wire.type === "result")
      return readResultMessage(wire);
    if (!HOST_PUSH_TYPES.has(String(wire.type)) || Object(wire.payload) !== wire.payload)
      return null;
    return wire;
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/host.js
  var isKeyEvent = (event) => "key" in event && "metaKey" in event && "ctrlKey" in event;
  var isSaveShortcut = (event) => (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s";
  var HostRequestError = class extends Error {
    code;
    constructor(code, message) {
      super(message);
      this.name = "HostRequestError";
      this.code = code;
    }
  };
  var rejectBadPath = () => Promise.reject(new HostRequestError("BAD_PATH", 'Request path must start with "/" and stay on the declared origin.'));
  var rejectBadFilePath = () => Promise.reject(new HostRequestError("BAD_PATH", `File path must be 1 to ${GUEST_FILE_PATH_MAX} characters without NUL or backslash.`));
  var deviceStorageScope = (options) => {
    if (options === void 0)
      return void 0;
    if (Object(options) !== options || Array.isArray(options) || options.scope !== void 0 && options.scope !== "instance" && options.scope !== "device") {
      throw new HostRequestError("HOST_REJECTED", 'Storage scope must be "instance" or "device".');
    }
    return options.scope === "device" ? "device" : void 0;
  };
  var nextId = (n) => {
    n.value += 1;
    return `oc-${n.value}`;
  };
  var connectHost = (options = {}) => {
    const target = options.target ?? ("window" in globalThis ? window : null);
    if (!target) {
      throw new HostRequestError("HOST_UNAVAILABLE", "No window. connectHost runs in a browser frame.");
    }
    const acceptSource = options.acceptSource ?? ((source) => source === target.parent);
    const requestTimeoutMs = options.requestTimeoutMs ?? GUEST_REQUEST_TIMEOUT_MS;
    const readyListeners = /* @__PURE__ */ new Set();
    const directoryListeners = /* @__PURE__ */ new Set();
    const sessionListeners = /* @__PURE__ */ new Set();
    const lifecycleListeners = /* @__PURE__ */ new Set();
    const connectionListeners = /* @__PURE__ */ new Set();
    const settingsListeners = /* @__PURE__ */ new Set();
    const itemListeners = /* @__PURE__ */ new Set();
    const statusControlListeners = /* @__PURE__ */ new Set();
    const popoverClosedListeners = /* @__PURE__ */ new Set();
    const lateGenerateListeners = /* @__PURE__ */ new Set();
    const unclaimedLateGenerate = [];
    let resolveHandler = null;
    let actionHandler = null;
    const fileOpenListeners = /* @__PURE__ */ new Set();
    const fileSavedListeners = /* @__PURE__ */ new Set();
    let fileSnapshotHandler = null;
    let lastFile = null;
    let saveShortcutInstalled = false;
    const pending = /* @__PURE__ */ new Map();
    const workspaceListeners = /* @__PURE__ */ new Map();
    const shellsListeners = /* @__PURE__ */ new Map();
    let disposed = false;
    const ids = { value: 0 };
    let lastReady = null;
    let lastLifecycle = null;
    let popoverPointerActive = false;
    let popoverFocusActive = false;
    let popoverActivityReported = null;
    const lifecycleFromSession = (session) => {
      if (!session)
        return null;
      return {
        sessionId: session.id,
        phase: session.busy ? "started" : "completed"
      };
    };
    const post = (message) => {
      target.parent.postMessage(message, "*");
    };
    const listenForLateGenerate = () => {
      if (disposed || target.parent === target || lateGenerateListeners.size === 0 || lastReady?.features?.lateGenerateResults !== true)
        return;
      post({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "generate-late-listen" });
    };
    const emit = (listeners, value) => {
      for (const listener of listeners) {
        try {
          listener(value);
        } catch (error) {
          console.error(error);
        }
      }
    };
    const onMessage = (event) => {
      if (!(event instanceof MessageEvent))
        return;
      if (!acceptSource(event.source))
        return;
      const message = readHostMessage(event.data);
      if (!message)
        return;
      if (message.type === "workspace") {
        const listener = workspaceListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "shells") {
        const listener = shellsListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "ready") {
        lastReady = message.payload;
        lastLifecycle = lifecycleFromSession(message.payload.session);
        emit(readyListeners, message.payload);
        emit(directoryListeners, message.payload.directory);
        emit(sessionListeners, message.payload.session);
        if (lastLifecycle) {
          emit(lifecycleListeners, lastLifecycle);
        }
        emit(connectionListeners, message.payload.connection);
        emit(settingsListeners, message.payload.settings);
        emit(itemListeners, message.payload.item);
        listenForLateGenerate();
        return;
      }
      if (message.type === "generate-late") {
        if (lateGenerateListeners.size === 0)
          unclaimedLateGenerate.push(message.payload);
        else
          emit(lateGenerateListeners, message.payload);
        return;
      }
      if (message.type === "directory") {
        if (lastReady) {
          lastReady = { ...lastReady, directory: message.payload.directory };
        }
        emit(directoryListeners, message.payload.directory);
        return;
      }
      if (message.type === "session") {
        if (lastReady) {
          lastReady = { ...lastReady, session: message.payload.session };
        }
        if (!message.payload.session) {
          lastLifecycle = null;
        } else if (lastLifecycle?.sessionId !== message.payload.session.id) {
          lastLifecycle = lifecycleFromSession(message.payload.session);
        }
        emit(sessionListeners, message.payload.session);
        return;
      }
      if (message.type === "session-lifecycle") {
        lastLifecycle = message.payload;
        emit(lifecycleListeners, message.payload);
        return;
      }
      if (message.type === "connection") {
        if (lastReady) {
          lastReady = { ...lastReady, connection: message.payload.connection };
        }
        emit(connectionListeners, message.payload.connection);
        return;
      }
      if (message.type === "settings") {
        if (lastReady) {
          lastReady = { ...lastReady, settings: message.payload.settings };
        }
        emit(settingsListeners, message.payload.settings);
        return;
      }
      if (message.type === "item") {
        if (lastReady) {
          lastReady = { ...lastReady, item: message.payload.item };
        }
        emit(itemListeners, message.payload.item);
        return;
      }
      if (message.type === "status-control-event") {
        emit(statusControlListeners, message.payload);
        return;
      }
      if (message.type === "popover-closed") {
        emit(popoverClosedListeners, message.payload);
        return;
      }
      if (message.type === "action") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "action-result",
              id: message.id,
              payload
            });
        };
        const handler = actionHandler;
        if (!handler) {
          answer({ ok: false, error: "This extension does not handle background actions." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then(() => answer({ ok: true }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ ok: false, error: (text || "Action failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      if (message.type === "file-open") {
        const next = message.payload;
        if (lastFile && sameFileEditorDocument(lastFile, next))
          return;
        lastFile = next;
        emit(fileOpenListeners, message.payload);
        return;
      }
      if (message.type === "file-saved") {
        emit(fileSavedListeners, message.payload.version);
        return;
      }
      if (message.type === "file-snapshot") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "file-snapshot-result",
              id: message.id,
              payload
            });
        };
        const fail = (text) => answer({ error: (text.trim() || "Could not read the edited file.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        const handler = fileSnapshotHandler;
        if (!handler) {
          fail("This extension does not edit files.");
          return;
        }
        Promise.resolve().then(() => handler(message.payload.purpose)).then((snapshot) => {
          if (fileEditorPayloadSize(snapshot) > GUEST_FILE_EDITOR_CONTENT_MAX) {
            fail(`The file is over ${GUEST_FILE_EDITOR_CONTENT_MAX} ${"bytes" in snapshot ? "bytes" : "characters"}.`);
            return;
          }
          if (snapshot.version.length > GUEST_FILE_EDITOR_VERSION_MAX) {
            fail(`The snapshot version is over ${GUEST_FILE_EDITOR_VERSION_MAX} characters.`);
            return;
          }
          answer({ snapshot: "bytes" in snapshot ? { bytes: snapshot.bytes, version: snapshot.version } : { content: snapshot.content, version: snapshot.version } });
        }, (error) => fail(error instanceof Error ? error.message : String(error)));
        return;
      }
      if (message.type === "resolve") {
        const answer = (payload) => {
          post({
            channel: OPENCHAMBER_SDK_CHANNEL,
            v: OPENCHAMBER_SDK_API_VERSION,
            type: "resolve-result",
            id: message.id,
            payload
          });
        };
        const handler = resolveHandler;
        if (!handler) {
          answer({ error: "This extension does not resolve commands." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then((item) => answer({ item: item ? clampAttachRequest(item) : null }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ error: (text || "Command failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      const waiter = pending.get(message.id);
      if (!waiter)
        return;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.ok) {
        waiter.resolve(message.payload);
        return;
      }
      waiter.reject(new HostRequestError(message.code, message.error));
    };
    target.addEventListener("message", onMessage);
    post({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "hello"
    });
    const send = (message, timeoutMs = requestTimeoutMs) => {
      if (disposed || target.parent === target) {
        return Promise.reject(new HostRequestError("HOST_UNAVAILABLE", "No host frame. This page is not in an iframe."));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(message.id);
          reject(new HostRequestError("HOST_TIMEOUT", "Host did not answer in time."));
        }, timeoutMs);
        pending.set(message.id, { resolve, reject, timer });
        post(message);
      });
    };
    const request = (message) => send(message).then(() => void 0);
    const envelope = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
    const notify = (message) => {
      if (!disposed && target.parent !== target)
        post(message);
    };
    const requestFileSave = () => notify({ ...envelope, type: "file-save" });
    const onSaveShortcut = (event) => {
      if (!isKeyEvent(event) || !isSaveShortcut(event))
        return;
      event.preventDefault();
      requestFileSave();
    };
    const onPopoverEscape = (event) => {
      if (!isKeyEvent(event) || event.key !== "Escape" || lastReady?.surface !== "popover" || !lastReady.popover)
        return;
      event.preventDefault();
      void closePopover(lastReady.popover.id, "escape").catch(() => void 0);
    };
    const reportPopoverActivity = () => {
      const popover = lastReady?.surface === "popover" ? lastReady.popover : void 0;
      if (!popover)
        return;
      const active2 = popoverPointerActive || popoverFocusActive;
      if (popoverActivityReported === active2)
        return;
      popoverActivityReported = active2;
      void setPopoverAnchorActive(popover.id, active2).catch(() => void 0);
    };
    const onPopoverPointerOver = () => {
      if (lastReady?.surface !== "popover" || popoverPointerActive)
        return;
      popoverPointerActive = true;
      reportPopoverActivity();
    };
    const onPopoverPointerOut = (event) => {
      if (lastReady?.surface !== "popover" || event.relatedTarget !== null || !popoverPointerActive)
        return;
      popoverPointerActive = false;
      reportPopoverActivity();
    };
    const onPopoverFocus = () => {
      if (lastReady?.surface !== "popover" || popoverFocusActive)
        return;
      popoverFocusActive = true;
      reportPopoverActivity();
    };
    const onPopoverBlur = () => {
      if (lastReady?.surface !== "popover" || !popoverFocusActive)
        return;
      popoverFocusActive = false;
      reportPopoverActivity();
    };
    const requireIdentity = (value, maximum = 1024) => {
      if (!value.trim() || value.length > maximum)
        throw new HostRequestError("HOST_REJECTED", `Identity must contain 1 to ${maximum} characters.`);
    };
    const readWorkspace = async (query) => {
      if (query.kind !== "projects")
        requireIdentity(query.projectId);
      const result = await send({ ...envelope, type: "workspace-read", id: nextId(ids), payload: query });
      if (!result || !("kind" in result) || !("state" in result) || result.kind !== query.kind) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return workspace data.");
      }
      return result;
    };
    const subscribeWorkspace = async (query, listener) => {
      if (query.kind !== "projects")
        requireIdentity(query.projectId);
      const subscriptionId = nextId(ids);
      workspaceListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope, type: "workspace-subscribe", id: nextId(ids), payload: { subscriptionId, query } });
      } catch (error) {
        workspaceListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!workspaceListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const subscribeShells = async (scope, listener) => {
      if (scope.kind === "session")
        requireIdentity(scope.sessionId);
      if (scope.kind === "project")
        requireIdentity(scope.projectId);
      const subscriptionId = nextId(ids);
      shellsListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope, type: "shells-subscribe", id: nextId(ids), payload: { subscriptionId, scope } });
      } catch (error) {
        shellsListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!shellsListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const storage = async (payload) => {
      if ("key" in payload && (payload.key.length === 0 || payload.key.length > GUEST_STORAGE_KEY_MAX)) {
        throw new HostRequestError("HOST_REJECTED", "Storage key must contain 1 to 128 characters.");
      }
      if (payload.op === "set" && !isJsonValue(payload.value)) {
        throw new HostRequestError("HOST_REJECTED", "Storage values must be JSON.");
      }
      if (payload.op === "set" && new TextEncoder().encode(JSON.stringify(payload.value)).length > GUEST_STORAGE_VALUE_BYTES) {
        throw new HostRequestError("HOST_REJECTED", "Storage value exceeds 64 KiB.");
      }
      if (payload.scope === "device" && lastReady?.features?.deviceStorage !== true) {
        throw new HostRequestError("UNSUPPORTED", "This host does not support device storage.");
      }
      const result = await send({ ...envelope, type: "storage", id: nextId(ids), payload });
      if (!result || !("storage" in result) || result.op !== payload.op)
        throw new HostRequestError("HOST_REJECTED", "Host did not return storage data.");
      return result;
    };
    const closePopover = (id, reason) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-close", id: nextId(ids), payload: reason ? { id, reason } : { id } });
    const setPopoverAnchorActive = (id, active2) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-anchor", id: nextId(ids), payload: { id, active: active2 } });
    target.addEventListener("keydown", onPopoverEscape, true);
    target.addEventListener("pointerover", onPopoverPointerOver);
    target.addEventListener("pointermove", onPopoverPointerOver);
    target.addEventListener("pointerout", onPopoverPointerOut);
    target.addEventListener("focus", onPopoverFocus);
    target.addEventListener("blur", onPopoverBlur);
    return {
      onAction: (handler) => {
        actionHandler = handler;
        return () => {
          if (actionHandler === handler)
            actionHandler = null;
        };
      },
      listProjects: async () => {
        const result = await readWorkspace({ kind: "projects" });
        if (result.kind !== "projects")
          throw new HostRequestError("HOST_REJECTED", "Expected projects.");
        return result;
      },
      listWorktrees: async (projectId) => {
        const result = await readWorkspace({ kind: "worktrees", projectId });
        if (result.kind !== "worktrees")
          throw new HostRequestError("HOST_REJECTED", "Expected worktrees.");
        return result;
      },
      listSessions: async (projectId) => {
        const result = await readWorkspace({ kind: "sessions", projectId });
        if (result.kind !== "sessions")
          throw new HostRequestError("HOST_REJECTED", "Expected sessions.");
        return result;
      },
      onProjects: (listener) => subscribeWorkspace({ kind: "projects" }, (snapshot) => {
        if (snapshot.kind === "projects")
          listener(snapshot);
      }),
      onWorktrees: (projectId, listener) => subscribeWorkspace({ kind: "worktrees", projectId }, (snapshot) => {
        if (snapshot.kind === "worktrees")
          listener(snapshot);
      }),
      onSessions: (projectId, listener) => subscribeWorkspace({ kind: "sessions", projectId }, (snapshot) => {
        if (snapshot.kind === "sessions")
          listener(snapshot);
      }),
      onRunningShells: (scope, listener) => subscribeShells(scope, listener),
      readShellOutput: async (shellId, options2) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const cursor = options2?.cursor;
        if (cursor !== void 0 && (!Number.isInteger(cursor) || cursor < 0)) {
          throw new HostRequestError("HOST_REJECTED", "Shell output cursor must be a non-negative integer.");
        }
        const tailBytes = options2?.tailBytes;
        if (tailBytes !== void 0 && (!Number.isInteger(tailBytes) || tailBytes < 1 || tailBytes > GUEST_SHELL_OUTPUT_TAIL_MAX)) {
          throw new HostRequestError("HOST_REJECTED", `Shell output tailBytes must be an integer between 1 and ${GUEST_SHELL_OUTPUT_TAIL_MAX}.`);
        }
        const result = await send({ ...envelope, type: "shell-output", id: nextId(ids), payload: { shellId, cursor, tailBytes } });
        const output = result;
        if (!output || typeof output.output !== "string" || !Number.isFinite(output.cursor)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return shell output.");
        }
        return output;
      },
      stopShell: async (shellId) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const result = await send({ ...envelope, type: "shell-stop", id: nextId(ids), payload: { shellId } });
        if (result?.stopped !== true)
          throw new HostRequestError("HOST_REJECTED", "Host did not stop the shell.");
        return { stopped: true };
      },
      openSession: async (sessionId) => {
        requireIdentity(sessionId);
        await request({ ...envelope, type: "open-session", id: nextId(ids), payload: { sessionId } });
      },
      storage: {
        get: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "get", key };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          return result.op === "get" && result.found ? result.value : void 0;
        },
        set: async (key, value, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "set", key, value };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        delete: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "delete", key };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        keys: async (options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "keys" };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          if (result.op !== "keys")
            throw new HostRequestError("HOST_REJECTED", "Expected storage keys.");
          return result.keys;
        }
      },
      onReady: (listener) => {
        readyListeners.add(listener);
        if (lastReady)
          listener(lastReady);
        return () => {
          readyListeners.delete(listener);
        };
      },
      onDirectory: (listener) => {
        directoryListeners.add(listener);
        if (lastReady)
          listener(lastReady.directory);
        return () => {
          directoryListeners.delete(listener);
        };
      },
      onSession: (listener) => {
        sessionListeners.add(listener);
        if (lastReady)
          listener(lastReady.session);
        return () => {
          sessionListeners.delete(listener);
        };
      },
      onSessionLifecycle: (listener) => {
        lifecycleListeners.add(listener);
        if (lastLifecycle)
          listener(lastLifecycle);
        return () => {
          lifecycleListeners.delete(listener);
        };
      },
      onConnection: (listener) => {
        connectionListeners.add(listener);
        if (lastReady)
          listener(lastReady.connection);
        return () => {
          connectionListeners.delete(listener);
        };
      },
      onSettings: (listener) => {
        settingsListeners.add(listener);
        if (lastReady)
          listener(lastReady.settings);
        return () => {
          settingsListeners.delete(listener);
        };
      },
      onItem: (listener) => {
        itemListeners.add(listener);
        if (lastReady)
          listener(lastReady.item);
        return () => {
          itemListeners.delete(listener);
        };
      },
      onStatusControl: (listener) => {
        statusControlListeners.add(listener);
        return () => {
          statusControlListeners.delete(listener);
        };
      },
      onPopoverClosed: (listener) => {
        popoverClosedListeners.add(listener);
        return () => {
          popoverClosedListeners.delete(listener);
        };
      },
      setStatusControls: (controls) => {
        if (lastReady?.features?.statusControls !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support status controls."));
        }
        if (!isGuestStatusControls(controls)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Status controls must have unique bounded ids and valid selected options."));
        }
        return request({ ...envelope, type: "status-controls", id: nextId(ids), payload: { controls } });
      },
      openPopover: (payload) => {
        if (lastReady?.features?.popovers !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers."));
        }
        if (!isGuestPopoverRequest(payload)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Popover requests need bounded geometry and JSON data."));
        }
        return request({ ...envelope, type: "popover-open", id: nextId(ids), payload });
      },
      closePopover,
      setPopoverAnchorActive,
      onResolve: (handler) => {
        resolveHandler = handler;
        return () => {
          if (resolveHandler === handler)
            resolveHandler = null;
        };
      },
      toast: (payload) => {
        const message = payload.message.trim();
        if (!message || message.length > GUEST_TOAST_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast message must contain 1 to ${GUEST_TOAST_MAX} characters.`));
        }
        if (payload.copy && payload.copy !== true && (!payload.copy.text.length || payload.copy.text.length > GUEST_CLIPBOARD_TEXT_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast copy text must contain 1 to ${GUEST_CLIPBOARD_TEXT_MAX} characters.`));
        }
        return request({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "toast",
          id: nextId(ids),
          payload: { ...payload, message }
        });
      },
      openUrl: (url) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-url",
        id: nextId(ids),
        payload: { url }
      }),
      openCommit: (sha) => isGuestCommitSha(sha) ? request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-commit",
        id: nextId(ids),
        payload: { sha }
      }) : Promise.reject(new HostRequestError("HOST_REJECTED", "Commit id must be 7 to 64 hex characters.")),
      openSurface: (surfaceId) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-surface",
        id: nextId(ids),
        payload: { surfaceId }
      }),
      writeClipboard: (text) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "clipboard-write",
        id: nextId(ids),
        payload: { text }
      }),
      compose: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "compose",
        id: nextId(ids),
        payload
      }),
      attach: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "attach",
        id: nextId(ids),
        payload: clampAttachRequest(payload)
      }),
      startSession: async (payload) => {
        if (payload.projectId !== void 0)
          requireIdentity(payload.projectId);
        const worktree = payload.worktree;
        if (worktree && worktree !== true) {
          if (worktree.kind === "existing")
            requireIdentity(worktree.directory);
          else {
            if (worktree.name !== void 0)
              requireIdentity(worktree.name, 200);
            if (worktree.baseBranch !== void 0)
              requireIdentity(worktree.baseBranch, 200);
          }
        }
        const result = await send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "start-session",
          id: nextId(ids),
          payload: clampStartSessionRequest(payload)
        }, options.requestTimeoutMs ?? 18e4);
        if (!isStartSessionResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a session.");
        }
        return result;
      },
      prompt: (payload) => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "prompt",
        id: nextId(ids),
        payload: clampPromptRequest(payload)
      }).then((result) => {
        if (!isPromptResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a prompt result.");
        }
        return result;
      }),
      sessionLink: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "session-link",
        id: nextId(ids),
        payload: clampAttachRequest(payload)
      }),
      close: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "close",
        id: nextId(ids)
      }),
      oauthStart: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-start",
        id: nextId(ids)
      }),
      oauthDisconnect: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-disconnect",
        id: nextId(ids)
      }),
      request: (payload) => (isGuestRequestPath(payload.path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "request",
        id: nextId(ids),
        payload
      }) : rejectBadPath()).then((result) => {
        if (!isGuestRequestResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host request result was empty.");
        }
        return result;
      }),
      serviceRequest: (payload) => (isGuestRequestPath(payload.path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-request",
        id: nextId(ids),
        payload
      }) : rejectBadPath()).then((result) => {
        if (!isGuestRequestResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host service request result was empty.");
        }
        return result;
      }),
      serviceStatus: () => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-status",
        id: nextId(ids)
      }).then((result) => {
        if (!isServiceStatusResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return service status.");
        }
        return result;
      }),
      readFile: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-read",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileReadResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file content.");
        }
        return result;
      }),
      writeFile: (path, content) => {
        if (!isGuestFilePath(path)) {
          return rejectBadFilePath();
        }
        if (content.length > GUEST_FILE_CONTENT_MAX) {
          return Promise.reject(new HostRequestError("FILE_TOO_LARGE", `Content is over ${GUEST_FILE_CONTENT_MAX} characters.`));
        }
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "file-write",
          id: nextId(ids),
          payload: { path, content }
        }).then((result) => {
          if (!isFileWriteResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not confirm the write.");
          }
          return result;
        });
      },
      listDir: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-list",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileListResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return directory entries.");
        }
        return result;
      }),
      stat: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-stat",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileStatResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file status.");
        }
        return result;
      }),
      generate: (input) => {
        const prompt = input.prompt.trim();
        const system = input.system?.trim();
        if (prompt.length === 0 || prompt.length > GUEST_GENERATE_PROMPT_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Prompt must be 1 to ${GUEST_GENERATE_PROMPT_MAX} characters.`));
        }
        if (system !== void 0 && (system.length === 0 || system.length > GUEST_GENERATE_SYSTEM_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `System prompt must be 1 to ${GUEST_GENERATE_SYSTEM_MAX} characters.`));
        }
        const maxOutputTokens = input.maxOutputTokens === void 0 ? void 0 : Math.min(GUEST_GENERATE_OUTPUT_TOKENS_MAX, Math.max(1, Math.floor(input.maxOutputTokens)));
        if (maxOutputTokens !== void 0 && !Number.isFinite(maxOutputTokens)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "maxOutputTokens must be a number."));
        }
        const payload = { prompt };
        if (system !== void 0)
          payload.system = system;
        if (maxOutputTokens !== void 0)
          payload.maxOutputTokens = maxOutputTokens;
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "generate",
          id: nextId(ids),
          payload
        }, options.requestTimeoutMs ?? GUEST_GENERATE_TIMEOUT_MS).then((result) => {
          if (!isGenerateResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not return generated text.");
          }
          return result;
        });
      },
      onLateGenerateResult: (listener) => {
        lateGenerateListeners.add(listener);
        for (const result of unclaimedLateGenerate.splice(0))
          emit([listener], result);
        listenForLateGenerate();
        return () => {
          lateGenerateListeners.delete(listener);
        };
      },
      setBadge: (count) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "badge",
        id: nextId(ids),
        payload: { count: clampBadgeCount(count) }
      }),
      setHeight: (height) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "resize",
        id: nextId(ids),
        payload: { height: clampFrameHeight(height) }
      }),
      onFileOpen: (listener) => {
        fileOpenListeners.add(listener);
        if (!saveShortcutInstalled) {
          saveShortcutInstalled = true;
          target.addEventListener("keydown", onSaveShortcut, true);
        }
        if (lastFile)
          listener(lastFile);
        return () => {
          fileOpenListeners.delete(listener);
        };
      },
      onFileSnapshot: (handler) => {
        fileSnapshotHandler = handler;
        return () => {
          if (fileSnapshotHandler === handler)
            fileSnapshotHandler = null;
        };
      },
      onFileSaved: (listener) => {
        fileSavedListeners.add(listener);
        return () => {
          fileSavedListeners.delete(listener);
        };
      },
      reportFileChange: (change) => notify({ ...envelope, type: "file-change", payload: { dirty: change.dirty, edited: change.edited } }),
      requestFileSave,
      reportFileUnsupported: () => notify({ ...envelope, type: "file-unsupported" }),
      dispose: () => {
        for (const subscriptionId of workspaceListeners.keys()) {
          post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        }
        workspaceListeners.clear();
        for (const subscriptionId of shellsListeners.keys()) {
          post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        }
        shellsListeners.clear();
        disposed = true;
        resolveHandler = null;
        actionHandler = null;
        fileSnapshotHandler = null;
        fileOpenListeners.clear();
        fileSavedListeners.clear();
        if (saveShortcutInstalled)
          target.removeEventListener("keydown", onSaveShortcut, true);
        target.removeEventListener("message", onMessage);
        target.removeEventListener("keydown", onPopoverEscape, true);
        target.removeEventListener("pointerover", onPopoverPointerOver);
        target.removeEventListener("pointermove", onPopoverPointerOver);
        target.removeEventListener("pointerout", onPopoverPointerOut);
        target.removeEventListener("focus", onPopoverFocus);
        target.removeEventListener("blur", onPopoverBlur);
        for (const waiter of pending.values()) {
          clearTimeout(waiter.timer);
          waiter.reject(new HostRequestError("HOST_UNAVAILABLE", "Host client was disposed."));
        }
        pending.clear();
        readyListeners.clear();
        directoryListeners.clear();
        sessionListeners.clear();
        lifecycleListeners.clear();
        connectionListeners.clear();
        settingsListeners.clear();
        itemListeners.clear();
        statusControlListeners.clear();
        popoverClosedListeners.clear();
        lateGenerateListeners.clear();
        unclaimedLateGenerate.length = 0;
      }
    };
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/service-providers.js
  var BROWSER_CONTROL_ACTIONS = [
    "browser.open",
    "browser.snapshot",
    "browser.click",
    "browser.type",
    "browser.select",
    "browser.scroll",
    "browser.back",
    "browser.forward",
    "browser.inspect",
    "browser.capture",
    "browser.resize",
    "browser.close"
  ];
  var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
  var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
  var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/service-surface.js
  var SURFACE_CONTROLLERS = ["none", "agent", "user"];
  var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/ui/theme.js
  var TOKEN_VARS = [
    ["--oc-bg", "background"],
    ["--oc-elevated", "elevated"],
    ["--oc-fg", "foreground"],
    ["--oc-muted", "muted"],
    ["--oc-subtle", "subtle"],
    ["--oc-border", "border"],
    ["--oc-hover", "hover"],
    ["--oc-selection", "selection"],
    ["--oc-focus", "focus"],
    ["--oc-primary", "primary"],
    ["--oc-muted-surface", "mutedSurface"],
    ["--oc-elevated-fg", "elevatedForeground"],
    ["--oc-active", "active"],
    ["--oc-selection-fg", "selectionForeground"],
    ["--oc-primary-fg", "primaryForeground"],
    ["--oc-primary-text", "primaryText"],
    ["--oc-success-text", "successText"],
    ["--oc-warning-text", "warningText"],
    ["--oc-error-text", "errorText"],
    ["--oc-info-text", "infoText"],
    ["--oc-success", "success"],
    ["--oc-warning", "warning"],
    ["--oc-error", "error"],
    ["--oc-info", "info"],
    ["--oc-font", "font"],
    ["--oc-mono", "mono"],
    ["--oc-radius", "radius"],
    ["--surface-background", "background"],
    ["--surface-elevated", "elevated"],
    ["--surface-foreground", "foreground"],
    ["--surface-muted-foreground", "muted"],
    ["--surface-subtle", "subtle"],
    ["--interactive-border", "border"],
    ["--interactive-hover", "hover"],
    ["--interactive-selection", "selection"],
    ["--interactive-focus-ring", "focus"],
    ["--primary", "primary"],
    ["--surface-muted", "mutedSurface"],
    ["--surface-elevated-foreground", "elevatedForeground"],
    ["--interactive-active", "active"],
    ["--interactive-selection-foreground", "selectionForeground"],
    ["--primary-foreground", "primaryForeground"],
    ["--primary-text", "primaryText"],
    ["--success-text", "successText"],
    ["--warning-text", "warningText"],
    ["--error-text", "errorText"],
    ["--info-text", "infoText"],
    ["--status-success", "success"],
    ["--status-warning", "warning"],
    ["--status-error", "error"],
    ["--status-info", "info"],
    ["--font-sans", "font"],
    ["--font-mono", "mono"],
    ["--radius", "radius"]
  ];
  var SYNTAX_TOKEN_VARS = [
    ["--oc-syntax-keyword", "--syntax-keyword", "syntaxKeyword"],
    ["--oc-syntax-string", "--syntax-string", "syntaxString"],
    ["--oc-syntax-number", "--syntax-number", "syntaxNumber"],
    ["--oc-syntax-function", "--syntax-function", "syntaxFunction"],
    ["--oc-syntax-type", "--syntax-type", "syntaxType"],
    ["--oc-syntax-comment", "--syntax-comment", "syntaxComment"],
    ["--oc-syntax-variable", "--syntax-variable", "syntaxVariable"],
    ["--oc-syntax-operator", "--syntax-operator", "syntaxOperator"]
  ];
  var applyHostTheme = (theme, root) => {
    root.style.colorScheme = theme.mode;
    for (const [name, key] of TOKEN_VARS) {
      root.style.setProperty(name, theme.tokens[key]);
    }
    for (const [alias, hostName, key] of SYNTAX_TOKEN_VARS) {
      const value = theme.tokens[key] ?? "";
      root.style.setProperty(alias, value);
      root.style.setProperty(hostName, value);
    }
    root.style.setProperty("font-family", theme.tokens.font);
    root.style.setProperty("font-size", "0.875rem");
    root.style.setProperty("line-height", "1.45");
    root.style.setProperty("color", theme.tokens.foreground);
  };
  var applyHostReady = (ctx, root) => {
    applyHostTheme(ctx.theme, root);
    if (root.dataset) {
      root.dataset.ocSurface = ctx.surface;
      root.dataset.ocTheme = ctx.theme.mode;
    }
  };

  // ../commandcode-usage/node_modules/@openchamber/sdk/dist/ui/style.js
  var OC_ALIAS = {
    "surface-background": "bg",
    "surface-elevated": "elevated",
    "surface-elevated-foreground": "elevated-fg",
    "surface-foreground": "fg",
    "surface-muted-foreground": "muted",
    "surface-muted": "muted-surface",
    "surface-subtle": "subtle",
    "interactive-border": "border",
    "interactive-hover": "hover",
    "interactive-active": "active",
    "interactive-selection": "selection",
    "interactive-selection-foreground": "selection-fg",
    "interactive-focus-ring": "focus",
    "primary": "primary",
    "primary-foreground": "primary-fg",
    "primary-text": "primary-text",
    "success-text": "success-text",
    "warning-text": "warning-text",
    "error-text": "error-text",
    "info-text": "info-text",
    "status-success": "success",
    "status-warning": "warning",
    "status-error": "error",
    "status-info": "info",
    "font-sans": "font",
    "font-mono": "mono",
    "radius": "radius"
  };
  var v = (name, fallback) => `var(--${name}, var(--oc-${OC_ALIAS[name]}, ${fallback}))`;
  var bg = v("surface-background", "transparent");
  var elevated = v("surface-elevated", "transparent");
  var elevatedFg = v("surface-elevated-foreground", "inherit");
  var fg = v("surface-foreground", "inherit");
  var muted = v("surface-muted-foreground", "gray");
  var secondary = v("surface-muted", "transparent");
  var border = v("interactive-border", "currentColor");
  var hover = v("interactive-hover", "transparent");
  var active = v("interactive-active", "transparent");
  var selection = v("interactive-selection", "transparent");
  var selectionFg = v("interactive-selection-foreground", "inherit");
  var primary = v("primary", "currentColor");
  var primaryText = v("primary-text", "inherit");
  var errorText = v("error-text", "inherit");
  var font = v("font-sans", "inherit");
  var mono = v("font-mono", "monospace");
  var radius = v("radius", "9px");
  var controlRadius = `calc(${radius} - 2px)`;
  var smallRadius = `calc(${radius} - 4px)`;
  var mix = (color, pct, base = "transparent") => `color-mix(in srgb, ${color} ${pct}%, ${base})`;
  var focusFill = `background-image: linear-gradient(${hover}, ${hover});`;
  var field = (edge) => `box-shadow: inset 0 0 0 1px ${edge}, var(--oc-sdk-field-lift);`;
  var raised = "border-color: var(--oc-sdk-edge); box-shadow: var(--oc-sdk-raised-lift);";
  var litButton = "box-shadow: var(--oc-sdk-lit);";
  var darkLift = `inset 0 1px 0 0 ${mix(fg, 1.5)}, 0 1px 1px 0 rgb(0 0 0 / 0.28), 0 2px 3px -2px rgb(0 0 0 / 0.2)`;
  var THEME_VARS = `
:root {
  --oc-sdk-edge: ${mix(fg, 10)};
  --oc-sdk-field-bg: ${elevated};
  --oc-sdk-raised-bg: ${bg};
  --oc-sdk-field-lift: inset 0 1px 2px 0 rgb(0 0 0 / 0.04);
  --oc-sdk-raised-lift: 0 1px 2px 0 rgb(0 0 0 / 0.06);
  --oc-sdk-lit: inset 0 1px 0 0 rgb(255 255 255 / 0.45), 0 1px 2px 0 rgb(0 0 0 / 0.08);
  --oc-sdk-float-edge: rgb(0 0 0 / 0.1);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.8), inset 0 0 0 1px rgb(0 0 0 / 0.04), 0 1px 2px -0.5px rgb(0 0 0 / 0.08), 0 4px 8px -2px rgb(0 0 0 / 0.08), 0 12px 20px -4px rgb(0 0 0 / 0.08);
}
:root[data-oc-theme="dark"] {
  --oc-sdk-edge: ${mix(fg, 6)};
  --oc-sdk-field-bg: ${mix(bg, 50, elevated)};
  --oc-sdk-raised-bg: ${elevated};
  --oc-sdk-field-lift: ${darkLift};
  --oc-sdk-raised-lift: ${darkLift};
  --oc-sdk-lit: inset 0 1px 0 0 ${mix(fg, 1.5)}, 0 1px 1px 0 rgb(0 0 0 / 0.28), 0 2px 3px -2px rgb(0 0 0 / 0.2);
  --oc-sdk-float-edge: rgb(0 0 0 / 0.36);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.06), inset 0 0 0 1px rgb(255 255 255 / 0.08), 0 1px 1px -0.5px rgb(0 0 0 / 0.22), 0 3px 3px -1.5px rgb(0 0 0 / 0.2), 0 6px 6px -3px rgb(0 0 0 / 0.16);
}`;
  var tone = (name) => {
    const color = v(`status-${name}`, "currentColor");
    return `
.oc-sdk[data-tone="${name}"], .oc-sdk [data-tone="${name}"] { --oc-sdk-tone: ${color}; --oc-sdk-tone-text: ${v(`${name}-text`, "inherit")}; }`;
  };
  var UI_SIZE_CSS = `
.oc-sdk { box-sizing: border-box; font-size: 0.875rem; line-height: 1.45; }
.oc-sdk *, .oc-sdk *::before, .oc-sdk *::after { box-sizing: border-box; }
/* :where() keeps the reset at zero specificity so every primitive class below overrides it. */
:where(.oc-sdk) :where(button, input, textarea), :where(button.oc-sdk, input.oc-sdk, textarea.oc-sdk) { font: inherit; color: inherit; margin: 0; }
:where(.oc-sdk) :where(button), :where(button.oc-sdk) { cursor: pointer; background: none; border: 0; padding: 0; }
.oc-sdk button:disabled, button.oc-sdk:disabled, .oc-sdk[aria-disabled="true"], .oc-sdk [aria-disabled="true"] { opacity: .5; pointer-events: none; }

.oc-sdk-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 32px; padding: 0 12px; border: 1px solid transparent; font-size: 0.875rem; font-weight: 500; line-height: 1; white-space: nowrap; }
.oc-sdk-btn[data-size="sm"] { gap: 6px; height: 28px; padding: 0 10px; font-size: 0.8125rem; }
.oc-sdk-btn[data-size="xs"] { gap: 4px; height: 24px; padding: 0 8px; font-size: 0.75rem; }
.oc-sdk-btn[data-loading="true"] { opacity: .5; pointer-events: none; }
.oc-sdk-btn > .oc-sdk-spinner-ring { width: 14px; height: 14px; }

.oc-sdk-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oc-sdk-field-label { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-field-note { font-size: 0.75rem; }
.oc-sdk-input { display: block; width: 100%; min-width: 0; height: 32px; padding: 0 10px; border: 0; font-size: 0.875rem; line-height: 1.45; appearance: none; }
textarea.oc-sdk-input { height: auto; padding: 8px 10px; resize: vertical; }

.oc-sdk-search { position: relative; min-width: 0; }
.oc-sdk-search .oc-sdk-input { padding-left: 34px; padding-right: 34px; }
.oc-sdk-search-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); pointer-events: none; }
.oc-sdk-search-clear { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); display: none; align-items: center; justify-content: center; width: 24px; height: 24px; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-clear { display: inline-flex; }

.oc-sdk-select { position: relative; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oc-sdk-trigger { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; width: auto; max-width: 100%; min-width: 0; height: 28px; padding: 0 10px; border: 1px solid transparent; font-size: 0.8125rem; text-align: left; }
.oc-sdk-trigger-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-trigger-chevron { flex: 0 0 auto; }
.oc-sdk-popup { position: fixed; z-index: 50; display: flex; flex-direction: column; gap: 2px; min-width: 160px; max-width: calc(100vw - 16px); max-height: min(320px, calc(100vh - 16px)); overflow: auto; padding: 4px; border: 1px solid transparent; }
.oc-sdk-popup-search { flex: 0 0 auto; padding: 2px 2px 4px; }
.oc-sdk-popup-search .oc-sdk-input { height: 28px; font-size: 0.8125rem; }
.oc-sdk-option { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; font-size: 0.8125rem; text-align: left; }
.oc-sdk-option-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-option-hint { flex: 0 0 auto; font-size: 0.75rem; }
.oc-sdk-option-check { flex: 0 0 auto; display: inline-flex; width: 14px; visibility: hidden; }
.oc-sdk-option[aria-selected="true"] > .oc-sdk-option-check { visibility: visible; }
.oc-sdk-popup-empty { padding: 8px; font-size: 0.8125rem; }

.oc-sdk-check { display: inline-flex; align-items: flex-start; gap: 8px; width: 100%; text-align: left; }
.oc-sdk-check-box { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; margin-top: 3px; border: 1px solid transparent; }
.oc-sdk-check-box > svg { display: none; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box > svg { display: block; }
.oc-sdk-check-thumb { flex: 0 0 auto; position: relative; width: 36px; height: 20px; }
.oc-sdk-check-thumb::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; }
.oc-sdk-check-text { display: flex; flex-direction: column; min-width: 0; }
.oc-sdk-check-label { font-size: 0.875rem; }
.oc-sdk-check-desc { font-size: 0.75rem; }

.oc-sdk-tabs { display: inline-flex; gap: 2px; padding: 2px; max-width: 100%; overflow: auto; }
.oc-sdk-tab { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid transparent; font-size: 0.8125rem; font-weight: 500; white-space: nowrap; }
.oc-sdk-tab-count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }

.oc-sdk-badge { display: inline-flex; align-items: center; padding: 1px 6px; font-size: 11px; font-weight: 500; line-height: 16px; white-space: nowrap; }

.oc-sdk-list { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.oc-sdk-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; text-align: left; }
.oc-sdk-row-lead { flex: 0 0 auto; width: 64px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.oc-sdk-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-row-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-meta { flex: 0 0 auto; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-list-empty { padding: 16px 8px; text-align: center; font-size: 0.8125rem; }

.oc-sdk-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 40px 16px; text-align: center; }
.oc-sdk-empty-title { margin: 0; font-size: 0.8125rem; font-weight: 600; }
.oc-sdk-empty-body { margin: 0; max-width: 32rem; font-size: 0.8125rem; }
.oc-sdk-empty-action { margin-top: 12px; }

@keyframes oc-sdk-spin { to { transform: rotate(360deg); } }
.oc-sdk-spinner { display: inline-flex; align-items: center; gap: 8px; font-size: 0.8125rem; }
.oc-sdk-spinner-ring { width: 16px; height: 16px; border: 2px solid transparent; animation: oc-sdk-spin .8s linear infinite; }
.oc-sdk-spinner[data-size="sm"] .oc-sdk-spinner-ring { width: 12px; height: 12px; }

.oc-sdk-banner { display: flex; align-items: flex-start; gap: 12px; padding: 8px 12px; border: 1px solid transparent; }
.oc-sdk-banner-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.oc-sdk-banner-title { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-banner-body { font-size: 0.8125rem; }
.oc-sdk-banner-action { flex: 0 0 auto; }

.oc-sdk-separator { display: flex; align-items: center; gap: 8px; width: 100%; margin: 8px 0; font-size: 0.75rem; }
.oc-sdk-separator::before, .oc-sdk-separator::after { content: ""; flex: 1 1 auto; height: 1px; }
.oc-sdk-separator[data-labeled="false"]::after { display: none; }
.oc-sdk-popup > .oc-sdk-separator { margin: 4px 0; }

.oc-sdk-progress { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oc-sdk-progress-label { display: flex; justify-content: space-between; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-progress-track { height: 6px; overflow: hidden; }
.oc-sdk-progress-fill { height: 100%; transform-origin: left; transition: transform 200ms ease-out; }

.oc-sdk-menu { position: relative; display: inline-flex; }

.oc-sdk-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.oc-sdk-text img { display: block; max-width: 100%; margin: 8px 0; }
`;
  var GUEST_UI_LOOK_CSS = `${THEME_VARS}
.oc-sdk { color: ${fg}; font-family: ${font}; }
.oc-sdk :focus-visible, .oc-sdk:focus-visible { outline: none; }
.oc-sdk :where(button, a[href], [role="button"], [role="tab"], [role="option"]):focus-visible, button.oc-sdk:focus-visible { ${focusFill} }
.oc-sdk-mono { font-family: ${mono}; }
.oc-sdk-muted { color: ${muted}; }
${tone("success")}${tone("warning")}${tone("error")}${tone("info")}
.oc-sdk[data-tone="primary"], .oc-sdk [data-tone="primary"] { --oc-sdk-tone: ${primary}; --oc-sdk-tone-text: ${primaryText}; }

.oc-sdk-btn { border-radius: ${controlRadius}; transition: background 150ms ease-out, color 150ms ease-out; }
.oc-sdk-btn[data-size="xs"] { border-radius: ${smallRadius}; }
.oc-sdk-btn[data-variant="default"] { color: ${primaryText}; background: ${mix(primary, 10, bg)}; border-color: ${mix(primary, 12)}; ${litButton} }
.oc-sdk-btn[data-variant="default"]:hover { background: ${mix(primary, 16, bg)}; }
.oc-sdk-btn[data-variant="default"]:active { background: ${mix(primary, 22, bg)}; box-shadow: none; }
.oc-sdk-btn[data-variant="secondary"] { background: ${secondary}; color: var(--oc-fg); }
.oc-sdk-btn[data-variant="secondary"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="secondary"]:active { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-btn[data-variant="outline"] { background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} }
.oc-sdk-btn[data-variant="outline"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="outline"]:active { background-image: linear-gradient(${active}, ${active}); box-shadow: none; }
.oc-sdk-btn[data-variant="ghost"] { background: transparent; }
.oc-sdk-btn[data-variant="ghost"]:hover { background: ${hover}; }
.oc-sdk-btn[data-variant="ghost"]:active { background: ${active}; }
.oc-sdk-btn[data-variant="destructive"] { --oc-sdk-tone: ${v("status-error", "red")}; color: ${errorText}; background: ${mix("var(--oc-sdk-tone)", 7, bg)}; border-color: ${mix("var(--oc-sdk-tone)", 12)}; ${litButton} }
.oc-sdk-btn[data-variant="destructive"]:hover { background: ${mix("var(--oc-sdk-tone)", 9, bg)}; }
.oc-sdk-btn[data-variant="destructive"]:active { background: ${mix("var(--oc-sdk-tone)", 11, bg)}; box-shadow: none; }

.oc-sdk-field-note { color: ${muted}; }
.oc-sdk-field[data-invalid="true"] .oc-sdk-field-note { color: ${errorText}; }
.oc-sdk-input { border-radius: ${controlRadius}; background: var(--oc-sdk-field-bg); color: ${elevatedFg}; ${field("var(--oc-sdk-edge)")} transition: background 150ms ease-out; }
.oc-sdk-input::placeholder { color: ${muted}; }
.oc-sdk-input:hover:not(:focus) { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-input:focus, .oc-sdk-input:focus-visible { ${field(mix(fg, 26))} }
.oc-sdk-field[data-invalid="true"] .oc-sdk-input, .oc-sdk-field[data-invalid="true"] .oc-sdk-input:focus { ${field(v("status-error", "red"))} }
.oc-sdk-input[data-mono="true"] { font-family: ${mono}; }

.oc-sdk-search-icon { color: ${muted}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-icon { color: ${primary}; }
.oc-sdk-search-clear { border-radius: ${smallRadius}; color: ${muted}; }
.oc-sdk-search-clear:hover { background: ${hover}; color: ${fg}; }

.oc-sdk-trigger { border-radius: ${controlRadius}; background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} transition: background 150ms ease-out; }
.oc-sdk-trigger:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-trigger[aria-expanded="true"] { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-trigger-value[data-empty="true"] { color: ${muted}; }
.oc-sdk-trigger-chevron { color: ${muted}; }
/* The app's dropdown light: lit top, hairline rings and a layered shadow. Its outer ring is the border, over the page like the app's. */
.oc-sdk-popup { --surface-foreground: ${elevatedFg}; border-color: var(--oc-sdk-float-edge); border-radius: 12px; background: ${elevated}; background-clip: padding-box; color: ${elevatedFg}; box-shadow: var(--oc-sdk-float); }
.oc-sdk-option { border-radius: 8px; }
.oc-sdk-option[data-active="true"] { background: ${hover}; }
/* A selected option shows a check mark in the text colour, like the app's own pickers. Options without the mark come
   from bundles built before it existed and keep the selection fill as their only sign of the choice. */
.oc-sdk-option[aria-selected="true"]:not([data-mark]) { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-option-check { color: ${fg}; }
.oc-sdk-option[data-destructive="true"] { color: ${errorText}; }
.oc-sdk-option[data-destructive="true"][data-active="true"] { background: ${mix(v("status-error", "red"), 10)}; }
.oc-sdk-option-hint { color: ${muted}; }
.oc-sdk-popup-empty { color: ${muted}; }

/* Checked stays neutral: the mark carries the state, and the primary colour stays with primary actions. */
.oc-sdk-check-box { border-color: ${border}; border-radius: 4px; color: ${fg}; transition: border-color 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box { border-color: ${mix(fg, 60, border)}; }
.oc-sdk-check-thumb { border-radius: 9999px; background: ${border}; transition: background 150ms ease-out; }
.oc-sdk-check-thumb::after { border-radius: 9999px; background: ${bg}; transition: transform 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb { background: ${primary}; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb::after { transform: translateX(16px); }
.oc-sdk-check:focus-visible { box-shadow: none; }
.oc-sdk-check:focus-visible .oc-sdk-check-box, .oc-sdk-check:focus-visible .oc-sdk-check-thumb { ${focusFill} }
.oc-sdk-check-desc { color: ${muted}; }

.oc-sdk-tabs { border-radius: 10px; }
.oc-sdk-tabs[data-track="true"] { background: ${mix(fg, 4)}; box-shadow: inset 0 1px 2px 0 rgb(0 0 0 / 0.16); }
.oc-sdk-tab { border-radius: 8px; color: ${muted}; transition: color 150ms ease-out, background 150ms ease-out; }
.oc-sdk-tab:hover { color: ${fg}; }
.oc-sdk-tab[aria-selected="true"] { color: ${selectionFg}; background: ${selection}; border-color: ${border}; }
.oc-sdk-tabs[data-track="true"] .oc-sdk-tab[aria-selected="true"] { color: ${elevatedFg}; background: var(--oc-sdk-raised-bg); ${raised} }
.oc-sdk-tab-count { color: ${muted}; }

.oc-sdk-badge { border-radius: 9999px; background: ${hover}; color: ${muted}; }
.oc-sdk-badge[data-tone] { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); background: ${mix("var(--oc-sdk-tone)", 15)}; }

.oc-sdk-row { border-radius: 6px; transition: background 120ms ease-out; }
.oc-sdk-row:hover, .oc-sdk-row[data-active="true"] { background: ${hover}; }
.oc-sdk-row[aria-selected="true"] { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-row-lead { font-family: ${mono}; color: ${muted}; }
.oc-sdk-row-sub { color: ${muted}; }
.oc-sdk-row-meta { color: ${muted}; }
.oc-sdk-row[aria-selected="true"] .oc-sdk-row-lead, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-sub, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-meta { color: inherit; opacity: .75; }
.oc-sdk-list-empty { color: ${muted}; }

.oc-sdk-empty-body { color: ${muted}; }

.oc-sdk-spinner { color: ${muted}; }
.oc-sdk-spinner-ring { border-color: ${border}; border-top-color: ${primary}; border-radius: 9999px; }

/* Set apart by its tint alone, like the app's banners. */
.oc-sdk-banner { border-color: transparent; border-radius: 8px; background: ${mix("var(--oc-sdk-tone)", 10)}; }
.oc-sdk-banner-title { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); }
.oc-sdk-banner-body { color: ${muted}; }

.oc-sdk-separator { color: ${muted}; }
.oc-sdk-separator::before, .oc-sdk-separator::after { background: ${mix(border, 40)}; }

.oc-sdk-progress-label { color: ${muted}; }
.oc-sdk-progress-track { border-radius: 9999px; background: ${border}; }
.oc-sdk-progress-fill { border-radius: 9999px; background: var(--oc-sdk-tone, ${primary}); }

.oc-sdk-text a { color: ${primaryText}; text-decoration: underline; text-underline-offset: 2px; }
.oc-sdk-text img { border-radius: 8px; border: 1px solid ${mix(border, 60)}; }
`;
  var UI_CSS = `
${GUEST_SCROLLBAR_CSS}
${UI_SIZE_CSS}
${GUEST_UI_LOOK_CSS}`;

  // panel/logic.mjs
  function ensureLivePlaceholders(live, tasks) {
    for (const task of tasks || []) {
      for (const member of task && task.members || []) {
        if (!member || !member.sessionId || live.has(member.sessionId)) continue;
        live.set(member.sessionId, {
          activity: "unknown",
          title: member.alias || member.title || "",
          directory: member.directory || "",
          parentId: null
        });
      }
    }
    return live;
  }
  function collectMemberIds(tasks) {
    const ids = /* @__PURE__ */ new Set();
    for (const task of tasks || []) {
      for (const member of task && task.members || []) {
        if (member && member.sessionId) ids.add(member.sessionId);
      }
    }
    return ids;
  }
  function relevantSessions(sessions, memberIds) {
    const list = Array.isArray(sessions) ? sessions : [];
    const members = memberIds instanceof Set ? memberIds : new Set(memberIds || []);
    if (!members.size) return [];
    const byId = /* @__PURE__ */ new Map();
    for (const session of list) if (session && session.id) byId.set(session.id, session);
    const keep = /* @__PURE__ */ new Set();
    for (const session of list) {
      if (!session || !session.id) continue;
      if (members.has(session.id)) {
        keep.add(session.id);
        continue;
      }
      let cursor = session.parentId;
      let guard = 0;
      while (cursor && guard < 20) {
        if (members.has(cursor)) {
          keep.add(session.id);
          break;
        }
        const parent = byId.get(cursor);
        cursor = parent ? parent.parentId : null;
        guard += 1;
      }
    }
    return list.filter((session) => session && session.id && (keep.has(session.id) || session.parentId && keep.has(session.parentId)));
  }
  function mergeSessionSnapshots(target, sessions, projectDirectory) {
    for (const session of sessions || []) {
      if (!session || !session.id) continue;
      target.set(session.id, {
        activity: session.activity || "unknown",
        title: session.title || "",
        directory: session.directory || projectDirectory || "",
        parentId: session.parentId || null
      });
    }
    return target;
  }
  function buildLiveMap(projectSnapshots, memberIds, tasks) {
    const combined = [];
    for (const snap of projectSnapshots || []) {
      const projectDirectory = snap && snap.directory || "";
      const sessions = snap && Array.isArray(snap.sessions) ? snap.sessions : [];
      for (const session of sessions) {
        if (!session || !session.id) continue;
        combined.push({ ...session, directory: session.directory || projectDirectory });
      }
    }
    const next = /* @__PURE__ */ new Map();
    mergeSessionSnapshots(next, relevantSessions(combined, memberIds), "");
    ensureLivePlaceholders(next, tasks);
    return next;
  }
  function normalizeDir(dir) {
    return String(dir || "").trim().replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  }
  function lastSegment(path) {
    return String(path || "").split(/[\\/]/).filter(Boolean).pop() || "";
  }
  function projectTitle(label) {
    const raw = String(label || "").trim();
    const stripped = raw.replace(/\s*\u00b7\s*task-[A-Za-z0-9-]+\s*$/, "").trim();
    return stripped || raw;
  }
  function pickMemberDir(liveDir, stored) {
    const live = String(liveDir || "").trim();
    const storedDir = String(stored || "").trim();
    const isAbs = (dir) => /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("/");
    if (isAbs(live)) return live;
    if (isAbs(storedDir)) return storedDir;
    return live || storedDir;
  }
  function resolveProject(directory, projects) {
    const raw = String(directory || "").trim().replace(/\//g, "\\").replace(/\\+$/, "");
    if (!raw) return { key: "", label: "" };
    const wt = /^(.*)--worktrees\\[^\\]+$/i.exec(raw);
    const baseRaw = wt ? wt[1] : raw;
    const base = baseRaw.toLowerCase();
    let best = null;
    for (const project of projects || []) {
      const path = normalizeDir(project && project.path);
      if (!path) continue;
      if (base !== path && !base.startsWith(path + "\\")) continue;
      if (!best || path.length > best.path.length) best = { path, label: project && project.label };
    }
    if (best) return { key: best.path, label: projectTitle(best.label) || lastSegment(baseRaw) };
    return { key: base, label: lastSegment(baseRaw) };
  }
  function groupKeyFor(directory, projectKey) {
    const raw = String(directory || "").trim();
    const norm = normalizeDir(raw);
    if (/^[a-z]:\\/.test(norm) || norm.startsWith("\\")) return { key: norm, label: lastSegment(raw) };
    return { key: String(projectKey || "") + "\0" + lastSegment(raw), label: lastSegment(raw) };
  }
  var GRAPH_HISTORY_MS = 24 * 60 * 60 * 1e3;
  function graphStatus(node, live, pending = false) {
    if (pending) return "wait";
    const outcome = String(node && node.outcome || "").trim().toLowerCase();
    const outcomeStatus = outcome ? /^(succeeded|success|completed|complete|done|ok)$/.test(outcome) ? "done" : "failed" : "";
    const activity = live && live.activity;
    if (activity === "running" || activity === "retrying") return "run";
    if (activity === "waiting-question" || activity === "waiting-permission") return "wait";
    if (activity === "idle") return outcomeStatus || "idle";
    if (outcomeStatus) return outcomeStatus;
    return "idle";
  }
  function graphStatusFromState(node, state, role) {
    const outcome = String(node && node.outcome || "").trim().toLowerCase();
    const outcomeFailed = Boolean(outcome) && !/^(succeeded|success|completed|complete|done|ok)$/.test(outcome);
    const outcomeDone = Boolean(outcome) && !outcomeFailed;
    if (state === "waiting") return "wait";
    if (state === "running" || state === "running-child") return "run";
    if (role === "subagent") {
      if (state === "done") return outcomeFailed ? "failed" : "done";
      if (state === "idle") return outcomeFailed ? "failed" : outcomeDone ? "done" : "idle";
      if (state === "unknown") return outcomeFailed ? "failed" : outcomeDone ? "done" : "unknown";
      return "idle";
    }
    if (state === "done") return outcomeFailed ? "failed" : "done";
    if (state === "idle") return "idle";
    if (state === "unknown") return "unknown";
    return "idle";
  }
  function isGraphHistory(node, status, now = Date.now(), historyMs = GRAPH_HISTORY_MS) {
    if (status === "run" || status === "wait") return false;
    if (!node || !node.outcome) return false;
    const updated = Number(node.time && node.time.updated) || 0;
    if (!updated) return false;
    return now - updated > historyMs;
  }
  function filterGraphTree(nodes, opts = {}) {
    const { statusOf, now = Date.now(), onlyRunning = false, showHistory = false, historyMs = GRAPH_HISTORY_MS } = opts;
    const walk = (list) => {
      const out = [];
      for (const node of list || []) {
        if (!node) continue;
        const status = typeof statusOf === "function" ? statusOf(node) : graphStatus(node, null, false);
        const children = walk(node.children || []);
        const selfMatches = !onlyRunning || status === "run" || status === "wait";
        const history = isGraphHistory(node, status, now, historyMs);
        const selfVisible = selfMatches && (showHistory || !history);
        if (selfVisible) {
          out.push({ node, status, history, children });
        } else if (children.length) {
          out.push({ node, status, history, children, ancestorOnly: true });
        }
      }
      return out;
    };
    return walk(nodes);
  }
  function flattenGraphTree(tree, depth = 0, out = []) {
    for (const item of tree || []) {
      out.push({ ...item, depth });
      if (item.children && item.children.length) flattenGraphTree(item.children, depth + 1, out);
    }
    return out;
  }
  function graphStatusCounts(items) {
    let running = 0;
    let waiting = 0;
    for (const item of items || []) {
      if (!item) continue;
      if (item.status === "run") running++;
      else if (item.status === "wait") waiting++;
    }
    return { running, waiting };
  }
  function firstNonEmptyId(list) {
    if (!(Array.isArray(list) || list instanceof Set)) return "";
    for (const id of list) {
      if (typeof id === "string" && id) return id;
    }
    return "";
  }
  function operatorEntryMode(operators, health) {
    const first = firstNonEmptyId(operators);
    if (health && health.checked === true) {
      const live = firstNonEmptyId(health.live);
      return live ? { mode: "jump", sessionId: live } : { mode: "create" };
    }
    return first ? { mode: "jump", sessionId: first } : { mode: "create" };
  }
  function agentBadge(agent) {
    const raw = String(agent || "").trim();
    if (!raw) return "agent";
    const lower = raw.toLowerCase();
    if (lower.includes("scout")) return "scout";
    if (lower.includes("designer")) return "designer";
    if (lower.includes("reviewer")) return "reviewer";
    if (lower.includes("implementer")) return "implementer";
    if (lower.includes("tester") || lower.includes("qa") || raw.includes("\u6D4B\u8BD5")) return "tester";
    if (lower.includes("explore")) return "explore";
    if (lower.includes("operator")) return "operator";
    if (lower.includes("builder")) return "builder";
    if (lower.includes("planner") || raw.includes("\u65B9\u6848")) return "planner";
    return raw;
  }

  // panel/src.js
  var host = connectHost();
  var el2 = (id) => document.getElementById(id);
  var DEBOUNCE_MS = 100;
  var FALLBACK_MS = 3e4;
  var DICT = {
    en: {
      tasks: "Tasks",
      refresh: "Refresh",
      search: "Search tasks",
      sort: "Sort",
      manual: "Manual",
      name: "Name",
      members: "Sessions",
      none: "No tasks yet",
      noMatch: "No matching tasks",
      pick: "Pick a task on the left",
      you: "You",
      running: "running",
      runningChild: "subagent",
      waiting: "waiting for answer",
      idle: "idle",
      statusWaiting: "waiting",
      statusRunning: "running",
      failed: "failed",
      unknown: "\u2014",
      waitJumpHint: (list) => "Waiting for an answer \u2014 click to open the session:\n" + list,
      lastTurn: "last",
      done: "done",
      noFolder: "no folder",
      activeBadge: "Active",
      activeBadgeHint: (list) => "Active sessions \u2014 click to open:\n" + list,
      activePanelTitle: "Active sessions",
      close: "Close",
      copyDone: "Copied",
      copyShort: "Double-click to copy the full session id",
      hintJump: "Open the lead session this task points to",
      coord: "lead",
      coordGroup: "lead here",
      phase_active: "Active",
      phase_done: "Done",
      phase_dropped: "Dropped",
      phaseEmpty: "Nothing on this tab",
      statusBlocked: "Blocked",
      goal: "Goal",
      acceptance: "Acceptance",
      constraints: "Constraints",
      links: "Links",
      errors: "Errors",
      noPeers: "No session yet",
      newSession: "New session",
      newSessionTitle: "Session title",
      newSessionLabel: "Display name (optional)",
      newSessionAgent: "Agent",
      creating: "Creating",
      cancel: "Cancel",
      noDirectory: "This group has no absolute path to create in",
      sessionCreated: "Session created",
      orphanSession: "Session created but not saved to the record \u2014 copy the id and repair with record-set",
      copyId: "Copy id",
      open: "Open this session",
      gone: "Session not found",
      loading: "Loading",
      thisSession: "this session",
      manageLinks: "Edit links",
      addLink: "Add link",
      linkLabel: "Label",
      linkHref: "URL",
      linkLabelHint: "e.g. MR 123 (purpose \xB7 status)",
      linkHrefHint: "https://... or /path",
      removeLink: "Remove",
      save: "Save",
      saving: "Saving",
      linksSaved: "Links saved",
      linkEmpty: "No links yet",
      linkInvalid: "Each link needs a label (1..80 chars) and an http(s):// or single-/ URL (max 1000)",
      statusSaved: "Status updated",
      operatorEntry: "Board operator",
      operatorEntryTitle: "Open the board operator session",
      operatorCreate: "New board operator",
      operatorCreateTitle: "Create and register a board operator session",
      operatorCreating: "Creating board operator",
      operatorCreated: "Board operator session created",
      operatorOrphan: "Session created but not registered \u2014 run taskhub operator-add --session",
      operatorProbeHint: "Host session probe unavailable \u2014 refresh later to retry",
      dragWorker: "Drag to reorder within the group",
      workerMenu: "Edit member",
      workerModalTitle: "Edit member",
      workerRename: "Display name",
      workerEdit: "Project / folder",
      workerProjectLabel: "Project",
      workerDirLabel: "Folder",
      workerSetLead: "Set as lead",
      workerLeadSaved: "Member set as lead",
      workerRemove: "Remove from task",
      workerRemoveConfirm: "Confirm remove",
      workerRemoved: "Removed from task (session kept)",
      workerSaved: "Member updated",
      workerLabelInvalid: "Display name must be 1..120 chars",
      workerProjectInvalid: "Project must be at most 80 chars",
      workerDirInvalid: "Folder must be at most 500 chars",
      workerDirAbsolute: "Folder must be an absolute path",
      tabDetail: "Details",
      tabGraph: "Exec graph",
      graphOnlyRunning: "Running only",
      graphShowHistory: "Show history sessions",
      graphCount: (running, waiting) => `${running} running \xB7 ${waiting} waiting`,
      graphLeadSession: "Lead session",
      graphLeadBadge: "Lead",
      graphOrchestrator: "orchestrator",
      graphRunning: "Running",
      graphWaiting: "Waiting",
      graphIdle: "Idle",
      graphDone: "Done",
      graphFailed: "Failed",
      graphUnknown: "Unknown",
      graphEmpty: "No assigned sessions/subagents",
      graphLoading: "Loading",
      graphLoadFailed: "Failed to load graph",
      graphRetry: "Retry",
      graphOpenHint: "double-click to open session",
      graphDegraded: "Host session list unavailable \u2014 showing record skeleton only"
    },
    zh: {
      tasks: "\u4EFB\u52A1",
      refresh: "\u5237\u65B0",
      search: "\u641C\u7D22\u4EFB\u52A1",
      sort: "\u6392\u5E8F",
      manual: "\u624B\u52A8",
      name: "\u540D\u79F0",
      members: "\u4F1A\u8BDD\u6570",
      none: "\u8FD8\u6CA1\u6709\u4EFB\u52A1",
      noMatch: "\u6CA1\u6709\u5339\u914D\u7684\u4EFB\u52A1",
      pick: "\u5DE6\u8FB9\u9009\u4E00\u4EF6\u4EFB\u52A1",
      you: "\u4F60\u5728\u91CC\u9762",
      running: "\u8FD0\u884C\u4E2D",
      runningChild: "\u5B50\u4EE3\u7406",
      waiting: "\u5F85\u56DE\u7B54",
      idle: "\u7A7A\u95F2",
      statusWaiting: "\u5F85\u56DE\u7B54",
      statusRunning: "\u8FD0\u884C\u4E2D",
      failed: "\u5931\u8D25",
      unknown: "\u2014",
      waitJumpHint: (list) => "\u5F85\u56DE\u7B54 \u2014 \u70B9\u51FB\u6253\u5F00\u4F1A\u8BDD\uFF1A\n" + list,
      lastTurn: "\u4E0A\u8F6E",
      done: "\u5B8C\u6210",
      noFolder: "\u65E0\u76EE\u5F55",
      activeBadge: "\u6D3B\u8DC3",
      activeBadgeHint: (list) => "\u6D3B\u8DC3\u4F1A\u8BDD \u2014 \u70B9\u51FB\u6253\u5F00\uFF1A\n" + list,
      activePanelTitle: "\u6D3B\u8DC3\u4F1A\u8BDD",
      close: "\u5173\u95ED",
      copyDone: "\u8DEF\u5F84\u5DF2\u590D\u5236",
      copyShort: "\u53CC\u51FB\u590D\u5236\u5B8C\u6574\u4F1A\u8BDD id",
      hintJump: "\u5207\u5230\u8FD9\u4EF6\u4EFB\u52A1\u8BBE\u5B9A\u7684\u8D1F\u8D23\u4EBA\u4F1A\u8BDD\uFF0C\u4E0D\u5E26\u63D0\u793A\u8BCD",
      coord: "\u8D1F\u8D23\u4EBA",
      coordGroup: "\u8D1F\u8D23\u4EBA\u6240\u5728",
      phase_active: "\u8FDB\u884C\u4E2D",
      phase_done: "\u5DF2\u5B8C\u6210",
      phase_dropped: "\u5DF2\u5E9F\u5F03",
      phaseEmpty: "\u8FD9\u4E2A\u9875\u7B7E\u91CC\u8FD8\u6CA1\u6709\u4EFB\u52A1",
      statusBlocked: "\u963B\u585E",
      goal: "\u76EE\u6807",
      acceptance: "\u9A8C\u6536",
      constraints: "\u7EA6\u675F",
      links: "\u94FE\u63A5",
      errors: "\u9519\u8BEF",
      noPeers: "\u8FD8\u6CA1\u6709\u534F\u4F5C\u65B9",
      newSession: "\u65B0\u4F1A\u8BDD",
      newSessionTitle: "\u4F1A\u8BDD\u6807\u9898",
      newSessionLabel: "\u663E\u793A\u540D\uFF08\u53EF\u9009\uFF0C\u7F3A\u7701\u540C\u6807\u9898\uFF09",
      newSessionAgent: "\u4EE3\u7406",
      creating: "\u521B\u5EFA\u4E2D",
      cancel: "\u53D6\u6D88",
      noDirectory: "\u8FD9\u4E00\u7EC4\u62FF\u4E0D\u5230\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u80FD\u5EFA\u4F1A\u8BDD",
      sessionCreated: "\u5DF2\u5EFA\u4F1A\u8BDD",
      orphanSession: "\u4F1A\u8BDD\u5DF2\u5EFA\u4F46\u8BB0\u5F55\u672A\u5199\uFF0C\u8BF7\u590D\u5236 id \u540E\u7528 record-set \u8865\u6551",
      copyId: "\u590D\u5236 id",
      open: "\u6253\u5F00\u8FD9\u4E2A\u4F1A\u8BDD",
      gone: "\u4F1A\u8BDD\u4E0D\u5B58\u5728",
      loading: "\u8BFB\u53D6\u4E2D",
      thisSession: "\u672C\u4F1A\u8BDD",
      manageLinks: "\u7BA1\u7406\u94FE\u63A5",
      addLink: "\u6DFB\u52A0\u94FE\u63A5",
      linkLabel: "\u663E\u793A\u6587\u6848",
      linkHref: "\u94FE\u63A5\u5730\u5740",
      linkLabelHint: "\u5982 MR 123\uFF08\u7528\u9014\xB7\u72B6\u6001\uFF09",
      linkHrefHint: "https://... \u6216 /\u8DEF\u5F84",
      removeLink: "\u5220\u9664",
      save: "\u4FDD\u5B58",
      saving: "\u4FDD\u5B58\u4E2D",
      linksSaved: "\u94FE\u63A5\u5DF2\u4FDD\u5B58",
      linkEmpty: "\u8FD8\u6CA1\u6709\u94FE\u63A5",
      linkInvalid: "\u6BCF\u6761\u94FE\u63A5\u9700\u8981 1..80 \u5B57\u6587\u6848\u548C http(s):// \u6216\u5355 / \u94FE\u63A5\u5730\u5740\uFF08\u22641000\uFF09",
      statusSaved: "\u72B6\u6001\u5DF2\u66F4\u65B0",
      operatorEntry: "\u770B\u677F\u7BA1\u5BB6",
      operatorEntryTitle: "\u6253\u5F00\u770B\u677F\u7BA1\u5BB6\u4F1A\u8BDD",
      operatorCreate: "\u65B0\u5EFA\u770B\u677F\u7BA1\u5BB6",
      operatorCreateTitle: "\u65B0\u5EFA\u5E76\u767B\u8BB0\u770B\u677F\u7BA1\u5BB6\u4F1A\u8BDD",
      operatorCreating: "\u6B63\u5728\u65B0\u5EFA\u770B\u677F\u7BA1\u5BB6",
      operatorCreated: "\u5DF2\u65B0\u5EFA\u770B\u677F\u7BA1\u5BB6\u4F1A\u8BDD",
      operatorOrphan: "\u4F1A\u8BDD\u5DF2\u5EFA\u4F46\u672A\u767B\u8BB0\u767D\u540D\u5355\uFF0C\u8BF7\u624B\u52A8 taskhub operator-add --session",
      operatorProbeHint: "\u5BBF\u4E3B\u4F1A\u8BDD\u63A2\u6D4B\u4E0D\u53EF\u7528\uFF0C\u7A0D\u540E\u5237\u65B0\u91CD\u8BD5",
      dragWorker: "\u62D6\u52A8\u8C03\u6574\u7EC4\u5185\u987A\u5E8F",
      workerMenu: "\u7F16\u8F91\u6210\u5458",
      workerModalTitle: "\u7F16\u8F91\u6210\u5458",
      workerRename: "\u663E\u793A\u540D",
      workerEdit: "\u9879\u76EE / \u76EE\u5F55",
      workerProjectLabel: "\u9879\u76EE",
      workerDirLabel: "\u76EE\u5F55",
      workerSetLead: "\u8BBE\u4E3A\u8D1F\u8D23\u4EBA",
      workerLeadSaved: "\u5DF2\u8BBE\u4E3A\u8D1F\u8D23\u4EBA",
      workerRemove: "\u79FB\u51FA\u4EFB\u52A1",
      workerRemoveConfirm: "\u786E\u8BA4\u79FB\u51FA",
      workerRemoved: "\u5DF2\u79FB\u51FA\u4EFB\u52A1\uFF08\u4F1A\u8BDD\u4FDD\u7559\uFF09",
      workerSaved: "\u6210\u5458\u5DF2\u66F4\u65B0",
      workerLabelInvalid: "\u663E\u793A\u540D\u9700 1..120 \u5B57",
      workerProjectInvalid: "\u9879\u76EE\u6700\u591A 80 \u5B57",
      workerDirInvalid: "\u76EE\u5F55\u6700\u591A 500 \u5B57",
      workerDirAbsolute: "\u76EE\u5F55\u987B\u4E3A\u7EDD\u5BF9\u8DEF\u5F84\uFF08\u76D8\u7B26\u6216 / \u5F00\u5934\uFF09",
      tabDetail: "\u8BE6\u60C5",
      tabGraph: "\u6267\u884C\u56FE",
      graphOnlyRunning: "\u4EC5\u6267\u884C\u4E2D",
      graphShowHistory: "\u663E\u793A\u5386\u53F2\u4F1A\u8BDD",
      graphCount: (running, waiting) => `${running} \u6267\u884C\u4E2D \xB7 ${waiting} \u7B49\u5F85`,
      graphLeadSession: "\u8D1F\u8D23\u4EBA\u4F1A\u8BDD",
      graphLeadBadge: "\u8D1F\u8D23\u4EBA",
      graphOrchestrator: "\u7F16\u6392",
      graphRunning: "\u6267\u884C\u4E2D",
      graphWaiting: "\u7B49\u5F85\u56DE\u7B54",
      graphIdle: "\u7A7A\u95F2",
      graphDone: "\u5DF2\u5B8C\u6210",
      graphFailed: "\u5931\u8D25",
      graphUnknown: "\u672A\u77E5",
      graphEmpty: "\u6682\u65E0\u5F52\u5C5E\u4F1A\u8BDD/\u5B50\u4EE3\u7406",
      graphLoading: "\u52A0\u8F7D\u4E2D",
      graphLoadFailed: "\u52A0\u8F7D\u5931\u8D25",
      graphRetry: "\u91CD\u8BD5",
      graphOpenHint: "\u53CC\u51FB\u6253\u5F00\u4F1A\u8BDD",
      graphDegraded: "\u5BBF\u4E3B\u4F1A\u8BDD\u5217\u8868\u4E0D\u53EF\u7528\uFF0C\u4EC5\u663E\u793A\u8BB0\u5F55\u9AA8\u67B6"
    }
  };
  var S = {
    ids: [],
    tasks: /* @__PURE__ */ new Map(),
    selected: null,
    query: "",
    sort: "manual",
    phase: "active",
    me: "",
    loc: "en",
    live: /* @__PURE__ */ new Map(),
    busy: /* @__PURE__ */ new Set(),
    service: /* @__PURE__ */ new Map(),
    since: /* @__PURE__ */ new Map(),
    pending: /* @__PURE__ */ new Map(),
    operators: /* @__PURE__ */ new Set(),
    operatorHealth: { checked: false, live: [], stale: [] },
    operatorBusy: false,
    stateNodes: [],
    groupNodes: [],
    expanded: /* @__PURE__ */ new Set(),
    projects: [],
    collapsedProjects: /* @__PURE__ */ new Set(),
    errors: [],
    loadError: "",
    loading: false,
    boardAt: 0,
    reloadTimer: 0,
    fallbackTimer: 0,
    ticker: 0,
    infoOpen: /* @__PURE__ */ new Set(),
    newFor: "",
    newTitle: "",
    newLabel: "",
    newAgent: "\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406",
    newBusy: false,
    newError: "",
    newCreated: null,
    linksEditFor: "",
    linksDraft: [],
    linksBusy: false,
    linksError: "",
    statusBusy: false,
    workerMenuFor: "",
    workerMenuTaskId: "",
    workerLabel: "",
    workerProject: "",
    workerDirectory: "",
    workerError: "",
    workerRemoveConfirm: false,
    workerBusy: false,
    dragTaskId: null,
    dragId: null,
    dragGroupKey: null,
    detailTab: "detail",
    graph: { taskId: "", loading: false, error: "", at: 0, data: null },
    graphClosed: /* @__PURE__ */ new Set(),
    graphOnlyRunning: false,
    graphShowHistory: false,
    graphSelected: "",
    graphSeq: 0,
    subscribed: /* @__PURE__ */ new Set(),
    mounted: false
  };
  var t = (key) => DICT[S.loc] && DICT[S.loc][key] || DICT.en[key] || key;
  function fmtElapsed(ms) {
    const total = Math.max(0, Math.round(ms / 1e3));
    if (total < 60) return total + "s";
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + "m" + (s ? s + "s" : "");
  }
  function toast(message, kind) {
    const node = el2("toast");
    if (!node) return;
    node.textContent = String(message || "");
    node.className = "toast show " + (kind || "");
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => {
      node.className = "toast " + (kind || "");
    }, 2200);
  }
  function taskOfRecord(record) {
    const members = [];
    if (record.leadSessionId) {
      members.push({ sessionId: record.leadSessionId, title: "", alias: "", directory: "", role: "main", isLead: true });
    }
    for (const worker of record.workers || []) {
      if (!worker || !worker.sessionId) continue;
      members.push({
        sessionId: worker.sessionId,
        title: worker.label || "",
        alias: worker.label || "",
        directory: worker.directory || "",
        role: worker.role || "",
        project: worker.project || ""
      });
    }
    return {
      id: record.id,
      title: record.title || record.id,
      goal: record.goal || "",
      acceptance: record.acceptance || "",
      constraints: Array.isArray(record.constraints) ? record.constraints : [],
      status: record.status || "active",
      statusLine: record.statusLine || "",
      coordinator: record.leadSessionId || "",
      members,
      links: Array.isArray(record.links) ? record.links : [],
      updatedAt: Number(record.updatedAt) || 0,
      rev: Number(record.rev) || 0
    };
  }
  async function fetchBoard(refresh) {
    if (typeof host.serviceRequest !== "function") throw new Error("no-service-api");
    const req = { method: "GET", path: "/board" };
    if (refresh) req.query = { refresh: "1" };
    const res = await host.serviceRequest(req);
    const text = typeof res?.body === "string" ? res.body : "";
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res || res.status < 200 || res.status >= 300 || !data || typeof data !== "object") {
      const detail = data && data.error ? String(data.error.detail || data.error.error || data.error) : "status " + (res && res.status);
      throw new Error(detail);
    }
    return data;
  }
  async function loadBoard(refresh) {
    S.loading = true;
    try {
      const data = await fetchBoard(refresh);
      const records = Array.isArray(data.records) ? data.records : [];
      const tasks = records.map(taskOfRecord);
      S.ids = tasks.map((task) => task.id);
      S.tasks = new Map(tasks.map((task) => [task.id, task]));
      for (const key of [...S.infoOpen]) {
        const taskId = key.split("\0")[0];
        if (!S.tasks.has(taskId)) S.infoOpen.delete(key);
      }
      const liveProjectKeys = /* @__PURE__ */ new Set();
      for (const task of S.tasks.values()) {
        for (const member of task.members || []) {
          const live = S.live.get(member.sessionId);
          liveProjectKeys.add(resolveProject(pickMemberDir(live && live.directory, member.directory), S.projects).key || "");
        }
      }
      for (const key of [...S.collapsedProjects]) {
        if (!liveProjectKeys.has(key)) S.collapsedProjects.delete(key);
      }
      S.errors = Array.isArray(data.errors) ? data.errors : [];
      S.boardAt = Number(data.generatedAt) || Date.now();
      const runtime = data.runtime && typeof data.runtime === "object" ? data.runtime : {};
      S.service = /* @__PURE__ */ new Map();
      for (const [id, state] of Object.entries(runtime.states || {})) {
        S.service.set(id, {
          running: Boolean(state && state.running),
          lastMs: Number(state && state.lastMs) || 0,
          since: Number(state && state.since) || 0,
          updatedAt: Number(state && state.updatedAt) || 0
        });
      }
      S.pending = /* @__PURE__ */ new Map();
      for (const [id, item] of Object.entries(runtime.pending || {})) {
        const count = Number(item && item.count) || 0;
        if (count <= 0) continue;
        S.pending.set(id, {
          count,
          titles: Array.isArray(item && item.titles) ? item.titles.map((v2) => String(v2)) : [],
          updatedAt: Number(item && item.updatedAt) || 0
        });
      }
      S.operators = new Set(
        Array.isArray(runtime.operators) ? runtime.operators.filter((id) => typeof id === "string") : []
      );
      const liveInfo = runtime.operatorsLive && typeof runtime.operatorsLive === "object" ? runtime.operatorsLive : null;
      if (liveInfo && liveInfo.checked === true) {
        S.operatorHealth = {
          checked: true,
          live: Array.isArray(liveInfo.live) ? liveInfo.live.filter((id) => typeof id === "string") : [],
          stale: Array.isArray(liveInfo.stale) ? liveInfo.stale.filter((id) => typeof id === "string") : []
        };
      } else {
        S.operatorHealth = { checked: false, live: [], stale: [] };
      }
      S.loadError = "";
    } catch (error) {
      S.loadError = String(error && error.message || error || "ERR");
    }
    S.loading = false;
    updateOperatorEntry();
    ensureLivePlaceholders(S.live, [...S.tasks.values()]);
    const list = visibleTasks();
    if (S.selected && !list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null;
    render();
  }
  function recomputeBusy() {
    const busy = /* @__PURE__ */ new Set();
    for (const [id, info] of S.live) {
      if (info.activity !== "running" && info.activity !== "retrying") continue;
      let cursor = info.parentId;
      let guard = 0;
      while (cursor && S.live.has(cursor) && guard < 20) {
        busy.add(cursor);
        cursor = S.live.get(cursor).parentId;
        guard += 1;
      }
    }
    S.busy = busy;
  }
  function mergeSessions(sessions, projectDirectory) {
    mergeSessionSnapshots(S.live, sessions, projectDirectory);
    recomputeBusy();
  }
  function subscribeProject(projectId, projectDirectory) {
    if (S.subscribed.has(projectId) || typeof host.onSessions !== "function") return;
    S.subscribed.add(projectId);
    try {
      const ret = host.onSessions(projectId, (snap) => {
        if (!snap || !Array.isArray(snap.sessions)) return;
        const sessions = relevantSessions(snap.sessions, collectMemberIds([...S.tasks.values()]));
        if (!sessions.length) return;
        mergeSessions(sessions, projectDirectory);
        scheduleDebouncedReload();
      });
      if (ret && typeof ret.catch === "function") ret.catch(() => S.subscribed.delete(projectId));
    } catch {
      S.subscribed.delete(projectId);
    }
  }
  async function refreshHost() {
    const snapshot = await host.listProjects().catch(() => null);
    const projects = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [];
    S.projects = projects.filter((project) => project && project.id && project.directory).map((project) => ({ id: String(project.id), path: String(project.directory), label: String(project.name || "") })).sort((a, b) => b.path.length - a.path.length);
    const snapshots = [];
    for (const project of projects) {
      if (!project || !project.id) continue;
      const snap = await host.listSessions(project.id).catch(() => null);
      snapshots.push({
        directory: project.directory || "",
        sessions: snap && Array.isArray(snap.sessions) ? snap.sessions : []
      });
      subscribeProject(project.id, project.directory || "");
    }
    const tasks = [...S.tasks.values()];
    S.live = buildLiveMap(snapshots, collectMemberIds(tasks), tasks);
    recomputeBusy();
    render();
  }
  function scheduleDebouncedReload() {
    if (S.reloadTimer) return;
    S.reloadTimer = setTimeout(() => {
      S.reloadTimer = 0;
      void loadBoard(false);
    }, DEBOUNCE_MS);
  }
  function liveOf(member) {
    return S.live.get(member.sessionId) || null;
  }
  function pendingOf(member) {
    const item = S.pending.get(member.sessionId);
    return item && item.count > 0 ? item : null;
  }
  function stateOf(member) {
    if (pendingOf(member)) return "waiting";
    const live = liveOf(member);
    if (live && (live.activity === "waiting-permission" || live.activity === "waiting-question")) return "waiting";
    const busyChild = S.busy.has(member.sessionId);
    const svc = S.service.get(member.sessionId);
    if (svc && !svc.running && live && (live.activity === "running" || live.activity === "retrying")) {
      if (svc.updatedAt && Date.now() - svc.updatedAt < 2e4) {
        if (busyChild) return "running-child";
        return svc.lastMs ? "done" : "idle";
      }
    }
    if (live && (live.activity === "running" || live.activity === "retrying")) return "running";
    if (svc) {
      if (svc.running) return "running";
      if (busyChild) return "running-child";
      if (svc.lastMs) return "done";
      return "idle";
    }
    if (!live) return "unknown";
    if (live.activity === "idle") {
      if (busyChild) return "running-child";
      return "idle";
    }
    return "unknown";
  }
  function taskStatus(task) {
    let waiting = 0;
    let running = 0;
    const waiters = [];
    for (const member of task.members || []) {
      const live = liveOf(member);
      const pending = pendingOf(member);
      if (pending || live && (live.activity === "waiting-permission" || live.activity === "waiting-question")) {
        waiting++;
        waiters.push(member);
        continue;
      }
      if (stateOf(member) === "running" || stateOf(member) === "running-child") running++;
    }
    if (waiting) return { kind: "wait", waiting, running, waiters };
    if (running) return { kind: "run", waiting, running, waiters };
    return { kind: "idle", waiting, running, waiters };
  }
  function activeMembers(task) {
    const list = [];
    for (const member of task.members || []) {
      const state = stateOf(member);
      if (state !== "running" && state !== "running-child") continue;
      list.push(member);
    }
    return list;
  }
  function memberLabel(member) {
    const live = liveOf(member);
    return String(member.alias || live && live.title || member.title || member.sessionId.slice(-6));
  }
  function lastMsOf(member) {
    const svc = S.service.get(member.sessionId);
    if (svc && svc.lastMs) return svc.lastMs;
    return 0;
  }
  var STATE_ICON = { done: "\u2713", failed: "\u2715", waiting: "\u25D4", idle: "\xB7", unknown: "\u2014" };
  function renderState(node, member) {
    const state = stateOf(member);
    const elapsed = elapsedOf(member, state);
    node.dataset.state = state;
    node.replaceChildren();
    const icon2 = document.createElement("span");
    icon2.className = "state-icon";
    if (state === "running" || state === "running-child") {
      const spin = document.createElement("span");
      spin.className = "spin";
      icon2.appendChild(spin);
    } else {
      icon2.textContent = STATE_ICON[state] || STATE_ICON.unknown;
    }
    const text = document.createElement("span");
    text.className = "state-time";
    if (state === "running" || state === "running-child") {
      text.textContent = elapsed > 0 ? fmtElapsed(elapsed) : "";
    } else if (state === "done") {
      const ms = lastMsOf(member);
      text.textContent = ms ? t("lastTurn") + " " + fmtElapsed(ms) : t("done");
    } else if (state === "idle") {
      text.textContent = t("idle");
    } else if (state === "waiting") {
      text.textContent = t("waiting");
    } else {
      text.textContent = "";
    }
    node.append(icon2, text);
  }
  function elapsedOf(member, state) {
    const running = state === "running" || state === "running-child";
    if (!running) {
      S.since.delete(member.sessionId);
      return 0;
    }
    const svc = S.service.get(member.sessionId);
    if (svc && svc.since) return Math.max(0, Date.now() - svc.since);
    if (!S.since.has(member.sessionId)) S.since.set(member.sessionId, Date.now());
    return Date.now() - S.since.get(member.sessionId);
  }
  function tickStates() {
    for (const item of S.stateNodes) renderState(item.el, item.member);
    for (const item of S.groupNodes) paintGroupState(item.el, item.list);
    paintTaskDots();
  }
  function paintTaskDots() {
    const box = el2("list");
    if (!box) return;
    for (const item of box.querySelectorAll(".item[data-task]")) {
      const task = S.tasks.get(item.dataset.task);
      const dot = item.querySelector(".dot");
      if (!task || !dot) continue;
      const status = taskStatus(task);
      dot.className = "dot " + status.kind;
      dot.title = status.kind === "wait" ? t("statusWaiting") + " " + status.waiting : status.kind === "run" ? t("statusRunning") + " " + status.running : t("idle");
    }
  }
  function taskPhase(task) {
    return task && (task.status === "done" || task.status === "dropped") ? task.status : "active";
  }
  function phaseCount(phase) {
    return S.ids.map((id) => S.tasks.get(id)).filter((task) => task && taskPhase(task) === phase).length;
  }
  function renderTabs() {
    const box = el2("tabs");
    if (!box) return;
    box.replaceChildren();
    for (const phase of ["active", "done", "dropped"]) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "tab" + ((S.phase || "active") === phase ? " on" : "");
      tab.textContent = t("phase_" + phase) + " " + phaseCount(phase);
      tab.onclick = () => {
        S.phase = phase;
        const list = visibleTasks();
        if (!list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null;
        render();
      };
      box.appendChild(tab);
    }
  }
  function taskSearchText(task) {
    const parts = [task.id, task.title, task.statusLine, task.coordinator];
    for (const member of task.members || []) parts.push(member.sessionId, member.title, member.alias, member.project);
    return parts.filter(Boolean).join(" ").toLowerCase();
  }
  function visibleTasks() {
    const text = S.query.trim().toLowerCase();
    let list = S.ids.map((id) => S.tasks.get(id)).filter(Boolean);
    list = list.filter((task) => taskPhase(task) === (S.phase || "active"));
    if (text) list = list.filter((task) => taskSearchText(task).includes(text));
    if (S.sort === "name") list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    if (S.sort === "members") list.sort((a, b) => (b.members || []).length - (a.members || []).length);
    return list;
  }
  function currentTask() {
    const list = visibleTasks();
    return list.find((task) => task.id === S.selected) || list[0] || null;
  }
  async function gotoSession(sessionId) {
    try {
      await host.openSession(sessionId);
    } catch (error) {
      if (String(error && error.code || "") !== "NO_SESSION") throw error;
      let warmed = false;
      try {
        const projects = await host.listProjects();
        const projectList = Array.isArray(projects) ? projects : projects && projects.projects || [];
        for (const project of projectList) {
          const snapshot = await host.listSessions(project.id);
          const sessionList = Array.isArray(snapshot) ? snapshot : snapshot && snapshot.sessions || [];
          if (sessionList.some((session) => session.id === sessionId)) {
            warmed = true;
            break;
          }
        }
      } catch {
      }
      if (!warmed) throw error;
      await host.openSession(sessionId);
    }
  }
  function isMine(task) {
    return Boolean(S.me) && (task.members || []).some((member) => member.sessionId === S.me);
  }
  function button2(label, variant, onClick, hint) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn " + (variant || "");
    b.textContent = label;
    b.onclick = onClick;
    if (hint) b.title = hint;
    return b;
  }
  function openActivePanel(task, members) {
    const mask = document.createElement("div");
    mask.className = "reader-mask";
    const box = document.createElement("div");
    box.className = "reader";
    box.style.width = "min(560px, 92vw)";
    const head = document.createElement("div");
    head.className = "reader-head";
    const title = document.createElement("span");
    title.className = "reader-name";
    title.textContent = t("activePanelTitle") + " \xB7 " + (task.title || task.id);
    head.appendChild(title);
    const body = document.createElement("div");
    body.className = "reader-body";
    const note = document.createElement("div");
    note.className = "reader-note";
    note.style.display = "flex";
    note.style.gap = "8px";
    note.style.justifyContent = "flex-end";
    const closePanel = () => {
      mask.remove();
      document.removeEventListener("keydown", onKey);
    };
    members.forEach((member, i) => {
      const line = document.createElement("div");
      line.style.display = "flex";
      line.style.alignItems = "center";
      line.style.gap = "8px";
      line.style.cursor = "pointer";
      if (i > 0) line.style.marginTop = "6px";
      const name = document.createElement("span");
      name.style.flex = "1";
      name.style.minWidth = "0";
      name.textContent = memberLabel(member);
      const state = document.createElement("span");
      state.className = "tag";
      state.textContent = stateOf(member) === "running-child" ? t("runningChild") : t("statusRunning");
      line.append(name, state);
      line.onclick = (event) => {
        event.stopPropagation();
        closePanel();
        void gotoSession(member.sessionId).catch((error) => toast(String(error && error.code || "ERR"), "error"));
      };
      body.appendChild(line);
    });
    note.appendChild(button2(t("close"), "", closePanel));
    box.append(head, body, note);
    mask.appendChild(box);
    document.body.appendChild(mask);
    mask.onclick = (event) => {
      if (event.target === mask) closePanel();
    };
    const onKey = (event) => {
      if (event.key === "Escape") closePanel();
    };
    document.addEventListener("keydown", onKey);
  }
  function renderList() {
    const box = el2("list");
    if (!box) return;
    const scroll = box.scrollTop;
    box.replaceChildren();
    const list = visibleTasks();
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = S.query ? t("noMatch") : t("phaseEmpty");
      box.appendChild(empty);
      box.scrollTop = scroll;
      return;
    }
    for (const task of list) {
      const item = document.createElement("div");
      item.className = "item" + (task === currentTask() ? " on" : "");
      item.dataset.task = task.id;
      item.setAttribute("role", "button");
      item.tabIndex = 0;
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          item.click();
        }
      });
      if (isMine(task)) item.classList.add("mine");
      const status = taskStatus(task);
      const dot = document.createElement("span");
      dot.className = "dot " + status.kind;
      dot.title = status.kind === "wait" ? t("statusWaiting") + " " + status.waiting : status.kind === "run" ? t("statusRunning") + " " + status.running : t("idle");
      item.appendChild(dot);
      const col = document.createElement("span");
      col.className = "item-col";
      const name = document.createElement("span");
      name.className = "item-name" + (task.coordinator ? " link" : "");
      name.textContent = task.title || task.id;
      if (task.coordinator) name.title = t("hintJump");
      name.onclick = (event) => {
        event.stopPropagation();
        S.selected = task.id;
        render();
        if (!task.coordinator) {
          toast(t("open") + "?", "error");
          return;
        }
        void gotoSession(task.coordinator).catch((error) => toast(String(error && error.code || "ERR"), "error"));
      };
      const idTag = document.createElement("span");
      idTag.className = "item-id";
      idTag.textContent = task.id;
      col.appendChild(name);
      col.appendChild(idTag);
      if (task.statusLine) {
        const line = document.createElement("span");
        line.className = "statusline";
        line.textContent = task.statusLine;
        line.title = task.statusLine;
        col.appendChild(line);
      }
      item.appendChild(col);
      if (status.kind === "wait") {
        const waitTag = document.createElement("span");
        waitTag.className = "tag wait clickable";
        waitTag.textContent = status.waiting > 1 ? t("statusWaiting") + " " + status.waiting : t("statusWaiting");
        const lines = (status.waiters || []).map((member) => {
          const name2 = memberLabel(member);
          const pending = pendingOf(member);
          if (pending && pending.titles && pending.titles.length) return "\xB7 " + name2 + " \u2014 " + pending.titles.join(" / ");
          return "\xB7 " + name2;
        });
        waitTag.title = lines.length ? t("waitJumpHint")(lines.join("\n")) : t("statusWaiting");
        if (lines.length) {
          waitTag.setAttribute("role", "button");
          waitTag.tabIndex = 0;
          const go = (event) => {
            event.stopPropagation();
            const ids = (status.waiters || []).map((m) => m.sessionId);
            const target = ids.find((id) => id === task.coordinator) || ids[0];
            if (!target) return;
            void gotoSession(target).catch((error) => toast(String(error && error.code || "ERR"), "error"));
          };
          waitTag.onclick = go;
          waitTag.onkeydown = (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              go(event);
            }
          };
        }
        item.appendChild(waitTag);
      }
      if (task.status === "blocked") {
        const blockedTag = document.createElement("span");
        blockedTag.className = "tag bad";
        blockedTag.textContent = t("statusBlocked");
        item.appendChild(blockedTag);
      }
      const active2 = activeMembers(task);
      if (active2.length) {
        const activeTag = document.createElement("span");
        activeTag.className = "tag clickable";
        activeTag.textContent = t("activeBadge");
        activeTag.title = t("activeBadgeHint")(active2.map((m) => "\xB7 " + memberLabel(m)).join("\n"));
        activeTag.setAttribute("role", "button");
        activeTag.tabIndex = 0;
        activeTag.style.cursor = "pointer";
        const go = (event) => {
          event.stopPropagation();
          if (active2.length === 1) {
            void gotoSession(active2[0].sessionId).catch((error) => toast(String(error && error.code || "ERR"), "error"));
            return;
          }
          openActivePanel(task, active2);
        };
        activeTag.onclick = go;
        activeTag.onkeydown = (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            go(event);
          }
        };
        item.appendChild(activeTag);
      }
      item.onclick = () => {
        S.selected = task.id;
        render();
      };
      if (S.sort === "manual") {
        item.draggable = true;
        item.addEventListener("dragstart", (event) => {
          S.dragTaskId = task.id;
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        });
        item.addEventListener("dragend", () => {
          S.dragTaskId = null;
          for (const node of box.querySelectorAll(".drop-target")) node.classList.remove("drop-target");
        });
        item.addEventListener("dragover", (event) => {
          if (!S.dragTaskId || S.dragTaskId === task.id) return;
          event.preventDefault();
          item.classList.add("drop-target");
        });
        item.addEventListener("dragleave", () => item.classList.remove("drop-target"));
        item.addEventListener("drop", (event) => {
          event.preventDefault();
          item.classList.remove("drop-target");
          const from = S.dragTaskId;
          S.dragTaskId = null;
          if (S.sort !== "manual" || !from || from === task.id) return;
          void reorderTasks(from, task.id);
        });
      }
      box.appendChild(item);
    }
    box.scrollTop = scroll;
  }
  function memberRow(task, member, groupKey) {
    const row = document.createElement("div");
    row.className = "row";
    const isLeadMember = Boolean(member.isLead) || task.coordinator === member.sessionId;
    if (!isLeadMember) {
      const handle = document.createElement("span");
      handle.className = "handle";
      handle.textContent = "\u22EE\u22EE";
      handle.draggable = true;
      handle.title = t("dragWorker");
      handle.addEventListener("dragstart", (event) => {
        S.dragId = member.sessionId;
        S.dragGroupKey = groupKey;
        row.classList.add("dragging");
        try {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", member.sessionId);
        } catch {
        }
      });
      handle.addEventListener("dragend", () => {
        S.dragId = null;
        S.dragGroupKey = null;
        row.classList.remove("dragging");
        const detail = el2("detail");
        if (detail) for (const node of detail.querySelectorAll(".drop-target")) node.classList.remove("drop-target");
      });
      row.addEventListener("dragover", (event) => {
        if (!S.dragId || S.dragId === member.sessionId) return;
        if (S.dragGroupKey !== groupKey) return;
        event.preventDefault();
        row.classList.add("drop-target");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drop-target"));
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        row.classList.remove("drop-target");
        const from = S.dragId || event.dataTransfer && event.dataTransfer.getData("text/plain");
        const fromGroup = S.dragGroupKey;
        S.dragId = null;
        S.dragGroupKey = null;
        if (!from || from === member.sessionId) return;
        if (fromGroup !== groupKey) return;
        void reorderWorkers(task, from, member.sessionId);
      });
      row.appendChild(handle);
    }
    const info = document.createElement("span");
    info.className = "row-info";
    const title = document.createElement("span");
    title.className = "row-name";
    const live = liveOf(member);
    const nameBtn = document.createElement("button");
    nameBtn.type = "button";
    nameBtn.className = "link";
    nameBtn.textContent = member.alias || live && live.title || member.title || member.sessionId.slice(-6);
    if (!live) {
      nameBtn.disabled = true;
      nameBtn.title = t("gone");
    } else {
      nameBtn.title = t("open");
      nameBtn.onclick = async () => {
        try {
          await gotoSession(member.sessionId);
        } catch (error) {
          toast(String(error && error.code || "ERR"), "error");
        }
      };
    }
    title.appendChild(nameBtn);
    if (task.coordinator === member.sessionId) {
      const tag = document.createElement("span");
      tag.className = "tag coord";
      tag.textContent = t("coord");
      title.appendChild(tag);
    }
    if (member.project) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = member.project;
      title.appendChild(tag);
    }
    if (member.sessionId === S.me) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = t("thisSession");
      title.appendChild(tag);
    }
    if (!live) {
      const tag = document.createElement("span");
      tag.className = "tag bad";
      tag.textContent = t("gone");
      title.appendChild(tag);
    }
    const sub = document.createElement("span");
    sub.className = "row-sub";
    const dirSource = live && live.directory || member.directory || "";
    const dir = dirSource ? dirSource.split(/[\\/]/).filter(Boolean).pop() : "";
    if (dir) {
      sub.appendChild(document.createTextNode(dir));
      sub.appendChild(document.createTextNode(" \xB7 "));
    }
    const code = document.createElement("span");
    code.className = "sid";
    code.textContent = member.sessionId.slice(-6);
    code.title = t("copyShort");
    code.ondblclick = async (event) => {
      event.stopPropagation();
      event.preventDefault();
      if (typeof host.writeClipboard !== "function") return;
      try {
        await host.writeClipboard(member.sessionId);
        toast(t("copyDone"), "success");
      } catch (error) {
        toast(String(error && error.code || "ERR"), "error");
      }
    };
    sub.appendChild(code);
    info.append(title, sub);
    const state = document.createElement("span");
    state.className = "state";
    renderState(state, member);
    S.stateNodes.push({ el: state, member });
    row.append(info, state);
    if (!isLeadMember) {
      const more = button2("\u22EF", "tiny", () => toggleWorkerMenu(task, member), t("workerMenu"));
      more.setAttribute("aria-label", t("workerMenu"));
      more.disabled = S.workerBusy;
      row.appendChild(more);
    }
    const wrap = document.createElement("div");
    wrap.className = "member";
    wrap.appendChild(row);
    if (S.workerMenuFor === member.sessionId && !isLeadMember) wrap.appendChild(workerModal(task, member));
    return wrap;
  }
  function resetWorkerMenu() {
    S.workerMenuFor = "";
    S.workerMenuTaskId = "";
    S.workerLabel = "";
    S.workerProject = "";
    S.workerDirectory = "";
    S.workerError = "";
    S.workerRemoveConfirm = false;
  }
  function toggleWorkerMenu(task, member) {
    if (S.workerBusy) return;
    if (S.workerMenuFor === member.sessionId) {
      resetWorkerMenu();
      renderDetail();
      return;
    }
    resetWorkerMenu();
    S.workerMenuFor = member.sessionId;
    S.workerMenuTaskId = task.id;
    S.workerLabel = String(member.alias || member.title || "");
    S.workerProject = String(member.project || "");
    S.workerDirectory = String(member.directory || "");
    renderDetail();
  }
  function closeWorkerModal() {
    if (S.workerBusy) return;
    resetWorkerMenu();
    renderDetail();
  }
  function workerModal(task, member) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.addEventListener("click", (event) => {
      if (event.target !== backdrop || S.workerBusy) return;
      resetWorkerMenu();
      renderDetail();
    });
    const modal = document.createElement("div");
    modal.className = "modal worker-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const title = document.createElement("div");
    title.className = "modal-title";
    title.textContent = t("workerModalTitle");
    const sub = document.createElement("div");
    sub.className = "modal-sub";
    const displayName = String(member.alias || member.title || member.sessionId || "");
    sub.textContent = displayName + " \xB7 " + String(member.sessionId || "").slice(-6);
    modal.append(title, sub);
    const field2 = (label, value, placeholder, onInput) => {
      const row = document.createElement("label");
      row.className = "modal-field";
      const cap = document.createElement("span");
      cap.textContent = label;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "rename";
      input.placeholder = placeholder;
      input.value = value;
      input.disabled = S.workerBusy;
      input.oninput = () => onInput(input.value);
      row.append(cap, input);
      return row;
    };
    const labelField = field2(t("workerRename"), S.workerLabel, t("workerRename"), (value) => {
      S.workerLabel = value;
    });
    const projectField = field2(t("workerProjectLabel"), S.workerProject, t("workerProjectLabel"), (value) => {
      S.workerProject = value;
    });
    const dirField = field2(t("workerDirLabel"), S.workerDirectory, t("workerDirLabel"), (value) => {
      S.workerDirectory = value;
    });
    modal.append(labelField, projectField, dirField);
    if (S.workerError) {
      const err = document.createElement("div");
      err.className = "orphan modal-error";
      err.textContent = S.workerError;
      modal.appendChild(err);
    }
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const save = button2(
      S.workerBusy ? t("saving") : t("save"),
      "primary",
      () => void submitWorkerUpdate(task, member, { label: S.workerLabel, project: S.workerProject, directory: S.workerDirectory })
    );
    save.disabled = S.workerBusy;
    const cancel = button2(t("cancel"), "", closeWorkerModal);
    cancel.disabled = S.workerBusy;
    actions.append(save, cancel);
    const dangerRow = document.createElement("div");
    dangerRow.className = "modal-danger";
    const setLead = button2(S.workerBusy ? t("saving") : t("workerSetLead"), "accent", () => void submitWorkerSetLead(task, member));
    setLead.disabled = S.workerBusy;
    const remove = button2(
      S.workerRemoveConfirm ? t("workerRemoveConfirm") : t("workerRemove"),
      "danger",
      () => void submitWorkerRemove(task, member)
    );
    remove.disabled = S.workerBusy;
    const spacer = document.createElement("span");
    spacer.className = "modal-spacer";
    dangerRow.append(setLead, spacer, remove);
    if (S.workerRemoveConfirm) {
      const keep = button2(t("cancel"), "", () => {
        if (S.workerBusy) return;
        S.workerRemoveConfirm = false;
        renderDetail();
      });
      keep.disabled = S.workerBusy;
      dangerRow.appendChild(keep);
    }
    modal.append(actions, dangerRow);
    backdrop.appendChild(modal);
    return backdrop;
  }
  async function submitWorkerUpdate(task, member, patch) {
    if (S.workerBusy) return;
    const body = {};
    if (patch.label !== void 0) {
      const label = String(patch.label || "").trim();
      if (!label || label.length > 120) {
        S.workerError = t("workerLabelInvalid");
        renderDetail();
        return;
      }
      body.label = label;
    }
    if (patch.project !== void 0) {
      const project = String(patch.project || "").trim();
      if (project.length > 80) {
        S.workerError = t("workerProjectInvalid");
        renderDetail();
        return;
      }
      body.project = project;
    }
    if (patch.directory !== void 0) {
      const directory = String(patch.directory || "").trim();
      if (directory.length > 500) {
        S.workerError = t("workerDirInvalid");
        renderDetail();
        return;
      }
      if (directory && !/^([A-Za-z]:[\\/]|\/)/.test(directory)) {
        S.workerError = t("workerDirAbsolute");
        renderDetail();
        return;
      }
      body.directory = directory;
    }
    S.workerBusy = true;
    S.workerError = "";
    renderDetail();
    const result = await postWorkerAction("/task-worker-update", {
      taskId: task.id,
      session: S.me,
      expectRev: task.rev,
      workerId: member.sessionId,
      patch: body
    });
    S.workerBusy = false;
    if (result.code) {
      if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
        await loadBoard(false);
      }
      S.workerError = result.code + (result.detail ? " \xB7 " + result.detail : "");
      toast(S.workerError, "error");
      renderDetail();
      return;
    }
    resetWorkerMenu();
    toast(t("workerSaved"), "success");
    await loadBoard(false);
  }
  async function submitWorkerRemove(task, member) {
    if (S.workerBusy) return;
    if (!S.workerRemoveConfirm) {
      S.workerRemoveConfirm = true;
      S.workerError = "";
      renderDetail();
      return;
    }
    S.workerBusy = true;
    S.workerError = "";
    renderDetail();
    const result = await postWorkerAction("/task-worker-remove", {
      taskId: task.id,
      session: S.me,
      expectRev: task.rev,
      workerId: member.sessionId
    });
    S.workerBusy = false;
    if (result.code) {
      if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
        await loadBoard(false);
      }
      S.workerError = result.code + (result.detail ? " \xB7 " + result.detail : "");
      toast(S.workerError, "error");
      renderDetail();
      return;
    }
    resetWorkerMenu();
    toast(t("workerRemoved"), "success");
    await loadBoard(false);
  }
  async function submitWorkerSetLead(task, member) {
    if (S.workerBusy) return;
    S.workerBusy = true;
    S.workerError = "";
    renderDetail();
    const result = await postWorkerAction("/task-lead", {
      taskId: task.id,
      session: S.me,
      expectRev: task.rev,
      leadSessionId: member.sessionId
    });
    S.workerBusy = false;
    if (result.code) {
      if (result.code === "rev-conflict" || result.code === "record-not-found" || result.code === "worker-not-found") {
        await loadBoard(false);
      }
      S.workerError = result.code + (result.detail ? " \xB7 " + result.detail : "");
      toast(S.workerError, "error");
      renderDetail();
      return;
    }
    resetWorkerMenu();
    toast(t("workerLeadSaved"), "success");
    await loadBoard(false);
  }
  async function postWorkerAction(path, payload) {
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({ method: "POST", path, body: JSON.stringify(payload) });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    return { code, detail };
  }
  function groupMembers(members) {
    const groups = /* @__PURE__ */ new Map();
    for (const member of members) {
      const live = liveOf(member);
      const dir = pickMemberDir(live && live.directory, member.directory);
      const project = resolveProject(dir, S.projects);
      const { key, label } = groupKeyFor(dir, project.key);
      if (!groups.has(key)) groups.set(key, { key, label: label || t("noFolder"), project, list: [] });
      groups.get(key).list.push(member);
    }
    return groups;
  }
  function projectHeader(bucket) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "project-group";
    const collapsed = S.collapsedProjects.has(bucket.key);
    row.setAttribute("aria-expanded", collapsed ? "false" : "true");
    const caret = document.createElement("span");
    caret.className = "project-caret";
    caret.textContent = collapsed ? "\u25B8" : "\u25BE";
    const name = document.createElement("span");
    name.className = "project-name";
    name.textContent = bucket.label;
    const count = document.createElement("span");
    count.className = "project-count";
    count.textContent = String(bucket.entries.reduce((sum, entry) => sum + entry.list.length, 0));
    row.append(caret, name, count);
    row.onclick = () => {
      if (S.collapsedProjects.has(bucket.key)) S.collapsedProjects.delete(bucket.key);
      else S.collapsedProjects.add(bucket.key);
      renderDetail();
    };
    return row;
  }
  function groupState(list) {
    const states = list.map((member) => stateOf(member));
    if (states.includes("running") || states.includes("running-child")) return "running";
    if (states.includes("waiting")) return "waiting";
    if (states.includes("failed")) return "failed";
    if (states.every((s) => s === "done")) return "done";
    if (states.every((s) => s === "idle" || s === "done")) return "idle";
    return "unknown";
  }
  function paintGroupState(node, list) {
    const value = groupState(list);
    node.dataset.state = value;
    node.replaceChildren();
    const icon2 = document.createElement("span");
    icon2.className = "state-icon";
    if (value === "running" || value === "running-child") {
      const spin = document.createElement("span");
      spin.className = "spin";
      icon2.appendChild(spin);
    } else {
      icon2.textContent = STATE_ICON[value] || STATE_ICON.unknown;
    }
    const text = document.createElement("span");
    text.className = "state-time";
    text.textContent = value === "running" || value === "running-child" ? t("running") : t(value) || "";
    node.append(icon2, text);
  }
  function newSessionKey(task, key) {
    return task.id + "\0" + key;
  }
  function groupDirectory(list) {
    const dirs = [];
    let opaque = 0;
    for (const member of list) {
      const live = liveOf(member);
      const liveDir = String(live && live.directory || "");
      const stored = String(member.directory || "");
      const dir = liveDir || stored;
      if (/^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("/")) {
        if (!dirs.includes(dir)) dirs.push(dir);
        continue;
      }
      if (/^[A-Za-z]:[\\/]/.test(stored) || stored.startsWith("/")) {
        if (!dirs.includes(stored)) dirs.push(stored);
        continue;
      }
      if (live && liveDir) opaque++;
    }
    return dirs.length === 1 && opaque === 0 ? dirs[0] : "";
  }
  function newSessionEditor(task, key, list, dir) {
    const box = document.createElement("div");
    box.className = "menu new-session";
    if (S.newCreated) {
      const note = document.createElement("div");
      note.className = "orphan";
      note.textContent = t("orphanSession") + " \xB7 " + (S.newCreated.code ? S.newCreated.code + " \xB7 " : "") + S.newCreated.sessionId + (S.newCreated.directory ? " \xB7 " + S.newCreated.directory : "");
      const copy = button2(t("copyId"), "accent", async () => {
        if (typeof host.writeClipboard !== "function") return;
        try {
          await host.writeClipboard(S.newCreated.sessionId);
          toast(t("copyDone"), "success");
        } catch (error) {
          toast(String(error && error.code || "ERR"), "error");
        }
      });
      const close = button2(t("cancel"), "", () => {
        if (S.newBusy) return;
        S.newCreated = null;
        S.newError = "";
        S.newFor = "";
        renderDetail();
      });
      box.append(note, copy, close);
      return box;
    }
    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.className = "rename";
    titleInput.placeholder = t("newSessionTitle");
    titleInput.value = S.newTitle;
    titleInput.oninput = () => {
      S.newTitle = titleInput.value;
    };
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.className = "rename";
    labelInput.placeholder = t("newSessionLabel");
    labelInput.value = S.newLabel;
    labelInput.oninput = () => {
      S.newLabel = labelInput.value;
    };
    const agentSelect = document.createElement("select");
    agentSelect.className = "rename";
    agentSelect.title = t("newSessionAgent");
    const agentChoices = ["\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406", "\u4FE1\u7BB1\u8C03\u5EA6", "\u503C\u73ED\u8C03\u5EA6"];
    for (const agent of agentChoices) {
      const option = document.createElement("option");
      option.value = agent;
      option.textContent = agent;
      agentSelect.appendChild(option);
    }
    if (!agentChoices.includes(S.newAgent)) S.newAgent = "\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406";
    agentSelect.value = S.newAgent;
    agentSelect.onchange = () => {
      S.newAgent = agentSelect.value;
    };
    const create = button2(S.newBusy ? t("creating") : t("newSession"), "primary", () => void submitNewSession(task, key, list, dir));
    create.disabled = S.newBusy;
    const cancel = button2(t("cancel"), "", () => {
      if (S.newBusy) return;
      S.newFor = "";
      S.newError = "";
      renderDetail();
    });
    cancel.disabled = S.newBusy;
    if (S.newError) {
      const err = document.createElement("div");
      err.className = "orphan";
      err.textContent = S.newError;
      box.appendChild(err);
    }
    box.append(titleInput, labelInput, agentSelect, create, cancel);
    setTimeout(() => {
      try {
        titleInput.focus();
      } catch {
      }
    }, 0);
    return box;
  }
  async function submitNewSession(task, key, list, dir) {
    if (S.newBusy) return;
    const directory = dir || groupDirectory(list);
    if (!directory) {
      toast(t("noDirectory"), "error");
      return;
    }
    const title = String(S.newTitle || "").trim() || `${task.id} \xB7 ${t("newSession")}`;
    const label = String(S.newLabel || "").trim();
    const agent = S.newAgent || "\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406";
    S.newBusy = true;
    S.newError = "";
    renderDetail();
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/task-worker",
        body: JSON.stringify({
          taskId: task.id,
          session: S.me,
          title,
          directory,
          agent,
          ...label ? { label } : {},
          expectRev: task.rev
        })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true || !data.sessionId) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    if (!code) {
      const sessionId = String(data.sessionId);
      S.newBusy = false;
      S.newFor = "";
      S.newTitle = "";
      S.newLabel = "";
      S.newAgent = "\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406";
      S.newError = "";
      S.newCreated = null;
      toast(t("sessionCreated"), "success");
      await loadBoard(false);
      try {
        await gotoSession(sessionId);
      } catch (error) {
        toast(String(error && error.code || error && error.message || "ERR"), "error");
      }
      return;
    }
    S.newBusy = false;
    S.newCreated = null;
    if (data && data.sessionId && code !== "duplicate-session") {
      S.newCreated = {
        sessionId: String(data.sessionId),
        directory: String(data.directory || directory),
        code
      };
      S.newError = "";
    } else {
      S.newError = code + (detail ? " \xB7 " + detail : "");
    }
    const message = S.newCreated ? t("orphanSession") + " \xB7 " + S.newCreated.sessionId : S.newError;
    toast(message, "error");
    renderDetail();
  }
  function groupHeader(task, group, hasCoord) {
    const key = group.key;
    const row = document.createElement("div");
    row.className = "group" + (hasCoord ? " coord" : "");
    const open = S.expanded.has(key);
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = open ? "\u25BE" : "\u25B8";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = group.label;
    if (hasCoord) {
      const tag = document.createElement("span");
      tag.className = "tag coord";
      tag.textContent = t("coordGroup");
      name.appendChild(tag);
    }
    const state = document.createElement("span");
    state.className = "state";
    paintGroupState(state, group.list);
    S.groupNodes.push({ el: state, list: group.list });
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "group-toggle";
    toggle.append(caret, name, state);
    toggle.onclick = () => {
      if (S.expanded.has(key)) S.expanded.delete(key);
      else S.expanded.add(key);
      if (S.newFor === newSessionKey(task, key)) S.newFor = "";
      renderDetail();
    };
    const dir = groupDirectory(group.list);
    const canCreate = Boolean(dir);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn accent group-add";
    add.textContent = "+";
    add.title = !dir ? t("noDirectory") : t("newSession");
    add.setAttribute("aria-label", add.title);
    add.disabled = !canCreate;
    add.onclick = (event) => {
      event.stopPropagation();
      if (!canCreate) {
        toast(add.title, "error");
        return;
      }
      if (S.newBusy) return;
      if (S.newCreated) {
        toast(t("orphanSession"), "error");
        return;
      }
      const nk = newSessionKey(task, key);
      if (S.newFor === nk) {
        S.newFor = "";
        S.newError = "";
        renderDetail();
        return;
      }
      S.newFor = nk;
      S.newTitle = `${task.id} \xB7 ${t("newSession")}`;
      S.newLabel = "";
      S.newAgent = "\u5206\u6863\u5F00\u53D1\u4E3B\u4EE3\u7406";
      S.newError = "";
      S.newCreated = null;
      S.expanded.add(key);
      renderDetail();
    };
    row.append(toggle, add);
    return row;
  }
  function infoBlock(label, text, key, task = currentTask()) {
    const openKey = task && key ? task.id + "\0" + key : "";
    const open = Boolean(openKey) && S.infoOpen.has(openKey);
    const box = document.createElement("div");
    box.className = "ledger collapsible" + (open ? " open" : "");
    const head = document.createElement("button");
    head.type = "button";
    head.className = "ledger-head";
    head.setAttribute("aria-expanded", open ? "true" : "false");
    const caret = document.createElement("span");
    caret.className = "ledger-caret";
    caret.textContent = open ? "\u25BE" : "\u25B8";
    const title = document.createElement("span");
    title.className = "dirs-label";
    title.textContent = label;
    const summaryText = String(text || "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) || "";
    const summary = document.createElement("span");
    summary.className = "ledger-summary";
    summary.textContent = summaryText.length > 40 ? summaryText.slice(0, 40).trimEnd() + "\u2026" : summaryText;
    summary.title = summaryText;
    head.append(caret, title, summary);
    head.onclick = () => {
      if (!openKey) return;
      if (S.infoOpen.has(openKey)) S.infoOpen.delete(openKey);
      else S.infoOpen.add(openKey);
      renderDetail();
    };
    box.appendChild(head);
    if (open) {
      const body = document.createElement("div");
      body.className = "info-body";
      body.textContent = text;
      box.appendChild(body);
    }
    return box;
  }
  function updateOperatorEntry() {
    const btn = el2("operator-entry");
    if (!btn) return;
    const mode = operatorEntryMode(S.operators, S.operatorHealth);
    const checked = Boolean(S.operatorHealth && S.operatorHealth.checked === true);
    const hint = " \xB7 " + t("operatorProbeHint");
    btn.hidden = false;
    if (mode.mode === "jump") {
      const openSession = () => {
        void gotoSession(mode.sessionId).catch((error) => toast(String(error && error.code || "ERR"), "error"));
      };
      btn.textContent = t("operatorEntry");
      if (checked) {
        btn.title = t("operatorEntryTitle");
        btn.setAttribute("aria-label", t("operatorEntryTitle"));
      } else {
        btn.title = t("operatorEntryTitle") + hint;
        btn.setAttribute("aria-label", t("operatorEntryTitle") + hint);
      }
      btn.disabled = false;
      btn.onclick = openSession;
      return;
    }
    btn.textContent = t("operatorCreate");
    if (checked) {
      btn.title = t("operatorCreateTitle");
      btn.setAttribute("aria-label", t("operatorCreateTitle"));
    } else {
      btn.title = t("operatorCreateTitle") + hint;
      btn.setAttribute("aria-label", t("operatorCreateTitle") + hint);
    }
    btn.disabled = S.operatorBusy;
    btn.onclick = () => void submitOperatorBootstrap();
  }
  async function submitOperatorBootstrap() {
    if (S.operatorBusy) return;
    S.operatorBusy = true;
    updateOperatorEntry();
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/operator-bootstrap",
        body: JSON.stringify({ session: S.me })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    try {
      if (!code) {
        const sessionId = String(data.sessionId || "");
        toast(t("operatorCreated"), "success");
        void gotoSession(sessionId).catch((error) => toast(String(error && error.code || error && error.message || "ERR"), "error"));
        await loadBoard(false);
        return;
      }
      if (code === "operator-exists" && data && data.sessionId) {
        const sessionId = String(data.sessionId);
        await loadBoard(false);
        void gotoSession(sessionId).catch((error) => toast(String(error && error.code || error && error.message || "ERR"), "error"));
        return;
      }
      let message = code + (detail ? " \xB7 " + detail : "");
      if (data && data.sessionId) message += " \xB7 " + t("operatorOrphan") + " " + String(data.sessionId);
      toast(message, "error");
    } finally {
      S.operatorBusy = false;
      updateOperatorEntry();
    }
  }
  function validLinkHref(href) {
    const value = String(href || "");
    return /^https?:\/\//i.test(value) || value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\");
  }
  function startLinksEdit(task) {
    if (S.linksBusy) return;
    if (S.linksEditFor && S.linksEditFor !== task.id) {
      S.linksDraft = [];
      S.linksError = "";
    }
    S.linksEditFor = task.id;
    S.linksDraft = (task.links || []).map((link) => ({
      label: String(link && link.label || ""),
      href: String(link && link.href || "")
    }));
    S.linksError = "";
    renderDetail();
  }
  function linksEditor(task) {
    const box = document.createElement("div");
    box.className = "task-links-editor";
    S.linksDraft.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "task-link-row";
      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.className = "rename";
      labelInput.placeholder = t("linkLabelHint");
      labelInput.title = t("linkLabel");
      labelInput.value = item.label;
      labelInput.disabled = S.linksBusy;
      labelInput.oninput = () => {
        S.linksDraft[index].label = labelInput.value;
      };
      const hrefInput = document.createElement("input");
      hrefInput.type = "text";
      hrefInput.className = "rename";
      hrefInput.placeholder = t("linkHrefHint");
      hrefInput.title = t("linkHref");
      hrefInput.value = item.href;
      hrefInput.disabled = S.linksBusy;
      hrefInput.oninput = () => {
        S.linksDraft[index].href = hrefInput.value;
      };
      const remove = button2(t("removeLink"), "danger", () => {
        if (S.linksBusy) return;
        S.linksDraft.splice(index, 1);
        renderDetail();
      });
      remove.disabled = S.linksBusy;
      row.append(labelInput, hrefInput, remove);
      box.appendChild(row);
    });
    const actions = document.createElement("div");
    actions.className = "task-links-actions";
    const add = button2(t("addLink"), "", () => {
      if (S.linksBusy) return;
      S.linksDraft.push({ label: "", href: "" });
      renderDetail();
    });
    add.disabled = S.linksBusy;
    const save = button2(S.linksBusy ? t("saving") : t("save"), "primary", () => void submitLinks(task));
    save.disabled = S.linksBusy;
    const cancel = button2(t("cancel"), "", () => {
      if (S.linksBusy) return;
      S.linksEditFor = "";
      S.linksDraft = [];
      S.linksError = "";
      renderDetail();
    });
    cancel.disabled = S.linksBusy;
    actions.append(add, save, cancel);
    if (S.linksError) {
      const err = document.createElement("div");
      err.className = "orphan";
      err.textContent = S.linksError;
      box.appendChild(err);
    }
    box.appendChild(actions);
    return box;
  }
  async function submitLinks(task) {
    if (S.linksBusy) return;
    const cleaned = [];
    for (const item of S.linksDraft) {
      const label = String(item && item.label || "").trim();
      const href = String(item && item.href || "").trim();
      if (!label || label.length > 80 || !href || href.length > 1e3 || !validLinkHref(href)) {
        S.linksError = t("linkInvalid");
        renderDetail();
        return;
      }
      cleaned.push({ label, href });
    }
    if (cleaned.length > 20) {
      S.linksError = t("linkInvalid");
      renderDetail();
      return;
    }
    S.linksBusy = true;
    S.linksError = "";
    renderDetail();
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/task-links",
        body: JSON.stringify({
          taskId: task.id,
          session: S.me,
          links: cleaned,
          expectRev: task.rev
        })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    S.linksBusy = false;
    if (!code) {
      S.linksEditFor = "";
      S.linksDraft = [];
      S.linksError = "";
      toast(t("linksSaved"), "success");
      await loadBoard(false);
      return;
    }
    S.linksError = code + (detail ? " \xB7 " + detail : "");
    toast(S.linksError, "error");
    renderDetail();
  }
  var STATUS_OPTIONS = ["active", "blocked", "done", "dropped"];
  function statusLabel(status) {
    return status === "blocked" ? t("statusBlocked") : t("phase_" + status);
  }
  async function submitStatus(task, status) {
    if (S.statusBusy) return;
    if (task.status === status) return;
    S.statusBusy = true;
    renderDetail();
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/task-status",
        body: JSON.stringify({
          taskId: task.id,
          session: S.me,
          expectRev: task.rev,
          status
        })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    S.statusBusy = false;
    if (code) {
      if (code === "rev-conflict" || code === "record-not-found") await loadBoard(false);
      toast(code + (detail ? " \xB7 " + detail : ""), "error");
      renderDetail();
      return;
    }
    toast(t("statusSaved") + " \xB7 " + statusLabel(status), "success");
    await loadBoard(false);
  }
  async function reorderTasks(fromId, toId) {
    const from = S.ids.indexOf(fromId);
    const to = S.ids.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    const beforeIds = S.ids.slice();
    S.ids.splice(from, 1);
    S.ids.splice(to, 0, fromId);
    render();
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/task-order",
        body: JSON.stringify({ session: S.me, ids: S.ids.slice() })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    if (code) {
      S.ids = beforeIds;
      toast(code + (detail ? " \xB7 " + detail : ""), "error");
      render();
      return;
    }
    await loadBoard(false);
  }
  async function reorderWorkers(task, fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const workerIds = (task.members || []).filter((m) => m && m.sessionId && m.sessionId !== task.coordinator && !m.isLead).map((m) => m.sessionId);
    const from = workerIds.indexOf(fromId);
    const to = workerIds.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    workerIds.splice(from, 1);
    workerIds.splice(to, 0, fromId);
    let res = null;
    let data = null;
    let code = "";
    let detail = "";
    try {
      res = await host.serviceRequest({
        method: "POST",
        path: "/task-workers-order",
        body: JSON.stringify({ taskId: task.id, session: S.me, expectRev: task.rev, workerIds })
      });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true) {
        const err = data && data.error;
        code = typeof err === "string" ? err : err && (err.code || err.error) || "ERR";
        detail = data && data.detail ? String(data.detail) : "";
      }
    } catch (error) {
      code = String(error && error.code || error && error.message || "ERR");
    }
    if (code) {
      if (code === "rev-conflict" || code === "record-not-found") await loadBoard(false);
      toast(code + (detail ? " \xB7 " + detail : ""), "error");
      return;
    }
    await loadBoard(false);
  }
  function graphOpenSession(sessionId) {
    void gotoSession(sessionId).catch(
      (error) => toast(String(error && error.code || error && error.message || "ERR"), "error")
    );
  }
  function graphNodeStatus(node) {
    if (!node) return "unknown";
    const state = stateOf({ sessionId: node.sessionId });
    return graphStatusFromState(node, state, node.role);
  }
  function graphStatusKey(status) {
    if (status === "run") return "graphRunning";
    if (status === "wait") return "graphWaiting";
    if (status === "done") return "graphDone";
    if (status === "failed") return "graphFailed";
    if (status === "unknown") return "graphUnknown";
    return "graphIdle";
  }
  async function loadTaskGraph(task, force = false) {
    if (!task || !task.id) return;
    if (typeof host.serviceRequest !== "function") {
      S.graph = { taskId: task.id, loading: false, error: "no-service-api", at: 0, data: null };
      if (S.detailTab === "graph") renderDetail();
      return;
    }
    const same = S.graph.taskId === task.id;
    if (!force && same && (S.graph.loading || S.graph.data)) return;
    const seq = ++S.graphSeq;
    S.graph = {
      taskId: task.id,
      loading: true,
      error: "",
      at: same ? S.graph.at : 0,
      data: same ? S.graph.data : null
    };
    if (S.detailTab === "graph") renderDetail();
    let res = null;
    let data = null;
    let err = "";
    try {
      res = await host.serviceRequest({ method: "GET", path: "/task-graph", query: { task: task.id } });
      const text = typeof res?.body === "string" ? res.body : "";
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res || res.status < 200 || res.status >= 300 || !data || data.ok !== true || !data.lead) {
        const raw = data && data.error;
        const detail = data && data.detail ? String(data.detail) : "";
        const code = typeof raw === "string" ? raw : raw && (raw.code || raw.error) || "status " + (res && res.status);
        err = code + (detail ? " \xB7 " + detail : "");
      }
    } catch (error) {
      err = String(error && error.code || error && error.message || "ERR");
    }
    const cur = currentTask();
    if (!cur || cur.id !== task.id) return;
    if (seq !== S.graphSeq) return;
    S.graph = {
      taskId: task.id,
      loading: false,
      error: err,
      at: err ? 0 : Date.now(),
      data: err ? same ? S.graph.data : null : data
    };
    if (S.detailTab === "graph") renderDetail();
  }
  function renderTaskGraph(box, task) {
    const wrap = document.createElement("div");
    wrap.className = "graph";
    const g = S.graph && S.graph.taskId === task.id ? S.graph : null;
    const data = g && g.data ? g.data : null;
    const bar = document.createElement("div");
    bar.className = "graph-bar";
    const mkCheck = (label, checked, onChange) => {
      const lab = document.createElement("label");
      lab.className = "graph-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(checked);
      input.onchange = () => {
        onChange(Boolean(input.checked));
        renderDetail();
      };
      const span = document.createElement("span");
      span.textContent = label;
      lab.append(input, span);
      return lab;
    };
    bar.append(
      mkCheck(t("graphOnlyRunning"), S.graphOnlyRunning, (value) => {
        S.graphOnlyRunning = value;
      }),
      mkCheck(t("graphShowHistory"), S.graphShowHistory, (value) => {
        S.graphShowHistory = value;
      })
    );
    const countEl = document.createElement("span");
    countEl.className = "graph-count";
    bar.appendChild(countEl);
    wrap.appendChild(bar);
    const now = Date.now();
    const statusOf = (node) => graphNodeStatus(node);
    const treeOpts = { statusOf, now, onlyRunning: S.graphOnlyRunning, showHistory: S.graphShowHistory };
    let dataReady = false;
    let groups = [];
    let leadVisible = false;
    let leadRows = [];
    const visibleRows = [];
    if (data && data.lead) {
      dataReady = true;
      const lead = data.lead;
      const leadStatus = statusOf(lead);
      leadRows = flattenGraphTree(filterGraphTree(lead.children || [], treeOpts));
      leadVisible = !S.graphOnlyRunning || leadStatus === "run" || leadStatus === "wait" || leadRows.length > 0;
      const workersData = Array.isArray(data.workers) ? data.workers : [];
      for (const worker of workersData) {
        const workerStatus = statusOf(worker);
        const rows = flattenGraphTree(filterGraphTree(worker.children || [], treeOpts));
        const visible = S.graphOnlyRunning ? workerStatus === "run" || workerStatus === "wait" || rows.length > 0 : true;
        if (!visible) continue;
        const collapsed = S.graphClosed.has(worker.sessionId);
        const hiddenCounts = collapsed ? graphStatusCounts(rows) : { running: 0, waiting: 0 };
        groups.push({ worker, workerStatus, rows, collapsed, hiddenCounts });
        if (!collapsed) for (const row of rows) visibleRows.push(row);
      }
      for (const row of leadRows) visibleRows.push(row);
    }
    const counts = graphStatusCounts(visibleRows);
    countEl.textContent = t("graphCount")(counts.running, counts.waiting);
    if (!g) {
      const loading = document.createElement("div");
      loading.className = "graph-empty";
      loading.textContent = t("graphLoading");
      wrap.appendChild(loading);
      box.appendChild(wrap);
      return;
    }
    if (g.error && !data) {
      const err = document.createElement("div");
      err.className = "graph-error";
      err.textContent = t("graphLoadFailed") + ": " + g.error;
      wrap.appendChild(err);
      wrap.appendChild(button2(t("graphRetry"), "accent", () => void loadTaskGraph(task, true)));
      box.appendChild(wrap);
      return;
    }
    if (!dataReady) {
      const empty = document.createElement("div");
      empty.className = "graph-empty";
      empty.textContent = data && data.lead ? t("graphEmpty") : t("graphLoading");
      wrap.appendChild(empty);
      box.appendChild(wrap);
      return;
    }
    if (data.degraded) {
      const deg = document.createElement("div");
      deg.className = "graph-degraded";
      deg.textContent = t("graphDegraded");
      wrap.appendChild(deg);
    }
    if (g.error) {
      const err = document.createElement("div");
      err.className = "graph-error";
      err.textContent = t("graphLoadFailed") + ": " + g.error;
      err.appendChild(button2(t("graphRetry"), "accent", () => void loadTaskGraph(task, true)));
      wrap.appendChild(err);
    }
    const tree = document.createElement("div");
    tree.className = "graph-tree";
    const makeDot = (status) => {
      const dot = document.createElement("span");
      dot.className = "graph-dot";
      dot.dataset.state = status;
      dot.setAttribute("aria-hidden", "true");
      return dot;
    };
    const makeStatus = (status) => {
      const st = document.createElement("span");
      st.className = "graph-status";
      st.dataset.state = status;
      st.textContent = t(graphStatusKey(status));
      return st;
    };
    const renderSubRows = (container, rows) => {
      for (const row of rows) {
        const node = row.node;
        const rowEl = document.createElement("div");
        rowEl.className = "graph-row" + (row.history ? " hist" : "") + (row.ancestorOnly ? " ancestor" : "") + (S.graphSelected === node.sessionId ? " selected" : "");
        rowEl.dataset.session = node.sessionId;
        if (row.depth > 0) rowEl.style.marginInlineStart = row.depth * 12 + "px";
        rowEl.title = [node.agent, node.model, node.directory, node.sessionId, t("graphOpenHint")].filter(Boolean).join(" \xB7 ");
        const title = document.createElement("span");
        title.className = "graph-row-title";
        title.textContent = node.title || node.agent || node.sessionId;
        const badge = document.createElement("span");
        badge.className = "graph-badge";
        badge.textContent = agentBadge(node.agent);
        rowEl.append(makeDot(row.status), title, badge, makeStatus(row.status));
        rowEl.onclick = () => {
          S.graphSelected = node.sessionId;
          for (const el3 of box.querySelectorAll(".graph-row.selected")) el3.classList.remove("selected");
          rowEl.classList.add("selected");
        };
        rowEl.ondblclick = (event) => {
          event.preventDefault();
          graphOpenSession(node.sessionId);
        };
        container.appendChild(rowEl);
      }
    };
    if (leadVisible) {
      const lead = data.lead;
      const leadStatus = statusOf(lead);
      const card = document.createElement("div");
      card.className = "graph-lead";
      card.title = [lead.agent, lead.model, lead.directory, t("graphOpenHint")].filter(Boolean).join(" \xB7 ");
      const text = document.createElement("span");
      text.className = "graph-lead-title";
      text.textContent = t("graphLeadSession");
      const badge = document.createElement("span");
      badge.className = "graph-badge lead";
      badge.textContent = t("graphLeadBadge");
      card.append(makeDot(leadStatus), text, badge, makeStatus(leadStatus));
      card.ondblclick = (event) => {
        event.preventDefault();
        graphOpenSession(lead.sessionId);
      };
      tree.appendChild(card);
      if (leadRows.length) {
        const leadRowsEl = document.createElement("div");
        leadRowsEl.className = "graph-children graph-lead-children";
        renderSubRows(leadRowsEl, leadRows);
        tree.appendChild(leadRowsEl);
      }
    }
    if (groups.length) {
      const stem = document.createElement("div");
      stem.className = "graph-stem";
      tree.appendChild(stem);
      const groupsEl = document.createElement("div");
      groupsEl.className = "graph-groups";
      for (const group of groups) {
        const worker = group.worker;
        const groupEl = document.createElement("div");
        groupEl.className = "graph-group";
        const head = document.createElement("div");
        head.className = "graph-group-head";
        head.title = [worker.project, worker.directory, worker.model, t("graphOpenHint")].filter(Boolean).join(" \xB7 ");
        const caret = document.createElement("span");
        caret.className = "graph-caret";
        caret.textContent = group.collapsed ? "\u25B8" : "\u25BE";
        const name = document.createElement("span");
        name.className = "graph-group-name";
        name.textContent = worker.title || worker.label || worker.sessionId;
        const badge = document.createElement("span");
        badge.className = "graph-badge";
        badge.textContent = t("graphOrchestrator");
        head.append(caret, makeDot(group.workerStatus), name, badge);
        if (group.collapsed && (group.hiddenCounts.running > 0 || group.hiddenCounts.waiting > 0)) {
          const parts = [];
          if (group.hiddenCounts.running > 0) parts.push(t("graphRunning") + " " + group.hiddenCounts.running);
          if (group.hiddenCounts.waiting > 0) parts.push(t("graphWaiting") + " " + group.hiddenCounts.waiting);
          const hint = document.createElement("span");
          hint.className = "graph-group-active" + (group.hiddenCounts.running === 0 ? " wait" : "");
          hint.textContent = parts.join(" \xB7 ");
          head.appendChild(hint);
        }
        head.appendChild(makeStatus(group.workerStatus));
        let clickTimer = 0;
        head.onclick = () => {
          clearTimeout(clickTimer);
          clickTimer = setTimeout(() => {
            if (S.graphClosed.has(worker.sessionId)) S.graphClosed.delete(worker.sessionId);
            else S.graphClosed.add(worker.sessionId);
            renderDetail();
          }, 220);
        };
        head.ondblclick = (event) => {
          clearTimeout(clickTimer);
          event.preventDefault();
          graphOpenSession(worker.sessionId);
        };
        groupEl.appendChild(head);
        if (!group.collapsed && group.rows.length) {
          const rowsEl = document.createElement("div");
          rowsEl.className = "graph-children";
          renderSubRows(rowsEl, group.rows);
          groupEl.appendChild(rowsEl);
        }
        groupsEl.appendChild(groupEl);
      }
      tree.appendChild(groupsEl);
    }
    if (!groups.length && !leadRows.length) {
      const empty = document.createElement("div");
      empty.className = "graph-empty";
      empty.textContent = t("graphEmpty");
      tree.appendChild(empty);
    }
    wrap.appendChild(tree);
    box.appendChild(wrap);
  }
  function renderDetail() {
    const box = el2("detail");
    if (!box) return;
    const scroll = box.scrollTop;
    box.replaceChildren();
    S.stateNodes = [];
    S.groupNodes = [];
    if (S.loadError) {
      const err = document.createElement("div");
      err.className = "warn";
      err.textContent = t("errors") + ": " + S.loadError;
      box.appendChild(err);
    }
    if (S.errors.length) {
      const errBox = document.createElement("div");
      errBox.className = "warn";
      errBox.textContent = t("errors") + " (" + S.errors.length + ")";
      for (const row of S.errors) {
        const line = document.createElement("div");
        line.className = "row-sub";
        line.textContent = (row.file || "?") + ": " + (row.error || "");
        errBox.appendChild(line);
      }
      box.appendChild(errBox);
    }
    const task = currentTask();
    if (!task) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = S.ids.length ? t("pick") : t("none");
      box.appendChild(empty);
      box.scrollTop = scroll;
      return;
    }
    if (S.linksEditFor && S.linksEditFor !== task.id) {
      S.linksEditFor = "";
      S.linksDraft = [];
      S.linksError = "";
    }
    if (S.workerMenuFor && S.workerMenuTaskId !== task.id) resetWorkerMenu();
    const head = document.createElement("div");
    head.className = "head";
    const name = document.createElement("span");
    name.className = "head-name";
    name.textContent = task.title || task.id;
    head.appendChild(name);
    const idBadge = document.createElement("span");
    idBadge.className = "tag id";
    idBadge.textContent = task.id;
    head.appendChild(idBadge);
    const phaseTag = document.createElement("span");
    phaseTag.className = "tag";
    phaseTag.textContent = task.status === "blocked" ? t("statusBlocked") : t("phase_" + taskPhase(task));
    head.appendChild(phaseTag);
    const statusBar = document.createElement("span");
    statusBar.className = "status-bar";
    for (const choice of STATUS_OPTIONS) {
      const statusBtn = button2(statusLabel(choice), "tiny" + (task.status === choice ? " active" : ""), () => void submitStatus(task, choice));
      statusBtn.dataset.status = choice;
      statusBtn.disabled = S.statusBusy;
      statusBar.appendChild(statusBtn);
    }
    head.appendChild(statusBar);
    if (isMine(task)) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = t("you");
      head.appendChild(tag);
    }
    box.appendChild(head);
    const detailTabs = document.createElement("div");
    detailTabs.className = "detail-tabs";
    const makeDetailTab = (id, label) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "detail-tab" + (S.detailTab === id ? " active" : "");
      tab.textContent = label;
      tab.onclick = () => {
        if (S.detailTab === id) return;
        S.detailTab = id;
        if (id === "graph" && (S.graph.taskId !== task.id || !S.graph.data)) void loadTaskGraph(task);
        renderDetail();
      };
      return tab;
    };
    detailTabs.append(makeDetailTab("detail", t("tabDetail")), makeDetailTab("graph", t("tabGraph")));
    box.appendChild(detailTabs);
    if (S.detailTab === "graph") {
      if (S.graph.taskId !== task.id) {
        setTimeout(() => {
          const cur = currentTask();
          if (cur && cur.id === task.id && S.detailTab === "graph") void loadTaskGraph(cur);
        }, 0);
      }
      renderTaskGraph(box, task);
      box.scrollTop = scroll;
      return;
    }
    if (task.statusLine) {
      const line = document.createElement("div");
      line.className = "statusline";
      line.textContent = task.statusLine;
      box.appendChild(line);
    }
    if (task.goal) box.appendChild(infoBlock(t("goal"), task.goal, "goal", task));
    if (task.acceptance) box.appendChild(infoBlock(t("acceptance"), task.acceptance, "acceptance", task));
    if (task.constraints.length) box.appendChild(infoBlock(t("constraints"), task.constraints.map((c) => "\xB7 " + c).join("\n"), "constraints", task));
    const members = task.members || [];
    if (!members.length) {
      const warn = document.createElement("div");
      warn.className = "warn";
      warn.textContent = t("noPeers") || "";
      box.appendChild(warn);
    } else {
      const groups = groupMembers(members);
      const entries = [...groups.values()].map((group) => {
        const hasCoord = Boolean(task.coordinator) && group.list.some((m) => m.sessionId === task.coordinator);
        const st = groupState(group.list);
        const rank = hasCoord ? 0 : st === "running" || st === "running-child" ? 1 : st === "waiting" ? 2 : st === "failed" ? 3 : st === "done" ? 4 : 5;
        return { ...group, hasCoord, rank };
      });
      entries.sort((a, b) => a.rank - b.rank);
      const buckets = /* @__PURE__ */ new Map();
      for (const entry of entries) {
        const projectKey = entry.project.key || "";
        if (!buckets.has(projectKey)) buckets.set(projectKey, { key: projectKey, label: entry.project.label || t("noFolder"), entries: [] });
        buckets.get(projectKey).entries.push(entry);
      }
      for (const bucket of buckets.values()) {
        box.appendChild(projectHeader(bucket));
        if (S.collapsedProjects.has(bucket.key)) continue;
        for (const entry of bucket.entries) {
          const ordered = [...entry.list].sort((a, b) => (b.sessionId === task.coordinator ? 1 : 0) - (a.sessionId === task.coordinator ? 1 : 0));
          box.appendChild(groupHeader(task, entry, entry.hasCoord));
          if (S.newFor === newSessionKey(task, entry.key)) {
            box.appendChild(newSessionEditor(task, entry.key, entry.list, groupDirectory(entry.list)));
          }
          if (!S.expanded.has(entry.key)) continue;
          const grid = document.createElement("div");
          grid.className = "members";
          for (const member of ordered) grid.appendChild(memberRow(task, member, entry.key));
          box.appendChild(grid);
        }
      }
    }
    const section = document.createElement("section");
    section.className = "task-links";
    const linksHead = document.createElement("div");
    linksHead.className = "task-links-head";
    const heading = document.createElement("div");
    heading.className = "task-links-title";
    heading.textContent = t("links");
    linksHead.appendChild(heading);
    if (S.linksEditFor !== task.id) {
      linksHead.appendChild(button2(t("manageLinks"), "accent", () => startLinksEdit(task)));
    }
    section.appendChild(linksHead);
    if (S.linksEditFor === task.id) {
      section.appendChild(linksEditor(task));
    } else if (task.links.length) {
      const list = document.createElement("div");
      list.className = "task-links-list";
      for (const link of task.links) {
        const href = String(link && link.href || "");
        if (!validLinkHref(href)) continue;
        const a = document.createElement("a");
        a.className = "task-link";
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = href;
        const icon2 = document.createElement("span");
        icon2.className = "task-link-icon";
        icon2.setAttribute("aria-hidden", "true");
        icon2.textContent = "\u2197";
        const text = document.createElement("span");
        text.className = "task-link-label";
        text.textContent = link.label || href;
        a.append(icon2, text);
        a.onclick = (event) => {
          if (typeof host.openUrl === "function") {
            event.preventDefault();
            void Promise.resolve(host.openUrl(href)).catch(() => {
            });
          }
        };
        list.appendChild(a);
      }
      section.appendChild(list);
    } else {
      const empty = document.createElement("div");
      empty.className = "task-links-empty";
      empty.textContent = t("linkEmpty");
      section.appendChild(empty);
    }
    box.appendChild(section);
    box.scrollTop = scroll;
  }
  function render() {
    renderTabs();
    renderList();
    renderDetail();
    tickStates();
  }
  function syncCurrentSession(session) {
    const id = session && typeof session.id === "string" ? session.id : "";
    if (!id || id === S.me) return;
    S.me = id;
    S.newFor = "";
    S.newTitle = "";
    S.newLabel = "";
    S.newError = "";
    S.newCreated = null;
    S.linksEditFor = "";
    S.linksDraft = [];
    S.linksError = "";
    S.workerMenuFor = "";
    S.workerMenuTaskId = "";
    S.workerLabel = "";
    S.workerProject = "";
    S.workerDirectory = "";
    S.workerError = "";
    S.workerRemoveConfirm = false;
    S.dragTaskId = null;
    S.dragId = null;
    S.dragGroupKey = null;
    if (S.mounted) render();
  }
  host.onReady((ctx) => {
    applyHostReady(ctx, document.documentElement);
    document.documentElement.dataset.theme = ctx.theme.mode;
    S.loc = String(ctx.locale || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
    if (ctx.session && ctx.session.id) S.me = ctx.session.id;
    const setText2 = (id, text) => {
      const node = el2(id);
      if (node) node.textContent = text;
    };
    setText2("app-title", t("tasks"));
    setText2("refresh", t("refresh"));
    setText2("sort-label", t("sort"));
    updateOperatorEntry();
    const sortEl = el2("sort");
    if (sortEl) {
      if (sortEl.options[0]) sortEl.options[0].textContent = t("manual");
      if (sortEl.options[1]) sortEl.options[1].textContent = t("name");
      if (sortEl.options[2]) sortEl.options[2].textContent = t("members");
    }
    const searchEl = el2("search");
    if (searchEl) searchEl.placeholder = t("search");
    if (S.mounted) return;
    S.mounted = true;
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !S.workerMenuFor || S.workerBusy) return;
      resetWorkerMenu();
      renderDetail();
    });
    if (!S.ticker) S.ticker = setInterval(tickStates, 1e3);
    const refreshEl = el2("refresh");
    if (refreshEl) {
      refreshEl.onclick = () => {
        void loadBoard(true).then(() => {
          const cur = currentTask();
          if (S.detailTab === "graph" && cur) void loadTaskGraph(cur, true);
          setTimeout(() => {
            void loadBoard(false).then(() => refreshHost()).then(() => {
              const now = currentTask();
              if (S.detailTab === "graph" && now) void loadTaskGraph(now, true);
            });
          }, 800);
        });
      };
    }
    const toggle = el2("search-toggle");
    if (toggle) {
      toggle.onclick = () => {
        const top = document.querySelector(".top");
        if (!top) return;
        top.classList.toggle("search-open");
        if (top.classList.contains("search-open") && searchEl) searchEl.focus();
      };
    }
    if (searchEl) {
      searchEl.oninput = (event) => {
        S.query = event.target.value;
        const list = visibleTasks();
        if (S.selected && !list.some((task) => task.id === S.selected)) S.selected = list[0] ? list[0].id : null;
        render();
      };
    }
    if (sortEl) {
      sortEl.onchange = (event) => {
        S.sort = event.target.value;
        render();
      };
    }
    const boot = async () => {
      await loadBoard(false);
      await refreshHost();
      render();
    };
    void boot();
    if (!S.fallbackTimer) {
      S.fallbackTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        void (async () => {
          await loadBoard(false);
          await refreshHost();
          const cur = currentTask();
          if (S.detailTab === "graph" && cur) await loadTaskGraph(cur, true);
        })();
      }, FALLBACK_MS);
    }
  });
  if (typeof host.onSession === "function") host.onSession(syncCurrentSession);
})();

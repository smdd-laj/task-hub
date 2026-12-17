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

  // panel/src.js
  var host = connectHost();
  var el2 = (id) => document.getElementById(id);
  var DEFAULT_ROOT = "~/.task-hub/tasks";
  var FILE_TASKS = "~/.task-hub/tasks.json";
  var FILE_SETTINGS = "~/.task-hub/settings.json";
  var FILE_REPOS = "~/.task-hub/repos.json";
  var AUTO_KEY = "taskhub.auto";
  var AUTO_MS = 1500;
  var NEEDS_KEY = "taskhub.needsonly";
  var BOARD_SITE = "http://www.liaojieagentwork.com:11239";
  var BUCKET_MS = 1e4;
  var FILE_BUDGET = {
    "HEAD.md": 8 * 1024,
    "SUMMARY.md": 40 * 1024,
    "RUNBOOK.md": 30 * 1024,
    progress: 40 * 1024
  };
  var DICT = {
    en: {
      tasks: "Tasks",
      auto: "Auto",
      on: "On",
      newTask: "New",
      refresh: "Refresh",
      refreshSizes: "Re-read file sizes",
      search: "Search tasks",
      sort: "Sort",
      manual: "Manual",
      name: "Name",
      members: "Sessions",
      none: "No tasks yet",
      noMatch: "No matching tasks",
      pick: "Pick a task on the left",
      you: "You",
      edit: "Edit",
      addSession: "Add session",
      delete: "Delete",
      confirm: "Click again",
      clearBase: "Clear baseline",
      clearBaseHint: "Remove this execution baseline. Member sessions stay and move to Parallel.",
      clearBaseArmed: (n) => "Confirm " + n + "/3",
      clearBaseDone: "Baseline cleared",
      removeGroup: "Remove group",
      removeGroupHint: "Remove these sessions from this task's roster. The sessions themselves are kept in the sidebar.",
      execEmpty: "No execution worktree yet. Set a baseline branch or open a session in a worktree.",
      progress: "Progress folder",
      copyPath: "Copy path",
      copyDone: "Path copied",
      webBoard: "Web board",
      webBoardHint: "Open this task's detail in the board overview",
      urlCopied: "URL copied",
      external: "external",
      unreadable: "External folder: the panel records and copies the path but does not read its files.",
      readFail: "Cannot read folder",
      noFile: "not found",
      tasksUnreadable: "Cannot read the task roster; loading stopped so it is not overwritten",
      saveFailed: "Saving the task roster failed:",
      taskTooLarge: "This task is too large to save (limit 60000 characters); shorten its notes or member list",
      orderBad: "The roster changed elsewhere; the new order was not saved",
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
      roleMain: "main",
      roleHelper: "helper",
      roleNone: "unset",
      actions: "Actions",
      setMain: "Make main",
      setHelper: "Make helper",
      fillHelpers: "Fill helpers",
      overCap: "over 3",
      noCoord: "No coordinator set",
      copyId: "Copy id",
      copyShort: "Double-click to copy the full session id",
      alias: "Display name",
      setAlias: "Rename",
      tidyTitles: "Tidy titles",
      saving: "Saving...",
      makeCoord: "Create coordinator",
      hintMakeCoord: "Register this folder as a project and create a coordinator session",
      coordRetry: "Open the task and click Create coordinator to retry",
      coordRetrying: "Coordinator creation is being retried in the background",
      hintJump: "Open the coordinator session this task points to",
      hintAdd: "Create a session in this group's worktree and add it to the roster",
      hintSettle: "Overwrite HEAD, archive over-budget files, lift knowledge into RUNBOOK, sort deliverables",
      hintPatrol: "One patrol round: who runs, who can advance, who waits on you",
      needsBadge: (n) => "Waiting on you " + n,
      needsFilter: "Only waiting on you",
      needsFilterHint: "Show only tasks whose last patrol reported something waiting on you",
      needsEmpty: "Nothing is waiting on you",
      needsBadgeHint: (list) => "Waiting on you:\n" + list,
      needsInline: "Waiting on you: ",
      needsMore: (n) => "(+" + n + " more)",
      needsPanelTitle: "Waiting on you",
      activeBadge: "Active",
      activeBadgeHint: (list) => "Active sessions \u2014 click to open:\n" + list,
      activePanelTitle: "Active sessions",
      markDone: "Done",
      markCancel: "Cancel",
      ackDoneToast: "Marked done",
      ackCancelToast: "Cancelled",
      ackStale: "This item changed; reopen the panel",
      openCoord: "Open coordinator session",
      hintSummary: "Ask the coordinator to read everything and answer in six parts",
      hintTidyTitles: "Rename members to project - what it is doing now",
      hintEdit: "Edit name, goal, acceptance and progress folder",
      hintDelete: "Remove this task from the roster; files stay on disk",
      overBudget: "over budget",
      foldFiles: "Show less",
      unfoldFiles: (n) => "Show " + n,
      readerTruncated: "First 200 lines only",
      readerCopy: "Copy all",
      readerClose: "Close",
      dirEmpty: "empty",
      schedule: "Scheduled patrol",
      hintSchedule: "Send the patrol brief to the coordinator on a timer, with a run cap and a stop time",
      scheduleOn: "On",
      scheduleOff: "Off",
      interval: "Every (min)",
      maxRuns: "Max runs (0 = no cap)",
      until: "Stop at",
      scheduleSaved: "Schedule saved",
      scheduleRemoved: "Schedule removed",
      scheduleStopped: "stopped",
      nextRun: (time) => "next " + time,
      runsOf: (a, b) => b > 0 ? a + "/" + b : String(a),
      converge: "Tidy",
      folders: "Folders",
      fileRole: (name) => {
        if (name === "HEAD.md") return "Current state: where things stand, overwritten every round (required)";
        if (name === "SUMMARY.md") return "Timeline of settled conclusions (required)";
        if (name === "RUNBOOK.md") return "How to run it: environment, start, release, build, verify, pitfalls (optional)";
        if (name === "DECISIONS.md") return "Long-lived decisions: why it is built this way (optional)";
        if (name.startsWith("progress/")) return "Each session's own process log, one file per session (required)";
        if (name.startsWith("deliverables/")) return "Finished deliverables: test package, design, DMS draft, checklists (optional)";
        if (name.startsWith("archive/")) return "Archived history, read only (optional)";
        return "";
      },
      convergeHint: (who) => "Ask " + who + " to shrink this file",
      convergeQueued: "Switched to the owner, the tidy-up brief is in its chat box",
      noOwner: "No session owns this file",
      ownerCoord: "the coordinator",
      convergePrompt: (title, dir, name, kind) => kind === "progress" ? "Your progress file " + dir + "/progress/" + name + " is over budget. Compress only your own file: move the earliest half to " + dir + "/archive/" + name + "-<YYYY-MM>.md, keep the latest half plus the pointer line at the top, never drop items that are still open, never turn an undecided judgement into a conclusion. Reply in one line: lines moved and lines kept. Do not touch other sessions progress, HEAD, SUMMARY or DECISIONS." : 'Task "' + title + '": ' + dir + "/" + name + " is over budget. Shrink it per rules/task-collab.md section 8: keep only what is still current, move the older half to " + dir + "/archive/" + name + "-<YYYY-MM>.md, keep the pointer line at the top, never drop settled conclusions or their sources. Reply in one line: what changed and how many lines remain.",
      newSession: "New session",
      newSessionTitle: "Session name",
      newSessionRole: "Role",
      noDirectory: "This group has no absolute path to create in",
      sessionCreated: "Session created",
      creating: "Creating",
      firstMessage: "First message",
      sendNow: "Create and send",
      sent: "Sent",
      sendFailed: "Session created, first message was not sent",
      orphan: "Created but not saved to the roster",
      fillPrompt: (title, dir, member) => 'For task "' + title + '" add helper sessions for the worktree of "' + member + '". Read ' + dir + ' first. Keep each worktree to at most three sessions: one main line plus up to two helpers for small jobs such as reading code, checking a fact, or a quick question. If that worktree has no helper yet, create one with session.create in the same directory, give it a title naming the worktree and the purpose, and send one short first message: task name, progress folder, its own progress-<last 6 of its id>.md, and what to do. Register it in tasks.json members with role: "helper" and log it in ~/.task-hub/state/dispatch/<task-id>.json. If it already has three, say which ones to merge or close instead. Start every message with your own role (main or helper).',
      settle: "Collect and tidy",
      settleQueued: "Switched to the coordinator, the tidy-up brief is in its chat box",
      settlePrompt: (title, dir) => 'Tidy task "' + title + '" now, following rules/task-collab.md section 8, and report only after all four steps.\n\n1. Summarize: read ' + dir + "/HEAD.md and SUMMARY.md, plus RUNBOOK.md and the recently changed progress-*.md when present; overwrite HEAD.md with the current state (<=40 lines: state / doing / blocked / next / sources). Do not append.\n2. Archive SUMMARY.md yourself when it exceeds 300 lines. For a progress-<id>.md over 400 lines, tell the session that owns it to compress and archive its own file; never rewrite another session's progress. Before archiving, lift reusable operating knowledge into RUNBOOK.md (create it when needed) across seven buckets: deployment chain (repo to branch to pipeline to domain, rollback point), environment, git (baseline, worktree, merge order, conflicts), simulator or device runs, build, verification, pitfalls.\n3. Tidy: move finished deliverables scattered in the task folder (test package, design, DMS draft, config change log, checklists, pending replies, message drafts) into " + dir + "/deliverables/ (create it when needed). Move only what is clearly a deliverable; list the uncertain ones for me. Delete nothing.\n4. Report: one line on which files changed, how many lines were archived, and HEAD in three sentences; list anything that needs my decision separately.\n\nCredentials: write where they live, never their value. Do not touch business code, do not commit, push or merge.",
      patrol: "Run a patrol",
      foldAll: "Collapse sessions",
      foldOpen: "Expand sessions",
      addRepo: "Add repo",
      repoAdded: "Repos added",
      repoAllIn: "Every listed repo is already on this task",
      repoNeedPick: "Pick a repo first",
      repoSave: "Add",
      phase_active: "Active",
      phase_done: "Done",
      phase_dropped: "Dropped",
      phaseEmpty: "Nothing on this tab",
      phaseMoved: "Moved",
      patrolPrompt: (title, dir) => 'Run one patrol round for task "' + title + '" as the coordinator. Read C:\\Users\\HUAWEI\\.task-hub\\tasks.json and ' + dir + ', then HEAD.md, SUMMARY.md, and when present RUNBOOK.md and DECISIONS.md, plus only the last three sections of the progress files that changed this round. Sort every member into running / can-advance / needs-user / done. Send only the can-advance ones a four-part message (new info / one checkable action / stop condition / which file to write, with \u3010\u56DE\u8BDD\u3011 and returnResult). Append sourced conclusions to SUMMARY.md. Ask me only on hard boundaries (production change, deleting data, merging master or release, messaging outside systems); settle wording and implementation choices from the records yourself and say what you decided. Move loose deliverables into deliverables/ (create it if needed) before you report. Report every member as "name + full session id". At the end of this round overwrite ' + dir + '/patrol.json with {"version":1,"updatedAt":<ms>,"counts":{"running":n,"canAdvance":n,"needsUser":n,"done":n},"needsUser":[{"title":"one line on what waits on me"}]} so the panel can show it without opening the task; needsUser must list exactly what you are asking me. Before overwriting ' + dir + '/patrol.json, read the existing file and keep its "resolved" array; do not list any needsUser entry whose title matches a resolved entry from the last 7 days, unless fresh evidence shows it is still unresolved (then note it in the title as "previously marked, but ..."). Never overwrite or edit ' + dir + "/buckets.json: it is the board-gen input (lanes progress); patrol counts go only to patrol.json.",
      summarize: "Ask coordinator",
      summaryQueued: "Switched to the coordinator, prompt is in its chat box",
      summaryPrompt: (title, dir) => 'Summarize task "' + title + '" now. Read ' + dir + "/SUMMARY.md and every progress-*.md, then answer in six parts: 1) one-line status, 2) done, 3) in progress, 4) blocked / waiting on whom, 5) pitfalls hit so far with where they live, 6) next three actions. Append settled conclusions to SUMMARY.md with their source; leave open items in the progress files.",
      titlePrompt: (title, dir) => 'Tidy the session names for task "' + title + '". Read tasks.json and ' + dir + ', then for every member set alias to "<short project> - <what it is doing now>": take the short project name from its worktree or directory (for example \u5FAE\u670D\u52A1, \u6536\u94F6\u540E\u7AEF, goframe, cashier, H5), and describe the current concrete job from the newest progress file rather than the opening greeting. Rename the session itself with session_rename when you are sure; skip when the evidence is thin and list those instead. Write the result back to tasks.json and report each change as old -> new with the reason.',
      coord: "coordinator",
      coordGroup: "coordinator here",
      coordShort: "C",
      setCoord: "Make coordinator",
      clearCoord: "Unset coordinator",
      execCoord: "A session under an execution branch cannot be the coordinator",
      compose: "To chat box",
      composed: "Added to the chat box, send it yourself",
      remove: "Remove",
      open: "Open this session",
      gone: "Session not found",
      save: "Save",
      cancel: "Cancel",
      title: "Task name",
      goal: "What it is",
      accept: "Done when",
      folder: "Progress folder",
      folderHint: "Home paths (~/...) are readable. Other paths are recorded only.",
      must: "Name, what it is and done-when are required",
      created: "Task created",
      updated: "Saved",
      added: "Session added",
      already: "Already in this task",
      coordPrefix: "Coordinator \xB7 ",
      coordCreated: "coordinator session created",
      coordFailed: "coordinator session failed:",
      addTo: "Add to",
      close: "Close",
      searchSessions: "Search sessions",
      noSessions: "No sessions found",
      loading: "Loading",
      noPeers: "No session yet",
      newFolder: "Folder",
      thisSession: "this session"
    },
    zh: {
      tasks: "\u4EFB\u52A1",
      auto: "\u81EA\u52A8",
      on: "\u5F00",
      newTask: "\u65B0\u5EFA",
      refresh: "\u5237\u65B0",
      refreshSizes: "\u91CD\u8BFB\u6587\u4EF6\u4F53\u79EF",
      search: "\u641C\u7D22\u4EFB\u52A1",
      sort: "\u6392\u5E8F",
      manual: "\u624B\u52A8",
      name: "\u540D\u79F0",
      members: "\u4F1A\u8BDD\u6570",
      none: "\u8FD8\u6CA1\u6709\u4EFB\u52A1",
      noMatch: "\u6CA1\u6709\u5339\u914D\u7684\u4EFB\u52A1",
      pick: "\u5DE6\u8FB9\u9009\u4E00\u4EF6\u4EFB\u52A1",
      you: "\u4F60\u5728\u91CC\u9762",
      edit: "\u7F16\u8F91",
      addSession: "\u52A0\u4F1A\u8BDD",
      delete: "\u5220\u9664",
      confirm: "\u518D\u70B9\u5220\u9664",
      clearBase: "\u6E05\u9664\u57FA\u7EBF",
      clearBaseHint: "\u6E05\u9664\u8FD9\u6761\u6267\u884C\u57FA\u7EBF\u3002\u6210\u5458\u4F1A\u8BDD\u4FDD\u7559\uFF0C\u5F52\u5230\u300C\u5E76\u884C\u300D\u3002",
      clearBaseArmed: (n) => "\u786E\u8BA4 " + n + "/3",
      clearBaseDone: "\u5DF2\u6E05\u9664\u57FA\u7EBF",
      removeGroup: "\u79FB\u9664\u5206\u7EC4",
      removeGroupHint: "\u628A\u8FD9\u4E9B\u4F1A\u8BDD\u4ECE\u672C\u4EFB\u52A1\u540D\u518C\u79FB\u9664\u3002\u4F1A\u8BDD\u672C\u8EAB\u4E0D\u5220\uFF0C\u4ECD\u7559\u5728\u4FA7\u680F\u3002",
      execEmpty: "\u8FD8\u6CA1\u5EFA\u6267\u884C\u76EE\u5F55\u3002\u5148\u6307\u5B9A\u57FA\u7EBF\u5206\u652F\uFF0C\u6216\u5728\u67D0\u4E2A worktree \u91CC\u5F00\u4F1A\u8BDD\u3002",
      progress: "\u8FDB\u5EA6\u76EE\u5F55",
      copyPath: "\u590D\u5236\u8DEF\u5F84",
      copyDone: "\u8DEF\u5F84\u5DF2\u590D\u5236",
      webBoard: "\u7F51\u9875\u770B\u677F",
      webBoardHint: "\u5728\u6D4F\u89C8\u5668\u6253\u5F00\u8FD9\u4EF6\u4EFB\u52A1\u7684\u770B\u677F\u8BE6\u60C5\u9875\uFF08/board/#task-<id>\uFF09",
      urlCopied: "\u7F51\u5740\u5DF2\u590D\u5236",
      external: "\u5916\u90E8",
      unreadable: "\u5916\u90E8\u76EE\u5F55\uFF1A\u9762\u677F\u53EA\u8BB0\u5F55\u548C\u590D\u5236\u8DEF\u5F84\uFF0C\u4E0D\u8BFB\u53D6\u91CC\u9762\u7684\u6587\u4EF6\u3002",
      readFail: "\u8BFB\u4E0D\u5230\u76EE\u5F55",
      noFile: "\u6587\u4EF6\u4E0D\u5B58\u5728",
      tasksUnreadable: "\u540D\u518C\u8BFB\u53D6\u5931\u8D25\uFF0C\u5DF2\u505C\u6B62\u52A0\u8F7D\u4EE5\u514D\u8986\u76D6",
      saveFailed: "\u4FDD\u5B58\u540D\u518C\u5931\u8D25\uFF1A",
      taskTooLarge: "\u8FD9\u4EF6\u4EFB\u52A1\u592A\u5927\uFF0C\u65E0\u6CD5\u4FDD\u5B58\uFF08\u4E0A\u9650 60000 \u5B57\u7B26\uFF09\uFF0C\u8BF7\u7CBE\u7B80\u8BF4\u660E\u6216\u6210\u5458",
      orderBad: "\u540D\u518C\u5DF2\u5728\u522B\u5904\u6539\u52A8\uFF0C\u8FD9\u6B21\u7684\u6392\u5E8F\u6CA1\u6709\u4FDD\u5B58",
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
      roleMain: "\u4E3B\u7EBF",
      roleHelper: "\u8F85\u52A9",
      roleNone: "\u672A\u6807",
      actions: "\u64CD\u4F5C",
      setMain: "\u8BBE\u4E3A\u4E3B\u7EBF",
      setHelper: "\u8BBE\u4E3A\u8F85\u52A9",
      fillHelpers: "\u8865\u5145\u770B\u677F\u4F1A\u8BDD",
      overCap: "\u8D85\u8FC7\u4E09\u4E2A",
      noCoord: "\u8FD9\u4EF6\u4EFB\u52A1\u8FD8\u6CA1\u8BBE\u534F\u8C03\u4F1A\u8BDD",
      copyId: "\u590D\u5236\u4F1A\u8BDD id",
      copyShort: "\u53CC\u51FB\u590D\u5236\u5B8C\u6574\u4F1A\u8BDD id",
      alias: "\u663E\u793A\u540D",
      setAlias: "\u6539\u6807\u9898",
      tidyTitles: "\u8BA9\u534F\u8C03\u6574\u7406\u6807\u9898",
      saving: "\u4FDD\u5B58\u4E2D\u2026",
      makeCoord: "\u5EFA\u534F\u8C03\u4F1A\u8BDD",
      hintMakeCoord: "\u628A\u76EE\u5F55\u6CE8\u518C\u6210\u9879\u76EE\u5E76\u5EFA\u4E00\u4E2A\u534F\u8C03\u4F1A\u8BDD",
      coordRetry: "\u6253\u5F00\u4EFB\u52A1\u70B9\u300C\u5EFA\u534F\u8C03\u4F1A\u8BDD\u300D\u53EF\u91CD\u8BD5",
      coordRetrying: "\u534F\u8C03\u4F1A\u8BDD\u6B63\u5728\u540E\u53F0\u8865\u5EFA\uFF0C\u7A0D\u7B49",
      hintJump: "\u5207\u5230\u8FD9\u4EF6\u4EFB\u52A1\u8BBE\u5B9A\u7684\u534F\u8C03\u4F1A\u8BDD\uFF0C\u4E0D\u5E26\u63D0\u793A\u8BCD",
      hintAdd: "\u5728\u8FD9\u4E2A\u9879\u76EE\u7EC4\u7684 worktree \u91CC\u65B0\u5EFA\u4F1A\u8BDD\uFF0C\u5E76\u5199\u5165\u540D\u518C",
      hintSettle: "\u8BA9\u534F\u8C03\u8986\u76D6 HEAD\u3001\u5F52\u6863\u8D85\u9650\u6587\u4EF6\u3001\u628A\u64CD\u4F5C\u77E5\u8BC6\u63D0\u5230 RUNBOOK\u3001\u6574\u7406\u6210\u54C1",
      hintPatrol: "\u8DD1\u4E00\u8F6E\u5DE1\u68C0\uFF1A\u8C01\u5728\u8DD1\u3001\u8C01\u53EF\u63A8\u8FDB\u3001\u8C01\u5728\u7B49\u4F60",
      needsBadge: (n) => "\u7B49\u4F60\u5B9A " + n,
      needsFilter: "\u53EA\u770B\u7B49\u4F60\u5B9A",
      needsFilterHint: "\u53EA\u663E\u793A\u4E0A\u4E00\u8F6E\u5DE1\u68C0\u62A5\u4E86\u300C\u7B49\u4F60\u5B9A\u300D\u7684\u4EFB\u52A1",
      needsEmpty: "\u6CA1\u6709\u7B49\u4F60\u5B9A\u7684\u4EFB\u52A1",
      needsBadgeHint: (list) => "\u7B49\u4F60\u5B9A\uFF1A\n" + list,
      needsInline: "\u5F85\u4F60\u5B9A\uFF1A",
      needsMore: (n) => "\uFF08\u8FD8\u6709 " + n + " \u6761\uFF09",
      needsPanelTitle: "\u5F85\u4F60\u51B3\u5B9A",
      activeBadge: "\u6D3B\u8DC3",
      activeBadgeHint: (list) => "\u6D3B\u8DC3\u4F1A\u8BDD \u2014 \u70B9\u51FB\u6253\u5F00\uFF1A\n" + list,
      activePanelTitle: "\u6D3B\u8DC3\u4F1A\u8BDD",
      markDone: "\u5B8C\u6210",
      markCancel: "\u53D6\u6D88",
      ackDoneToast: "\u5DF2\u6807\u8BB0\u5B8C\u6210",
      ackCancelToast: "\u5DF2\u53D6\u6D88",
      ackStale: "\u8FD9\u6761\u5DF2\u88AB\u66F4\u65B0\uFF0C\u8BF7\u91CD\u5F00\u9762\u677F",
      openCoord: "\u6253\u5F00\u534F\u8C03\u4F1A\u8BDD",
      hintSummary: "\u8BA9\u534F\u8C03\u8BFB\u5B8C\u6C47\u603B\uFF0C\u6309\u516D\u6BB5\u56DE\u7B54\u5E76\u66F4\u65B0 SUMMARY",
      hintTidyTitles: "\u628A\u6210\u5458\u663E\u793A\u540D\u6539\u6210\u300C\u9879\u76EE\u7B80\u79F0 - \u6B63\u5728\u505A\u7684\u4E8B\u300D",
      hintEdit: "\u6539\u4EFB\u52A1\u540D\u3001\u76EE\u6807\u3001\u9A8C\u6536\u548C\u8FDB\u5EA6\u76EE\u5F55",
      hintDelete: "\u4ECE\u540D\u518C\u5220\u9664\u8FD9\u4EF6\u4EFB\u52A1\uFF1B\u78C1\u76D8\u4E0A\u7684\u6587\u4EF6\u4E0D\u52A8",
      overBudget: "\u8D85\u9884\u7B97",
      foldFiles: "\u6536\u8D77",
      unfoldFiles: (n) => "\u5C55\u5F00 " + n,
      readerTruncated: "\u53EA\u663E\u793A\u524D 200 \u884C",
      readerCopy: "\u590D\u5236\u5168\u6587",
      readerClose: "\u5173\u95ED",
      dirEmpty: "\u7A7A\u76EE\u5F55",
      schedule: "\u5B9A\u65F6\u5DE1\u68C0",
      hintSchedule: "\u6309\u95F4\u9694\u628A\u5DE1\u68C0\u6307\u4EE4\u53D1\u8FDB\u534F\u8C03\u4F1A\u8BDD\uFF0C\u53EF\u8BBE\u6B21\u6570\u4E0E\u622A\u6B62\u65F6\u95F4",
      scheduleOn: "\u5F00",
      scheduleOff: "\u5173",
      interval: "\u95F4\u9694\uFF08\u5206\u949F\uFF09",
      maxRuns: "\u6700\u591A\u51E0\u6B21\uFF080 \u4E0D\u9650\uFF09",
      until: "\u622A\u6B62\u65F6\u95F4",
      scheduleSaved: "\u5B9A\u65F6\u5DE1\u68C0\u5DF2\u4FDD\u5B58",
      scheduleRemoved: "\u5B9A\u65F6\u5DE1\u68C0\u5DF2\u5220\u9664",
      scheduleStopped: "\u5DF2\u505C",
      nextRun: (time) => "\u4E0B\u6B21 " + time,
      runsOf: (a, b) => b > 0 ? a + "/" + b : String(a),
      converge: "\u6536",
      folders: "\u76EE\u5F55",
      fileRole: (name) => {
        if (name === "HEAD.md") return "\u5F53\u524D\u72B6\u6001\uFF1A\u73B0\u5728\u5230\u54EA\u4E86\uFF0C\u6BCF\u8F6E\u8986\u76D6\u5199\uFF08\u5FC5\u9700\uFF09";
        if (name === "SUMMARY.md") return "\u5DF2\u5B9A\u7ED3\u8BBA\u7684\u65F6\u95F4\u7EBF\uFF08\u5FC5\u9700\uFF09";
        if (name === "RUNBOOK.md") return "\u600E\u4E48\u8BA9\u5B83\u8DD1\u8D77\u6765\uFF1A\u73AF\u5883\u3001\u542F\u52A8\u3001\u53D1\u5E03\u3001\u6784\u5EFA\u3001\u9A8C\u8BC1\u3001\u5751\uFF08\u53EF\u9009\uFF09";
        if (name === "DECISIONS.md") return "\u957F\u671F\u53E3\u5F84\uFF1A\u4E3A\u4EC0\u4E48\u8FD9\u4E48\u5B9A\uFF08\u53EF\u9009\uFF09";
        if (name.startsWith("progress/")) return "\u5404\u4F1A\u8BDD\u7684\u8FC7\u7A0B\u65E5\u5FD7\uFF0C\u4E00\u4E2A\u4F1A\u8BDD\u4E00\u4EFD\uFF08\u5FC5\u9700\uFF09";
        if (name.startsWith("deliverables/")) return "\u6210\u54C1\uFF1A\u63D0\u6D4B\u8D44\u6599\u3001\u65B9\u6848\u3001\u5DE5\u5355\u8349\u7A3F\u3001\u6E05\u5355\uFF08\u53EF\u9009\uFF09";
        if (name.startsWith("archive/")) return "\u5386\u53F2\u539F\u6587\uFF0C\u53EA\u8BFB\uFF08\u53EF\u9009\uFF09";
        return "";
      },
      convergeHint: (who) => "\u8BA9" + who + "\u6536\u655B\u8FD9\u4E2A\u6587\u4EF6",
      convergeQueued: "\u5DF2\u5207\u5230\u6587\u4EF6\u6240\u5C5E\u4F1A\u8BDD\uFF0C\u6536\u655B\u6307\u4EE4\u5728\u8F93\u5165\u6846\u91CC",
      noOwner: "\u627E\u4E0D\u5230\u8FD9\u4E2A\u6587\u4EF6\u6240\u5C5E\u7684\u4F1A\u8BDD",
      ownerCoord: "\u534F\u8C03\u4F1A\u8BDD",
      convergePrompt: (title, dir, name, kind) => kind === "progress" ? "\u4F60\u8FD9\u4EFD progress \u5DF2\u8D85\u9884\u7B97\uFF1A" + dir + "/progress/" + name + "\u3002\u53EA\u538B\u7F29\u4F60\u81EA\u5DF1\u7684\u6587\u4EF6\uFF1A\u628A\u6700\u65E9\u4E00\u534A\u79FB\u8FDB " + dir + "/archive/" + name + "-<YYYY-MM>.md\uFF0C\u6B63\u6587\u7559\u6700\u8FD1\u4E00\u534A\u5E76\u4FDD\u7559\u9876\u90E8\u6307\u9488\u884C\uFF1B\u672A\u95ED\u73AF\u7684\u9879\u4E0D\u8BB8\u5220\uFF0C\u6CA1\u5B9A\u7684\u5224\u65AD\u4E0D\u8BB8\u5199\u6210\u7ED3\u8BBA\u3002\u538B\u5B8C\u56DE\u4E00\u884C\uFF1A\u79FB\u4E86\u591A\u5C11\u884C\u3001\u8FD8\u5269\u591A\u5C11\u884C\u3002\u4E0D\u8981\u52A8\u522B\u4EBA\u7684 progress\uFF0C\u4E5F\u4E0D\u6539 HEAD / SUMMARY / DECISIONS\u3002" : "\u4EFB\u52A1\u300C" + title + "\u300D\u7684 " + dir + "/" + name + " \u5DF2\u8D85\u9884\u7B97\u3002\u6309 rules/task-collab.md \u7B2C\u516B\u8282\u6536\u655B\uFF1A\u53EA\u7559\u5F53\u524D\u6709\u6548\u5185\u5BB9\uFF0C\u628A\u8F83\u65E9\u7684\u4E00\u534A\u79FB\u8FDB " + dir + "/archive/" + name + "-<YYYY-MM>.md\uFF0C\u6B63\u6587\u4FDD\u7559\u9876\u90E8\u6307\u9488\u884C\uFF1B\u5DF2\u5B9A\u7ED3\u8BBA\u4E0E\u51FA\u5904\u4E0D\u8BB8\u4E22\u3002\u538B\u5B8C\u56DE\u4E00\u884C\uFF1A\u6539\u4E86\u4EC0\u4E48\u3001\u73B0\u5728\u5269\u591A\u5C11\u884C\u3002",
      newSession: "\u65B0\u4F1A\u8BDD",
      newSessionTitle: "\u4F1A\u8BDD\u540D",
      newSessionRole: "\u89D2\u8272",
      noDirectory: "\u8FD9\u4E00\u7EC4\u62FF\u4E0D\u5230\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u80FD\u5EFA\u4F1A\u8BDD",
      sessionCreated: "\u5DF2\u5EFA\u4F1A\u8BDD",
      creating: "\u521B\u5EFA\u4E2D",
      firstMessage: "\u521D\u59CB\u6D88\u606F",
      sendNow: "\u5EFA\u4F1A\u8BDD\u5E76\u53D1\u9001",
      sent: "\u5DF2\u53D1\u51FA",
      sendFailed: "\u4F1A\u8BDD\u5DF2\u5EFA\uFF0C\u9996\u6761\u6D88\u606F\u6CA1\u53D1\u51FA\u53BB",
      orphan: "\u4F1A\u8BDD\u5DF2\u5EFA\uFF0C\u4F46\u6CA1\u5199\u8FDB\u540D\u518C",
      fillPrompt: (title, dir, member) => "\u9488\u5BF9\u4EFB\u52A1\u300C" + title + "\u300D\uFF0C\u7ED9\u300C" + member + "\u300D\u6240\u5728\u7684 worktree \u8865\u5145\u8F85\u52A9\u4F1A\u8BDD\u3002\u5148\u8BFB " + dir + '\u3002\u6BCF\u4E2A worktree \u6700\u591A\u4E09\u4E2A\u4F1A\u8BDD\uFF1A\u4E00\u4E2A\u4E3B\u7EBF\u63A8\u8FDB\u4F1A\u8BDD\uFF0C\u53E6\u6709\u81F3\u591A\u4E24\u4E2A\u8F85\u52A9\u4F1A\u8BDD\uFF0C\u4E13\u95E8\u505A\u67E5\u4EE3\u7801\u3001\u6838\u4E8B\u5B9E\u3001\u5C0F\u95EE\u8BE2\u8FD9\u7C7B\u5C0F\u6D3B\u3002\u5982\u679C\u90A3\u4E2A worktree \u8FD8\u6CA1\u6709\u8F85\u52A9\u4F1A\u8BDD\uFF0C\u7528 session.create \u5728\u5B83\u7684\u540C\u76EE\u5F55\u5EFA\u4E00\u4E2A\uFF1A\u6807\u9898\u5199\u660E worktree \u540D\u548C\u7528\u9014\uFF1B\u9996\u6761\u6D88\u606F\u53EA\u5199\u56DB\u6837\u2014\u2014\u4EFB\u52A1\u540D\u3001\u8FDB\u5EA6\u76EE\u5F55\u3001\u5B83\u81EA\u5DF1\u7684 progress-<id\u540E6\u4F4D>.md\u3001\u8981\u5B83\u505A\u4EC0\u4E48\u3002\u5EFA\u5B8C\u5199\u8FDB tasks.json \u7684 members\uFF0C\u5E26 role: "helper"\uFF0C\u5E76\u5728 ~/.task-hub/state/dispatch/<task-id>.json \u8BB0\u4E00\u884C\u3002\u5DF2\u7ECF\u6EE1\u4E09\u4E2A\u7684\uFF0C\u8BF4\u660E\u54EA\u4E9B\u8BE5\u5408\u5E76\u6216\u7ED3\u675F\uFF0C\u4E0D\u8981\u518D\u52A0\u3002\u4F60\u53D1\u51FA\u7684\u6BCF\u6761\u6D88\u606F\u7B2C\u4E00\u884C\u5199\u660E\u81EA\u5DF1\u7684\u89D2\u8272\uFF08\u4E3B\u7EBF\u6216\u8F85\u52A9\uFF09\u3002',
      settle: "\u8BA9\u534F\u8C03\u6536\u62E2",
      settleQueued: "\u5DF2\u5207\u5230\u534F\u8C03\u4F1A\u8BDD\uFF0C\u6536\u62E2\u6307\u4EE4\u5728\u5B83\u7684\u8F93\u5165\u6846\u91CC",
      settlePrompt: (title, dir) => "\u73B0\u5728\u5BF9\u4EFB\u52A1\u300C" + title + "\u300D\u505A\u4E00\u6B21\u6536\u62E2\uFF0C\u6309 rules/task-collab.md \u7B2C\u516B\u8282\u6267\u884C\uFF0C\u56DB\u6B65\u505A\u5B8C\u518D\u56DE\u62A5\u3002\n\n1. \u6C47\u603B\uFF1A\u8BFB " + dir + "/HEAD.md\u3001SUMMARY.md\uFF0C\u6709\u5219\u8BFB RUNBOOK.md \u548C\u6700\u8FD1\u53D8\u5316\u7684 progress-*.md\uFF0C\u628A HEAD.md \u8986\u76D6\u5199\u6210\u5F53\u524D\u72B6\u6001\uFF08\u2264160 \u884C\uFF1A\u72B6\u6001 / \u6B63\u5728\u505A / \u5361\u5728\u54EA / \u4E0B\u4E00\u6B65 / \u51FA\u5904\uFF09\uFF0C\u4E0D\u8FFD\u52A0\u3002\n2. \u5F52\u6863\uFF1ASUMMARY.md \u8D85\u8FC7 300 \u884C\u7531\u4F60\u5F52\u6863\uFF1B\u67D0\u4EFD progress-<id>.md \u8D85\u8FC7 400 \u884C\u7684\uFF0C\u901A\u77E5\u5199\u5B83\u7684\u90A3\u4E2A\u4F1A\u8BDD\u81EA\u5DF1\u538B\u7F29\u5F52\u6863\uFF0C\u4F60\u4E0D\u4EE3\u6539\u522B\u4EBA\u7684 progress\u3002\u5F52\u6863\u524D\u628A\u53EF\u590D\u7528\u7684\u64CD\u4F5C\u77E5\u8BC6\u63D0\u5230 RUNBOOK.md\uFF08\u6309\u9700\u65B0\u5EFA\uFF09\uFF0C\u6309\u4E03\u7C7B\u626B\uFF1A\u90E8\u7F72\u94FE\u6761\uFF08\u4ED3\u2192\u5206\u652F\u2192\u6D41\u6C34\u7EBF\u2192\u57DF\u540D\uFF0C\u56DE\u6EDA\u70B9\uFF09\u3001\u73AF\u5883\u3001git\uFF08\u57FA\u7EBF/worktree/\u5408\u5E76\u987A\u5E8F/\u51B2\u7A81\uFF09\u3001\u6A21\u62DF\u8FD0\u884C\uFF08\u6A21\u62DF\u5668/APK/\u8BBE\u5907\u53F7/\u767B\u5F55\uFF09\u3001\u6784\u5EFA\u3001\u9A8C\u8BC1\u3001\u8E29\u5751\u3002\n3. \u6574\u7406\uFF1A\u628A\u6563\u5728\u4EFB\u52A1\u76EE\u5F55\u91CC\u7684\u6210\u54C1\uFF08\u63D0\u6D4B\u8D44\u6599\u3001\u65B9\u6848\u3001DMS \u5DE5\u5355\u8349\u7A3F\u3001\u914D\u7F6E\u53D8\u66F4\u8BB0\u5F55\u3001\u6E05\u5355\u3001\u5F85\u53D1\u56DE\u590D\u3001\u6C9F\u901A\u6587\u672C\uFF09\u79FB\u8FDB " + dir + "/deliverables/\uFF08\u6309\u9700\u65B0\u5EFA\uFF09\uFF1B\u53EA\u79FB\u52A8\u660E\u786E\u662F\u6210\u54C1\u7684\uFF0C\u62FF\u4E0D\u51C6\u7684\u5217\u51FA\u6765\u95EE\u6211\uFF0C\u4E0D\u5220\u4EFB\u4F55\u6587\u4EF6\u3002\n4. \u56DE\u62A5\uFF1A\u4E00\u884C\u8BF4\u6E05\u6539\u4E86\u54EA\u4E9B\u6587\u4EF6\u3001\u5F52\u6863\u4E86\u591A\u5C11\u884C\u3001HEAD \u73B0\u5728\u7684\u4E09\u53E5\u8BDD\uFF1B\u9700\u8981\u6211\u62CD\u677F\u7684\u5355\u72EC\u5217\u3002\n\n\u51ED\u636E\u53EA\u5199\u4F4D\u7F6E\u4E0D\u5199\u503C\uFF1B\u4E0D\u8981\u52A8\u4E1A\u52A1\u4EE3\u7801\uFF0C\u4E0D\u8981\u63D0\u4EA4\u3001\u63A8\u9001\u3001\u5408\u5E76\u3002",
      patrol: "\u8BA9\u534F\u8C03\u5DE1\u68C0",
      foldAll: "\u4E00\u952E\u6536\u8D77",
      foldOpen: "\u4E00\u952E\u5C55\u5F00",
      addRepo: "\u52A0\u9879\u76EE",
      repoAdded: "\u5DF2\u52A0\u4E0A\u9879\u76EE",
      repoAllIn: "\u540D\u5355\u91CC\u7684\u9879\u76EE\u90FD\u5DF2\u7ECF\u5728\u8FD9\u4EF6\u4EFB\u52A1\u4E0A",
      repoNeedPick: "\u5148\u9009\u4E00\u4E2A\u9879\u76EE",
      repoSave: "\u52A0\u4E0A",
      phase_active: "\u8FDB\u884C\u4E2D",
      phase_done: "\u5DF2\u5B8C\u6210",
      phase_dropped: "\u5DF2\u5E9F\u5F03",
      phaseEmpty: "\u8FD9\u4E2A\u9875\u7B7E\u91CC\u8FD8\u6CA1\u6709\u4EFB\u52A1",
      phaseMoved: "\u5DF2\u5F52\u5230\u8FD9\u4E2A\u9875\u7B7E",
      patrolPrompt: (title, dir) => "\u73B0\u5728\u6309\u4FE1\u7BB1\u8C03\u5EA6\u8DD1\u4E00\u8F6E\u5DE1\u68C0\u4EFB\u52A1\u300C" + title + "\u300D\u3002\u5148\u8BFB C:\\Users\\HUAWEI\\.task-hub\\tasks.json \u548C " + dir + "\uFF0C\u518D\u8BFB HEAD.md / SUMMARY.md\uFF0C\u6709\u5219\u8BFB RUNBOOK.md / DECISIONS.md\uFF0C\u4EE5\u53CA\u672C\u8F6E\u6709\u53D8\u5316\u7684 progress \u7684\u6700\u540E\u4E09\u6BB5\u3002\u5BF9\u6BCF\u4E2A\u6210\u5458\u5206\u5728\u8DD1 / \u53EF\u63A8\u8FDB / \u7B49\u4F60\u5B9A / \u5DF2\u5B8C\u6210\uFF1B\u53EA\u7ED9\u53EF\u63A8\u8FDB\u7684\u53D1\u4E00\u6761\u56DB\u6BB5\u5F0F\u6D88\u606F\uFF08\u65B0\u4FE1\u606F / \u4E00\u4E2A\u53EF\u9A8C\u6536\u52A8\u4F5C / \u505C\u6B62\u6761\u4EF6 / \u5199\u56DE\u8DEF\u5F84\uFF0C\u5E26\u3010\u56DE\u8BDD\u3011\u548C returnResult\uFF09\uFF1B\u6709\u51FA\u5904\u7684\u7ED3\u8BBA\u5199\u8FDB SUMMARY.md\uFF1B\u547D\u4E2D\u786C\u8FB9\u754C\uFF08\u751F\u4EA7\u6539\u52A8\u3001\u5220\u6570\u636E\u3001\u5408\u5E76 master \u6216 release\u3001\u5BF9\u5916\u53D1\u6D88\u606F\uFF09\u624D\u95EE\u6211\uFF0C\u53E3\u5F84\u4E0E\u5B9E\u73B0\u9009\u62E9\u6309\u8BB0\u5F55\u81EA\u5DF1\u5B9A\u5E76\u5199\u660E\u4F9D\u636E\u3002\u987A\u624B\u628A\u6563\u843D\u5728\u76EE\u5F55\u91CC\u7684\u6210\u54C1\u79FB\u8FDB deliverables/\uFF08\u6309\u9700\u65B0\u5EFA\uFF09\u3002\u6210\u5458\u4E00\u5F8B\u62A5\u300C\u540D\u79F0 + \u5B8C\u6574 session id\u300D\u3002\u672C\u8F6E\u6536\u5C3E\u628A\u56DB\u6876\u8BA1\u6570\u4E0E\u7B49\u4F60\u5B9A\u6E05\u5355\u8986\u76D6\u5199\u5230 " + dir + '/patrol.json\uFF0C\u5F62\u5982 {"version":1,"updatedAt":<\u6BEB\u79D2>,"counts":{"running":0,"canAdvance":0,"needsUser":0,"done":0},"needsUser":[{"title":"\u4E00\u53E5\u8BDD\u5361\u70B9"}]}\uFF0C\u9762\u677F\u9760\u5B83\u4E0D\u7528\u70B9\u5F00\u5C31\u80FD\u770B\u5230\uFF1BneedsUser \u53EA\u5217\u4F60\u786E\u5B9E\u5728\u95EE\u6211\u7684\u4E8B\u3002\u8986\u76D6\u5199 ' + dir + '/patrol.json \u524D\u5148\u8BFB\u73B0\u6709\u6587\u4EF6\uFF0C\u4FDD\u7559\u5B83\u7684 "resolved" \u6570\u7EC4\uFF1BneedsUser \u91CC\u51E1\u4E0E\u8FD1 7 \u5929 resolved \u6761\u76EE\u540C\u6807\u9898\u7684\uFF0C\u4E0D\u518D\u5217\u5165\uFF0C\u9664\u975E\u6709\u65B0\u7684\u8BC1\u636E\u8868\u660E\u4ECD\u672A\u89E3\u51B3\uFF08\u90A3\u5C31\u5728\u6807\u9898\u91CC\u6CE8\u660E\u300C\u4E0A\u6B21\u5DF2\u6807\u8BB0\uFF0C\u4F46\u2026\u300D\uFF09\u3002\u4E0D\u8981\u53BB\u6539 ' + dir + "/buckets.json\uFF1A\u5B83\u662F\u770B\u677F\u751F\u6210\u5668\u7684\u8F93\u5165\uFF08lanes \u8FDB\u5EA6\uFF09\uFF0C\u5DE1\u68C0\u8BA1\u6570\u53EA\u5199 patrol.json\u3002",
      summarize: "\u8BA9\u534F\u8C03\u603B\u7ED3",
      summaryQueued: "\u5DF2\u5207\u5230\u534F\u8C03\u4F1A\u8BDD\uFF0C\u63D0\u793A\u8BCD\u5728\u5B83\u7684\u8F93\u5165\u6846\u91CC",
      summaryPrompt: (title, dir) => "\u73B0\u5728\u603B\u7ED3\u4EFB\u52A1\u300C" + title + "\u300D\u3002\u5148\u8BFB " + dir + "/SUMMARY.md \u548C\u6240\u6709 progress-*.md\uFF0C\u7136\u540E\u6309\u516D\u6BB5\u56DE\u7B54\uFF1A1) \u4E00\u53E5\u8BDD\u73B0\u72B6 2) \u5DF2\u5B8C\u6210 3) \u8FDB\u884C\u4E2D 4) \u5361\u4F4F\u7684\u5730\u65B9\u4E0E\u5728\u7B49\u8C01 5) \u5DF2\u7ECF\u8E29\u8FC7\u7684\u5751\u53CA\u5404\u81EA\u4F4D\u7F6E 6) \u63A5\u4E0B\u6765\u4E09\u6B65\u3002\u628A\u5DF2\u5B9A\u7684\u7ED3\u8BBA\u5E26\u51FA\u5904\u8FFD\u52A0\u8FDB SUMMARY.md\uFF0C\u672A\u5B9A\u7684\u7559\u5728\u5404 progress \u6587\u4EF6\u91CC\u3002",
      titlePrompt: (title, dir) => "\u6574\u7406\u4EFB\u52A1\u300C" + title + "\u300D\u4E0B\u6240\u6709\u4F1A\u8BDD\u7684\u540D\u5B57\u3002\u5148\u8BFB tasks.json \u548C " + dir + "\u3002\u5BF9\u6BCF\u4E2A\u6210\u5458\uFF0C\u628A alias \u8BBE\u6210\u300C\u9879\u76EE\u7B80\u79F0 - \u73B0\u5728\u5728\u505A\u4EC0\u4E48\u300D\uFF1A\u9879\u76EE\u7B80\u79F0\u53D6\u5B83\u6240\u5728 worktree \u6216\u76EE\u5F55\u540D\uFF08\u4F8B\u5982 \u5FAE\u670D\u52A1\u3001\u6536\u94F6\u540E\u7AEF\u3001goframe\u3001cashier\u3001H5\uFF09\uFF0C\u5177\u4F53\u4EFB\u52A1\u4ECE\u6700\u65B0\u7684 progress \u6587\u4EF6\u91CC\u770B\uFF0C\u4E0D\u8981\u7167\u6284\u6807\u9898\u5F00\u5934\u90A3\u53E5\u95EE\u5019\u3002\u6709\u628A\u63E1\u65F6\u7528 session_rename \u628A\u4F1A\u8BDD\u672C\u4F53\u4E5F\u6539\u6210\u540C\u6837\u7684\u540D\u5B57\uFF1B\u8BC1\u636E\u4E0D\u8DB3\u7684\u8DF3\u8FC7\u5E76\u5728\u56DE\u62A5\u91CC\u5217\u51FA\u6765\u3002\u6539\u5B8C\u5199\u56DE tasks.json\uFF0C\u5E76\u628A\u6BCF\u5904\u6539\u52A8\u4EE5\u300C\u65E7\u540D \u2192 \u65B0\u540D\uFF08\u4F9D\u636E\uFF09\u300D\u5217\u7ED9\u6211\u3002",
      coord: "\u534F\u8C03",
      coordGroup: "\u534F\u8C03\u6240\u5728",
      coordShort: "\u534F",
      setCoord: "\u6807\u8BC6\u534F\u8C03\u4F1A\u8BDD",
      clearCoord: "\u53D6\u6D88\u534F\u8C03",
      execCoord: "\u6267\u884C\u76EE\u5F55\u91CC\u7684\u4F1A\u8BDD\u4E0D\u80FD\u5F53\u534F\u8C03",
      compose: "\u653E\u5165\u804A\u5929\u6846",
      composed: "\u5DF2\u653E\u5165\u804A\u5929\u6846\uFF0C\u786E\u8BA4\u540E\u81EA\u5DF1\u53D1\u9001",
      remove: "\u79FB\u9664",
      open: "\u6253\u5F00\u8FD9\u4E2A\u4F1A\u8BDD",
      gone: "\u4F1A\u8BDD\u4E0D\u5B58\u5728",
      save: "\u4FDD\u5B58",
      cancel: "\u53D6\u6D88",
      title: "\u4EFB\u52A1\u540D",
      goal: "\u505A\u4EC0\u4E48",
      accept: "\u9A8C\u6536\u662F\u4EC0\u4E48",
      folder: "\u8FDB\u5EA6\u76EE\u5F55",
      folderHint: "\u5BB6\u76EE\u5F55\uFF08~/\u2026\uFF09\u53EF\u8BFB\uFF1B\u5176\u4ED6\u8DEF\u5F84\u53EA\u8BB0\u5F55\uFF0C\u4E0D\u8BFB\u5185\u5BB9\u3002",
      must: "\u4EFB\u52A1\u540D\u3001\u505A\u4EC0\u4E48\u3001\u9A8C\u6536\u90FD\u8981\u586B",
      created: "\u5DF2\u5EFA\u4EFB\u52A1",
      updated: "\u5DF2\u4FDD\u5B58",
      added: "\u5DF2\u52A0\u4F1A\u8BDD",
      already: "\u8FD9\u4E00\u65B9\u5DF2\u7ECF\u5728\u91CC\u9762",
      coordPrefix: "\u534F\u8C03 \xB7 ",
      coordCreated: "\u534F\u8C03\u4F1A\u8BDD\u5DF2\u5EFA",
      coordFailed: "\u534F\u8C03\u4F1A\u8BDD\u6CA1\u5EFA\u6210\uFF1A",
      addTo: "\u52A0\u8FDB",
      close: "\u5173\u95ED",
      searchSessions: "\u641C\u7D22\u4F1A\u8BDD",
      noSessions: "\u6CA1\u8BFB\u5230\u4F1A\u8BDD",
      loading: "\u8BFB\u53D6\u4E2D",
      noPeers: "\u8FD8\u6CA1\u6709\u534F\u4F5C\u65B9",
      newFolder: "\u76EE\u5F55",
      thisSession: "\u672C\u4F1A\u8BDD"
    }
  };
  var S = {
    ids: [],
    tasks: /* @__PURE__ */ new Map(),
    settings: { progressRoot: DEFAULT_ROOT },
    selected: null,
    query: "",
    sort: "manual",
    me: null,
    meTitle: "",
    live: /* @__PURE__ */ new Map(),
    busy: /* @__PURE__ */ new Set(),
    service: /* @__PURE__ */ new Map(),
    subscribed: /* @__PURE__ */ new Set(),
    since: /* @__PURE__ */ new Map(),
    stateNodes: [],
    groupNodes: [],
    expanded: /* @__PURE__ */ new Set(),
    openMenu: null,
    headMenu: false,
    renaming: null,
    lastKey: "",
    ticker: 0,
    loc: "en",
    auto: 0,
    mounted: false,
    formMode: "create",
    formId: null,
    pickQ: "",
    pickRows: [],
    pickProjects: 0,
    newFor: null,
    newTitle: "",
    newText: "",
    newDir: "",
    newRole: "helper",
    newBusy: false,
    newCreated: "",
    saveBusy: false,
    coordBusy: false,
    filesOpen: false,
    schedules: /* @__PURE__ */ new Map(),
    scheduleFor: null,
    scheduleForm: null,
    deleting: null,
    deleteTimer: 0,
    dragId: null,
    dragTaskId: null,
    labels: {},
    catalog: [],
    repoPick: false,
    repoChosen: /* @__PURE__ */ new Set(),
    phase: "active",
    buckets: /* @__PURE__ */ new Map(),
    heads: /* @__PURE__ */ new Map(),
    needsOnly: false,
    bucketSig: "",
    bucketAt: 0,
    sideSig: ""
  };
  var t = (key) => DICT[S.loc] && DICT[S.loc][key] || DICT.en[key] || key;
  function fmtElapsed(ms) {
    const total = Math.max(0, Math.round(ms / 1e3));
    if (total < 60) return total + "s";
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + "m" + (s ? s + "s" : "");
  }
  function refreshBadge() {
    let waiting = 0;
    for (const id of S.ids) {
      const task = S.tasks.get(id);
      if (task) waiting += taskStatus(task).waiting;
    }
    if (typeof host.setBadge === "function") host.setBadge(waiting || null).catch(() => {
    });
  }
  function tickStates() {
    for (const item of S.stateNodes) renderState(item.el, item.member);
    for (const item of S.groupNodes) paintGroupState(item.el, item.list);
    paintTaskDots();
    const task = currentTask();
    if (!task || !boardRepos(task)) return;
    if (S.newFor || S.openMenu || S.renaming || S.headMenu || S.newBusy || S.dragId || S.repoPick) return;
    const sig = repoActivitySig(task);
    if (sig === S.repoActivity) return;
    const box = el2("detail");
    const scroll = box ? box.scrollTop : 0;
    S.repoActivity = sig;
    void renderDetail();
    if (box) box.scrollTop = scroll;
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
  async function readJson(path, fallback) {
    try {
      const { content } = await host.readFile(path);
      const parsed = JSON.parse(content);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch {
      return fallback;
    }
  }
  async function writeJson(path, value) {
    await host.writeFile(path, JSON.stringify(value, null, 2) + "\n");
  }
  function isBoardBuckets(value) {
    return !!value && typeof value === "object" && (value.version === 2 || value.version === 3 || Array.isArray(value.lanes));
  }
  function parseBuckets(value, sourceFile) {
    if (!value || typeof value !== "object") return null;
    if (isBoardBuckets(value)) return null;
    const raw = value.counts && typeof value.counts === "object" ? value.counts : {};
    const num = (v2) => {
      const n = Number(v2);
      return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
    };
    const items = (Array.isArray(value.needsUser) ? value.needsUser : []).map((row) => row && typeof row === "object" ? String(row.title || "") : String(row || "")).map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
    const needsUser = Math.max(num(raw.needsUser), items.length);
    return {
      updatedAt: num(value.updatedAt),
      counts: {
        running: num(raw.running),
        canAdvance: num(raw.canAdvance),
        needsUser,
        done: num(raw.done)
      },
      needsUser: items,
      file: sourceFile || ""
    };
  }
  function needsCount(task) {
    const info = task ? S.buckets.get(task.id) : null;
    return info ? info.counts.needsUser : 0;
  }
  function plainLine(line) {
    let text = String(line || "").trim();
    text = text.replace(/^>\s*/, "");
    text = text.replace(/^#{1,6}\s*/, "");
    text = text.replace(/^([-*+]|\d+[.)])\s+/, "");
    text = text.replace(/^\[[ xX]\]\s*/, "");
    text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
    text = text.replace(/[*_`~]/g, "");
    return text.replace(/\s+/g, " ").trim();
  }
  var HEAD_EMPTY = /^([-—–]|无|暂无|没有|none|n\/a|n\/a\.|tbd)$/i;
  var HEAD_NONE = /^(?:没有|暂无|无)\s*(?:任何)?\s*(?:阻塞|卡点|阻碍|阻塞项)(?=$|[\s。．.，,、；;：:！!？?（(）)])/i;
  var HEAD_NONE_EN = /^(?:none|no\s+blockers?|no\s+blocking\s+issues?|no\s+blockages?)(?!\s+of\b)(?=$|[\s.,;:!?（()）\-—–])/i;
  function headPlaceholder(text) {
    return HEAD_EMPTY.test(text) || HEAD_NONE.test(text) || HEAD_NONE_EN.test(text);
  }
  function headBlocked(content) {
    const lines = String(content || "").split(/\r?\n/);
    let inside = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^#{2,6}\s/.test(trimmed)) {
        inside = /^#{2,6}\s*卡在哪/.test(trimmed);
        continue;
      }
      if (!inside) continue;
      const text = plainLine(trimmed);
      if (!text || headPlaceholder(text)) continue;
      return text.length > 60 ? text.slice(0, 60) + "\u2026" : text;
    }
    return "";
  }
  async function loadSide(force) {
    if (!force && S.bucketAt && Date.now() - S.bucketAt < BUCKET_MS) return false;
    const tasks = S.ids.map((id) => S.tasks.get(id)).filter((task) => task && readable(task));
    const buckets = /* @__PURE__ */ new Map();
    const heads = /* @__PURE__ */ new Map();
    await Promise.all(tasks.map(async (task) => {
      const dir = String(task.progressDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
      const found = await Promise.all([
        readJson(dir + "/patrol.json", null),
        readJson(dir + "/buckets.json", null),
        host.readFile(dir + "/HEAD.md").then((file) => String(file && file.content || "")).catch(() => "")
      ]);
      const parsed = parseBuckets(found[0], "patrol.json") || parseBuckets(found[1], "buckets.json");
      if (parsed) buckets.set(task.id, parsed);
      const line = headBlocked(found[2]);
      if (line) heads.set(task.id, line);
    }));
    S.buckets = buckets;
    S.heads = heads;
    S.bucketAt = Date.now();
    const sig = JSON.stringify([
      tasks.map((task) => [task.id, needsCount({ id: task.id }), buckets.get(task.id) ? buckets.get(task.id).needsUser : null]),
      [...heads]
    ]);
    if (sig === S.sideSig) return false;
    S.sideSig = sig;
    return true;
  }
  async function readRepoLabels() {
    const value = await readJson(FILE_REPOS, { repos: [] });
    const map = {};
    for (const repo of value.repos || []) {
      if (!repo || !repo.label) continue;
      if (repo.alias) map[String(repo.alias)] = String(repo.label);
      if (repo.path) map[normPath(repo.path)] = String(repo.label);
    }
    return map;
  }
  async function readRepoCatalog() {
    const value = await readJson(FILE_REPOS, { repos: [] });
    return (value.repos || []).filter((repo) => repo && repo.alias && repo.path);
  }
  async function readSettings() {
    const value = await readJson(FILE_SETTINGS, {});
    const root = typeof value.progressRoot === "string" && value.progressRoot.startsWith("~/") ? value.progressRoot.replace(/\/+$/, "") : DEFAULT_ROOT;
    return { progressRoot: root };
  }
  function tasksUnreadableError(detail) {
    const error = new Error("tasks.json unreadable: " + detail);
    error.code = "tasks-unreadable";
    return error;
  }
  function fileMissing(error) {
    const code = String(error && (error.code || error.name) || "").toLowerCase();
    const message = String(error && error.message || error || "").toLowerCase();
    if (code === "enoent" || code === "not_found") return true;
    return ["not found", "no such file", "\u65E0\u6CD5\u627E\u5230", "\u6587\u4EF6\u4E0D\u5B58\u5728", "\u4E0D\u5B58\u5728"].some((hint) => message.includes(hint));
  }
  async function readTasks() {
    let content = "";
    try {
      const res = await host.readFile(FILE_TASKS);
      content = res && typeof res.content === "string" ? res.content : "";
    } catch (error) {
      if (fileMissing(error)) return [];
      throw tasksUnreadableError(String(error && (error.code || error.message) || error));
    }
    let value = null;
    try {
      value = JSON.parse(content);
    } catch {
      throw tasksUnreadableError("parse");
    }
    if (!value || !Array.isArray(value.tasks)) throw tasksUnreadableError("shape");
    return value.tasks.filter((task) => task && typeof task.id === "string").map((task) => {
      if (!Array.isArray(task.members)) task.members = [];
      return task;
    });
  }
  var rosterWriteChain = Promise.resolve();
  function rosterError(code, detail) {
    const error = new Error("tasks/save " + code + (detail ? " " + detail : ""));
    error.code = code;
    return error;
  }
  async function sendRosterWrite(op) {
    if (typeof host.serviceRequest !== "function") throw rosterError("no-service-api");
    const body = JSON.stringify(op);
    if (body.length > 6e4) throw rosterError("task-too-large", String(body.length));
    const res = await withTimeout(
      host.serviceRequest({ method: "POST", path: "/tasks/save", body }),
      15e3,
      "tasks/save"
    );
    const text = typeof res?.body === "string" ? res.body : "";
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (res && res.status >= 200 && res.status < 300 && data && data.ok === true) return;
    throw rosterError(String(data && data.error || "write-failed"));
  }
  function writeTasks(op) {
    const run = rosterWriteChain.then(() => sendRosterWrite(op));
    rosterWriteChain = run.then(
      () => {
      },
      () => {
      }
    );
    return run;
  }
  async function reloadRoster() {
    const list = await readTasks();
    S.ids = list.map((task) => task.id);
    S.tasks = new Map(list.map((task) => [task.id, task]));
  }
  async function failRoster(error) {
    const code = String(error && error.code || "ERR");
    let message = t("saveFailed") + " " + code;
    if (code === "task-too-large") message = t("taskTooLarge");
    if (code === "bad-order" || code === "count-shrink") message = t("orderBad");
    toast(message, "error");
    try {
      await reloadRoster();
      render();
    } catch (reloadError) {
      if (String(reloadError && reloadError.code || "") === "tasks-unreadable") toast(t("tasksUnreadable"), "error");
    }
  }
  function readable(task) {
    return typeof task.progressDir === "string" && task.progressDir.startsWith("~/");
  }
  async function listNames(dir, pattern) {
    try {
      const listing = await host.listDir(dir);
      return (listing.entries || []).filter((entry) => entry.kind === "file" && pattern.test(entry.name)).map((entry) => entry.name).sort();
    } catch {
      return [];
    }
  }
  async function progressFiles(task) {
    const dir = (task.progressDir || "").replace(/\/+$/, "");
    const files = [
      { group: "core", name: "HEAD.md", path: dir + "/HEAD.md", budget: FILE_BUDGET["HEAD.md"] },
      { group: "core", name: "SUMMARY.md", path: dir + "/SUMMARY.md", budget: FILE_BUDGET["SUMMARY.md"] },
      { group: "core", name: "RUNBOOK.md", path: dir + "/RUNBOOK.md", budget: FILE_BUDGET["RUNBOOK.md"] },
      { group: "core", name: "DECISIONS.md", path: dir + "/DECISIONS.md", budget: 0 }
    ];
    let base = dir + "/progress";
    let names = await listNames(base, /^progress-.*\.md$/);
    if (!names.length) {
      base = dir;
      names = await listNames(base, /^progress-.*\.md$/);
    }
    for (const name of names) {
      files.push({ group: "progress", name, path: base + "/" + name, budget: FILE_BUDGET.progress });
    }
    files.push({ group: "dir", name: "deliverables/", path: dir + "/deliverables" });
    files.push({ group: "dir", name: "archive/", path: dir + "/archive" });
    return files;
  }
  async function statPath(path) {
    try {
      const info = await host.stat(path);
      return info && info.kind === "file" ? info : null;
    } catch {
      return null;
    }
  }
  function headText(task) {
    const lines = [
      "# " + (task.title || task.id) + " \xB7 \u5F53\u524D\u72B6\u6001",
      "",
      "> \u6BCF\u8F6E\u8986\u76D6\u5199\uFF0C\u4E0D\u8FFD\u52A0\u3002",
      "",
      "## \u72B6\u6001",
      "",
      "## \u6B63\u5728\u505A",
      "",
      "## \u5361\u5728\u54EA",
      "",
      "## \u4E0B\u4E00\u6B65",
      "",
      "## \u51FA\u5904"
    ];
    return lines.join("\n") + "\n";
  }
  async function ensureFolder(task, force) {
    if (!readable(task)) return;
    const dir = task.progressDir.replace(/\/+$/, "");
    const head = dir + "/HEAD.md";
    if (force || !await statPath(head)) {
      await host.writeFile(head, headText(task)).catch(() => {
      });
    }
    const summary = dir + "/SUMMARY.md";
    if (!await statPath(summary)) {
      await host.writeFile(summary, "# " + (task.title || task.id) + " \xB7 \u6C47\u603B\n\n\u53EA\u5199\u5DF2\u5B9A\u7ED3\u8BBA\u3002\n\n").catch(() => {
      });
    }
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
    for (const session of sessions) {
      S.live.set(session.id, {
        activity: session.activity || "unknown",
        title: session.title || "",
        directory: session.directory || projectDirectory || "",
        parentId: session.parentId || null
      });
    }
    recomputeBusy();
  }
  var repaintTimer = 0;
  var liveCache = { at: 0, key: "", map: null, timing: null };
  var LIVE_CACHE_MS = 1e4;
  function watchedDirs() {
    const dirs = [];
    const add = (value) => {
      const dir = normPath(value);
      if (dir && !dirs.includes(dir)) dirs.push(dir);
    };
    for (const task of S.tasks.values()) {
      add(task.progressDir);
      for (const member of task.members || []) add(member.directory);
      for (const repo of task.board && task.board.repos || []) {
        add(repo.root);
        if (repo.baseline) add(repo.baseline.path);
        for (const row of repo.parallels || []) add(row.path);
      }
    }
    return dirs;
  }
  function projectWatched(project, dirs) {
    const dir = normPath(project.directory || project.path || "");
    if (!dir) return false;
    return dirs.some((item) => item === dir || item.startsWith(dir + "/") || dir.startsWith(item + "/"));
  }
  function scheduleRepaint() {
    if (repaintTimer) return;
    repaintTimer = setTimeout(() => {
      repaintTimer = 0;
      tickStates();
    }, 120);
  }
  async function subscribeLive() {
    const snapshot = await host.listProjects().catch(() => null);
    const projects = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [];
    const dirs = watchedDirs();
    for (const project of projects) {
      if (!projectWatched(project, dirs)) continue;
      if (S.subscribed.has(project.id)) continue;
      S.subscribed.add(project.id);
      try {
        await host.onSessions(project.id, (snap) => {
          if (!snap || !Array.isArray(snap.sessions)) return;
          mergeSessions(snap.sessions, project.directory);
          scheduleRepaint();
        });
      } catch {
        S.subscribed.delete(project.id);
      }
    }
  }
  async function panelTiming(line) {
    const path = "~/.task-hub/panel-timing.log";
    try {
      const prev = await host.readFile(path).catch(() => ({ content: "" }));
      const kept = String(prev && prev.content || "").split(/\r?\n/).filter(Boolean).slice(-240);
      kept.push((/* @__PURE__ */ new Date()).toISOString() + " " + line);
      await host.writeFile(path, kept.join("\n") + "\n");
    } catch {
    }
  }
  async function collectLive(force) {
    const key = watchedDirs().join("|");
    if (!force && liveCache.map && liveCache.key === key && Date.now() - liveCache.at < LIVE_CACHE_MS) {
      return { map: liveCache.map, timing: Object.assign({}, liveCache.timing, { cached: 1 }) };
    }
    const started = performance.now();
    const map = /* @__PURE__ */ new Map();
    const snapshot = await host.listProjects().catch(() => null);
    const all = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [];
    const dirs = watchedDirs();
    const projects = all.filter((project) => projectWatched(project, dirs));
    const listedAt = performance.now();
    let sessions = 0;
    const slow = [];
    for (const project of projects) {
      const t0 = performance.now();
      const sessionsSnapshot = await host.listSessions(project.id).catch(() => null);
      const ms = Math.round(performance.now() - t0);
      const list = sessionsSnapshot && Array.isArray(sessionsSnapshot.sessions) ? sessionsSnapshot.sessions : [];
      sessions += list.length;
      if (ms >= 80) slow.push((project.name || project.directory || project.id) + " " + ms + "ms/" + list.length);
      for (const session of list) {
        map.set(session.id, {
          activity: session.activity || "unknown",
          title: session.title || "",
          directory: session.directory || project.directory || "",
          parentId: session.parentId || null
        });
      }
    }
    slow.sort((a, b) => Number(b.split(" ")[1]) - Number(a.split(" ")[1]));
    const timing = {
      projects: all.length,
      asked: projects.length,
      sessions,
      listProjectsMs: Math.round(listedAt - started),
      listSessionsMs: Math.round(performance.now() - listedAt),
      slow: slow.slice(0, 5),
      cached: 0
    };
    liveCache = { at: Date.now(), key, map, timing };
    return { map, timing };
  }
  function liveOf(member) {
    return S.live.get(member.sessionId) || null;
  }
  function stateOf(member) {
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
      if (live && (live.activity === "waiting-permission" || live.activity === "waiting-question")) {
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
      if (member.sessionId === task.coordinator) continue;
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
  function renderState(el3, member) {
    const state = stateOf(member);
    const elapsed = elapsedOf(member, state);
    el3.dataset.state = state;
    el3.replaceChildren();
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
    el3.append(icon2, text);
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
  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new Error(label + " timeout");
        error.code = "TIMEOUT";
        reject(error);
      }, ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }
  async function createSessionRequest(directory, title, agent) {
    if (typeof host.serviceRequest !== "function") return { id: "", error: "no-service-api" };
    try {
      const res = await withTimeout(
        host.serviceRequest({
          method: "GET",
          path: "/createSession",
          query: { directory, title, agent }
        }),
        3e4,
        "createSession"
      );
      const text = typeof res?.body === "string" ? res.body : "";
      const data = text ? JSON.parse(text) : null;
      if (data && data.sessionId) return { id: String(data.sessionId), error: "" };
      return { id: "", error: data && data.error || "empty" };
    } catch (error) {
      return { id: "", error: String(error && error.code || error && error.message || "ERR") };
    }
  }
  async function projectForDirectory(dir) {
    const want = normPath(dir);
    if (!want) return null;
    const snapshot = await host.listProjects().catch(() => null);
    const list = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [];
    const rows = list.map((project) => ({
      project,
      dir: normPath(project.directory || project.path || "")
    })).filter((row) => row.dir);
    const exact = rows.find((row) => row.dir === want);
    if (exact) return { project: exact.project, worktree: "" };
    const parent = rows.filter((row) => want.startsWith(row.dir + "/")).sort((a, b) => b.dir.length - a.dir.length)[0];
    if (parent) return { project: parent.project, worktree: dir };
    return null;
  }
  async function ensureWorktrees(dir) {
    const located = await projectForDirectory(dir);
    if (!located || !located.project || !located.project.id) return located;
    if (!located.worktree) return located;
    const root = normPath(located.project.directory || located.project.path || "");
    const want = normPath(located.worktree);
    if (!root || !want || want === root) return located;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const sessionsSnapshot = await host.listSessions(located.project.id);
        const list = sessionsSnapshot && Array.isArray(sessionsSnapshot.sessions) ? sessionsSnapshot.sessions : [];
        if (list.some((session) => normPath(session.directory) === want)) return located;
      } catch {
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return located;
  }
  async function startHostSession(task, dir, title, text) {
    if (typeof host.startSession !== "function") return { id: "", error: "no-start-session", sent: false };
    const located = await ensureWorktrees(dir);
    if (!located || !located.project || !located.project.id) return { id: "", error: "no-project", sent: false };
    const payload = {
      providerId: "task-hub",
      id: task.id,
      title,
      url: "https://task-hub.local/" + encodeURIComponent(task.id),
      projectId: located.project.id,
      navigation: "preserve"
    };
    if (located.worktree) payload.worktree = { kind: "existing", directory: absoluteDir(located.worktree) };
    if (text) payload.text = text;
    try {
      let res = null;
      try {
        res = await withTimeout(host.startSession(payload), 18e4, "startSession");
      } catch (error) {
        if (String(error && error.code || "") !== "NOT_GRANTED" || !payload.text) throw error;
        delete payload.text;
        res = await withTimeout(host.startSession(payload), 18e4, "startSession");
        if (res && res.sessionId) return { id: String(res.sessionId), error: "", sent: false };
        return { id: "", error: "no-session", sent: false };
      }
      if (res && res.sessionId) return { id: String(res.sessionId), error: "", sent: Boolean(text) };
      return { id: "", error: String(res && (res.failure || res.sent) || "no-session"), sent: false };
    } catch (error) {
      return { id: "", error: String(error && error.code || error && error.message || "ERR"), sent: false };
    }
  }
  async function sendFirstMessage(sessionId, text) {
    const body = String(text || "").trim();
    if (!body) return { ok: true, skipped: true };
    if (typeof host.writeFile !== "function" || typeof host.serviceRequest !== "function") return { ok: false, error: "no-service-api" };
    const name = "seed-" + sessionId.slice(4, 16) + ".txt";
    try {
      await host.writeFile("~/.task-hub/" + name, body.slice(0, 8e3));
      const res = await withTimeout(
        host.serviceRequest({ method: "GET", path: "/sendFile", query: { sessionId, name } }),
        3e4,
        "sendFile"
      );
      const raw = typeof res?.body === "string" ? res.body : "";
      const data = raw ? JSON.parse(raw) : null;
      if (res && res.status && res.status >= 400) return { ok: false, error: data && data.error || String(res.status) };
      if (data && data.ok) return { ok: true };
      return { ok: false, error: data && data.error || "empty" };
    } catch (error) {
      return { ok: false, error: String(error && error.code || error && error.message || "ERR") };
    }
  }
  async function loadSchedules() {
    if (typeof host.serviceRequest !== "function") return;
    try {
      const res = await host.serviceRequest({ method: "GET", path: "/schedules" });
      const text = typeof res?.body === "string" ? res.body : "";
      const data = text ? JSON.parse(text) : null;
      S.schedules = /* @__PURE__ */ new Map();
      for (const s of data && data.schedules || []) S.schedules.set(s.taskId, s);
    } catch {
    }
  }
  async function serviceStates(ids, force) {
    if (!ids.length) return { data: null, error: "" };
    if (typeof host.serviceRequest !== "function") return { data: null, error: "no-service-api" };
    const chunks = [];
    for (let i = 0; i < ids.length; i += 20) chunks.push(ids.slice(i, i + 20));
    const merged = {};
    const errors = [];
    await Promise.all(chunks.map(async (chunk) => {
      try {
        const query = { ids: chunk.join(",") };
        if (force) query.force = "1";
        const res = await host.serviceRequest({ method: "GET", path: "/states", query });
        const text = typeof res?.body === "string" ? res.body : "";
        const data = text ? JSON.parse(text) : null;
        if (data && data.states) Object.assign(merged, data.states);
        else errors.push("empty");
      } catch (error) {
        errors.push(String(error && error.code || error && error.message || "ERR"));
      }
    }));
    if (!Object.keys(merged).length && errors.length) return { data: null, error: errors[0] };
    return { data: { states: merged }, error: errors.length ? errors[0] : "" };
  }
  async function loadAll(force = false) {
    const started = performance.now();
    try {
      S.settings = await readSettings();
      S.labels = await readRepoLabels();
      S.catalog = await readRepoCatalog();
      const list = await readTasks();
      const jsonMs = Math.round(performance.now() - started);
      S.ids = list.map((task) => task.id);
      S.tasks = new Map(list.map((task) => [task.id, task]));
      const hadLive = S.live && S.live.size > 0;
      const key = JSON.stringify({ labels: S.labels, tasks: list.map((task) => [task.id, task.title, task.status || "active", task.progressDir, task.coordinator, task.board || null, (task.members || []).map((m) => [m.sessionId, m.title])]) });
      const side = await loadSide(force);
      if (key !== S.lastKey || side) {
        S.lastKey = key;
        render();
      }
      const live = await collectLive(force);
      S.live = live.map;
      for (const task of S.tasks.values()) {
        for (const member of task.members || []) {
          if (S.live.has(member.sessionId)) continue;
          S.live.set(member.sessionId, {
            activity: "unknown",
            title: member.title || "",
            directory: member.directory || "",
            parentId: null
          });
        }
      }
      void loadSchedules();
      recomputeBusy();
      void subscribeLive();
      const wanted = /* @__PURE__ */ new Set();
      for (const task of S.tasks.values()) {
        for (const member of task.members || []) wanted.add(member.sessionId);
      }
      const svcStarted = performance.now();
      const svc = await serviceStates([...wanted], force);
      const svcMs = Math.round(performance.now() - svcStarted);
      const over = svc.data ? svc.data.states : null;
      S.service = /* @__PURE__ */ new Map();
      if (over) {
        for (const [id, state] of Object.entries(over)) {
          S.service.set(id, {
            running: Boolean(state && state.running),
            lastMs: Number(state && state.lastMs) || 0,
            since: Number(state && state.since) || 0,
            updatedAt: Number(state && state.updatedAt) || 0
          });
          const current = S.live.get(id) || { activity: "unknown", title: "", directory: "", parentId: null };
          if (!(current.activity === "running" || current.activity === "retrying" || current.activity === "waiting-permission" || current.activity === "waiting-question")) {
            current.activity = state && state.running ? "running" : "idle";
          }
          S.live.set(id, current);
        }
      }
      el2("status").textContent = (svc.error ? "svc:" + svc.error + " \xB7 " : "") + "\u52A0\u8F7D " + Math.round(performance.now() - started) + "ms";
      const timing = live.timing;
      void panelTiming(
        "load force=" + (force ? 1 : 0) + " json=" + jsonMs + " projects=" + timing.projects + " asked=" + timing.asked + " cached=" + (timing.cached || 0) + " sessions=" + timing.sessions + " listProjects=" + timing.listProjectsMs + " listSessions=" + timing.listSessionsMs + " service=" + svcMs + " members=" + wanted.size + " total=" + Math.round(performance.now() - started) + (timing.slow.length ? " slow=" + timing.slow.join(",") : "")
      );
      tickStates();
      if (!hadLive) void renderDetail();
    } catch (error) {
      const code = String(error && error.code || "ERR");
      el2("status").textContent = code;
      if (code === "tasks-unreadable") toast(t("tasksUnreadable"), "error");
      void panelTiming("load error " + String(error && error.message || error));
    }
  }
  async function persist(task) {
    task.updatedAt = Date.now();
    if (!S.ids.includes(task.id)) S.ids.push(task.id);
    S.tasks.set(task.id, task);
    try {
      await writeTasks({ op: "upsert", task });
    } catch (error) {
      await failRoster(error);
      throw error;
    }
  }
  async function removeTask(id) {
    const task = S.tasks.get(id);
    const archived = task ? await archiveTaskDir(task) : { error: "no-task" };
    const beforeIds = S.ids.slice();
    S.ids = S.ids.filter((x) => x !== id);
    S.tasks.delete(id);
    try {
      await writeTasks({ op: "remove", id });
    } catch (error) {
      S.ids = beforeIds;
      if (task) S.tasks.set(id, task);
      await failRoster(error);
      return;
    }
    if (S.selected === id) S.selected = null;
    if (task) {
      toast(
        archived.path ? t("deletedMoved") : t("deletedKept") + " " + String(archived.error || ""),
        archived.path ? "success" : "warn"
      );
    }
  }
  function taskPhase(task) {
    return task && (task.status === "done" || task.status === "dropped") ? task.status : "active";
  }
  function phaseCount(phase) {
    return S.ids.map((id) => S.tasks.get(id)).filter((task) => task && taskPhase(task) === phase).length;
  }
  async function setPhase(task, phase) {
    if (taskPhase(task) === phase) return;
    task.status = phase;
    await persist(task);
    toast(t("phase_" + phase), "success");
    render();
  }
  function phaseBar(task) {
    const row = document.createElement("div");
    row.className = "phasebar";
    for (const phase of ["active", "done", "dropped"]) {
      row.appendChild(button2(t("phase_" + phase), taskPhase(task) === phase ? "primary" : "", () => void setPhase(task, phase)));
    }
    return row;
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
  function visibleTasks() {
    const text = S.query.trim().toLowerCase();
    let list = S.ids.map((id) => S.tasks.get(id)).filter(Boolean);
    list = list.filter((task) => taskPhase(task) === (S.phase || "active"));
    if (S.needsOnly) list = list.filter((task) => needsCount(task) > 0);
    if (text) list = list.filter((task) => String(task.title || "").toLowerCase().includes(text));
    if (S.sort === "name") list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    if (S.sort === "members") list.sort((a, b) => (b.members || []).length - (a.members || []).length);
    return list;
  }
  function currentTask() {
    const list = visibleTasks();
    return list.find((task) => task.id === S.selected) || list[0] || null;
  }
  async function gotoSession(sessionId, options = {}) {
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
    if (options.keepPanel !== false && typeof host.openSurface === "function") {
      const open = () => host.openSurface("plugin:task-hub").catch(() => {
      });
      void open();
      setTimeout(() => void open(), 500);
    }
  }
  async function runSettle(task) {
    if (!task.coordinator) {
      toast(t("noCoord"), "error");
      return;
    }
    try {
      await gotoSession(task.coordinator);
      await host.compose({ text: t("settlePrompt")(task.title || task.id, task.progressDir || ""), mode: "replace" });
      toast(t("settleQueued"), "success");
    } catch (error) {
      toast(String(error && error.code || "ERR"), "error");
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
  function renderList() {
    const box = el2("list");
    const scroll = box.scrollTop;
    box.replaceChildren();
    const list = visibleTasks();
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = S.needsOnly ? t("needsEmpty") : S.query ? t("noMatch") : t("phaseEmpty");
      box.appendChild(empty);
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
        S.deleting = null;
        S.newFor = null;
        render();
        if (!task.coordinator) {
          toast(t("noCoord"), "error");
          return;
        }
        void gotoSession(task.coordinator, { keepPanel: false }).catch(
          (error) => toast(String(error && error.code || "ERR"), "error")
        );
      };
      const idTag = document.createElement("span");
      idTag.className = "item-id";
      idTag.textContent = task.id;
      col.append(name);
      const blocked = S.heads.get(task.id);
      if (blocked) {
        const line = document.createElement("span");
        line.className = "item-blocked";
        line.textContent = blocked;
        line.title = blocked;
        col.appendChild(line);
      }
      const needs = needsCount(task);
      const info = S.buckets.get(task.id);
      const rows = info && info.needsUser || [];
      if (needs > 0 && rows.length) {
        const line = document.createElement("span");
        line.className = "item-blocked";
        const first = String(rows[0] || "");
        const trimmed = first.length > 80 ? first.slice(0, 80) + "\u2026" : first;
        line.textContent = t("needsInline") + trimmed + (rows.length > 1 ? t("needsMore")(rows.length - 1) : "");
        line.title = rows.map((row) => "\xB7 " + row).join("\n");
        line.onclick = (event) => {
          event.stopPropagation();
          openNeedsPanel(task, rows);
        };
        col.appendChild(line);
      }
      col.appendChild(idTag);
      if (status.kind === "wait") {
        const waitTag = document.createElement("span");
        waitTag.className = "tag wait clickable";
        waitTag.textContent = status.waiting > 1 ? t("statusWaiting") + " " + status.waiting : t("statusWaiting");
        const names = (status.waiters || []).map(memberLabel);
        waitTag.title = names.length ? t("waitJumpHint")(names.map((n) => "\xB7 " + n).join("\n")) : t("statusWaiting");
        if (names.length) {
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
      item.appendChild(col);
      if (needs > 0) {
        const badge = document.createElement("span");
        badge.className = "tag needs";
        badge.textContent = t("needsBadge")(needs);
        if (rows.length) {
          badge.title = t("needsBadgeHint")(rows.map((row) => "\xB7 " + row).join("\n"));
          badge.setAttribute("role", "button");
          badge.tabIndex = 0;
          badge.style.cursor = "pointer";
          badge.onclick = (event) => {
            event.stopPropagation();
            openNeedsPanel(task, rows);
          };
          badge.onkeydown = (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              openNeedsPanel(task, rows);
            }
          };
        }
        item.appendChild(badge);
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
            void gotoSession(active2[0].sessionId, { keepPanel: false }).catch(
              (error) => toast(String(error && error.code || "ERR"), "error")
            );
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
        S.deleting = null;
        S.newFor = null;
        render();
      };
      item.draggable = true;
      item.addEventListener("dragstart", (event) => {
        S.dragTaskId = task.id;
        S.sort = "manual";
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
        if (from && from !== task.id) void reorderTasks(from, task.id);
      });
      box.appendChild(item);
    }
    box.scrollTop = scroll;
  }
  function openNeedsPanel(task, rows) {
    const mask = document.createElement("div");
    mask.className = "reader-mask";
    const box = document.createElement("div");
    box.className = "reader";
    box.style.width = "min(560px, 92vw)";
    const head = document.createElement("div");
    head.className = "reader-head";
    const title = document.createElement("span");
    title.className = "reader-name";
    title.textContent = t("needsPanelTitle") + " \xB7 " + (task.title || task.id);
    head.appendChild(title);
    const body = document.createElement("div");
    body.className = "reader-body";
    rows.forEach((row, i) => {
      const line = document.createElement("div");
      line.style.display = "flex";
      line.style.alignItems = "center";
      line.style.gap = "8px";
      if (i > 0) line.style.marginTop = "6px";
      const text = document.createElement("span");
      text.style.flex = "1";
      text.style.minWidth = "0";
      text.textContent = "\xB7 " + row;
      const markDoneBtn = button2(t("markDone"), "tiny accent", (event) => {
        event.stopPropagation();
        void ackNeedsItem(task, row, "done");
      });
      const markCancelBtn = button2(t("markCancel"), "tiny", (event) => {
        event.stopPropagation();
        void ackNeedsItem(task, row, "cancel");
      });
      line.append(text, markDoneBtn, markCancelBtn);
      body.appendChild(line);
    });
    const note = document.createElement("div");
    note.className = "reader-note";
    note.style.display = "flex";
    note.style.gap = "8px";
    note.style.justifyContent = "flex-end";
    const closePanel = () => {
      mask.remove();
      document.removeEventListener("keydown", onKey);
    };
    if (task.coordinator) {
      const open = button2(t("openCoord"), "accent", () => {
        closePanel();
        void gotoSession(task.coordinator, { keepPanel: false }).catch(
          (error) => toast(String(error && error.code || "ERR"), "error")
        );
      });
      note.appendChild(open);
    }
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
        void gotoSession(member.sessionId, { keepPanel: false }).catch(
          (error) => toast(String(error && error.code || "ERR"), "error")
        );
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
  async function ackNeedsItem(task, rowTitle, action) {
    const dir = String(task.progressDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const patrol = await readJson(dir + "/patrol.json", null);
    let cur = patrol && Array.isArray(patrol.needsUser) && !isBoardBuckets(patrol) ? patrol : null;
    let targetFile = "patrol.json";
    if (!cur) {
      const legacy = await readJson(dir + "/buckets.json", null);
      if (legacy && !isBoardBuckets(legacy) && Array.isArray(legacy.needsUser)) {
        cur = legacy;
        targetFile = "buckets.json";
      }
    }
    if (!cur) {
      toast(t("ackStale"), "error");
      return;
    }
    const norm = (row) => {
      const text = row && typeof row === "object" ? String(row.title || "") : String(row || "");
      return text.replace(/\s+/g, " ").trim();
    };
    const items = cur.needsUser;
    const target = String(rowTitle || "").replace(/\s+/g, " ").trim();
    let idx = items.findIndex((row) => norm(row) === target);
    if (idx < 0) {
      const prefix = target.slice(0, 20);
      idx = items.findIndex((row) => prefix && norm(row).slice(0, 20) === prefix);
    }
    if (idx < 0) {
      toast(t("ackStale"), "error");
      return;
    }
    const removedTitle = norm(items[idx]);
    items.splice(idx, 1);
    const resolved = Array.isArray(cur.resolved) ? cur.resolved : [];
    resolved.push({ title: removedTitle, action, at: Date.now() });
    while (resolved.length > 50) resolved.shift();
    const counts = cur.counts && typeof cur.counts === "object" ? cur.counts : {};
    counts.needsUser = Math.max(0, (Number(counts.needsUser) || 0) - 1);
    cur.needsUser = items;
    cur.counts = counts;
    cur.resolved = resolved;
    cur.updatedAt = Date.now();
    await writeJson(dir + "/" + targetFile, cur);
    const parsed = parseBuckets(cur, targetFile);
    S.buckets.set(task.id, parsed);
    const remaining = parsed ? parsed.needsUser : [];
    for (const node of document.querySelectorAll(".reader-mask")) node.remove();
    toast(action === "done" ? t("ackDoneToast") : t("ackCancelToast"));
    if (remaining.length > 0) openNeedsPanel(task, remaining);
    else render();
  }
  function memberRow(task, member, index) {
    const row = document.createElement("div");
    row.className = "row";
    const handle = document.createElement("span");
    handle.className = "handle";
    handle.textContent = "\u22EE\u22EE";
    handle.draggable = true;
    handle.addEventListener("dragstart", (event) => {
      S.dragId = member.sessionId;
      row.classList.add("dragging");
      try {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", member.sessionId);
      } catch {
      }
    });
    handle.addEventListener("dragend", () => {
      S.dragId = null;
      row.classList.remove("dragging");
      for (const node of el2("detail").querySelectorAll(".drop-target")) node.classList.remove("drop-target");
    });
    row.addEventListener("dragover", (event) => {
      if (!S.dragId || S.dragId === member.sessionId) return;
      event.preventDefault();
      row.classList.add("drop-target");
    });
    row.addEventListener("dragleave", () => row.classList.remove("drop-target"));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      row.classList.remove("drop-target");
      const from = S.dragId || event.dataTransfer && event.dataTransfer.getData("text/plain");
      void reorder(task, from, member.sessionId);
    });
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
          await gotoSession(member.sessionId, { keepPanel: false });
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
    const role = member.role === "main" || member.role === "helper" ? member.role : "";
    {
      const tag = document.createElement("span");
      tag.className = "tag role-" + (role || "none");
      tag.textContent = role ? t(role === "main" ? "roleMain" : "roleHelper") : t("roleNone");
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
    const dir = live && live.directory ? live.directory.split(/[\\/]/).filter(Boolean).pop() : member.directory;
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
    const actions = document.createElement("span");
    actions.className = "row-actions";
    const isCoord = task.coordinator === member.sessionId;
    const roleNow = member.role === "helper" ? "helper" : "main";
    const marker = button2("\u22EF", isCoord ? "primary" : "", () => {
      S.openMenu = S.openMenu === member.sessionId ? null : member.sessionId;
      void renderDetail();
    });
    marker.title = t("actions");
    actions.append(marker);
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.appendChild(row);
    row.append(handle, info, state, actions);
    if (S.renaming === member.sessionId) {
      const editor = document.createElement("div");
      editor.className = "menu";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "rename";
      input.value = member.alias || member.title || "";
      input.placeholder = t("alias");
      const save = button2(t("save"), "primary", () => void setAlias(task, member.sessionId, input.value));
      const cancel = button2(t("cancel"), "", () => {
        S.renaming = null;
        void renderDetail();
      });
      editor.append(input, save, cancel);
      cell.appendChild(editor);
      setTimeout(() => input.focus(), 0);
      return cell;
    }
    if (S.openMenu === member.sessionId) {
      const box = document.createElement("div");
      box.className = "menu";
      box.append(
        button2(t("setAlias"), "accent", () => {
          S.renaming = member.sessionId;
          void renderDetail();
        }),
        button2(t("copyId"), "accent", async () => {
          try {
            await host.writeClipboard(member.sessionId);
            toast(t("copyDone"), "success");
          } catch (error) {
            toast(String(error && error.code || "ERR"), "error");
          }
        }),
        button2(t("remove"), "danger", () => void dropMember(task, member.sessionId)),
        ...executionIds(task).has(member.sessionId) && !isCoord ? [] : [
          button2(isCoord ? t("clearCoord") : t("setCoord"), "accent", () => void setCoordinator(task, isCoord ? null : member.sessionId))
        ],
        button2(t("setMain"), roleNow === "main" ? "primary" : "", () => void setRole(task, member.sessionId, "main")),
        button2(t("setHelper"), roleNow === "helper" ? "primary" : "", () => void setRole(task, member.sessionId, "helper")),
        button2(t("fillHelpers"), "accent", async () => {
          try {
            await gotoSession(member.sessionId);
            await host.compose({
              text: t("fillPrompt")(task.title || task.id, task.progressDir || "", member.title || member.sessionId.slice(-6)),
              mode: "replace"
            });
            toast(t("summaryQueued"), "success");
          } catch (error) {
            toast(String(error && error.code || "ERR"), "error");
          }
        })
      );
      cell.appendChild(box);
    }
    return cell;
  }
  function groupMembers(members) {
    const groups = /* @__PURE__ */ new Map();
    for (const member of members) {
      const live = liveOf(member);
      const dir = live && live.directory || member.directory || "";
      const key = dir ? dir.split(/[\\/]/).filter(Boolean).pop() : t("noFolder");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(member);
    }
    return groups;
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
  function paintGroupState(el3, list) {
    const value = groupState(list);
    el3.dataset.state = value;
    el3.replaceChildren();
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
    el3.append(icon2, text);
  }
  function groupDirectory(list) {
    const dirs = [];
    let opaque = 0;
    for (const member of list) {
      const live = S.live.get(member.sessionId);
      const dir = String(live && live.directory || "");
      if (/^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith("/")) {
        if (!dirs.includes(dir)) dirs.push(dir);
        continue;
      }
      if (live && dir) opaque++;
    }
    return dirs.length === 1 && opaque === 0 ? dirs[0] : "";
  }
  function newSessionEditor(task, key, list) {
    const box = document.createElement("div");
    box.className = "menu new-session";
    if (S.newCreated) {
      const note = document.createElement("div");
      note.className = "orphan";
      note.textContent = t("orphan") + " \xB7 " + S.newCreated;
      const copy = button2(t("copyId"), "accent", async () => {
        try {
          await host.writeClipboard(S.newCreated);
          toast(t("copyDone"), "success");
        } catch (error) {
          toast(String(error && error.code || "ERR"), "error");
        }
      });
      const close = button2(t("cancel"), "", () => {
        S.newCreated = "";
        S.newFor = null;
        void renderDetail();
      });
      box.append(note, copy, close);
      return box;
    }
    const input = document.createElement("input");
    input.type = "text";
    input.className = "rename";
    input.placeholder = t("newSessionTitle");
    input.value = S.newTitle;
    input.oninput = () => {
      S.newTitle = input.value;
    };
    const text = document.createElement("textarea");
    text.className = "rename";
    text.rows = 3;
    text.placeholder = t("firstMessage");
    text.value = S.newText;
    text.oninput = () => {
      S.newText = text.value;
    };
    const roleMain = button2(t("roleMain"), S.newRole === "main" ? "primary" : "", () => {
      S.newRole = "main";
      void renderDetail();
    });
    const roleHelper = button2(t("roleHelper"), S.newRole === "helper" ? "primary" : "", () => {
      S.newRole = "helper";
      void renderDetail();
    });
    const create = button2(S.newBusy ? t("creating") : String(S.newText || "").trim() ? t("sendNow") : t("newSession"), "primary", () => void submitNewSession(task, key, list));
    create.disabled = S.newBusy;
    const cancel = button2(t("cancel"), "", () => {
      if (S.newBusy) return;
      S.newFor = null;
      void renderDetail();
    });
    cancel.disabled = S.newBusy;
    box.append(input, text, roleMain, roleHelper, create, cancel);
    setTimeout(() => input.focus(), 0);
    return box;
  }
  async function submitNewSession(task, key, list) {
    if (S.newBusy) return;
    const dir = S.newDir || groupDirectory(list);
    if (!dir) {
      toast(t("noDirectory"), "error");
      return;
    }
    const taskId = task.id;
    const role = S.newRole;
    const title = String(S.newTitle || "").trim() || key + " - " + t("newSession");
    const first = String(S.newText || "").trim();
    S.newBusy = true;
    void renderDetail();
    let res = await startHostSession(task, dir, title, first);
    const hosted = Boolean(res.id);
    const hostError = hosted ? "" : String(res.error || "");
    if (!hosted && hostError === "no-start-session") res = await createSessionRequest(dir, title, "");
    S.newBusy = false;
    if (!res.id) {
      const why = hostError === "NOT_FOUND" ? "\u8FD9\u4E2A\u76EE\u5F55\u8FD8\u6CA1\u88AB\u5BBF\u4E3B\u8BA4\u6210\u4ED3\u5E93\u7684 worktree\u3002\u5148\u5728\u4FA7\u680F\u6253\u5F00\u4E00\u6B21\u8FD9\u4E2A\u9879\u76EE\uFF0C\u7B49\u5B83\u628A\u5206\u652F\u5217\u51FA\u6765\uFF0C\u518D\u56DE\u8FD9\u91CC\u5EFA\u3002" : String(res.error || hostError || "ERR");
      void panelTiming("new-session failed dir=" + dir + " error=" + hostError);
      toast(why, "error");
      void renderDetail();
      return;
    }
    const target = S.tasks.get(taskId) || task;
    target.members = target.members || [];
    const entry = {
      sessionId: res.id,
      title,
      directory: absoluteDir(dir),
      role
    };
    target.members.push(entry);
    try {
      await persist(target);
    } catch (error) {
      target.members = target.members.filter((m) => m.sessionId !== res.id);
      S.newCreated = res.id;
      toast(t("orphan") + " \xB7 " + String(error && error.code || "ERR"), "error");
      void renderDetail();
      return;
    }
    const stillOpen = S.newFor === key;
    if (stillOpen) {
      S.newFor = null;
      S.newTitle = "";
      S.newText = "";
      S.newDir = "";
    }
    S.newCreated = "";
    liveCache.at = 0;
    S.live.set(res.id, {
      activity: first ? "running" : "idle",
      title,
      directory: dir,
      parentId: null
    });
    const sent = hosted && res.sent ? { ok: true } : await sendFirstMessage(res.id, first);
    render();
    if (!sent.ok) toast(t("sendFailed") + " \xB7 " + String(sent.error || ""), "error");
    else toast(t("sessionCreated") + (first ? " \xB7 " + t("sent") : "") + (hosted ? "" : " \xB7 \u4FA7\u680F\u672A\u767B\u8BB0") + (stillOpen ? "" : " " + res.id), "success");
    if (stillOpen) await gotoSession(res.id, { keepPanel: false });
  }
  function groupHeader(task, key, list, hasCoord) {
    const row = document.createElement("div");
    row.className = "group" + (hasCoord ? " coord" : "");
    const open = S.expanded.has(key);
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = open ? "\u25BE" : "\u25B8";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = key;
    if (hasCoord) {
      const tag = document.createElement("span");
      tag.className = "tag coord";
      tag.textContent = t("coordGroup");
      name.appendChild(tag);
    }
    const count = document.createElement("span");
    count.className = "group-count";
    const mainCount = list.filter((m) => m.role !== "helper").length;
    const helperCount = list.filter((m) => m.role === "helper").length;
    count.textContent = `${mainCount} ${t("roleMain")} \xB7 ${helperCount} ${t("roleHelper")}` + (list.length > 3 ? " \xB7 " + t("overCap") : "");
    count.classList.toggle("bad", list.length > 3 || mainCount > 1);
    const state = document.createElement("span");
    state.className = "state";
    paintGroupState(state, list);
    S.groupNodes.push({ el: state, list });
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "group-toggle";
    toggle.append(caret, name, count, state);
    toggle.onclick = () => {
      if (S.expanded.has(key)) S.expanded.delete(key);
      else S.expanded.add(key);
      S.newFor = null;
      void renderDetail();
    };
    const dir = groupDirectory(list);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn accent group-add";
    add.textContent = "+";
    add.title = dir ? t("newSession") : t("noDirectory");
    add.disabled = !dir;
    add.onclick = () => {
      if (S.newBusy) return;
      if (S.newCreated) {
        toast(t("orphan"), "error");
        return;
      }
      if (!dir) {
        toast(t("noDirectory"), "error");
        return;
      }
      S.newFor = key;
      S.newTitle = "";
      S.newText = "";
      S.newDir = "";
      S.newRole = "helper";
      S.newBusy = false;
      S.newCreated = "";
      S.expanded.add(key);
      void renderDetail();
    };
    row.append(toggle, add);
    return row;
  }
  function boardRepos(task) {
    const board = task && task.board;
    return board && Array.isArray(board.repos) && board.repos.length ? board.repos : null;
  }
  function normPath(value) {
    return String(value || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }
  function pathTail(value) {
    const parts = normPath(value).split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1] : "";
  }
  function memberDir(member) {
    const live = liveOf(member);
    return String(live && live.directory || member.directory || "");
  }
  function treeOpen(key, openByDefault) {
    if (!S.treeSeen) S.treeSeen = /* @__PURE__ */ new Set();
    if (!S.treeSeen.has(key)) {
      S.treeSeen.add(key);
      if (openByDefault) S.expanded.add(key);
      else S.expanded.delete(key);
    }
    return S.expanded.has(key);
  }
  function treeToggle(key) {
    if (S.expanded.has(key)) S.expanded.delete(key);
    else S.expanded.add(key);
    void renderDetail();
  }
  function treeButton(label, key, open, className, members) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tree-fold" + (className ? " " + className : "");
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = open ? "\u25BE" : "\u25B8";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = label;
    btn.append(caret, name);
    if (members && members.length) {
      const state = document.createElement("span");
      state.className = "state";
      paintGroupState(state, members);
      S.groupNodes.push({ el: state, list: members });
      btn.appendChild(state);
    }
    btn.onclick = () => treeToggle(key);
    return btn;
  }
  function showBranchTip(text, anchor) {
    let tip = document.getElementById("branch-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "branch-tip";
      document.body.appendChild(tip);
    }
    tip.textContent = text;
    tip.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const width = 260;
    tip.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    tip.style.top = rect.bottom + 6 + "px";
  }
  function hideBranchTip() {
    const tip = document.getElementById("branch-tip");
    if (tip) tip.hidden = true;
  }
  function branchMark(text) {
    const mark = document.createElement("span");
    mark.className = "qmark";
    mark.textContent = "?";
    mark.title = text;
    mark.onmouseenter = () => showBranchTip(text, mark);
    mark.onmouseleave = hideBranchTip;
    mark.onclick = (event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    return mark;
  }
  function repoTitle(repo) {
    const labels = S.labels || {};
    return labels[repo.key] || labels[normPath(repo.root)] || repo.name || repo.key || "";
  }
  function baselineDeclared(repo) {
    const branch = String(repo && repo.baseline && repo.baseline.branch || "").trim();
    return Boolean(branch) && branch !== "\u672A\u6307\u5B9A";
  }
  function parallelPurpose(repo, dir) {
    const hit = (repo.parallels || []).find((row) => normPath(row.path) === normPath(dir));
    return hit && hit.purpose || "\u5E76\u884C\u5DE5\u4F5C\u533A\uFF0C\u4E0E\u57FA\u7EBF\u5E73\u7EA7\uFF0C\u65E0\u96B6\u5C5E\u5173\u7CFB\u3002";
  }
  var CREATED_NOTE = /^(?:已建|已创建|已经建好|新建)[:：]/;
  var HARD_PATH = /(?:^|[\s，,：:（(])[A-Za-z]:[\\/]/;
  function splitNote(note) {
    const text = String(note || "").trim();
    if (!text) return { shown: "", hidden: "" };
    if (CREATED_NOTE.test(text) || HARD_PATH.test(text)) return { shown: "", hidden: text };
    return { shown: text, hidden: "" };
  }
  function treeSlot(task, title, kind, members, note, foldKey, purpose, directory) {
    const slot = document.createElement("div");
    slot.className = "tree-slot";
    const open = treeOpen(foldKey, false);
    const head = document.createElement("div");
    head.className = "tree-line";
    const fold = document.createElement("button");
    fold.type = "button";
    fold.className = "tree-fold sub";
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = open ? "\u25BE" : "\u25B8";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = title;
    fold.append(caret, name);
    if (purpose) fold.appendChild(branchMark(purpose));
    if (kind) {
      const tag = document.createElement("span");
      tag.className = "tree-kind";
      tag.textContent = kind;
      fold.appendChild(tag);
    }
    fold.onclick = () => treeToggle(foldKey);
    const noteInfo = splitNote(note);
    if (noteInfo.hidden) {
      const mark = document.createElement("span");
      mark.className = "tree-note-mark";
      mark.textContent = "\u24D8";
      mark.title = noteInfo.hidden;
      fold.appendChild(mark);
    }
    head.appendChild(fold);
    if (members.length) {
      const state = document.createElement("span");
      state.className = "state";
      paintGroupState(state, members);
      S.groupNodes.push({ el: state, list: members });
      head.appendChild(state);
    }
    const dir = absoluteDir(directory || "");
    if (dir) head.appendChild(slotAdd(task, foldKey, title, dir));
    if (String(foldKey || "").endsWith(":base") && String(title || "").trim() && String(title).trim() !== "\u672A\u6307\u5B9A") {
      head.appendChild(slotClearBase(task, foldKey, title));
    }
    if (String(foldKey || "").includes(":par:")) {
      head.appendChild(slotClearButton(foldKey, title, () => clearParallelGroup(task, foldKey), { label: t("removeGroup"), hint: t("removeGroupHint") }));
    }
    slot.appendChild(head);
    if (S.newFor === foldKey) slot.appendChild(newSessionEditor(task, title, members));
    if (!open) return slot;
    if (noteInfo.shown) {
      const line = document.createElement("div");
      line.className = "tree-note";
      line.textContent = noteInfo.shown;
      slot.appendChild(line);
    }
    if (!members.length) {
      const empty = document.createElement("div");
      empty.className = "tree-empty";
      empty.textContent = "\u8FD8\u6CA1\u5F00";
      slot.appendChild(empty);
      return slot;
    }
    const grid = document.createElement("div");
    grid.className = "members";
    for (const member of members) grid.appendChild(memberRow(task, member));
    slot.appendChild(grid);
    return slot;
  }
  function slotAdd(task, key, title, directory) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn accent group-add";
    add.textContent = "+";
    add.title = t("newSession") + "\xB7 " + directory;
    add.onclick = (event) => {
      event.stopPropagation();
      if (S.newBusy) return;
      if (S.newCreated) {
        toast(t("orphan"), "error");
        return;
      }
      S.newFor = key;
      S.newTitle = title;
      S.newText = "";
      S.newDir = directory;
      S.newRole = "helper";
      S.newBusy = false;
      S.newCreated = "";
      S.expanded.add(key);
      if (!S.treeSeen) S.treeSeen = /* @__PURE__ */ new Set();
      S.treeSeen.add(key);
      void renderDetail();
    };
    return add;
  }
  function slotClearButton(foldKey, title, onConfirm, labels = {}) {
    const key = "clear:" + foldKey;
    if (!S.clearBase) S.clearBase = /* @__PURE__ */ new Map();
    const armed = S.clearBase.get(key) || 0;
    const label = labels.label || t("clearBase");
    const hint = labels.hint || t("clearBaseHint");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn" + (armed ? " danger" : "");
    btn.textContent = armed ? t("clearBaseArmed")(armed) : "\xD7";
    btn.title = armed ? hint : label + " \xB7 " + title;
    btn.onclick = (event) => {
      event.stopPropagation();
      if (armed < 2) {
        S.clearBase.set(key, armed + 1);
        clearTimeout(S.clearBaseTimer);
        S.clearBaseTimer = setTimeout(() => {
          S.clearBase.clear();
          void renderDetail();
        }, 6e3);
        void renderDetail();
        return;
      }
      S.clearBase.delete(key);
      void onConfirm();
    };
    return btn;
  }
  function slotClearBase(task, foldKey, title) {
    return slotClearButton(foldKey, title, () => clearBaseline(task, foldKey));
  }
  async function clearParallelGroup(task, foldKey) {
    const body = String(foldKey || "").replace(/^tree:[^:]*:slot:/, "");
    const at = body.indexOf(":par:");
    if (at < 0) return;
    const repoKey = body.slice(0, at);
    const dir = body.slice(at + ":par:".length);
    if (!repoKey || !dir) return;
    const target = normPath(dir);
    const before = (task.members || []).length;
    task.members = (task.members || []).filter((member) => normPath(memberDir(member)) !== target);
    const removed = before - task.members.length;
    if (!removed) {
      toast(t("ackStale"), "error");
      return;
    }
    if (task.coordinator && !task.members.some((m) => m.sessionId === task.coordinator)) task.coordinator = null;
    await persist(task);
    toast(t("clearBaseDone"), "success");
    render();
  }
  async function clearBaseline(task, foldKey) {
    const trimmed = String(foldKey || "").replace(/:base$/, "");
    const repoKey = trimmed.split(":").slice(3).join(":");
    const repos = boardRepos(task);
    if (!repos || !repoKey) return;
    const repo = repos.find((item) => String(item.key) === repoKey) || repos.find((item) => trimmed.endsWith(":" + item.key));
    if (!repo) {
      toast(t("ackStale"), "error");
      return;
    }
    repo.baseline = {
      branch: "\u672A\u6307\u5B9A",
      path: "",
      note: "\u8FD9\u4EF6\u4EFB\u52A1\u8FD8\u6CA1\u6709\u6307\u5B9A\u57FA\u7EBF",
      purpose: "\u8FD9\u4EF6\u4EFB\u52A1\u7684\u57FA\u7EBF\u8FD8\u6CA1\u5B9A\u3002\u65B0\u5206\u652F\u4ECE\u8FD9\u91CC\u62C9\uFF0C\u505A\u5B8C\u5408\u56DE\u8FD9\u91CC\u3002"
    };
    await persist(task);
    toast(t("clearBaseDone"), "success");
    render();
  }
  function arrangeBoard(task) {
    const repos = boardRepos(task);
    const slots = [];
    repos.forEach((repo) => {
      const root = String(repo.root || "").trim();
      if (root) slots.push({ repo: repo.key, kind: "long", index: 0, path: root, main: true });
      if (baselineDeclared(repo)) slots.push({ repo: repo.key, kind: "base", index: 0, path: repo.baseline.path || "" });
    });
    const used = /* @__PURE__ */ new Set();
    const top = [];
    const placed = {};
    const parallel = {};
    function slotKey(slot) {
      return slot.repo + ":" + slot.kind + ":" + slot.index;
    }
    function put(slot, member) {
      const key = slotKey(slot);
      if (!placed[key]) placed[key] = [];
      placed[key].push(member);
      used.add(member);
    }
    for (const member of task.members || []) {
      const dir = normPath(memberDir(member));
      const onTask = dir.endsWith("/" + String(task.id || "").toLowerCase()) || pathTail(dir) === String(task.id || "").toLowerCase();
      if (member.sessionId === task.coordinator || onTask) {
        top.push(member);
        used.add(member);
      }
    }
    for (const member of task.members || []) {
      if (used.has(member)) continue;
      const dir = normPath(memberDir(member));
      if (!dir.includes("/")) continue;
      const hit = slots.find((slot) => normPath(slot.path) && normPath(slot.path) === dir);
      if (hit) put(hit, member);
    }
    for (const member of task.members || []) {
      if (used.has(member)) continue;
      const dir = normPath(memberDir(member));
      if (!dir.includes("/")) continue;
      const repo = repos.find((item) => {
        const root2 = normPath(item.root);
        return root2 && (dir === root2 || dir.startsWith(root2 + "/") || dir.startsWith(root2 + "--worktrees/"));
      });
      if (!repo) continue;
      const root = normPath(repo.root);
      const tail = pathTail(dir);
      const legacyLong = (tail === "test" || tail === "develop" || tail === "release") && (dir.startsWith(root + "--worktrees/") || dir.startsWith(root + "/.worktrees/")) && !(repo.parallels || []).some((row) => normPath(row.path) === dir);
      if (legacyLong) continue;
      if (!parallel[repo.key]) parallel[repo.key] = /* @__PURE__ */ new Map();
      if (!parallel[repo.key].has(dir)) parallel[repo.key].set(dir, []);
      parallel[repo.key].get(dir).push(member);
      used.add(member);
    }
    return {
      top,
      placed,
      parallel,
      rest: (task.members || []).filter((member) => !used.has(member))
    };
  }
  function executionIds(task) {
    const ids = /* @__PURE__ */ new Set();
    if (!boardRepos(task)) return ids;
    const laid = arrangeBoard(task);
    for (const repo of boardRepos(task)) {
      for (const member of laid.placed[repo.key + ":base:0"] || []) ids.add(member.sessionId);
      const extras = laid.parallel[repo.key];
      if (!extras) continue;
      for (const list of extras.values()) {
        for (const member of list) ids.add(member.sessionId);
      }
    }
    return ids;
  }
  function executionFoldKeys(task) {
    const keys = [];
    const repos = boardRepos(task);
    if (!repos) return keys;
    const laid = arrangeBoard(task);
    for (const repo of repos) {
      keys.push("tree:" + task.id + ":repo:" + repo.key);
      keys.push("tree:" + task.id + ":long:" + repo.key);
      keys.push("tree:" + task.id + ":exec:" + repo.key);
      if (String(repo.root || "").trim()) keys.push("tree:" + task.id + ":slot:" + repo.key + ":long:0");
      if (baselineDeclared(repo)) keys.push("tree:" + task.id + ":slot:" + repo.key + ":base");
      const extras = laid.parallel[repo.key];
      if (extras) {
        for (const dir of extras.keys()) keys.push("tree:" + task.id + ":slot:" + repo.key + ":par:" + dir);
      }
    }
    if (laid.rest.length) keys.push("tree:" + task.id + ":rest");
    return keys;
  }
  function toggleExecution(task) {
    const keys = executionFoldKeys(task);
    if (!S.treeSeen) S.treeSeen = /* @__PURE__ */ new Set();
    const open = keys.some((key) => S.expanded.has(key));
    for (const key of keys) {
      S.treeSeen.add(key);
      if (open) S.expanded.delete(key);
      else S.expanded.add(key);
    }
    void renderDetail();
  }
  function repoExecKeys(task, repo, laid) {
    const keys = [
      "tree:" + task.id + ":repo:" + repo.key,
      "tree:" + task.id + ":exec:" + repo.key
    ];
    if (baselineDeclared(repo)) keys.push("tree:" + task.id + ":slot:" + repo.key + ":base");
    const extras = laid.parallel[repo.key];
    if (extras) {
      for (const dir of extras.keys()) keys.push("tree:" + task.id + ":slot:" + repo.key + ":par:" + dir);
    }
    return keys;
  }
  function repoExecOpen(task, repo) {
    return S.expanded.has("tree:" + task.id + ":repo:" + repo.key) && S.expanded.has("tree:" + task.id + ":exec:" + repo.key);
  }
  function toggleRepoExec(task, repo, laid) {
    const keys = repoExecKeys(task, repo, laid);
    if (!S.treeSeen) S.treeSeen = /* @__PURE__ */ new Set();
    const open = repoExecOpen(task, repo);
    for (const key of keys) {
      S.treeSeen.add(key);
      if (open) S.expanded.delete(key);
      else S.expanded.add(key);
    }
    void renderDetail();
  }
  function repoBar(task, repo, laid, repoOpen) {
    const repoKey = "tree:" + task.id + ":repo:" + repo.key;
    const line = document.createElement("div");
    line.className = "tree-line repo";
    const fold = document.createElement("button");
    fold.type = "button";
    fold.className = "tree-fold";
    const caret = document.createElement("span");
    caret.className = "caret";
    caret.textContent = repoOpen ? "\u25BE" : "\u25B8";
    const name = document.createElement("span");
    name.className = "group-name";
    name.textContent = repoTitle(repo);
    fold.append(caret, name);
    fold.onclick = () => treeToggle(repoKey);
    line.appendChild(fold);
    const shown = repoExecOpen(task, repo);
    const toggle = button2(
      shown ? "\u6536\u8D77" : "\u5C55\u5F00",
      "",
      () => toggleRepoExec(task, repo, laid),
      shown ? "\u6536\u8D77\u8FD9\u4E2A\u4ED3\u5E93\uFF0C\u53EA\u7559\u9879\u76EE\u540D\u79F0\u3002" : "\u5C55\u5F00\u8FD9\u4E2A\u4ED3\u5E93\u7684\u6267\u884C\u3001\u5206\u652F\u548C\u4F1A\u8BDD\u3002\u957F\u671F\u4E0D\u52A8\u3002"
    );
    toggle.classList.add("repo-exec");
    line.appendChild(toggle);
    const members = folderMembers(laid, repo, "repo");
    if (members.length) {
      const state = document.createElement("span");
      state.className = "state";
      paintGroupState(state, members);
      S.groupNodes.push({ el: state, list: members });
      line.appendChild(state);
    }
    return line;
  }
  function folderMembers(laid, repo, which) {
    const list = [];
    if (which !== "exec") {
      for (const member of laid.placed[repo.key + ":long:0"] || []) list.push(member);
    }
    if (which !== "long") {
      for (const member of laid.placed[repo.key + ":base:0"] || []) list.push(member);
      const extras = laid.parallel[repo.key];
      if (extras) {
        for (const members of extras.values()) {
          for (const member of members) list.push(member);
        }
      }
    }
    return list;
  }
  function repoRank(laid, repo) {
    const list = folderMembers(laid, repo, "repo");
    if (!list.length) return 2;
    const st = groupState(list);
    if (st === "running" || st === "running-child") return 0;
    if (st === "waiting") return 1;
    return 2;
  }
  function orderedRepos(task, laid) {
    return (boardRepos(task) || []).map((repo, index) => ({ repo, index, rank: repoRank(laid, repo) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map((row) => row.repo);
  }
  function repoActivitySig(task, laid) {
    const repos = boardRepos(task);
    if (!repos) return "";
    const placed = laid || arrangeBoard(task);
    return repos.map((repo) => repoRank(placed, repo)).join(",");
  }
  function boardEntry(repo) {
    const root = String(repo.path || "").replace(/\\/g, "/");
    return {
      key: repo.alias,
      name: repo.label || repo.alias,
      root,
      base: repo.base || "master",
      baseline: {
        branch: "\u672A\u6307\u5B9A",
        path: "",
        note: "\u8FD9\u4EF6\u4EFB\u52A1\u8FD8\u6CA1\u6709\u6307\u5B9A\u57FA\u7EBF",
        purpose: "\u8FD9\u4EF6\u4EFB\u52A1\u7684\u57FA\u7EBF\u8FD8\u6CA1\u5B9A\u3002\u65B0\u5206\u652F\u4ECE\u8FD9\u91CC\u62C9\uFF0C\u505A\u5B8C\u5408\u56DE\u8FD9\u91CC\u3002"
      },
      parallels: []
    };
  }
  function repoPicker(task) {
    const box = document.createElement("div");
    box.className = "menu repo-pick";
    const have = new Set((boardRepos(task) || []).map((repo) => repo.key));
    const rows = (S.catalog || []).filter((repo) => !have.has(repo.alias));
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "tree-note";
      empty.textContent = S.catalog && S.catalog.length ? t("repoAllIn") : t("noSessions");
      box.appendChild(empty);
    }
    for (const repo of rows) {
      const line = document.createElement("label");
      line.className = "repo-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = S.repoChosen.has(repo.alias);
      input.onchange = () => {
        if (input.checked) S.repoChosen.add(repo.alias);
        else S.repoChosen.delete(repo.alias);
      };
      const name = document.createElement("span");
      name.textContent = repo.label || repo.alias;
      line.append(input, name);
      box.appendChild(line);
    }
    const actions = document.createElement("div");
    actions.className = "repo-actions";
    actions.append(
      button2(t("repoSave"), "primary", () => void addChosenRepos(task), "\u53EA\u5199\u5165\u8FD9\u4EF6\u4EFB\u52A1\u7684\u76EE\u5F55\u3002\u4E0D\u5EFA worktree\uFF0C\u4E0D\u6539\u4EE3\u7801\u3002"),
      button2(t("cancel"), "", () => {
        S.repoPick = false;
        S.repoChosen = /* @__PURE__ */ new Set();
        void renderDetail();
      })
    );
    box.appendChild(actions);
    return box;
  }
  async function addChosenRepos(task) {
    const chosen = [...S.repoChosen];
    if (!chosen.length) {
      toast(t("repoNeedPick"), "error");
      return;
    }
    if (!task.board || typeof task.board !== "object") task.board = { repos: [] };
    if (!Array.isArray(task.board.repos)) task.board.repos = [];
    const have = new Set(task.board.repos.map((repo) => repo.key));
    let added = 0;
    for (const alias of chosen) {
      if (have.has(alias)) continue;
      const repo = (S.catalog || []).find((item) => item.alias === alias);
      if (!repo) continue;
      task.board.repos.push(boardEntry(repo));
      have.add(alias);
      added += 1;
    }
    if (!added) {
      toast(t("repoAllIn"), "error");
      return;
    }
    await persist(task);
    S.repoPick = false;
    S.repoChosen = /* @__PURE__ */ new Set();
    S.lastKey = "";
    toast(t("repoAdded") + " " + added, "success");
    render();
  }
  var LEDGER_FILES = ["HEAD.md", "SUMMARY.md", "DECISIONS.md", "RUNBOOK.md"];
  function ledgerDir(task) {
    return String(task.progressDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  }
  async function openLedger(name, path) {
    const info = await statPath(path);
    if (!info) {
      toast(name + " \xB7 " + t("noFile"), "error");
      return;
    }
    await openReader(name, path);
  }
  function renderLedger(task, box) {
    const dir = ledgerDir(task);
    if (!dir) return;
    const stale = box.querySelector(".ledger");
    if (stale) stale.remove();
    const row = document.createElement("div");
    row.className = "files ledger";
    const label = document.createElement("span");
    label.className = "dirs-label";
    label.textContent = "\u8D26\u672C";
    row.appendChild(label);
    for (const name of LEDGER_FILES) {
      const path = dir + "/" + name;
      const chip = document.createElement("span");
      chip.className = "file click";
      chip.textContent = name;
      chip.title = path;
      chip.onclick = () => void openLedger(name, path);
      row.appendChild(chip);
      void statPath(path).then((info) => {
        if (!info) {
          chip.textContent = name + " \xB7 \u2014";
          chip.classList.add("missing");
          return;
        }
        chip.textContent = name + " \xB7 " + humanSize(info.size);
        const budget = FILE_BUDGET[name] || 0;
        if (budget && info.size >= budget) chip.classList.add("bad");
      });
    }
    box.appendChild(row);
  }
  function renderBoard(task, box) {
    renderLedger(task, box);
    const laid = arrangeBoard(task);
    const repos = orderedRepos(task, laid);
    if (laid.top.length) {
      const key = "tree:" + task.id + ":coord";
      const open = treeOpen(key, false);
      const line = document.createElement("div");
      line.className = "tree-line";
      line.appendChild(treeButton("\u534F\u8C03", key, open, ""));
      line.appendChild(slotAdd(task, key, "\u534F\u8C03", absoluteDir(task.progressDir)));
      box.appendChild(line);
      if (S.newFor === key) box.appendChild(newSessionEditor(task, "\u534F\u8C03", laid.top));
      if (open) {
        const grid = document.createElement("div");
        grid.className = "members";
        for (const member of laid.top) grid.appendChild(memberRow(task, member));
        box.appendChild(grid);
      }
    }
    for (const repo of repos) {
      const repoKey = "tree:" + task.id + ":repo:" + repo.key;
      const repoOpen = treeOpen(repoKey, false);
      box.appendChild(repoBar(task, repo, laid, repoOpen));
      if (!repoOpen) continue;
      const body = document.createElement("div");
      body.className = "tree-body";
      const longKey = "tree:" + task.id + ":long:" + repo.key;
      const longOpen = treeOpen(longKey, false);
      body.appendChild(treeButton("\u4E3B\u68C0\u51FA", longKey, longOpen, "sub long", folderMembers(laid, repo, "long")));
      if (longOpen) {
        const longBody = document.createElement("div");
        longBody.className = "tree-body";
        const root = String(repo.root || "").trim();
        if (root) {
          const members = laid.placed[repo.key + ":long:0"] || [];
          longBody.appendChild(treeSlot(task, repo.base || "master", "\u4E3B\u68C0\u51FA", members, "\u4E3B\u68C0\u51FA\u53EA\u8BFB\u3002\u5408\u957F\u671F\u5206\u652F\u65F6\u4E34\u65F6 detached\uFF0C\u5408\u5B8C\u5207\u56DE\u4E3B\u5206\u652F\u3002", "tree:" + task.id + ":slot:" + repo.key + ":long:0", "\u4E3B\u68C0\u51FA\u53EA\u8BFB\u3002\u4E0D\u5728\u8FD9\u91CC\u6539\u4EE3\u7801\u3002", root));
        } else {
          const empty = document.createElement("div");
          empty.className = "tree-empty";
          empty.textContent = t("execEmpty");
          longBody.appendChild(empty);
        }
        body.appendChild(longBody);
      }
      const execKey = "tree:" + task.id + ":exec:" + repo.key;
      const execOpen = treeOpen(execKey, false);
      body.appendChild(treeButton("\u6267\u884C", execKey, execOpen, "sub", folderMembers(laid, repo, "exec")));
      if (execOpen) {
        const execBody = document.createElement("div");
        execBody.className = "tree-body";
        let execRows = 0;
        if (baselineDeclared(repo)) {
          const baseline = repo.baseline;
          const baseMembers = laid.placed[repo.key + ":base:0"] || [];
          execBody.appendChild(treeSlot(task, baseline.branch, "\u57FA\u7EBF", baseMembers, baseline.note || "", "tree:" + task.id + ":slot:" + repo.key + ":base", baseline.purpose || "\u8FD9\u4EF6\u4EFB\u52A1\u7684\u57FA\u7EBF\u3002\u65B0\u5206\u652F\u4ECE\u8FD9\u91CC\u62C9\uFF0C\u505A\u5B8C\u5408\u56DE\u8FD9\u91CC\u3002", baseline.path));
          execRows += 1;
        }
        const extras = laid.parallel[repo.key];
        if (extras) {
          for (const [dir, members] of extras) {
            execBody.appendChild(treeSlot(task, pathTail(dir), "\u5E76\u884C", members, "", "tree:" + task.id + ":slot:" + repo.key + ":par:" + dir, parallelPurpose(repo, dir), dir));
            execRows += 1;
          }
        }
        if (!execRows) {
          const empty = document.createElement("div");
          empty.className = "tree-empty";
          empty.textContent = t("execEmpty");
          execBody.appendChild(empty);
        }
        body.appendChild(execBody);
      }
      box.appendChild(body);
    }
    if (laid.rest.length) {
      const key = "tree:" + task.id + ":rest";
      const open = treeOpen(key, false);
      box.appendChild(treeButton("\u672A\u5F52\u5165\u76EE\u5F55 " + laid.rest.length, key, open, ""));
      if (open) {
        const grid = document.createElement("div");
        grid.className = "members";
        for (const member of laid.rest) grid.appendChild(memberRow(task, member));
        box.appendChild(grid);
      }
    }
    S.repoActivity = repoActivitySig(task, laid);
  }
  async function renderDetail() {
    const box = el2("detail");
    box.replaceChildren();
    S.stateNodes = [];
    S.groupNodes = [];
    const task = currentTask();
    if (!task) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = t("pick");
      box.appendChild(empty);
      return;
    }
    const head = document.createElement("div");
    head.className = "head";
    const name = document.createElement("span");
    name.className = "head-name";
    name.textContent = task.title || task.id;
    head.appendChild(name);
    const idBadge = document.createElement("span");
    idBadge.className = "tag id";
    idBadge.textContent = task.id;
    idBadge.title = "\u4EFB\u52A1 id\uFF08\u76EE\u5F55\u540D task-<id>\uFF09";
    head.appendChild(idBadge);
    if (isMine(task)) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = t("you");
      head.appendChild(tag);
    }
    const headActions = document.createElement("span");
    headActions.className = "row-actions";
    const del = button2(S.deleting === task.id ? t("confirm") : t("delete"), "danger", () => {
      if (S.deleting !== task.id) {
        S.deleting = task.id;
        render();
        clearTimeout(S.deleteTimer);
        S.deleteTimer = setTimeout(() => {
          S.deleting = null;
          render();
        }, 4e3);
        return;
      }
      clearTimeout(S.deleteTimer);
      S.deleting = null;
      void removeTask(task.id).then(render);
    }, t("hintDelete"));
    const moreBtn = button2("\u22EF", "", () => {
      S.headMenu = !S.headMenu;
      void renderDetail();
    });
    moreBtn.title = t("actions");
    if (!task.coordinator) {
      headActions.append(
        button2(
          S.coordBusy ? t("creating") : t("makeCoord"),
          "accent",
          () => void ensureCoordinator(task),
          t("hintMakeCoord")
        )
      );
    }
    headActions.append(
      button2(t("addRepo"), "accent", () => {
        S.repoPick = !S.repoPick;
        S.repoChosen = /* @__PURE__ */ new Set();
        void renderDetail();
      }, "\u4ECE\u4ED3\u5E93\u540D\u5355\u91CC\u52A0\u9879\u76EE\u3002\u52A0\u4E0A\u5C31\u5E26\u4E3B\u68C0\u51FA\uFF08root + base\uFF09\uFF1B\u4E0D\u5EFA worktree\uFF0C\u6267\u884C\u57FA\u7EBF\u5148\u7A7A\u7740\u3002"),
      button2(t("addSession"), "accent", () => void openPicker(task), t("hintAdd")),
      moreBtn,
      del
    );
    head.appendChild(headActions);
    box.appendChild(head);
    if (S.repoPick) box.appendChild(repoPicker(task));
    box.appendChild(phaseBar(task));
    if (S.headMenu) {
      const menu = document.createElement("div");
      menu.className = "headmenu";
      menu.append(
        button2(t("settle"), "accent", () => void runSettle(task), t("hintSettle")),
        button2(t("summarize"), "accent", async () => {
          if (!task.coordinator) {
            toast(t("noCoord"), "error");
            return;
          }
          try {
            await gotoSession(task.coordinator);
            await host.compose({ text: t("summaryPrompt")(task.title || task.id, task.progressDir || ""), mode: "replace" });
            toast(t("summaryQueued"), "success");
          } catch (error) {
            toast(String(error && error.code || "ERR"), "error");
          }
        }, t("hintSummary")),
        button2(t("tidyTitles"), "accent", async () => {
          if (!task.coordinator) {
            toast(t("noCoord"), "error");
            return;
          }
          try {
            await gotoSession(task.coordinator);
            await host.compose({ text: t("titlePrompt")(task.title || task.id, task.progressDir || ""), mode: "replace" });
            toast(t("summaryQueued"), "success");
          } catch (error) {
            toast(String(error && error.code || "ERR"), "error");
          }
        }, t("hintTidyTitles")),
        button2(t("edit"), "", () => openForm("edit", task), t("hintEdit")),
        del
      );
      box.appendChild(menu);
    }
    const prow = document.createElement("div");
    prow.className = "progress";
    const plabel = document.createElement("span");
    plabel.className = "progress-label";
    plabel.textContent = t("progress");
    const ppath = document.createElement("span");
    ppath.className = "progress-path";
    ppath.textContent = task.progressDir || "";
    ppath.title = task.progressDir || "";
    prow.append(plabel, ppath);
    if (!readable(task)) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = t("external");
      prow.appendChild(tag);
    }
    const boardUrl = BOARD_SITE + "/board/#" + encodeURIComponent(task.id);
    prow.append(
      button2(t("copyPath"), "", async () => {
        try {
          await host.writeClipboard(task.progressDir || "");
          toast(t("copyDone"), "success");
        } catch (error) {
          toast(String(error && error.code || "ERR"), "error");
        }
      }),
      button2(t("webBoard"), "", async () => {
        if (typeof host.openUrl === "function") {
          try {
            await host.openUrl(boardUrl);
            return;
          } catch (error) {
          }
        }
        try {
          await host.writeClipboard(boardUrl);
          toast(t("urlCopied"), "success");
        } catch (error) {
          toast(String(error && error.code || "ERR"), "error");
        }
      }, t("webBoardHint"))
    );
    box.appendChild(prow);
    const filesBox = document.createElement("div");
    filesBox.className = "files";
    box.appendChild(filesBox);
    if (!readable(task)) {
      const hint = document.createElement("div");
      hint.className = "warn";
      hint.textContent = t("unreadable");
      filesBox.appendChild(hint);
    } else {
      void renderFiles(task, filesBox);
    }
    const members = task.members || [];
    if (!members.length) {
      const warn = document.createElement("div");
      warn.className = "warn";
      warn.textContent = t("noPeers");
      box.appendChild(warn);
    }
    if (boardRepos(task)) {
      renderBoard(task, box);
      return;
    }
    const groups = groupMembers(members);
    const entries = [...groups.entries()].map(([key, list]) => {
      const hasCoord = Boolean(task.coordinator) && list.some((m) => m.sessionId === task.coordinator);
      const st = groupState(list);
      const rank = hasCoord ? 0 : st === "running" || st === "running-child" ? 1 : st === "waiting" ? 2 : st === "failed" ? 3 : st === "done" ? 4 : 5;
      return { key, list, hasCoord, rank };
    });
    entries.sort((a, b) => a.rank - b.rank);
    for (const entry of entries) {
      const ordered = [...entry.list].sort((a, b) => (b.sessionId === task.coordinator ? 1 : 0) - (a.sessionId === task.coordinator ? 1 : 0));
      box.appendChild(groupHeader(task, entry.key, entry.list, entry.hasCoord));
      if (S.newFor === entry.key) box.appendChild(newSessionEditor(task, entry.key, entry.list));
      if (!S.expanded.has(entry.key)) continue;
      const grid = document.createElement("div");
      grid.className = "members";
      for (const member of ordered) grid.appendChild(memberRow(task, member));
      box.appendChild(grid);
    }
  }
  async function renderFiles(task, box) {
    let sibling = box.nextElementSibling;
    while (sibling && sibling.classList && sibling.classList.contains("dirs")) {
      const after = sibling.nextElementSibling;
      sibling.remove();
      sibling = after;
    }
    const files = await progressFiles(task);
    const rows = await Promise.all(
      files.map(async (file) => {
        if (file.group === "dir") {
          const listing = await host.listDir(file.path).catch(() => null);
          const entries = listing ? (listing.entries || []).filter((e) => e.kind === "file") : [];
          return { ...file, count: entries.length, names: entries.map((e) => e.name) };
        }
        const info = await statPath(file.path);
        return { ...file, info, size: info ? info.size : 0 };
      })
    );
    box.replaceChildren();
    const breaches = rows.filter((r) => r.budget && r.size >= r.budget * 0.8).sort((a, b) => b.size / b.budget - a.size / a.budget);
    if (breaches.length) {
      const worst = breaches[0];
      const pct = Math.round(worst.size / worst.budget * 100);
      const alert = document.createElement("div");
      alert.className = "alert" + (pct >= 100 ? " bad" : "");
      const text = document.createElement("span");
      text.className = "alert-text";
      text.textContent = t("overBudget") + " \xB7 " + worst.name + " " + pct + "%";
      alert.append(text, button2(t("settle"), "accent", () => void runSettle(task), t("hintSettle")));
      box.appendChild(alert);
    }
    const makeChip = (row, label) => {
      const el3 = document.createElement("span");
      el3.className = "file" + (row.info || row.group === "dir" ? "" : " missing");
      el3.textContent = row.name + " \xB7 " + label;
      const role = t("fileRole")(row.name);
      el3.title = row.path + (role ? "\n" + role : "");
      if (row.group === "dir") el3.classList.add("dir");
      if (row.group === "core" || row.group === "progress") {
        const owner = row.group === "progress" ? progressOwner(task, row.name) : null;
        const who = owner ? owner.alias || owner.title || owner.sessionId.slice(-6) : t("ownerCoord");
        const over = row.budget && row.size >= row.budget * 0.8;
        const fix = document.createElement("button");
        fix.type = "button";
        fix.className = "btn tiny" + (over ? " accent" : "");
        fix.textContent = t("converge");
        fix.title = t("convergeHint")(who);
        fix.onclick = (event) => {
          event.stopPropagation();
          void convergeFile(task, row);
        };
        el3.appendChild(fix);
      }
      return el3;
    };
    const coreRows = boardRepos(task) ? [] : rows.filter((r) => r.group === "core");
    for (const row of coreRows) {
      const el3 = makeChip(row, row.info ? humanSize(row.size) : "\u2014");
      if (row.info) {
        el3.classList.add("click");
        el3.onclick = () => void openReader(row.name, row.path);
      }
      if (row.budget && row.size > 0) {
        el3.appendChild(budgetBar(row.size, row.budget));
        if (row.size >= row.budget) el3.classList.add("bad");
      }
      box.appendChild(el3);
    }
    const progressRows = rows.filter((r) => r.group === "progress");
    if (progressRows.length) {
      const total = progressRows.reduce((a, r) => a + r.size, 0);
      const max = progressRows.reduce((a, r) => Math.max(a, r.size), 0);
      const head = document.createElement("span");
      head.className = "file click dir";
      head.textContent = "progress/ \xB7 " + progressRows.length + " \xB7 " + humanSize(total) + " \xB7 max " + humanSize(max);
      head.title = S.filesOpen ? t("foldFiles") : t("unfoldFiles")(progressRows.length);
      head.onclick = () => {
        S.filesOpen = !S.filesOpen;
        void renderDetail();
      };
      box.appendChild(head);
      if (S.filesOpen) {
        for (const row of progressRows) {
          const el3 = makeChip(row, row.info ? humanSize(row.size) : "\u2014");
          if (row.info) {
            el3.classList.add("click");
            el3.onclick = () => void openReader(row.name, row.path);
          }
          if (row.size > 0) el3.appendChild(budgetBar(row.size, row.budget));
          if (row.size >= row.budget) el3.classList.add("bad");
          box.appendChild(el3);
        }
      } else if (progressRows.some((r) => r.size >= r.budget)) {
        head.classList.add("bad");
      }
    }
    const dirRows = rows.filter((r) => r.group === "dir");
    if (dirRows.length || boardRepos(task)) {
      const dirs = document.createElement("div");
      dirs.className = "dirs";
      const label = document.createElement("span");
      label.className = "dirs-label";
      label.textContent = t("folders");
      dirs.appendChild(label);
      for (const row of dirRows) {
        const el3 = makeChip(row, row.count ? row.count + " \u4E2A\u6587\u4EF6" : t("dirEmpty"));
        el3.classList.add("click");
        el3.onclick = () => void openReader(row.name, row.path, row.names.length ? row.names.join("\n") : t("dirEmpty"));
        dirs.appendChild(el3);
      }
      if (boardRepos(task)) {
        const open = executionFoldKeys(task).some((key) => S.expanded.has(key));
        const fold = button2(open ? t("foldAll") : t("foldOpen"), "", () => toggleExecution(task), "\u6536\u8D77\u540E\u6BCF\u4E2A\u4ED3\u5E93\u53EA\u7559\u9879\u76EE\u540D\u79F0\uFF0C\u4E3B\u68C0\u51FA\u4E00\u548C\u6267\u884C\u4E00\u8D77\u6298\u4E0A\u3002\u534F\u8C03\u4E0D\u52A8\u3002");
        fold.classList.add("foldall");
        dirs.appendChild(fold);
      }
      box.after(dirs);
    }
    const again = document.createElement("button");
    again.type = "button";
    again.className = "btn tiny";
    again.textContent = "\u21BB";
    again.title = t("refreshSizes");
    again.onclick = (event) => {
      event.stopPropagation();
      void renderFiles(task, box);
    };
    box.appendChild(again);
  }
  function progressOwner(task, name) {
    const m = String(name).match(/^progress-([A-Za-z0-9]+)\.md$/);
    if (!m) return null;
    return (task.members || []).find((x) => String(x.sessionId || "").endsWith(m[1])) || null;
  }
  async function convergeFile(task, row) {
    const kind = row.group === "progress" ? "progress" : "core";
    const owner = kind === "progress" ? progressOwner(task, row.name) : null;
    const target = kind === "progress" ? owner && owner.sessionId : task.coordinator;
    if (!target) {
      toast(t("noOwner"), "error");
      return;
    }
    try {
      await gotoSession(target);
      await host.compose({
        text: t("convergePrompt")(task.title || task.id, task.progressDir || "", row.name, kind),
        mode: "replace"
      });
      toast(t("convergeQueued"), "success");
    } catch (error) {
      toast(String(error && error.code || "ERR"), "error");
    }
  }
  function budgetBar(size, budget) {
    const bar = document.createElement("span");
    bar.className = "bar";
    const ratio = budget ? size / budget : 0;
    if (ratio >= 1) bar.classList.add("full");
    else if (ratio >= 0.8) bar.classList.add("warn");
    const fill = document.createElement("i");
    fill.style.width = Math.min(100, Math.round(ratio * 100)) + "%";
    bar.appendChild(fill);
    bar.title = humanSize(size) + " / " + humanSize(budget);
    return bar;
  }
  async function openReader(name, path, preset) {
    const mask = document.createElement("div");
    mask.className = "reader-mask";
    const box = document.createElement("div");
    box.className = "reader";
    const head = document.createElement("div");
    head.className = "reader-head";
    const title = document.createElement("span");
    title.className = "reader-name";
    title.textContent = name;
    head.appendChild(title);
    const close = button2(t("readerClose"), "", () => mask.remove());
    mask.onclick = (event) => {
      if (event.target === mask) mask.remove();
    };
    const body = document.createElement("pre");
    body.className = "reader-body";
    box.append(head, body);
    mask.appendChild(box);
    document.body.appendChild(mask);
    let text = preset || "";
    if (!text) {
      try {
        const result = await host.readFile(path);
        text = String(result && result.content || "");
      } catch (error) {
        text = String(error && error.code || t("readFail"));
      }
    }
    const lines = text.split(/\r?\n/);
    body.textContent = lines.slice(0, 200).join("\n") || t("dirEmpty");
    if (lines.length > 200) {
      const note = document.createElement("div");
      note.className = "reader-note";
      note.textContent = t("readerTruncated") + " \xB7 " + lines.length + " \u884C";
      box.appendChild(note);
    }
    const copy = button2(t("readerCopy"), "accent", async () => {
      try {
        await host.writeClipboard(text);
        toast(t("copyDone"), "success");
      } catch (error) {
        toast(String(error && error.code || "ERR"), "error");
      }
    });
    head.append(copy, close);
  }
  function humanSize(size) {
    if (!size) return "0";
    if (size < 1024) return size + "B";
    if (size < 1024 * 1024) return Math.round(size / 1024) + "K";
    return (size / 1024 / 1024).toFixed(1) + "M";
  }
  function render() {
    el2("count").textContent = String(visibleTasks().length);
    renderTabs();
    renderList();
    void renderDetail();
    refreshBadge();
  }
  function toast(message, kind) {
    const box = el2("toast");
    box.textContent = message;
    box.className = "toast show " + (kind || "");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
      box.className = "toast";
    }, 2200);
  }
  async function reorderTasks(fromId, toId) {
    const from = S.ids.indexOf(fromId);
    const to = S.ids.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    const beforeIds = S.ids.slice();
    S.ids.splice(from, 1);
    S.ids.splice(to, 0, fromId);
    try {
      await writeTasks({ op: "order", ids: S.ids.slice() });
    } catch (error) {
      S.ids = beforeIds;
      await failRoster(error);
      render();
      return;
    }
    render();
  }
  async function reorder(task, fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const members = task.members || [];
    const from = members.findIndex((m) => m.sessionId === fromId);
    const to = members.findIndex((m) => m.sessionId === toId);
    if (from < 0 || to < 0) return;
    const [row] = members.splice(from, 1);
    members.splice(to, 0, row);
    await persist(task);
    render();
  }
  async function dropMember(task, sessionId) {
    task.members = (task.members || []).filter((m) => m.sessionId !== sessionId);
    if (task.coordinator === sessionId) task.coordinator = null;
    await persist(task);
    render();
  }
  async function setCoordinator(task, sessionId) {
    if (sessionId && executionIds(task).has(sessionId)) {
      toast(t("execCoord"), "error");
      return;
    }
    task.coordinator = sessionId;
    await persist(task);
    render();
  }
  async function setRole(task, sessionId, role) {
    const member = (task.members || []).find((m) => m.sessionId === sessionId);
    if (!member) return;
    member.role = role;
    await persist(task);
    render();
  }
  async function setAlias(task, sessionId, value) {
    const member = (task.members || []).find((m) => m.sessionId === sessionId);
    if (!member) return;
    const text = String(value || "").trim();
    if (text) member.alias = text;
    else delete member.alias;
    S.renaming = null;
    S.openMenu = null;
    await persist(task);
    render();
  }
  async function addMember(task, row) {
    task.members = task.members || [];
    if (task.members.some((m) => m.sessionId === row.id)) {
      toast(t("already"), "");
      return;
    }
    task.members.push({ sessionId: row.id, title: row.title, directory: row.project });
    await persist(task);
    closePicker();
    render();
    toast(t("added"), "success");
  }
  function defaultDir() {
    const root = (S.settings.progressRoot || DEFAULT_ROOT).replace(/\/+$/, "");
    return root + "/<id>";
  }
  function openForm(mode, task) {
    S.formMode = mode;
    S.formId = task ? task.id : null;
    el2("f-heading").textContent = mode === "edit" ? t("edit") : t("newTask");
    el2("f-title").value = task ? task.title || "" : "";
    el2("f-goal").value = task ? task.goal || "" : "";
    el2("f-accept").value = task ? task.acceptance || "" : "";
    el2("f-dir").value = task ? task.progressDir || "" : defaultDir();
    el2("f-dir-hint").textContent = t("folderHint");
    el2("form").classList.add("show");
    el2("f-title").focus();
  }
  function closeForm() {
    el2("form").classList.remove("show");
  }
  function absoluteDir(dir) {
    return String(dir || "").replace(/^~/, "C:\\Users\\HUAWEI").replace(/\//g, "\\");
  }
  async function registerProject(task) {
    if (typeof host.serviceRequest !== "function") return { error: "no-service-api" };
    const dir = absoluteDir(task.progressDir);
    if (!dir) return { error: "bad-dir" };
    try {
      await withTimeout(
        host.serviceRequest({
          method: "GET",
          path: "/registerProject",
          // 侧栏项目名与任务 id 对得上：标题 · task-<id>。
          query: { dir, label: (task.title || task.id) + " \xB7 " + task.id }
        }),
        8e3,
        "registerProject"
      );
      return {};
    } catch (error) {
      return { error: String(error && error.code || error && error.message || "ERR") };
    }
  }
  async function startCoordinatorSession(task) {
    if (typeof host.startSession !== "function") return { error: "no-start-session" };
    const dir = absoluteDir(task.progressDir);
    const want = dir.replace(/\\/g, "/").toLowerCase();
    let target = null;
    for (let attempt = 0; attempt < 10 && !target; attempt++) {
      const projects = await host.listProjects().catch(() => null);
      const list = projects && Array.isArray(projects.projects) ? projects.projects : [];
      target = list.find((project) => String(project.directory || "").replace(/\\/g, "/").toLowerCase() === want) || null;
      if (!target) await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (!target) return { error: "no-project" };
    const brief = [
      "\u4F60\u662F\u8FD9\u4EF6\u4EFB\u52A1\u7684\u534F\u8C03\u4F1A\u8BDD\u3002",
      "\u4EFB\u52A1 id\uFF1A" + task.id,
      "\u4EFB\u52A1\u76EE\u5F55\uFF1A" + dir,
      "\u6807\u9898\uFF1A" + (task.title || ""),
      "\u505A\u4EC0\u4E48\uFF1A" + (task.goal || ""),
      "\u9A8C\u6536\uFF1A" + (task.acceptance || ""),
      "\u4E0D\u6539\u4E1A\u52A1\u4EE3\u7801\uFF1B\u8981\u53D6\u8BC1\u6216\u52A8\u624B\u5C31\u6D3E\u7ED9\u6210\u5458\u3002",
      "",
      "\u5148\u8BFB " + dir + "\\HEAD.md \u4E0E SUMMARY.md\uFF0C\u518D\u6309 rules/task-collab.md \u5DE5\u4F5C\u3002"
    ].join("\n");
    const base = {
      providerId: "task-hub",
      id: task.id,
      title: task.title || task.id,
      url: "https://task-hub.local/" + encodeURIComponent(task.id),
      projectId: target.id,
      navigation: "preserve"
    };
    try {
      let res = null;
      try {
        res = await withTimeout(host.startSession({ ...base, text: brief }), 18e4, "startSession");
      } catch (error) {
        if (String(error && error.code || "") !== "NOT_GRANTED") throw error;
        res = await withTimeout(host.startSession(base), 18e4, "startSession");
      }
      if (res && res.sessionId) return { id: String(res.sessionId) };
      return { error: String(res && (res.failure || res.sent) || "no-session") };
    } catch (error) {
      return { error: String(error && error.code || error && error.message || "ERR") };
    }
  }
  var coordRetrying = /* @__PURE__ */ new Set();
  async function retryCoordinator(taskId, tries = 24) {
    if (coordRetrying.has(taskId)) return;
    coordRetrying.add(taskId);
    try {
      for (let i = 0; i < tries; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5e3));
        const task = S.tasks.get(taskId);
        if (!task || task.coordinator) return;
        const coord = await startCoordinatorSession(task);
        if (coord.id) {
          const coordTitle = t("coordPrefix") + (task.title || task.id);
          task.coordinator = coord.id;
          task.members = Array.isArray(task.members) ? task.members : [];
          if (!task.members.some((member) => member.sessionId === coord.id)) {
            task.members.push({ sessionId: coord.id, title: coordTitle, directory: task.id, role: "main" });
          }
          try {
            await persist(task);
          } catch {
            return;
          }
          render();
          toast(t("coordCreated"), "success");
          return;
        }
        if (String(coord.error) !== "no-project") return;
      }
    } finally {
      coordRetrying.delete(taskId);
    }
  }
  async function ensureCoordinator(task) {
    if (S.coordBusy) return;
    if (coordRetrying.has(task.id)) {
      toast(t("coordRetrying"), "info");
      return;
    }
    S.coordBusy = true;
    render();
    try {
      const reg = await registerProject(task);
      const coordTitle = t("coordPrefix") + (task.title || task.id);
      const coord = await startCoordinatorSession(task);
      if (!coord.id) {
        toast(
          t("coordFailed") + " " + String(coord.error || "") + (reg.error ? " / " + reg.error : ""),
          "error"
        );
        if (String(coord.error) === "no-project") void retryCoordinator(task.id);
        return;
      }
      task.coordinator = coord.id;
      task.members = Array.isArray(task.members) ? task.members : [];
      if (!task.members.some((m) => m.sessionId === coord.id)) {
        task.members.push({ sessionId: coord.id, title: coordTitle, directory: task.id, role: "main" });
      }
      await persist(task);
      toast(t("coordCreated"), "success");
    } finally {
      S.coordBusy = false;
      render();
    }
  }
  async function archiveTaskDir(task) {
    if (typeof host.serviceRequest !== "function") return { error: "no-service-api" };
    const dir = absoluteDir(task.progressDir);
    if (!dir) return { error: "bad-dir" };
    try {
      const res = await withTimeout(
        host.serviceRequest({
          method: "GET",
          path: "/archiveTask",
          query: { dir, id: task.id }
        }),
        1e4,
        "archiveTask"
      );
      const text = typeof res?.body === "string" ? res.body : "";
      const data = text ? JSON.parse(text) : null;
      if (data && data.path) return { path: String(data.path) };
      return { error: data && data.error || "empty" };
    } catch (error) {
      return { error: String(error && error.code || error && error.message || "ERR") };
    }
  }
  async function submitForm() {
    const title = el2("f-title").value.trim();
    const goal = el2("f-goal").value.trim();
    const acceptance = el2("f-accept").value.trim();
    if (!title || !goal || !acceptance) {
      toast(t("must"), "error");
      return;
    }
    if (S.saveBusy) return;
    const dir = el2("f-dir").value.trim() || defaultDir();
    if (S.formMode === "edit" && S.formId) {
      const task2 = S.tasks.get(S.formId);
      if (!task2) return;
      S.saveBusy = true;
      try {
        task2.title = title;
        task2.goal = goal;
        task2.acceptance = acceptance;
        task2.progressDir = dir;
        await persist(task2);
        await ensureFolder(task2, false);
      } finally {
        S.saveBusy = false;
      }
      closeForm();
      render();
      toast(t("updated"), "success");
      return;
    }
    const id = "task-" + Date.now().toString(36).slice(-6);
    const task = {
      id,
      title,
      goal,
      acceptance,
      progressDir: dir.includes("<id>") ? dir.replace("<id>", id) : dir,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      // 2026-11-05：不把「建任务的那个会话」绑进来，任务只认自己的协调会话。
      members: []
    };
    const saveBtn = el2("f-save");
    saveBtn.disabled = true;
    saveBtn.textContent = t("saving");
    S.saveBusy = true;
    try {
      await persist(task);
      await ensureFolder(task, true);
      await registerProject(task);
      const coordTitle = t("coordPrefix") + title;
      const coord = await startCoordinatorSession(task);
      if (coord.id) {
        task.coordinator = coord.id;
        task.members = [{ sessionId: coord.id, title: coordTitle, directory: task.id, role: "main" }];
        await persist(task);
        S.selected = task.id;
        closeForm();
        render();
        toast(t("created") + " \xB7 " + t("coordCreated"), "success");
        return;
      }
      S.selected = task.id;
      closeForm();
      render();
      toast(t("created") + " \xB7 " + t("coordFailed") + " " + String(coord.error || "") + "\u3002" + t("coordRetry"), "error");
      if (String(coord.error) === "no-project") void retryCoordinator(task.id);
    } finally {
      S.saveBusy = false;
      saveBtn.disabled = false;
      saveBtn.textContent = t("save");
    }
  }
  function renderPicker() {
    const box = el2("p-list");
    box.replaceChildren();
    const text = S.pickQ.trim().toLowerCase();
    const rows = S.pickRows.filter(
      (row) => !text || row.title.toLowerCase().includes(text) || row.project.toLowerCase().includes(text) || row.id.toLowerCase().includes(text)
    );
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = t("noSessions");
      box.appendChild(empty);
      return;
    }
    for (const row of rows) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "pick";
      const name = document.createElement("span");
      name.className = "pick-name";
      name.textContent = row.title;
      const sub = document.createElement("span");
      sub.className = "pick-sub";
      sub.textContent = row.project + " \xB7 " + row.id.slice(-6);
      item.append(name, sub);
      item.onclick = () => {
        const task = currentTask();
        if (task) void addMember(task, row);
      };
      box.appendChild(item);
    }
  }
  async function openPicker(task) {
    S.pickQ = "";
    S.pickRows = [];
    el2("p-search").value = "";
    el2("p-hint").textContent = t("addTo") + " \u300C" + (task.title || task.id) + "\u300D";
    el2("p-list").textContent = t("loading");
    el2("picker").classList.add("show");
    const rows = [];
    const snapshot = await host.listProjects().catch(() => null);
    const projects = snapshot && Array.isArray(snapshot.projects) ? snapshot.projects : [];
    for (const project of projects) {
      const sessionsSnapshot = await host.listSessions(project.id).catch(() => null);
      const sessions = sessionsSnapshot && Array.isArray(sessionsSnapshot.sessions) ? sessionsSnapshot.sessions : [];
      for (const session of sessions) {
        if (session.parentId || session.archivedAt) continue;
        rows.push({
          id: session.id,
          title: session.title || session.id,
          project: project.name || project.directory || ""
        });
      }
    }
    rows.sort((a, b) => a.title.localeCompare(b.title));
    S.pickRows = rows;
    renderPicker();
  }
  function closePicker() {
    el2("picker").classList.remove("show");
  }
  async function autoTick() {
    if (document.querySelector(".sheet.show") || S.dragId) return;
    await loadAll();
  }
  function setAuto(on) {
    const btn = el2("auto");
    if (on && !S.auto) {
      S.auto = setInterval(() => void autoTick(), AUTO_MS);
      btn.classList.add("active");
      btn.textContent = t("auto");
      void autoTick();
      return;
    }
    if (!on && S.auto) {
      clearInterval(S.auto);
      S.auto = 0;
      btn.classList.remove("active");
      btn.textContent = t("auto");
    }
  }
  function toggleAuto() {
    const next = !S.auto;
    setAuto(next);
    host.storage.set(AUTO_KEY, next).catch(() => {
    });
  }
  function paintNeeds() {
    const btn = el2("needsonly");
    if (!btn) return;
    if (S.needsOnly) btn.classList.add("active");
    else btn.classList.remove("active");
  }
  host.onReady((ctx) => {
    applyHostReady(ctx, document.documentElement);
    document.documentElement.dataset.theme = ctx.theme.mode;
    S.loc = String(ctx.locale || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
    if (ctx.session && ctx.session.id) {
      S.me = ctx.session.id;
      S.meTitle = ctx.session.title || "";
    }
    el2("app-title").textContent = t("tasks");
    el2("new").textContent = t("newTask");
    el2("refresh").textContent = t("refresh");
    el2("auto").textContent = t("auto");
    el2("needsonly").textContent = t("needsFilter");
    el2("needsonly").title = t("needsFilterHint");
    el2("search").placeholder = t("search");
    el2("sort-label").textContent = t("sort");
    el2("sort").options[0].textContent = t("manual");
    el2("sort").options[1].textContent = t("name");
    el2("sort").options[2].textContent = t("members");
    el2("f-save").textContent = t("save");
    el2("f-cancel").textContent = t("cancel");
    el2("f-title").placeholder = t("title");
    el2("f-goal").placeholder = t("goal");
    el2("f-accept").placeholder = t("accept");
    el2("p-close").textContent = t("close");
    el2("p-search").placeholder = t("searchSessions");
    el2("f-dir").placeholder = DEFAULT_ROOT + "/<id>";
    if (S.mounted) return;
    S.mounted = true;
    if (!S.ticker) S.ticker = setInterval(tickStates, 1e3);
    el2("refresh").onclick = () => void loadAll(true);
    el2("search-toggle").onclick = () => {
      const top = document.querySelector(".top");
      if (!top) return;
      top.classList.toggle("search-open");
      if (top.classList.contains("search-open")) el2("search").focus();
    };
    el2("auto").onclick = () => toggleAuto();
    el2("new").onclick = () => openForm("create", null);
    el2("f-cancel").onclick = () => closeForm();
    el2("f-save").onclick = () => void submitForm();
    el2("p-close").onclick = () => closePicker();
    el2("p-search").oninput = (event) => {
      S.pickQ = event.target.value;
      renderPicker();
    };
    el2("search").oninput = (event) => {
      S.query = event.target.value;
      render();
    };
    el2("sort").onchange = (event) => {
      S.sort = event.target.value;
      render();
    };
    el2("needsonly").onclick = () => {
      S.needsOnly = !S.needsOnly;
      paintNeeds();
      render();
      host.storage.set(NEEDS_KEY, S.needsOnly).catch(() => {
      });
    };
    void loadAll();
    void host.storage.get(AUTO_KEY).then((value) => {
      if (value === void 0 || value === true) setAuto(true);
    }).catch(() => setAuto(true));
    void host.storage.get(NEEDS_KEY).then((value) => {
      S.needsOnly = value === true;
      paintNeeds();
      if (S.needsOnly) render();
    }).catch(() => {
    });
  });
})();

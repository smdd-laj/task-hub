/**
 * dsh-taskhub v0.5.0 受控写入口测试：用真实 HTTP server 驱动插件导出的 handler，
 * TASKHUB_DSH_HOME 指向临时目录（专属配置 taskhub-kanban.json 与默认数据根 <DSH 主目录>/taskhub-kanban
 * 都在其下，与 opencode 的 ~/.task-hub 隔离），覆盖成功路径、乐观锁冲突、参数校验、方法/路径分发与审计留痕。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as plugin from '../integrations/dsh/index.js'
import { readBoardOrder, validateRecord } from '../scripts/board-store.mjs'

const ROUTE = '/taskhub-kanban'

function makeRecord(id, overrides = {}) {
  return {
    version: 1,
    id,
    title: '标题 ' + id,
    goal: '验证看板受控写入口',
    acceptance: '状态切换与排序只经 expectRev 与原子写',
    status: 'active',
    statusLine: '进行中',
    leadSessionId: 'ses_Lead0001',
    createdAt: Date.UTC(2026, 11, 30, 0, 0, 0),
    updatedAt: Date.UTC(2026, 11, 30, 1, 0, 0),
    rev: 3,
    ...overrides,
  }
}

async function startHost(t) {
  // v0.4.0：插件专属配置与默认数据根都落在 DSH 主目录下（测试用 TASKHUB_DSH_HOME 指到临时目录）。
  const dshHome = await mkdtemp(path.join(os.tmpdir(), 'dsh-taskhub-test-'))
  const home = path.join(dshHome, 'taskhub-kanban')
  process.env.TASKHUB_DSH_HOME = dshHome
  process.env.TASKHUB_HOME = home
  const tasksDir = path.join(home, 'board', 'tasks')
  await mkdir(tasksDir, { recursive: true })

  const effects = []
  let registered = null
  plugin.apply({
    effect(fn) {
      effects.push(fn())
    },
    webServer: {
      register(options) {
        registered = options
        return () => {}
      },
    },
  })
  assert.ok(registered, 'apply 应通过 ctx.effect 调用 webServer.register')
  assert.equal(effects.length, 1)

  // apply 里 ensureConfigFile 是异步落默认配置（wx 独占写）；等内容可解析后再跑用例，避免用例改写配置时与它竞争。
  const configFile = path.join(dshHome, 'taskhub-kanban.json')
  for (let i = 0; i < 100; i += 1) {
    try {
      const parsed = JSON.parse(await readFile(configFile, 'utf8'))
      if (parsed && typeof parsed.dataDir === 'string') break
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  const server = http.createServer(registered.handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    delete process.env.TASKHUB_DSH_HOME
    delete process.env.TASKHUB_HOME
    await rm(dshHome, { recursive: true, force: true })
  })

  return { home, dshHome, tasksDir, base, registered }
}

async function putRecord(tasksDir, record) {
  await writeFile(path.join(tasksDir, `${record.id}.json`), JSON.stringify(record, null, 2) + '\n', 'utf8')
}

async function readRecordFile(tasksDir, id) {
  return JSON.parse(await readFile(path.join(tasksDir, `${id}.json`), 'utf8'))
}

async function call(base, method, route, { body, headers = {}, rawBody } = {}) {
  const init = { method, headers: { ...headers } }
  if (rawBody !== undefined) {
    init.body = rawBody
  } else if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
    if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
      init.headers['content-type'] = 'application/json'
    }
  }
  const response = await fetch(base + route, init)
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: response.status, headers: response.headers, json, text }
}

test('apply 仅注册 /taskhub-kanban 前缀路由，不注册工具或替换服务', () => {
  let registered = null
  const ctx = {
    effect(fn) {
      fn()
    },
    webServer: {
      register(options) {
        registered = options
      },
    },
  }
  assert.equal(plugin.name, 'dsh-taskhub')
  assert.deepEqual(plugin.inject, ['webServer'])
  plugin.apply(ctx)
  assert.equal(registered.kind, 'prefix')
  assert.equal(registered.path, ROUTE)
  assert.equal(typeof registered.handler, 'function')
})

test('GET /board：聚合任务、顺序与 operators，坏记录进 errors 不拖垮整板', async (t) => {
  const { home, tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha'))
  await putRecord(tasksDir, makeRecord('task-beta', { status: 'blocked', rev: 7 }))
  await writeFile(path.join(tasksDir, 'broken.json'), '{ not json', 'utf8')
  await writeFile(path.join(home, 'board', 'order.json'), JSON.stringify({ version: 1, ids: ['task-beta', 'task-alpha'] }), 'utf8')
  await writeFile(path.join(home, 'operators.json'), JSON.stringify({ operators: [{ sessionId: 'ses_Butler0001', label: '看板管家' }] }), 'utf8')

  const res = await call(base, 'GET', `${ROUTE}/board`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.json.version, 1)
  assert.deepEqual(res.json.tasks.map((task) => task.id), ['task-alpha', 'task-beta'])
  assert.deepEqual(res.json.order, ['task-beta', 'task-alpha'])
  assert.deepEqual(res.json.operators, [{ sessionId: 'ses_Butler0001', label: '看板管家' }])
  assert.equal(res.json.errors.length, 1)
  assert.match(res.json.errors[0], /broken\.json/)
  assert.equal(res.json.tasks[1].rev, 7)
})

test('POST /task-status：成功切换状态，rev+1、其余字段保留、备份与审计落盘', async (t) => {
  const { home, tasksDir, base } = await startHost(t)
  const before = makeRecord('task-alpha', { rev: 3 })
  await putRecord(tasksDir, before)

  const res = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'blocked', expectRev: 3 },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.status, 'blocked')
  assert.equal(res.json.record.rev, 4)
  assert.ok(res.json.record.updatedAt > before.updatedAt)

  const after = await readRecordFile(tasksDir, 'task-alpha')
  assert.equal(after.status, 'blocked')
  assert.equal(after.rev, 4)
  assert.equal(after.title, before.title)
  assert.equal(after.goal, before.goal)
  assert.equal(after.acceptance, before.acceptance)
  assert.equal(after.leadSessionId, before.leadSessionId)
  assert.equal(after.createdAt, before.createdAt)
  assert.equal(after.updatedAt, res.json.record.updatedAt)

  const backup = await stat(path.join(home, 'board', 'backup', 'task-alpha.bak'))
  assert.ok(backup.isFile())
  const log = await readFile(path.join(home, 'dsh-writes.log'), 'utf8')
  assert.match(log, /task-status ok task=task-alpha status=blocked rev=4/)
})

test('POST /task-status：旧 rev 返回 409 rev-conflict 且不改文件', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha', { rev: 5 }))

  const stale = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done', expectRev: 3 },
  })
  assert.equal(stale.status, 409)
  assert.equal(stale.json.error, 'rev-conflict')
  assert.equal(stale.json.currentRev, 5)
  assert.match(stale.json.detail, /expected 3, found 5/)

  const unchanged = await readRecordFile(tasksDir, 'task-alpha')
  assert.equal(unchanged.status, 'active')
  assert.equal(unchanged.rev, 5)

  const fresh = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done', expectRev: 5 },
  })
  assert.equal(fresh.status, 200)
  assert.equal(fresh.json.record.rev, 6)
})

test('POST /task-status：请求校验（未知字段 / 非法任务 / 非法状态 / expectRev / 不存在 / 方法）', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha'))

  const unknown = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done', expectRev: 3, owner: 'x' },
  })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, 'unknown-field')

  const badTask = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: '../etc', status: 'done', expectRev: 3 },
  })
  assert.equal(badTask.status, 400)
  assert.equal(badTask.json.error, 'bad-task')

  const badStatus = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'archived', expectRev: 3 },
  })
  assert.equal(badStatus.status, 400)
  assert.equal(badStatus.json.error, 'bad-status')

  const missing = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done' },
  })
  assert.equal(missing.status, 400)
  assert.equal(missing.json.error, 'missing-fields')

  const badArg = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done', expectRev: '3' },
  })
  assert.equal(badArg.status, 400)
  assert.equal(badArg.json.error, 'bad-arg')

  const missingRecord = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-nope', status: 'done', expectRev: 3 },
  })
  assert.equal(missingRecord.status, 404)
  assert.equal(missingRecord.json.error, 'record-not-found')

  const wrongMethod = await call(base, 'GET', `${ROUTE}/task-status`)
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.json.error, 'method-not-allowed')
  assert.match(wrongMethod.headers.get('allow') ?? '', /POST/)

  const untouched = await readRecordFile(tasksDir, 'task-alpha')
  assert.equal(untouched.rev, 3)
  assert.equal(untouched.status, 'active')
})

test('POST /task-status：媒体类型、坏 JSON、超长与缺 content-type 的拒绝', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha'))

  const badType = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-alpha', status: 'done', expectRev: 3 },
    headers: { 'content-type': 'text/plain' },
  })
  assert.equal(badType.status, 415)
  assert.equal(badType.json.error, 'unsupported-media-type')

  const badJson = await call(base, 'POST', `${ROUTE}/task-status`, {
    rawBody: '{bad json',
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(badJson.status, 400)
  assert.equal(badJson.json.error, 'bad-json')

  const arrayBody = await call(base, 'POST', `${ROUTE}/task-status`, {
    rawBody: '[1,2,3]',
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(arrayBody.status, 400)
  assert.equal(arrayBody.json.error, 'bad-body')

  const huge = await call(base, 'POST', `${ROUTE}/task-status`, {
    rawBody: JSON.stringify({ taskId: 'task-alpha', status: 'done', expectRev: 3, pad: 'x'.repeat(20 * 1024) }),
    headers: { 'content-type': 'application/json' },
  })
  assert.equal(huge.status, 413)
  assert.equal(huge.json.error, 'body-too-large')

  const untouched = await readRecordFile(tasksDir, 'task-alpha')
  assert.equal(untouched.rev, 3)
})

test('POST /task-order：写 order.json 并规范化（存在 id 按请求序在前，未列出的按 id 升序追加）', async (t) => {
  const { home, tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha'))
  await putRecord(tasksDir, makeRecord('task-beta', { status: 'blocked' }))
  await putRecord(tasksDir, makeRecord('task-gamma'))

  const res = await call(base, 'POST', `${ROUTE}/task-order`, {
    body: { ids: ['task-gamma', 'task-missing', 'task-alpha'] },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.deepEqual(res.json.order, ['task-gamma', 'task-alpha', 'task-beta'])

  const onDisk = readBoardOrder(path.join(home, 'board', 'order.json'))
  assert.equal(onDisk.ok, true)
  assert.deepEqual(onDisk.ids, ['task-gamma', 'task-alpha', 'task-beta'])

  const log = await readFile(path.join(home, 'dsh-writes.log'), 'utf8')
  assert.match(log, /task-order ok count=3/)
})

test('POST /task-order：非法 ids 与未知字段被拒且不写文件', async (t) => {
  const { home, tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, makeRecord('task-alpha'))
  const orderFile = path.join(home, 'board', 'order.json')

  const duplicate = await call(base, 'POST', `${ROUTE}/task-order`, {
    body: { ids: ['task-alpha', 'task-alpha'] },
  })
  assert.equal(duplicate.status, 400)
  assert.equal(duplicate.json.error, 'invalid-order')

  const badId = await call(base, 'POST', `${ROUTE}/task-order`, {
    body: { ids: ['alpha'] },
  })
  assert.equal(badId.status, 400)
  assert.equal(badId.json.error, 'invalid-order')

  const notArray = await call(base, 'POST', `${ROUTE}/task-order`, {
    body: { ids: 'task-alpha' },
  })
  assert.equal(notArray.status, 400)
  assert.equal(notArray.json.error, 'invalid-order')

  const unknown = await call(base, 'POST', `${ROUTE}/task-order`, {
    body: { ids: ['task-alpha'], session: 'ses_x' },
  })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.json.error, 'unknown-field')

  const wrongMethod = await call(base, 'GET', `${ROUTE}/task-order`)
  assert.equal(wrongMethod.status, 405)
  assert.match(wrongMethod.headers.get('allow') ?? '', /POST/)

  await assert.rejects(stat(orderFile), (error) => error.code === 'ENOENT')
})

test('路由分发：未知路径 404，前缀内子路径不命中', async (t) => {
  const { base } = await startHost(t)
  for (const route of ['/taskhub-kanban', '/taskhub-kanban/nope', '/other/board']) {
    const res = await call(base, 'GET', route)
    assert.equal(res.status, 404)
    assert.equal(res.json.error, 'not-found')
  }
})

/* ---------------- v0.3.0/v0.4.0：插件专属配置 GET/POST /config ---------------- */

const DEFAULT_PREFERENCES = {
  showDone: true,
  showDropped: true,
  collapseFinished: false,
  showMeta: true,
  layout: 'auto',
  pollMs: 15000,
}

// v0.4.0：配置多了 dataDir（DSH 独立看板数据根），默认是 <DSH 主目录>/taskhub-kanban。
function defaultConfig(home) {
  return { dataDir: home, ...DEFAULT_PREFERENCES }
}

test('GET/POST /config：默认值、合法保存落盘并合并、非法值被拒', async (t) => {
  const { home, dshHome, base } = await startHost(t)
  const configFile = path.join(dshHome, 'taskhub-kanban.json')

  const initial = await call(base, 'GET', `${ROUTE}/config`)
  assert.equal(initial.status, 200)
  assert.deepEqual(initial.json.config, defaultConfig(home))
  assert.deepEqual(initial.json.errors, [])
  assert.equal(initial.json.file, configFile)
  assert.equal(initial.json.dataDir, home)
  assert.equal(initial.headers.get('cache-control'), 'no-store')
  // apply 时 ensureConfigFile 已写出默认配置文件。
  assert.deepEqual(JSON.parse(await readFile(configFile, 'utf8')), defaultConfig(home))

  const saved = await call(base, 'POST', `${ROUTE}/config`, {
    body: { layout: 'columns', pollMs: 30000, showDone: false },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.json.config, { ...defaultConfig(home), layout: 'columns', pollMs: 30000, showDone: false })
  assert.equal(saved.json.file, configFile)
  assert.deepEqual(JSON.parse(await readFile(configFile, 'utf8')), saved.json.config)

  // 只提交部分字段：与磁盘现有配置合并，不丢其它字段。
  const partial = await call(base, 'POST', `${ROUTE}/config`, { body: { showMeta: false } })
  assert.equal(partial.status, 200)
  assert.deepEqual(partial.json.config, { ...defaultConfig(home), layout: 'columns', pollMs: 30000, showDone: false, showMeta: false })
  const reread = await call(base, 'GET', `${ROUTE}/config`)
  assert.deepEqual(reread.json.config, partial.json.config)

  const auditLog = await readFile(path.join(home, 'dsh-writes.log'), 'utf8')
  assert.match(auditLog, /config ok dataDir=/)
  assert.match(auditLog, /layout=columns pollMs=30000 showDone=false/)

  // 非法值 / 未知字段 / 空对象：一律 400 且不改文件。
  const before = await readFile(configFile, 'utf8')
  const cases = [
    [{ pollMs: 1000 }, 'invalid-config'],
    [{ pollMs: 500000 }, 'invalid-config'],
    [{ pollMs: 15000.5 }, 'invalid-config'],
    [{ pollMs: '15000' }, 'invalid-config'],
    [{ layout: 'grid' }, 'invalid-config'],
    [{ showDone: 'yes' }, 'invalid-config'],
    [{ collapseFinished: 1 }, 'invalid-config'],
    [{ dataDir: '' }, 'invalid-config'],
    [{ dataDir: '   ' }, 'invalid-config'],
    [{ dataDir: 'relative/board' }, 'invalid-config'],
    [{ dataDir: 42 }, 'invalid-config'],
    [{ theme: 'dark' }, 'unknown-field'],
    [{}, 'empty-config'],
  ]
  for (const [body, code] of cases) {
    const res = await call(base, 'POST', `${ROUTE}/config`, { body })
    assert.equal(res.status, 400, JSON.stringify(body))
    assert.equal(res.json.error, code, JSON.stringify(body))
  }
  assert.equal(await readFile(configFile, 'utf8'), before)

  const wrongMethod = await call(base, 'PUT', `${ROUTE}/config`, { body: {} })
  assert.equal(wrongMethod.status, 405)
  assert.match(wrongMethod.headers.get('allow') ?? '', /GET/)
  assert.match(wrongMethod.headers.get('allow') ?? '', /POST/)
})

test('POST /config：改 dataDir 后看板立即改读新数据目录（与旧目录隔离）', async (t) => {
  const { home, dshHome, tasksDir, base } = await startHost(t)
  const configFile = path.join(dshHome, 'taskhub-kanban.json')
  await putRecord(tasksDir, makeRecord('task-old'))

  const before = await call(base, 'GET', `${ROUTE}/board`)
  assert.deepEqual(before.json.tasks.map((task) => task.id), ['task-old'])

  const newDataDir = path.join(dshHome, 'isolated-board')
  const saved = await call(base, 'POST', `${ROUTE}/config`, { body: { dataDir: newDataDir } })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.config.dataDir, newDataDir)
  assert.deepEqual(JSON.parse(await readFile(configFile, 'utf8')).dataDir, newDataDir)

  const afterEmpty = await call(base, 'GET', `${ROUTE}/board`)
  assert.equal(afterEmpty.status, 200)
  assert.deepEqual(afterEmpty.json.tasks, [])
  assert.equal(afterEmpty.json.home, newDataDir)
  assert.equal(afterEmpty.json.configFile, configFile)

  const newTasksDir = path.join(newDataDir, 'board', 'tasks')
  await mkdir(newTasksDir, { recursive: true })
  await putRecord(newTasksDir, makeRecord('task-new'))
  const afterNew = await call(base, 'GET', `${ROUTE}/board`)
  assert.deepEqual(afterNew.json.tasks.map((task) => task.id), ['task-new'])
  // 旧目录里的任务仍留在旧目录，不被迁移也不被合并。
  assert.ok((await readRecordFile(tasksDir, 'task-old')).id === 'task-old')

  // 状态写入口也落在新目录（审计写进新目录）。
  const status = await call(base, 'POST', `${ROUTE}/task-status`, {
    body: { taskId: 'task-new', status: 'done', expectRev: 3 },
  })
  assert.equal(status.status, 200)
  assert.equal((await readRecordFile(newTasksDir, 'task-new')).status, 'done')
  const auditLog = await readFile(path.join(newDataDir, 'dsh-writes.log'), 'utf8')
  assert.match(auditLog, /task-status ok task=task-new status=done rev=4/)
  assert.equal((await readRecordFile(tasksDir, 'task-old')).status, 'active')
})

test('GET /config：配置文件损坏时回退默认值并在 errors 中说明', async (t) => {
  const { home, dshHome, base } = await startHost(t)
  const configFile = path.join(dshHome, 'taskhub-kanban.json')
  await writeFile(configFile, '{ broken json', 'utf8')
  const res = await call(base, 'GET', `${ROUTE}/config`)
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.config, defaultConfig(home))
  assert.equal(res.json.errors.length, 1)
  assert.match(res.json.errors[0], /读取配置失败/)

  // 部分字段非法：非法字段回退默认，合法字段保留。
  await writeFile(
    configFile,
    JSON.stringify({ layout: 'lanes', pollMs: 1, showDone: 'nope', dataDir: home }),
    'utf8',
  )
  const partial = await call(base, 'GET', `${ROUTE}/config`)
  assert.deepEqual(partial.json.config, { ...defaultConfig(home), layout: 'lanes' })
  assert.equal(partial.json.errors.length, 2)
})

test('客户端插件：注册右侧栏标签页与专属设置页，不再占用右上角/覆盖层', async () => {
  const { readFile } = await import('node:fs/promises')
  const vm = await import('node:vm')
  const source = await readFile(new URL('../integrations/dsh/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = {
    URL,
    window: {
      __ModuleLoader__: {
        load(definition) {
          loaded = definition
        },
      },
    },
    document: {
      baseURI: 'http://127.0.0.1:55101/',
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '', style: {}, select() {}, appendChild() {}, removeChild() {} }),
      head: { appendChild() {} },
      body: { appendChild() {}, removeChild() {} },
      execCommand: () => false,
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, config: {}, tasks: [], order: [] }) }),
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox)
  assert.ok(loaded, 'client.js 应通过 window.__ModuleLoader__.load 注册模块')
  assert.equal(loaded.id, 'dsh-taskhub')

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
  }
  const pluginDef = loaded.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  assert.deepEqual(Array.from(pluginDef.inject), ['slots', 'betterSidebar'])

  const tabs = []
  const registrations = []
  const opened = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') dispose()
    },
    slots: {
      inject(name, fn) {
        fn()
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component })
        return () => {}
      },
    },
    betterSidebar: {
      registerTab(descriptor) {
        tabs.push(descriptor)
        return () => {}
      },
      openTab(seed) {
        opened.push(seed)
      },
    },
  }
  pluginDef.apply(ctx)

  assert.equal(tabs.length, 1)
  const tab = tabs[0]
  assert.equal(tab.id, 'taskhub-kanban')
  assert.equal(tab.title, '看板')
  assert.equal(tab.single, true)
  assert.equal(typeof tab.component, 'function')
  assert.equal(typeof tab.icon, 'function')
  assert.ok(tab.icon(16), '标签图标应可渲染')

  const names = registrations.map((r) => r.descriptor.name).sort()
  assert.deepEqual(names, ['settings.section', 'settings.section.icon', 'sidebar.footer.action'])
  assert.ok(!names.includes('shell.overlay'), '不再注册覆盖层')
  assert.ok(!names.includes('conversation.session.header.utilities'), '不再占用右上角')

  const footer = registrations.find((r) => r.descriptor.name === 'sidebar.footer.action')
  assert.equal(footer.descriptor.id, 'dsh-taskhub-footer')
  assert.equal(typeof footer.component, 'function')
  footer.descriptor.inject().openKanban()
  assert.equal(JSON.stringify(opened), JSON.stringify([{ type: 'taskhub-kanban', target: 'right', reveal: true }]))

  const section = registrations.find((r) => r.descriptor.name === 'settings.section')
  assert.equal(section.descriptor.id, 'taskhub-kanban')
  assert.equal(section.descriptor.label, '看板')
  assert.equal(section.descriptor.order, 110)
  assert.equal(typeof section.component, 'function')
  // 修复(2026-12-31)：设置弹窗的渲染上下文可能拿不到 <head> 里的全局样式，设置组件自身必须内联一份样式。
  const settingsTree = section.component({})
  const inlineStyle = settingsTree.children.find((child) => child && child.type === 'style')
  assert.ok(inlineStyle, '设置页组件应内联 <style> 节点')
  assert.ok(String(inlineStyle.children[0]).includes('.dth-settings'), '内联样式应包含设置页规则')

  const icon = registrations.find((r) => r.descriptor.name === 'settings.section.icon')
  assert.equal(icon.descriptor.id, 'taskhub-kanban')
  assert.ok(icon.component({ size: 16 }), '设置导航图标应可渲染')

  // 客户端默认配置必须与宿主一致（防止两边漂移）。
  assert.match(source, /pollMs: 15000/)
  assert.match(source, /layout: 'auto'/)
  assert.match(source, /collapseFinished: false/)
  // v0.4.0：会话跳转 + DSH 独立配置。
  assert.match(source, /dataDir: ''/, '客户端默认配置应带 dataDir 占位（实际默认由宿主下发）')
  assert.match(source, /runtime\.uiWorkspace/, '应解析并调用 uiWorkspace 会话服务')
  assert.match(source, /ws\.openSession\(target\)/, '应通过 uiWorkspace.openSession 跳转协调会话')
  assert.match(source, /打开协调会话/)
  assert.match(source, /dth-carddetail/)
  // v0.6.1：点击卡片标题直接跳转负责人会话，不再先延时进详情。
  assert.match(source, /onTitleClick/, '卡片标题应支持单击直接跳协调会话')
  assert.match(source, /dth-cardtitle' \+ \(onTitleClick \? ' is-link' : ''\)/, '标题应带可点击样式标记')
  assert.match(source, /onTitleClick: \(\) => \{[\s\S]*?openTaskSession\(task\.leadSessionId, \{ keepSelection: true \}\)/, '标题点击应调用 openTaskSession 跳负责人会话')
  assert.ok(!/detailTimer/.test(source), '标题直跳后不应再保留双击延时进详情的计时器')
  assert.match(source, /看板数据目录/)
  assert.match(source, /taskhub-kanban\.json/)
})

test('看板记录校验：同时接受 opencode ses_ 与 DSH session- 会话 id，拒绝其它形态', () => {
  const dshLead = 'session-d0f6e887-9bfa-48ab-b5bc-d305432f5460'
  const dshWorker = 'session-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  assert.deepEqual(validateRecord(makeRecord('task-dsh', {
    leadSessionId: dshLead,
    workers: [{ sessionId: dshWorker, label: '执行者', role: 'helper' }],
  })), [])
  assert.deepEqual(validateRecord(makeRecord('task-oc', { leadSessionId: 'ses_Lead0001' })), [])

  const badLead = validateRecord(makeRecord('task-bad', { leadSessionId: 'dsh-123' }))
  assert.ok(badLead.some((e) => e.field === 'leadSessionId'), '非 ses_/session- 形态的负责人 id 应被拒')

  const badWorker = validateRecord(makeRecord('task-bad2', {
    leadSessionId: dshLead,
    workers: [{ sessionId: 'not-a-session' }],
  }))
  assert.ok(badWorker.some((e) => e.field === 'workers[0].sessionId'))

  const same = validateRecord(makeRecord('task-same', {
    leadSessionId: dshLead,
    workers: [{ sessionId: dshLead }],
  }))
  assert.ok(same.some((e) => e.field === 'workers[0].sessionId'))
})

// ---------------- v0.5.0：对齐 opencode 的其余受控写入口 ----------------

const DSH_LEAD = 'session-d0f6e887-9bfa-48ab-b5bc-d305432f5460'
const DSH_W1 = 'session-11111111-2222-3333-4444-555555555555'
const DSH_W2 = 'session-66666666-7777-8888-9999-aaaaaaaaaaaa'

function multiWorkerRecord(id, overrides = {}) {
  return makeRecord(id, {
    leadSessionId: DSH_LEAD,
    workers: [
      { sessionId: DSH_W1, label: '执行者一', project: 'p1', directory: 'D:/work/p1', role: 'helper' },
      { sessionId: DSH_W2, label: '执行者二', role: 'helper' },
    ],
    ...overrides,
  })
}

test('POST /task-lead：成员升为负责人并从 workers 移除；非成员只换负责人；重复/非法被拒', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-lead1'))

  // 成员升负责人：promoted=true，workers 移除该成员，rev+1。
  let res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 3, leadSessionId: DSH_W1 } })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.promoted, true)
  assert.equal(res.json.leadSessionId, DSH_W1)
  assert.equal(res.json.rev, 4)
  let saved = await readRecordFile(tasksDir, 'task-lead1')
  assert.equal(saved.leadSessionId, DSH_W1)
  assert.deepEqual(saved.workers.map((w) => w.sessionId), [DSH_W2])

  // 非成员成为负责人：promoted=false，workers 原样保留。
  const fresh = 'session-bbbbbbbb-cccc-dddd-eeee-ffffffffffff'
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 4, leadSessionId: fresh } })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.promoted, false)
  assert.equal(res.json.rev, 5)
  saved = await readRecordFile(tasksDir, 'task-lead1')
  assert.deepEqual(saved.workers.map((w) => w.sessionId), [DSH_W2])

  // 已是负责人 → 409 already-lead。
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 5, leadSessionId: fresh } })
  assert.equal(res.status, 409)
  assert.equal(res.json.error, 'already-lead')

  // 非法会话 id / 未知字段 / 旧 rev。
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 5, leadSessionId: 'nope' } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'bad-session')
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 5, leadSessionId: fresh, extra: 1 } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'unknown-field')
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', expectRev: 4, leadSessionId: 'ses_Other0001' } })
  assert.equal(res.status, 409)
  assert.equal(res.json.error, 'rev-conflict')
  assert.equal(res.json.currentRev, 5)
  res = await call(base, 'POST', `${ROUTE}/task-lead`, { body: { taskId: 'task-lead1', leadSessionId: 'ses_Other0001' } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'missing-fields')
  assert.equal((await readRecordFile(tasksDir, 'task-lead1')).rev, 5, '失败请求不得改文件')
})

test('POST /task-worker-update：按白名单改 label/project/directory，拒绝未知字段/相对目录/空标签', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-wu1'))

  let res = await call(base, 'POST', `${ROUTE}/task-worker-update`, {
    body: { taskId: 'task-wu1', expectRev: 3, workerId: DSH_W2, patch: { label: '前端', project: 'web', directory: 'D:/work/web' } },
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.record.rev, 4)
  assert.deepEqual(res.json.worker, { sessionId: DSH_W2, label: '前端', project: 'web', directory: 'D:/work/web' })
  let saved = await readRecordFile(tasksDir, 'task-wu1')
  assert.equal(saved.workers[1].label, '前端')
  assert.equal(saved.workers[1].directory, 'D:/work/web')
  assert.equal(saved.workers[0].label, '执行者一', '其他成员不受影响')

  // 空串清空 directory；未列出的字段保持不变。
  res = await call(base, 'POST', `${ROUTE}/task-worker-update`, {
    body: { taskId: 'task-wu1', expectRev: 4, workerId: DSH_W2, patch: { directory: '' } },
  })
  assert.equal(res.status, 200, res.text)
  saved = await readRecordFile(tasksDir, 'task-wu1')
  assert.equal(saved.workers[1].directory, '')
  assert.equal(saved.workers[1].project, 'web')

  // 非法：未知 patch 字段、空 patch、相对目录、空标签、非字符串、成员不存在、缺 workerId。
  const cases = [
    [{ patch: { role: 'main' } }, 400, 'invalid-patch'],
    [{ patch: {} }, 400, 'invalid-patch'],
    [{ patch: { directory: 'relative/path' } }, 400, 'invalid-patch'],
    [{ patch: { label: '   ' } }, 400, 'invalid-patch'],
    [{ patch: { project: 5 } }, 400, 'invalid-patch'],
    [{ workerId: 'session-zzzz', patch: { label: 'x' } }, 404, 'worker-not-found'],
    [{ workerId: '', patch: { label: 'x' } }, 400, 'bad-arg'],
  ]
  for (const [override, status, code] of cases) {
    res = await call(base, 'POST', `${ROUTE}/task-worker-update`, {
      body: { taskId: 'task-wu1', expectRev: 5, workerId: DSH_W1, patch: { label: 'ok' }, ...override },
    })
    assert.equal(res.status, status, `${JSON.stringify(override)} → ${res.text}`)
    assert.equal(res.json.error, code)
  }
  res = await call(base, 'POST', `${ROUTE}/task-worker-update`, { body: { taskId: 'task-wu1', expectRev: 5, patch: { label: 'x' } } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'missing-fields')
  assert.equal((await readRecordFile(tasksDir, 'task-wu1')).rev, 5)
})

test('POST /task-worker-remove：摘掉成员登记但不动会话；负责人不可移除；不存在 404', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-wr1'))

  let res = await call(base, 'POST', `${ROUTE}/task-worker-remove`, { body: { taskId: 'task-wr1', expectRev: 3, workerId: DSH_W1 } })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.removed, DSH_W1)
  assert.equal(res.json.record.rev, 4)
  let saved = await readRecordFile(tasksDir, 'task-wr1')
  assert.deepEqual(saved.workers.map((w) => w.sessionId), [DSH_W2])

  res = await call(base, 'POST', `${ROUTE}/task-worker-remove`, { body: { taskId: 'task-wr1', expectRev: 4, workerId: DSH_LEAD } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'cannot-remove-lead')
  res = await call(base, 'POST', `${ROUTE}/task-worker-remove`, { body: { taskId: 'task-wr1', expectRev: 4, workerId: DSH_W1 } })
  assert.equal(res.status, 404)
  assert.equal(res.json.error, 'worker-not-found')
  res = await call(base, 'POST', `${ROUTE}/task-worker-remove`, { body: { taskId: 'task-wr1', expectRev: 4, workerId: '   ' } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'bad-arg')
  assert.equal((await readRecordFile(tasksDir, 'task-wr1')).rev, 4)
})

test('POST /task-workers-order：只重排 workers；缺项/重复/非法 id 被拒', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-wo1'))

  let res = await call(base, 'POST', `${ROUTE}/task-workers-order`, { body: { taskId: 'task-wo1', expectRev: 3, workerIds: [DSH_W2, DSH_W1] } })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.record.rev, 4)
  let saved = await readRecordFile(tasksDir, 'task-wo1')
  assert.deepEqual(saved.workers.map((w) => w.sessionId), [DSH_W2, DSH_W1])
  assert.equal(saved.workers[0].label, '执行者二', '重排不得改动成员内容')

  const bad = [
    [DSH_W1],
    [DSH_W1, DSH_W1],
    [DSH_W1, 'session-other'],
    [DSH_W1, DSH_W2, 'session-extra'],
    'not-array',
  ]
  for (const workerIds of bad) {
    res = await call(base, 'POST', `${ROUTE}/task-workers-order`, { body: { taskId: 'task-wo1', expectRev: 4, workerIds } })
    assert.equal(res.status, 400, JSON.stringify(workerIds))
    assert.equal(res.json.error, 'invalid-workers')
  }
  res = await call(base, 'POST', `${ROUTE}/task-workers-order`, { body: { taskId: 'task-wo1', expectRev: 3, workerIds: [DSH_W1, DSH_W2] } })
  assert.equal(res.status, 409)
  assert.equal(res.json.error, 'rev-conflict')
  assert.equal((await readRecordFile(tasksDir, 'task-wo1')).rev, 4)
})

test('POST /task-links：整体替换 links；非法链接/超 20 条/非数组被拒', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-lk1'))

  let res = await call(base, 'POST', `${ROUTE}/task-links`, {
    body: { taskId: 'task-lk1', expectRev: 3, links: [{ label: '云效工单', href: 'https://devops.aliyun.com/x' }, { label: '站内', href: '/taskhub' }] },
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.links.length, 2)
  assert.equal(res.json.record.rev, 4)
  let saved = await readRecordFile(tasksDir, 'task-lk1')
  assert.equal(saved.links[0].label, '云效工单')

  // 整体替换为 0 条是合法的（清空）。
  res = await call(base, 'POST', `${ROUTE}/task-links`, { body: { taskId: 'task-lk1', expectRev: 4, links: [] } })
  assert.equal(res.status, 200, res.text)
  saved = await readRecordFile(tasksDir, 'task-lk1')
  assert.deepEqual(saved.links, [])

  const tooMany = Array.from({ length: 21 }, (_, i) => ({ label: 'l' + i, href: 'https://example.com/' + i }))
  const bad = [
    [{ label: 'js', href: 'javascript:alert(1)' }, 400, 'invalid-links'],
    [[{ label: '', href: 'https://example.com' }], 400, 'invalid-links'],
    [tooMany, 400, 'invalid-links'],
    ['not-array', 400, 'invalid-links'],
  ]
  for (const [links, status, code] of bad) {
    res = await call(base, 'POST', `${ROUTE}/task-links`, { body: { taskId: 'task-lk1', expectRev: 5, links } })
    assert.equal(res.status, status, JSON.stringify(links).slice(0, 80))
    assert.equal(res.json.error, code)
  }
  assert.equal((await readRecordFile(tasksDir, 'task-lk1')).rev, 5)
})

test('POST /task-worker：登记已有 DSH 会话为成员；重复/与负责人相同/非法 session 被拒', async (t) => {
  const { tasksDir, base } = await startHost(t)
  await putRecord(tasksDir, multiWorkerRecord('task-wa1'))

  const added = 'session-12345678-1234-1234-1234-123456789abc'
  let res = await call(base, 'POST', `${ROUTE}/task-worker`, {
    body: { taskId: 'task-wa1', expectRev: 3, sessionId: added, label: '新成员', project: 'proj', directory: 'D:/work/proj' },
  })
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.worker.sessionId, added)
  assert.equal(res.json.worker.label, '新成员')
  assert.equal(res.json.worker.role, 'helper')
  assert.equal(res.json.record.rev, 4)
  let saved = await readRecordFile(tasksDir, 'task-wa1')
  assert.equal(saved.workers.length, 3)
  assert.equal(saved.workers[2].sessionId, added)

  // 重复登记 → 409 duplicate-worker。
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: added, label: '重复' } })
  assert.equal(res.status, 409)
  assert.equal(res.json.error, 'duplicate-worker')
  // 与负责人相同 → 400。
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: DSH_LEAD, label: 'x' } })
  assert.equal(res.status, 400)
  // 非法 session id（opencode ses_ 形态也不接受，DSH 成员只登记 DSH 会话）。
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: 'ses_Opencode01', label: 'x' } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'bad-session')
  // 非法 label / directory。
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: 'session-99999999-9999-9999-9999-999999999999', label: '' } })
  assert.equal(res.status, 400)
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: 'session-99999999-9999-9999-9999-999999999999', directory: 'relative' } })
  assert.equal(res.status, 400)
  res = await call(base, 'POST', `${ROUTE}/task-worker`, { body: { taskId: 'task-wa1', expectRev: 4, sessionId: 'session-99999999-9999-9999-9999-999999999999', extra: 1 } })
  assert.equal(res.status, 400)
  assert.equal(res.json.error, 'unknown-field')
  assert.equal((await readRecordFile(tasksDir, 'task-wa1')).rev, 4)
})

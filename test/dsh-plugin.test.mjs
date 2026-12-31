/**
 * dsh-taskhub v0.2.0 受控写入口测试：用真实 HTTP server 驱动插件导出的 handler，
 * TASKHUB_HOME 指向临时目录，覆盖成功路径、乐观锁冲突、参数校验、方法/路径分发与审计留痕。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as plugin from '../integrations/dsh/index.js'
import { readBoardOrder } from '../scripts/board-store.mjs'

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
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-taskhub-test-'))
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

  const server = http.createServer(registered.handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    delete process.env.TASKHUB_HOME
    await rm(home, { recursive: true, force: true })
  })

  return { home, tasksDir, base, registered }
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

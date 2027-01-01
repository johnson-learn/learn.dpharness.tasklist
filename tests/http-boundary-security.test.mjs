// HTTP boundary coverage: localhost JSON routes must refuse cross-site writes
// and malformed/oversized input without mutating persisted task state.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-http-boundary-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
let passed = 0
let current = ''

async function fresh(label) {
  seq += 1
  const dataDir = path.join(root, `${label}-${seq}`)
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  const handlers = new Map()
  const routes = new Map()
  let tool
  const ctx = {
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    on(name, fn) { const list = handlers.get(name) ?? []; list.push(fn); handlers.set(name, list); return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: (def) => { routes.set(def.path, def); return () => {} } },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?http-boundary=' + seq + '-' + Date.now())
  mod.apply(ctx, {})
  const sid = 'session-http-' + seq
  const call = (args) => tool.execute(args, { agent: { id: sid }, signal: { throwIfAborted() {} } })
  const allRoutes = [...routes.values()]
  const actionRoute = allRoutes.find((entry) => entry.path.endsWith('/action'))
  const stateRoute = allRoutes.find((entry) => entry.path.endsWith('/state'))
  assert.ok(actionRoute?.handler, 'action route must be registered')
  assert.ok(stateRoute?.resource, 'state resource must be registered')
  assert.equal(actionRoute.auth, 'required', 'action route must explicitly require authenticated WebServer admission')
  assert.equal(stateRoute.auth, 'required', 'state route must explicitly require authenticated WebServer admission')
  return { call, sid, dataDir, actionRoute, stateRoute }
}

function requestAction(t, { method = 'POST', headers = {}, body, rawBody } = {}) {
  const payload = body === undefined ? undefined : { sessionId: t.sid, ...body }
  const text = rawBody !== undefined ? rawBody : JSON.stringify(payload)
  const req = {
    method,
    headers: { 'content-type': 'application/json', host: '127.0.0.1:62779', ...headers },
    async *[Symbol.asyncIterator]() {
      if (method !== 'GET') yield Buffer.from(text, 'utf8')
    },
  }
  let status = 0
  let responseHeaders = {}
  let raw = ''
  const res = {
    writeHead(code, values = {}) { status = code; responseHeaders = Object.fromEntries(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v])) },
    end(chunk = '') { raw += chunk },
  }
  return Promise.resolve(t.actionRoute.handler(req, res)).then(() => ({
    status,
    headers: responseHeaders,
    body: raw ? JSON.parse(raw) : undefined,
    raw,
  }))
}

async function readState(t, headers = {}) {
  const url = `${t.stateRoute.path}?sessionId=${encodeURIComponent(t.sid)}`
  const req = { method: 'GET', url, headers: { host: '127.0.0.1:62779', ...headers } }
  const response = await t.stateRoute.resource(req)
  return { status: response.status, headers: response.headers, body: await response.json() }
}

try {
  const t = await fresh('boundary')
  current = 'seed a task through the public tool actions'
  let r = await t.call({
    action: 'create',
    requestId: 'http-seed-1',
    title: 'HTTP 边界验证任务',
    subtasks: [{ title: '已有步骤', doneWhen: '保留到安全测试结束' }],
  })
  assert.equal(r.ok, true, r.message)
  const id = r.createdTaskId
  let before = JSON.stringify((await t.call({ action: 'list' })).tasks)
  assert.ok(before.includes('HTTP 边界验证任务'))

  current = 'both HTTP routes explicitly opt into authenticated admission'
  assert.equal(t.actionRoute.auth, 'required')
  assert.equal(t.stateRoute.auth, 'required')
  assert.equal(typeof t.actionRoute.handler, 'function')
  assert.equal(typeof t.stateRoute.resource, 'function')
  passed += 1
  console.log('PASS | state and action routes explicitly declare auth: required alongside origin and input checks')

  current = 'cross-site action and state requests are refused'
  let res = await requestAction(t, {
    headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example', host: '127.0.0.1:62779' },
    body: { action: 'clear_all' },
  })
  assert.equal(res.status, 403)
  assert.equal(res.body.ok, false)
  assert.match(res.body.message, /Cross-site requests are refused/)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(JSON.stringify((await t.call({ action: 'list' })).tasks), before)

  res = await requestAction(t, {
    headers: { origin: 'https://evil.example', host: '127.0.0.1:62779' },
    body: { action: 'update_task', taskId: id, title: 'hijacked' },
  })
  assert.equal(res.status, 403)
  res = await requestAction(t, { headers: { origin: 'not a valid url', host: '127.0.0.1:62779' }, body: { action: 'clear_all' } })
  assert.equal(res.status, 403)
  let state = await readState(t, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' })
  assert.equal(state.status, 403)
  assert.equal((await state.body).ok, false)
  assert.equal(state.headers.get('cache-control'), 'no-store')
  state = await readState(t, { origin: 'https://evil.example', host: '127.0.0.1:62779' })
  assert.equal(state.status, 403)
  assert.equal(JSON.stringify((await t.call({ action: 'list' })).tasks), before)
  passed += 1
  console.log('PASS | cross-site POST and state GET are denied without changing tasks')

  current = 'same-origin requests remain usable'
  res = await requestAction(t, {
    headers: { origin: 'http://127.0.0.1:62779', host: '127.0.0.1:62779' },
    body: { action: 'update_task', taskId: id, title: 'HTTP 同源已更新', notes: 'same-origin update' },
  })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.ok, true, res.body.message)
  assert.equal(res.body.tasks.find((task) => task.id === id).title, 'HTTP 同源已更新')
  state = await readState(t, { origin: 'http://127.0.0.1:62779', host: '127.0.0.1:62779' })
  assert.equal(state.status, 200)
  assert.equal(state.body.ok, true)
  assert.equal(state.body.tasks.length, 1)
  assert.equal(state.body.tasks[0].title, 'HTTP 同源已更新')
  before = JSON.stringify((await t.call({ action: 'list' })).tasks)
  passed += 1
  console.log('PASS | same-origin state and action requests succeed and expose only this session')

  current = 'method/content-type/JSON/size errors do not mutate state'
  res = await requestAction(t, { method: 'GET' })
  assert.equal(res.status, 405)
  assert.equal(res.body.ok, false)
  res = await requestAction(t, { headers: { 'content-type': 'text/plain' }, body: { action: 'clear_all' } })
  assert.equal(res.status, 415)
  assert.equal(res.body.ok, false)
  res = await requestAction(t, { headers: { 'content-type': '' }, body: { action: 'clear_all' } })
  assert.equal(res.status, 415)
  res = await requestAction(t, { rawBody: '{"action":' })
  assert.equal(res.status, 400)
  assert.match(res.body.message, /not valid JSON/)
  res = await requestAction(t, { rawBody: 'null' })
  assert.equal(res.status, 400)
  assert.equal(res.body.ok, false)
  res = await requestAction(t, { rawBody: '[' + '1,'.repeat(5000) + '1]' })
  assert.equal(res.status, 400)
  assert.equal(res.body.ok, false)
  res = await requestAction(t, { rawBody: '{' + 'x'.repeat(1024 * 1024) + '}' })
  assert.equal(res.status, 400)
  assert.equal(res.body.ok, false)
  assert.match(res.body.message, /too large/)
  res = await requestAction(t, { body: { action: 'clear_all ' } })
  assert.equal(res.status, 400)
  assert.equal(res.body.ok, false)
  assert.equal(JSON.stringify((await t.call({ action: 'list' })).tasks), before)
  assert.equal((await t.call({ action: 'drop_everything' })).ok, false)
  assert.equal(JSON.stringify((await t.call({ action: 'list' })).tasks), before)
  passed += 1
  console.log('PASS | wrong method, media type, invalid JSON, oversize and unknown action are rejected atomically')

  console.log('HTTP BOUNDARY SECURITY REGRESSION SUITE PASSED (' + passed + ' scenarios)')
} catch (error) {
  console.error(`FAIL | ${current}`)
  console.error(error)
  process.exitCode = 1
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

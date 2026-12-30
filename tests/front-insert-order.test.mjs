// Regression probe for list order vs createdAt order:
// when a task is inserted at the front of the list while another task holds the
// running step, finishing that holder must promote the task that appears first
// in the list, even though it was created later.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-front-insert-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR
process.env.DSH_TASK_WINDOW_DATA_DIR = path.join(root, 'data')

const handlers = new Map()
let tool
const ctx = {
  effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
  on(name, handler) { const list = handlers.get(name) || []; list.push(handler); handlers.set(name, list); return () => {}; },
  tools: { register(def) { tool = def; return () => {}; } },
  webServer: { register: () => () => {} },
  systemPrompt: { section: () => () => {} },
  get() { return undefined; },
}

const mod = await import(pathToFileURL(PLUGIN).href + '?front-insert-order=' + Date.now())
mod.apply(ctx, {})
const sid = 'session-front-insert'
const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }
const call = (args) => tool.execute(args, exec)
const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
  .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n')
const postExecute = async () => {
  let output
  for (const fn of handlers.get('tools/post-execute') || []) {
    output = await fn({ agent: { id: sid }, name: 'read', parent: undefined }, {}, async () => ({ additionalContexts: [] }))
  }
  return (output && Array.isArray(output.additionalContexts) ? output.additionalContexts : []).map(textOf)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// H: the current holder.
const holderResult = await call({
  action: 'create',
  title: '任务八：当前执行中',
  subtasks: [{ title: '任务八子步骤', doneWhen: '完成' }],
})
const holder = holderResult.tasks.find((task) => task.id === holderResult.createdTaskId)
assert.equal(holder.status, 'in_progress')

// Old: a task that existed earlier in time and was appended behind the holder.
await sleep(5)
const oldResult = await call({
  action: 'create',
  title: '任务九：先创建的后续任务',
  subtasks: [{ title: '任务九子步骤', doneWhen: '完成' }],
})
const oldTask = oldResult.tasks.find((task) => task.id === oldResult.createdTaskId)
assert.equal(oldTask.status, 'pending')

// New: inserted at the FRONT of the list, but created LATER than Old.
await sleep(5)
const frontResult = await call({
  action: 'create',
  title: '任务一：前插到列表首位',
  beforeTaskId: holder.id,
  subtasks: [{ title: '任务一子步骤', doneWhen: '完成' }],
})
const frontTask = frontResult.tasks.find((task) => task.id === frontResult.createdTaskId)
assert.equal(frontTask.status, 'pending')
assert.ok((frontTask.createdAt || 0) > (oldTask.createdAt || 0), 'front task must actually be newer in createdAt')
assert.deepEqual(
  frontResult.tasks.map((task) => task.id),
  [frontTask.id, holder.id, oldTask.id],
  'the front task must be first in the user-visible list',
)

// Finishing the holder frees the session step. The front task, not the older
// task that happened to be created first, must inherit it.
await call({
  action: 'check',
  taskId: holder.id,
  subtaskId: holder.subtasks[0].id,
  status: 'completed',
  evidence: '已完成',
})
const after = await call({ action: 'list' })
const statusOf = (id) => after.tasks.find((task) => task.id === id)
assert.equal(statusOf(holder.id).status, 'completed')
console.log('AFTER HOLDER', after.tasks.map((task) => `${task.title}:${task.status}`).join(' | '))
assert.equal(statusOf(oldTask.id).status, 'pending', 'older task must stay queued behind the front task')
assert.equal(statusOf(frontTask.id).status, 'in_progress', 'front-inserted task must run next')
assert.ok(
  after.tasks.findIndex((task) => task.id === frontTask.id) < after.tasks.findIndex((task) => task.id === oldTask.id),
)

// The injected self-state follows the same promoted holder.
const notices = await postExecute()
assert.equal(notices.length, 1)
assert.match(notices[0], /任务一：前插到列表首位/u)
assert.doesNotMatch(notices[0], /任务九：先创建的后续任务/u)
console.log('FRONT-INSERTED TASK RUNS FIRST AFTER HOLDER COMPLETES')

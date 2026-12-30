// Regression: a session owns ONE task-list document, which may contain many
// task cards, and each card may contain many subtasks. Creating a new task
// must append/insert a card, never overwrite or clear an earlier card/subtree.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-multi-task-list-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR
const dataDir = path.join(root, 'data')
process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir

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

const mod = await import(pathToFileURL(PLUGIN).href + '?multi-task-list=' + Date.now())
mod.apply(ctx, {})
const sid = 'session-multi-task-list'
const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }
const call = (args) => tool.execute(args, exec)

// First task with multiple subtasks.
const firstResult = await call({
  action: 'create',
  requestId: 'client-create-first',
  title: '任务一：已有任务',
  notes: '旧任务必须保留',
  subtasks: [
    { title: '旧子任务 1.1', doneWhen: '交付一', status: 'in_progress' },
    { title: '旧子任务 1.2', doneWhen: '交付二' },
  ],
})
const first = firstResult.tasks.find((task) => task.id === firstResult.createdTaskId)
assert.ok(first)
assert.equal(first.subtasks.length, 2)

// Finish the first task, the exact moment when 0.5.0 reused and overwrote it.
for (const [index, sub] of first.subtasks.entries()) {
  await call({
    action: 'check',
    taskId: first.id,
    subtaskId: sub.id,
    status: 'completed',
    evidence: `旧子任务 ${index + 1} 已完成`,
  })
}

// Second task is a new card with its own subtasks; old card and subtree survive.
const secondResult = await call({
  action: 'create',
  requestId: 'client-create-second',
  title: '任务二：新建任务',
  subtasks: [
    { title: '新子任务 2.1', doneWhen: '交付三' },
    { title: '新子任务 2.2', doneWhen: '交付四' },
  ],
})
assert.notEqual(secondResult.createdTaskId, first.id)
assert.equal(secondResult.tasks.length, 2)
const preservedFirst = secondResult.tasks.find((task) => task.id === first.id)
const second = secondResult.tasks.find((task) => task.id === secondResult.createdTaskId)
assert.equal(preservedFirst.title, '任务一：已有任务')
assert.equal(preservedFirst.notes, '旧任务必须保留')
assert.equal(preservedFirst.status, 'completed')
assert.equal(preservedFirst.subtasks.length, 2, 'old subtasks must not be overwritten')
assert.deepEqual(preservedFirst.subtasks.map((sub) => sub.title), ['旧子任务 1.1', '旧子任务 1.2'])
assert.equal(second.title, '任务二：新建任务')
assert.equal(second.subtasks.length, 2)

// Third card inserts at the requested place while keeping both earlier cards.
const thirdResult = await call({
  action: 'create',
  requestId: 'client-create-third',
  title: '任务三：前插任务',
  afterTaskId: first.id,
  subtasks: [{ title: '新子任务 3.1', doneWhen: '交付五' }],
})
assert.equal(thirdResult.tasks.length, 3)
assert.deepEqual(
  thirdResult.tasks.map((task) => task.title),
  ['任务一：已有任务', '任务三：前插任务', '任务二：新建任务'],
)
assert.equal(thirdResult.tasks.find((task) => task.id === first.id).subtasks.length, 2)
assert.equal(thirdResult.tasks.find((task) => task.id === secondResult.createdTaskId).subtasks.length, 2)

// The same single list is persisted to disk.
const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'))
const savedSessionTasks = saved.tasks.filter((task) => task.sessionId === sid)
assert.equal(savedSessionTasks.length, 3)
assert.deepEqual(savedSessionTasks.map((task) => task.subtasks.length), [2, 1, 2])
console.log('ONE SESSION LIST KEEPS MULTIPLE TASKS AND EACH TASK KEEPS ITS SUBTASKS')

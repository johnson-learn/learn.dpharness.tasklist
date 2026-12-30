// Regression probe for the self-state hijack:
// an older needs_review task must not outrank the task that actually holds
// the session's running step. Review-only tasks are still surfaced when no
// task holds a step.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-active-priority-'))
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

const mod = await import(pathToFileURL(PLUGIN).href + '?active-priority=' + Date.now())
mod.apply(ctx, {})
const sid = 'session-active-priority'
const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }
const call = (args) => tool.execute(args, exec)
const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event) }
const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
  .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n')
const postExecute = async (name = 'read') => {
  let output
  for (const fn of handlers.get('tools/post-execute') || []) {
    output = await fn(
      { agent: { id: sid }, name, parent: undefined },
      {},
      async () => ({ additionalContexts: [] }),
    )
  }
  return (output && Array.isArray(output.additionalContexts) ? output.additionalContexts : []).map(textOf)
}

// 1. Create an older task and end the turn without a self-check: it becomes
//    needs_review with one auto-finalized subtask.
const oldResult = await call({
  action: 'create',
  title: '旧任务：待复核',
  subtasks: [{ title: '旧子任务', doneWhen: '验收' }],
})
const oldTask = oldResult.tasks.find((task) => task.id === oldResult.createdTaskId)
fire({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
let afterEnd = await call({ action: 'list' })
assert.equal(afterEnd.tasks.find((task) => task.id === oldTask.id).status, 'needs_review')
assert.equal(afterEnd.tasks.find((task) => task.id === oldTask.id).reviewRequired, true)

// 2. A newer task now holds the running step. The injected self-state must
//    follow the holder, not the older review-only task.
const newResult = await call({
  action: 'create',
  title: '新任务：正在执行',
  subtasks: [{ title: '新子任务', doneWhen: '验收' }],
})
const newTask = newResult.tasks.find((task) => task.id === newResult.createdTaskId)
assert.equal(newTask.status, 'in_progress')
const notices = await postExecute()
assert.equal(notices.length, 1, 'the active holder should receive its self-state')
assert.match(notices[0], /新任务：正在执行/u)
assert.doesNotMatch(notices[0], /旧任务：待复核/u, 'older/review-only task must not hijack the notice')
console.log('ACTIVE HOLDER OUTRANKS OLDER NEEDS_REVIEW TASK')

// 3. Once the holder is finished, the review-only task is still surfaced.
const newActive = newTask.subtasks[0]
await call({
  action: 'check',
  taskId: newTask.id,
  subtaskId: newActive.id,
  status: 'completed',
  evidence: '完成',
})
afterEnd = await call({ action: 'list' })
assert.equal(afterEnd.tasks.find((task) => task.id === newTask.id).status, 'completed')
const fallback = await postExecute()
assert.equal(fallback.length, 1, 'review-only task must be surfaced when nobody holds a step')
assert.match(fallback[0], new RegExp(oldTask.id, 'u'))
console.log('REVIEW-ONLY TASK STILL SURFACED WITHOUT A HOLDER')

// 4. A stalled-holder state is preferred over a review-only task too.
const planless = await call({ action: 'create', title: '零子任务任务' })
const planlessTask = planless.tasks.find((task) => task.id === planless.createdTaskId)
assert.equal(planlessTask.status, 'in_progress')
const planlessNotice = await postExecute()
assert.equal(planlessNotice.length, 1)
assert.match(planlessNotice[0], /零子任务任务/u)
assert.match(planlessNotice[0], /PLAN INCOMPLETE/u)
console.log('PLANLESS HOLDER OUTRANKS OLDER NEEDS_REVIEW TASK')

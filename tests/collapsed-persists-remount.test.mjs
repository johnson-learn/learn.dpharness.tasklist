// Regression probe for the 2026-12-31 report:
// a task the user manually collapsed must stay collapsed after the task list
// refreshes, including a full page reload that remounts the dock and clears all
// in-memory expansion state. New tasks with no saved preference still open.
import assert from 'node:assert/strict'
import { createHarness, response, task } from './client-harness.mjs'

const SID = 'A'

const makeTask = (sessionId, id, title, subtaskTitle, order, extra = {}) => task(sessionId, id, title, {
  status: 'needs_review',
  reviewRequired: true,
  updatedAt: order,
  subtasks: [{
    id: id + '-sub',
    title: subtaskTitle,
    doneWhen: '完成标准',
    status: 'completed',
    done: true,
    evidence: '证据',
    autoFinalized: true,
    updatedAt: order,
  }],
  ...extra,
})

const makeState = (sessionId, updatedAt, tasks) => ({
  ok: true,
  sessionId,
  updatedAt,
  tasks,
  awaiting: [],
  settings: { noticeMode: 'throttled', noticeEvery: 3 },
  currentPreset: 'normal',
})

const taskA = makeTask(SID, 'T-a', 'TASK_A', 'A_SUBTASK', 1000)
const taskB = makeTask(SID, 'T-b', 'TASK_B', 'B_SUBTASK', 1100)
const taskC = makeTask(SID, 'T-c', 'TASK_C', 'C_SUBTASK', 1200)
let stateA = makeState(SID, 1200, [taskA, taskB, taskC])
// Deliberately reuse T-a's id in another session to verify the storage key is
// scoped per session, not global across conversations.
const stateB = makeState('B', 1300, [
  makeTask('B', 'T-a', 'TASK_B_SAME_ID', 'B_SESSION_SUBTASK', 1300),
])

const fetchImpl = async (url, init = {}) => {
  const method = (init.method || 'GET').toUpperCase()
  if (method === 'GET' && String(url).includes('sessionId=B')) return response(stateB)
  if (method === 'GET' && String(url).includes('/api/state')) return response(stateA)
  throw new Error('unexpected fetch ' + method + ' ' + url)
}

const expandButton = (h, title) => {
  const label = [...h.document.querySelectorAll('.twp-inline-task')]
    .find((node) => node.textContent === title)
  return label?.closest('.twp-inline-row')?.querySelector('.twp-inline-expand') || null
}

const snapshotStorage = (h) => {
  const entries = []
  for (let index = 0; index < h.window.localStorage.length; index += 1) {
    const key = h.window.localStorage.key(index)
    entries.push([key, h.window.localStorage.getItem(key)])
  }
  return entries
}

const seedStorage = (h, entries) => {
  for (const [key, value] of entries) h.window.localStorage.setItem(key, value)
}

let failed = null
let h = null
try {
  h = await createHarness(fetchImpl)
  await h.renderDock(SID)
  await h.settle(100)
  assert.equal(expandButton(h, 'TASK_A')?.getAttribute('aria-expanded'), 'true')
  assert.equal(expandButton(h, 'TASK_B')?.getAttribute('aria-expanded'), 'true')
  assert.equal(expandButton(h, 'TASK_C')?.getAttribute('aria-expanded'), 'true')

  // The user collapses A and B manually.
  await h.click(expandButton(h, 'TASK_A'))
  await h.click(expandButton(h, 'TASK_B'))
  assert.equal(expandButton(h, 'TASK_A')?.getAttribute('aria-expanded'), 'false')
  assert.equal(expandButton(h, 'TASK_B')?.getAttribute('aria-expanded'), 'false')
  assert.doesNotMatch(h.document.body.textContent, /A_SUBTASK/u)
  assert.doesNotMatch(h.document.body.textContent, /B_SUBTASK/u)

  const savedAfterCollapse = snapshotStorage(h)
  assert.ok(
    savedAfterCollapse.some(([key, value]) =>
      key === 'task-window-popup.collapsed-tasks.v1:A'
      && JSON.stringify(JSON.parse(value).sort()) === JSON.stringify(['T-a', 'T-b'])),
    'manual collapses must be persisted for this session',
  )

  // A polling refresh with a newer revision must not reopen the collapsed rows.
  const refreshedA = makeTask(SID, 'T-a', 'TASK_A', 'A_SUBTASK', 1400, {
    status: 'completed', reviewRequired: false,
  })
  stateA = makeState(SID, 1400, [refreshedA, taskB, taskC])
  await h.settle(1150)
  assert.equal(expandButton(h, 'TASK_A')?.getAttribute('aria-expanded'), 'false', 'poll refresh reopened A')
  assert.equal(expandButton(h, 'TASK_B')?.getAttribute('aria-expanded'), 'false', 'poll refresh reopened B')
  assert.equal(expandButton(h, 'TASK_C')?.getAttribute('aria-expanded'), 'true')

  // Simulate a full page reload: tear down the renderer, create a fresh window
  // and module instance, but carry over the browser's persisted localStorage.
  await h.unmount()
  h = await createHarness(fetchImpl)
  seedStorage(h, savedAfterCollapse)
  await h.renderDock(SID)
  await h.settle(120)
  assert.equal(expandButton(h, 'TASK_A')?.getAttribute('aria-expanded'), 'false', 'reload reopened collapsed A')
  assert.equal(expandButton(h, 'TASK_B')?.getAttribute('aria-expanded'), 'false', 'reload reopened collapsed B')
  assert.equal(expandButton(h, 'TASK_C')?.getAttribute('aria-expanded'), 'true', 'untouched C must remain expanded')
  assert.doesNotMatch(h.document.body.textContent, /A_SUBTASK/u)
  assert.doesNotMatch(h.document.body.textContent, /B_SUBTASK/u)
  assert.match(h.document.body.textContent, /C_SUBTASK/u)

  // Expanding a task is an explicit choice too: it clears the saved collapse.
  await h.click(expandButton(h, 'TASK_A'))
  const savedAfterExpand = snapshotStorage(h)
  const valueA = savedAfterExpand.find(([key]) => key === 'task-window-popup.collapsed-tasks.v1:A')?.[1]
  assert.deepEqual(JSON.parse(valueA), ['T-b'], 'expanding A should remove it from persisted collapses')

  await h.unmount()
  h = await createHarness(fetchImpl)
  seedStorage(h, savedAfterExpand)
  await h.renderDock(SID)
  await h.settle(120)
  assert.equal(expandButton(h, 'TASK_A')?.getAttribute('aria-expanded'), 'true', 'expanded A must stay expanded')
  assert.equal(expandButton(h, 'TASK_B')?.getAttribute('aria-expanded'), 'false', 'collapsed B must stay collapsed')
  assert.match(h.document.body.textContent, /A_SUBTASK/u)

  // Per-session isolation: B has a task with the same id as collapsed A, but
  // A's collapse preference must not fold B's unrelated task.
  await h.renderDock('B')
  await h.settle(120)
  assert.equal(expandButton(h, 'TASK_B_SAME_ID')?.getAttribute('aria-expanded'), 'true')
  assert.match(h.document.body.textContent, /B_SESSION_SUBTASK/u)
} catch (error) {
  failed = error
  console.log('FAIL | ' + (error?.message || error))
} finally {
  if (h) await h.unmount()
}
if (failed) process.exit(1)
console.log('PASS | manual collapse survives poll refresh, reload and session switch')

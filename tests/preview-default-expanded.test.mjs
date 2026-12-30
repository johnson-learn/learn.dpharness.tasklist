// Regression probe for the 2026-12-31 report:
// the dock starts with every task collapsed and only auto-expands tasks that
// have an in_progress subtask. A completed or needs_review task therefore hides
// all of its subtask details even though the user has not collapsed it.
import assert from 'node:assert/strict'
import { createHarness, task, response } from './client-harness.mjs'

const SID = 'A'
const completed = task(SID, 'T-completed', 'COMPLETED_TASK', {
  status: 'completed',
  updatedAt: 1000,
  subtasks: [{
    id: 'S-done',
    title: 'DONE_SUBTASK_VISIBLE',
    doneWhen: '完成标准',
    status: 'completed',
    done: true,
    evidence: '已完成',
    autoFinalized: false,
    updatedAt: 1000,
  }],
})
const needsReview = task(SID, 'T-review', 'NEEDS_REVIEW_TASK', {
  status: 'needs_review',
  reviewRequired: true,
  updatedAt: 2000,
  subtasks: [{
    id: 'S-review',
    title: 'REVIEW_SUBTASK_VISIBLE',
    doneWhen: '完成标准',
    status: 'completed',
    done: true,
    evidence: '待复核证据',
    autoFinalized: true,
    updatedAt: 2000,
  }],
})
const active = task(SID, 'T-active', 'IN_PROGRESS_TASK', {
  status: 'in_progress',
  reviewRequired: false,
  updatedAt: 3000,
  currentSubtaskId: 'S-active',
  subtasks: [{
    id: 'S-active',
    title: 'ACTIVE_SUBTASK_VISIBLE',
    doneWhen: '运行中',
    status: 'in_progress',
    done: false,
    evidence: '',
    autoFinalized: false,
    updatedAt: 3000,
  }],
})
let currentState = {
  ok: true,
  sessionId: SID,
  updatedAt: 3000,
  tasks: [completed, needsReview, active],
  awaiting: [],
  settings: { noticeMode: 'throttled', noticeEvery: 3 },
  currentPreset: 'normal',
}

const h = await createHarness(async (url, init = {}) => {
  const method = (init.method || 'GET').toUpperCase()
  if (method === 'GET' && String(url).includes('sessionId=B')) {
    return response({
      ok: true,
      sessionId: 'B',
      updatedAt: 5000,
      tasks: [task('B', 'T-session-b', 'SESSION_B_TASK', {
        status: 'needs_review',
        reviewRequired: true,
        updatedAt: 5000,
        subtasks: [{
          id: 'S-session-b',
          title: 'SESSION_B_SUBTASK_VISIBLE',
          doneWhen: '完成标准',
          status: 'completed',
          done: true,
          evidence: '待复核',
          autoFinalized: true,
          updatedAt: 5000,
        }],
      })],
      awaiting: [],
      settings: { noticeMode: 'throttled', noticeEvery: 3 },
      currentPreset: 'normal',
    })
  }
  if (method === 'GET' && String(url).includes('/api/state')) return response(currentState)
  throw new Error('unexpected fetch ' + method + ' ' + url)
})

const bodyText = () => h.document.body.textContent || ''
const expandButton = (title) => {
  const label = [...h.document.querySelectorAll('.twp-inline-task')]
    .find((node) => node.textContent === title)
  return label?.closest('.twp-inline-row')?.querySelector('.twp-inline-expand') || null
}

let failed = null
try {
  await h.renderDock(SID)
  await h.settle(80)

  assert.match(bodyText(), /ACTIVE_SUBTASK_VISIBLE/u)
  assert.match(
    bodyText(),
    /DONE_SUBTASK_VISIBLE/u,
    'a completed task with subtasks must be expanded by default so its subtask details are visible',
  )
  assert.match(
    bodyText(),
    /REVIEW_SUBTASK_VISIBLE/u,
    'a needs_review task with subtasks must be expanded by default so its subtask details are visible',
  )
  for (const title of ['COMPLETED_TASK', 'NEEDS_REVIEW_TASK', 'IN_PROGRESS_TASK']) {
    assert.equal(expandButton(title)?.getAttribute('aria-expanded'), 'true', title + ' should start expanded')
  }

  // A manual collapse must be respected across a later poll/re-render, while a
  // newly arriving task still starts expanded.
  await h.click(expandButton('COMPLETED_TASK'))
  assert.equal(expandButton('COMPLETED_TASK')?.getAttribute('aria-expanded'), 'false')
  assert.doesNotMatch(bodyText(), /DONE_SUBTASK_VISIBLE/u)

  const late = task(SID, 'T-late', 'LATE_TASK', {
    status: 'completed',
    updatedAt: 4000,
    subtasks: [{
      id: 'S-late',
      title: 'LATE_SUBTASK_VISIBLE',
      doneWhen: '完成标准',
      status: 'completed',
      done: true,
      evidence: '完成',
      autoFinalized: false,
      updatedAt: 4000,
    }],
  })
  currentState = { ...currentState, updatedAt: 4000, tasks: [...currentState.tasks, late] }
  await h.settle(1150)
  assert.equal(
    expandButton('COMPLETED_TASK')?.getAttribute('aria-expanded'),
    'false',
    'a manual collapse must survive the next poll',
  )
  assert.doesNotMatch(bodyText(), /DONE_SUBTASK_VISIBLE/u)
  assert.match(bodyText(), /LATE_SUBTASK_VISIBLE/u, 'a newly arriving task must start expanded')

  // The dock component stays mounted across a session switch. The new
  // session's needs_review task must start expanded there as well.
  await h.renderDock('B')
  await h.settle(120)
  assert.match(bodyText(), /SESSION_B_SUBTASK_VISIBLE/u, 'session B task must start expanded')
  assert.equal(expandButton('SESSION_B_TASK')?.getAttribute('aria-expanded'), 'true')
} catch (error) {
  failed = error
  console.log('FAIL | ' + (error?.message || error))
}
await h.unmount()
if (failed) process.exit(1)
console.log('PASS | completed/needs_review default expanded and manual collapse kept')

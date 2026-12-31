// The autoDraft inbox card must not pretend to be a committed "待开始" task.
// Its two internal lifecycle states get explicit triage labels, while a normal
// manual task keeps the existing work-status wording.
import assert from 'node:assert/strict'
import { createHarness, response, task } from './client-harness.mjs'

const SID = 'S-auto-draft-labels'
const draft = task(SID, 'T-draft', '这条消息要先判断', {
  autoDraft: true,
  status: 'in_progress',
  updatedAt: 1000,
})
const queuedDraft = task(SID, 'T-draft-queued', '这条消息在排队', {
  autoDraft: true,
  status: 'pending',
  updatedAt: 1100,
})
const replyingDraft = task(SID, 'T-draft-replying', '这条消息正在等待可见答复', {
  autoDraft: true,
  status: 'in_progress',
  replyPending: true,
  triageOutcome: 'answered',
  updatedAt: 1150,
})
const replyQueuedDraft = task(SID, 'T-draft-reply-queued', '这条回答要排在旧任务之后', {
  autoDraft: true,
  status: 'pending',
  replyQueued: true,
  triageOutcome: 'answered',
  updatedAt: 1175,
})
const real = task(SID, 'T-real', '已有真实任务', {
  status: 'in_progress',
  updatedAt: 1200,
})
const state = {
  ok: true,
  sessionId: SID,
  updatedAt: 1200,
  tasks: [draft, queuedDraft, replyingDraft, replyQueuedDraft, real],
  awaiting: [],
  settings: { noticeMode: 'throttled', noticeEvery: 6 },
  currentPreset: 'normal',
}

let h = null
let failed = null
try {
  h = await createHarness(async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    if (method === 'GET' && String(url).includes('/task-window-popup/api/state')) return response(state)
    throw new Error('unexpected fetch ' + method + ' ' + url)
  })
  await h.renderDock(SID)
  await h.settle(80)
  const statusFor = (title) => [...h.document.querySelectorAll('.twp-inline-task')]
    .find((node) => node.textContent === title)
    ?.closest('.twp-inline-row')
    ?.querySelector('.twp-inline-status')?.textContent
  assert.equal(statusFor('这条消息要先判断'), '整理中')
  assert.equal(statusFor('这条消息在排队'), '待整理')
  assert.equal(statusFor('这条消息正在等待可见答复'), '待答复')
  assert.equal(statusFor('这条回答要排在旧任务之后'), '排队待答')
  assert.equal(statusFor('已有真实任务'), '进行中')
} catch (error) {
  failed = error
  console.error('FAIL | auto-draft status labels:', error)
} finally {
  if (h && typeof h.unmount === 'function') await h.unmount()
}
if (failed) process.exit(1)
console.log('PASS | autoDraft pending/in_progress/replyPending/replyQueued show 待整理/整理中/待答复/排队待答; real task stays 进行中')
process.exit(0)

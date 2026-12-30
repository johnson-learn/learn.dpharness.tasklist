// Regression for the real UI report: opening "新增子任务" from a task row must
// enter ONLY the subtask form. A previously opened new-task form must not stay
// on screen or receive the next title the user types for the subtask.
import assert from 'node:assert/strict'
import { createHarness, response, task } from './client-harness.mjs'

const SID = 'S-subtask-entry'
const first = task(SID, 'T-1', '第一项任务', {
  status: 'in_progress',
  updatedAt: 1000,
  subtasks: [{
    id: 'S-1',
    title: '已有子任务',
    doneWhen: '完成标准',
    status: 'in_progress',
    done: false,
    evidence: '',
    autoFinalized: false,
    updatedAt: 1000,
  }],
})
const second = task(SID, 'T-2', '第二项任务', {
  status: 'pending',
  updatedAt: 1000,
})
let revision = 1000
let state = {
  ok: true,
  sessionId: SID,
  updatedAt: revision,
  tasks: [first, second],
  awaiting: [],
  settings: { noticeMode: 'throttled', noticeEvery: 6, normalEvery: 6 },
  currentPreset: 'normal',
}
const mutations = []

const h = await createHarness(async (url, init = {}) => {
  const method = (init.method || 'GET').toUpperCase()
  if (method === 'GET' && String(url).includes('/task-window-popup/api/state')) {
    return response(state)
  }
  if (method === 'POST' && String(url).includes('/task-window-popup/api/action')) {
    const body = JSON.parse(init.body)
    mutations.push(body)
    if (body.action === 'add_subtask') {
      const target = state.tasks.find((item) => item.id === body.taskId)
      if (!target) return response({ ok: false, message: 'unknown task' }, 404)
      const subtask = {
        id: 'S-new',
        title: body.title,
        doneWhen: body.doneWhen || '',
        status: 'pending',
        done: false,
        evidence: '',
        autoFinalized: false,
        updatedAt: ++revision,
      }
      target.subtasks = [...target.subtasks, subtask]
      state = { ...state, updatedAt: revision, tasks: state.tasks.map((item) => ({ ...item, subtasks: [...item.subtasks] })) }
      return response({ ok: true, ...state, taskId: target.id, subtaskId: subtask.id })
    }
    throw new Error('unexpected mutation ' + body.action)
  }
  throw new Error('unexpected fetch ' + method + ' ' + url)
})

const rows = () => [...h.document.querySelectorAll('.twp-inline-row')]
const rowFor = (title) => rows().find((row) => row.querySelector('.twp-inline-task')?.textContent === title)
const taskForms = () => [...h.document.querySelectorAll('.twp-task-form')]
const subtaskForms = () => [...h.document.querySelectorAll('.twp-edit-row-new')]

const typeInto = async (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? h.window.HTMLTextAreaElement.prototype : h.window.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  await h.act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new h.window.Event('input', { bubbles: true }))
  })
}

let failed = null
try {
  await h.renderDock(SID)
  await h.settle(80)

  // User opens the new-task form from the bottom tail.
  await h.click(h.document.querySelector('.twp-inline-add-tail'))
  assert.equal(taskForms().length, 1, 'clicking add-task should open one new-task form')
  assert.equal(subtaskForms().length, 0)

  // Then chooses "新增子任务" in the second task's menu, not "新建任务".
  const secondRow = rowFor('第二项任务')
  assert.ok(secondRow)
  await h.click(secondRow.querySelector('.twp-inline-row-more'))
  await h.click(secondRow.querySelector('.twp-inline-row-addsub'))

  assert.equal(subtaskForms().length, 1, 'clicking add-subtask must open exactly one subtask form')
  assert.equal(taskForms().length, 0, 'the old new-task form must be closed, not left under the subtask form')

  const form = subtaskForms()[0]
  const input = form.querySelector('input.twp-edit-input')
  assert.equal(input.getAttribute('placeholder'), '新子任务标题')
  await typeInto(input, '新增子任务：只加到第二项')
  await h.click(form.querySelector('.twp-edit-actions button'))
  await h.settle(60)

  assert.equal(mutations.length, 1, 'exactly one mutation should be sent')
  assert.equal(mutations[0].action, 'add_subtask')
  assert.equal(mutations[0].taskId, 'T-2')
  assert.equal(mutations[0].title, '新增子任务：只加到第二项')
  assert.equal(mutations.some((body) => body.action === 'create'), false)
  assert.equal(state.tasks.length, 2, 'no new root task should be created')
  assert.deepEqual(state.tasks[0].subtasks.map((sub) => sub.title), ['已有子任务'])
  assert.deepEqual(state.tasks[1].subtasks.map((sub) => sub.title), ['新增子任务：只加到第二项'])
  assert.match(h.document.body.textContent, /新增子任务：只加到第二项/u)
} catch (error) {
  failed = error
  console.log('FAIL | ' + (error?.stack || error))
}
await h.unmount()
if (failed) process.exit(1)
console.log('PASS | new subtask opens only the subtask form and creates one subtask under the chosen task')

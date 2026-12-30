// Regression for the real UI gap: a loaded session with zero tasks showed only
// “暂无任务”, hiding the bottom “新增任务” button. Users must be able to create
// the first manual task from the empty task panel.
import assert from 'node:assert/strict'
import { createHarness, response, task } from './client-harness.mjs'

const SID = 'S-empty-state-add'
let revision = 1000
let state = {
  ok: true,
  sessionId: SID,
  updatedAt: revision,
  tasks: [],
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
    if (body.action === 'create') {
      const made = task(SID, 'T-first', body.title, {
        notes: body.notes || '',
        status: 'in_progress',
        createdAt: ++revision,
        updatedAt: revision,
      })
      state = { ...state, updatedAt: revision, tasks: [made] }
      return response({ ok: true, ...state, createdTaskId: made.id })
    }
    throw new Error('unexpected mutation ' + body.action)
  }
  throw new Error('unexpected fetch ' + method + ' ' + url)
})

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
  assert.match(h.document.body.textContent, /暂无任务/u)
  const add = h.document.querySelector('.twp-inline-add-tail')
  assert.ok(add, 'the empty state must still expose the add-task button')

  await h.click(add)
  const form = h.document.querySelector('.twp-task-form')
  assert.ok(form, 'clicking add from an empty list must open the new-task form')
  const input = form.querySelector('input.twp-edit-input')
  const notes = form.querySelector('textarea.twp-edit-input')
  assert.equal(input.getAttribute('placeholder'), '新任务标题')
  await typeInto(input, '空列表创建的任务')
  await typeInto(notes, '验证首张任务卡')
  await h.click(form.querySelector('.twp-edit-actions button'))
  await h.settle(80)

  assert.equal(mutations.length, 1, 'exactly one create request should be sent')
  assert.equal(mutations[0].action, 'create')
  assert.equal(mutations[0].title, '空列表创建的任务')
  assert.equal(state.tasks.length, 1)
  assert.match(h.document.body.textContent, /空列表创建的任务/u)
  assert.equal(h.document.querySelectorAll('.twp-task-form').length, 0, 'the create form should close after success')
  assert.equal(h.document.querySelectorAll('.twp-edit-row-new').length, 1, 'the new task should land on its subtask form')
} catch (error) {
  failed = error
  console.log('FAIL | ' + (error?.stack || error))
}
await h.unmount()
if (failed) process.exit(1)
console.log('PASS | empty task list exposes add-task and creates the first task')

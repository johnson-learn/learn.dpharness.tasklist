// Real React/JSDOM coverage for the confirmation dialog mounted in the shell
// overlay. The test drives the same buttons, radios, textarea and fetch payload
// a user would; it does not call store internals or depend on translated labels.
import assert from 'node:assert/strict'
import { createHarness, response, task } from './client-harness.mjs'

const SID = 'S-confirm-dialog'

function sub(id, title, status) {
  return {
    id,
    title,
    doneWhen: '验收条件',
    status,
    done: status === 'completed',
    evidence: status === 'completed' ? '已完成' : '',
    autoFinalized: false,
    updatedAt: 1000,
  }
}

async function mount(tasks, awaiting) {
  let revision = 1000
  let state = {
    ok: true,
    sessionId: SID,
    updatedAt: revision,
    tasks: structuredClone(tasks),
    awaiting: [...awaiting],
    settings: { noticeMode: 'throttled', noticeEvery: 6, normalEvery: 6 },
    currentPreset: 'normal',
  }
  const mutations = []
  const h = await createHarness(async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    if (method === 'GET' && String(url).includes('/task-window-popup/api/state')) return response(state)
    if (method === 'POST' && String(url).includes('/task-window-popup/api/action')) {
      const body = JSON.parse(init.body)
      mutations.push(body)
      if (body.action !== 'confirm') throw new Error('unexpected mutation ' + body.action)
      const target = state.tasks.find((item) => item.id === body.taskId)
      if (!target) return response({ ok: false, message: 'unknown task' }, 404)
      target.confirmation = {
        optionId: body.optionId,
        label: body.label,
        customText: body.customText,
        at: ++revision,
      }
      state = {
        ...state,
        updatedAt: revision,
        awaiting: state.awaiting.filter((id) => id !== body.taskId),
        tasks: state.tasks.map((item) => ({ ...item, subtasks: [...item.subtasks] })),
      }
      return response({ ok: true, ...state })
    }
    throw new Error('unexpected fetch ' + method + ' ' + url)
  })
  await h.renderDock(SID)
  await h.renderOverlay()
  await h.settle(80)
  return { h, state: () => state, mutations }
}

const dialog = (h) => h.document.querySelector('.twp-confirm-task')
const radios = (h) => [...h.document.querySelectorAll('.twp-option input[type=radio]')]
const optionText = (h, index) => h.document.querySelectorAll('.twp-option')[index].textContent
const primary = (h) => h.document.querySelector('.twp-modal-actions .twp-btn-primary')
const later = (h) => h.document.querySelector('.twp-modal-actions .twp-btn')
const rowFor = (h, title) => [...h.document.querySelectorAll('.twp-inline-row')].find(
  (row) => row.querySelector('.twp-inline-task')?.textContent === title,
)

async function openFor(h, title) {
  const row = rowFor(h, title)
  assert.ok(row, 'task row missing: ' + title)
  const button = row.querySelector('.twp-dock-btn')
  assert.ok(button, 'awaiting-confirmation action missing: ' + title)
  await h.click(button)
  await h.settle(50)
  assert.ok(dialog(h), 'clicking the awaiting action should open the confirmation dialog')
}

async function typeInto(h, el, value) {
  const proto = h.window.HTMLTextAreaElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  await h.act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new h.window.Event('input', { bubbles: true }))
  })
}

let current = ''
let h = null
try {
  current = 'all-done default, custom validation, and custom success'
  {
    const done = task(SID, 'T-done', '已完成待确认', {
      status: 'in_progress',
      subtasks: [sub('S-done', '已完成子任务', 'completed')],
    })
    const env = await mount([done], ['T-done'])
    h = env.h
    await openFor(h, '已完成待确认')
    assert.match(dialog(h).textContent, /已完成待确认/u)
    assert.equal(radios(h).length, 5, 'four predefined choices plus custom answer')
    assert.equal(radios(h)[0].checked, true, 'complete should be the valid default when all subtasks are done')
    assert.equal(radios(h)[0].disabled, false)

    await h.click(radios(h)[4])
    assert.ok(h.document.querySelector('.twp-textarea'), 'custom option must reveal its answer field')
    await h.click(primary(h))
    await h.settle(40)
    assert.equal(env.mutations.length, 0, 'empty custom answer must be rejected locally without a mutation')
    assert.ok(dialog(h), 'dialog must stay open after local validation error')
    assert.ok(h.document.querySelector('.twp-error')?.textContent.trim(), 'user must see why submission was blocked')

    await typeInto(h, h.document.querySelector('.twp-textarea'), '请先核对最终报告再确认')
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.length, 1)
    assert.equal(env.mutations[0].action, 'confirm')
    assert.equal(env.mutations[0].taskId, 'T-done')
    assert.equal(env.mutations[0].optionId, 'custom')
    assert.equal(env.mutations[0].customText, '请先核对最终报告再确认')
    assert.ok(env.mutations[0].label, 'custom answer should carry a human-readable label')
    assert.equal(dialog(h), null, 'successful confirmation must close the dialog')
    assert.equal(env.state().tasks[0].confirmation.optionId, 'custom')
    assert.ok(rowFor(h, '已完成待确认').querySelector('.twp-inline-confirm'), 'task row should show the user confirmed answer')
    await h.unmount()
    h = null
    console.log('PASS | default complete, custom empty-error, and custom success with close')
  }

  current = 'predefined continue/defer/cancel choices and dismissal'
  {
    const a = task(SID, 'T-a', '选项甲', { status: 'in_progress', subtasks: [sub('S-a', '子任务甲', 'completed')] })
    const b = task(SID, 'T-b', '选项乙', { status: 'in_progress', subtasks: [sub('S-b', '子任务乙', 'completed')] })
    const c = task(SID, 'T-c', '选项丙', { status: 'in_progress', subtasks: [sub('S-c', '子任务丙', 'completed')] })
    const d = task(SID, 'T-d', '选项丁', { status: 'in_progress', subtasks: [sub('S-d', '未完成子任务丁', 'pending')] })
    const env = await mount([a, b, c, d], ['T-a', 'T-b', 'T-c', 'T-d'])
    h = env.h

    await openFor(h, '选项甲')
    await h.click(later(h))
    await h.settle(40)
    assert.equal(dialog(h), null)
    assert.equal(env.mutations.length, 0, 'later/dismiss must not submit')

    await openFor(h, '选项甲')
    // Labels come from locale content, not hard-coded option ids.
    assert.ok(optionText(h, 0).trim().length > 0)
    assert.ok(optionText(h, 1).trim().length > 0)
    assert.ok(optionText(h, 2).trim().length > 0)
    assert.ok(optionText(h, 3).trim().length > 0)
    assert.ok(optionText(h, 4).trim().length > 0)
    await h.click(radios(h)[1]) // continue
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.at(-1).optionId, 'continue')
    assert.ok(env.mutations.at(-1).label)
    assert.equal(dialog(h), null)

    await openFor(h, '选项乙')
    await h.click(radios(h)[2]) // defer
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.at(-1).optionId, 'defer')
    assert.equal(env.mutations.at(-1).customText, '')
    assert.equal(dialog(h), null)

    await openFor(h, '选项丙')
    await h.click(radios(h)[3]) // cancel
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.at(-1).optionId, 'cancel')
    assert.equal(dialog(h), null)

    // Incomplete plan: "complete" is forbidden and default must move to continue.
    await openFor(h, '选项丁')
    assert.equal(radios(h)[0].disabled, true, 'complete cannot be chosen while work remains')
    assert.equal(radios(h)[1].checked, true, 'default must be an allowed option for an unfinished plan')
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.at(-1).optionId, 'continue')
    assert.equal(dialog(h), null)

    await h.unmount()
    h = null
    console.log('PASS | dismissal plus continue/defer/cancel payloads; unfinished plan defaults to continue')
  }

  current = 'reviewRequired disables completion default and selection'
  {
    const review = task(SID, 'T-review', '需要复核', {
      status: 'needs_review',
      reviewRequired: true,
      subtasks: [sub('S-review', '自动完成但待复核', 'completed')],
    })
    const env = await mount([review], ['T-review'])
    h = env.h
    await openFor(h, '需要复核')
    assert.equal(radios(h)[0].disabled, true, 'reviewRequired must never be completed from this dialog')
    assert.equal(radios(h)[1].checked, true, 'reviewRequired dialog must default to continue')
    await h.click(primary(h))
    await h.settle(80)
    assert.equal(env.mutations.length, 1)
    assert.equal(env.mutations[0].optionId, 'continue')
    assert.equal(dialog(h), null)
    await h.unmount()
    h = null
    console.log('PASS | reviewRequired blocks completion and submits safe continue choice')
  }
} catch (error) {
  console.error('FAIL | ' + current + ' | ' + (error?.stack || error))
  if (h) await h.unmount()
  process.exitCode = 1
}
if (!process.exitCode) console.log('CONFIRMATION DIALOG UI SUITE PASSED')

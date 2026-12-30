// End-to-end host tool coverage for the public CRUD / lifecycle actions.
// Complements the older focused regressions (queue, auto-draft, persistence).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-core-actions-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
let passed = 0
async function fresh(label) {
  seq += 1
  const dataDir = path.join(root, label + '-' + seq)
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  const handlers = new Map()
  const routes = new Map()
  let tool
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on(name, fn) { const list = handlers.get(name) || []; list.push(fn); handlers.set(name, list); return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: (def) => { routes.set(def.path, def); return () => {} } },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?core=' + seq + '-' + Date.now())
  mod.apply(ctx, {})
  const sid = 'session-core-' + seq
  const callFor = (session, args) => tool.execute(args, { agent: { id: session }, signal: { throwIfAborted() {} } })
  const call = (args) => callFor(sid, args)
  const byId = (res, id) => res.tasks.find((task) => task.id === id)
  const state = () => call({ action: 'list' })
  const http = async (body) => {
    const route = [...routes.values()].find((entry) => entry.path.endsWith('/action'))
    assert.ok(route && typeof route.handler === 'function')
    const req = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
    }
    let status = 0
    let raw = ''
    const res = { writeHead(code) { status = code }, end(text) { raw = text } }
    await route.handler(req, res)
    return { status, body: JSON.parse(raw) }
  }
  return { call, callFor, sid, dataDir, state, byId, handlers, tool, http }
}

let current = ''
try {
  // ── 1. create / replay / idempotency conflict / update_task ─────────────
  {
    current = 'create and update_task'
    const t = await fresh('create')
    let r = await t.call({ action: 'list' })
    assert.equal(r.ok, true)
    assert.equal(r.tasks.length, 0)
    const payload = {
      action: 'create',
      requestId: 'create-core-1',
      title: '核心流程任务',
      notes: '初始备注',
      priority: 'high',
      requiresConfirmation: true,
      subtasks: [
        { title: '步骤一', doneWhen: '验收一' },
        { title: '步骤二', doneWhen: '验收二' },
      ],
    }
    r = await t.call(payload)
    assert.equal(r.ok, true, r.message)
    const id = r.createdTaskId
    assert.ok(id)
    let task = t.byId(r, id)
    assert.equal(r.tasks.length, 1)
    assert.equal(task.title, '核心流程任务')
    assert.equal(task.notes, '初始备注')
    assert.equal(task.priority, 'high')
    assert.equal(task.requiresConfirmation, true)
    assert.equal(task.status, 'in_progress')
    assert.deepEqual(task.subtasks.map((s) => [s.title, s.status]), [['步骤一', 'in_progress'], ['步骤二', 'pending']])
    assert.match(r.message, /PLAN INCOMPLETE|subtask/i)

    const replay = await t.call(payload)
    assert.equal(replay.ok, true)
    assert.equal(replay.createdTaskId, id)
    assert.equal(replay.tasks.length, 1, 'replaying the same create requestId must not duplicate')
    const conflicted = await t.call({ ...payload, title: '偷换的任务' })
    assert.equal(conflicted.ok, false)
    assert.equal(conflicted.tasks.length, 1)
    assert.equal(t.byId(conflicted, id).title, '核心流程任务')

    const updated = await t.call({
      action: 'update_task', taskId: id, title: '核心流程任务（已编辑）', notes: '新备注', priority: 'low',
    })
    assert.equal(updated.ok, true, updated.message)
    task = t.byId(updated, id)
    assert.equal(task.title, '核心流程任务（已编辑）')
    assert.equal(task.notes, '新备注')
    assert.equal(task.priority, 'low')
    const emptyTitle = await t.call({ action: 'update_task', taskId: id, title: '   ' })
    assert.equal(emptyTitle.ok, false)
    assert.equal(t.byId(emptyTitle, id).title, '核心流程任务（已编辑）')
    const badPriority = await t.call({ action: 'update_task', taskId: id, priority: 'urgent' })
    assert.equal(badPriority.ok, false)
    assert.equal(t.byId(badPriority, id).priority, 'low')
    passed++
    console.log('PASS | create fields, create idempotency/conflict, update_task and validation')
  }

  // ── 2. add placement / replay / tombstone, edit, check, toggle, statuses ───
  {
    current = 'subtask lifecycle'
    const t = await fresh('subtasks')
    let r = await t.call({ action: 'create', title: '子任务全流程', subtasks: [{ title: 'A', doneWhen: '完成A' }, { title: 'B', doneWhen: '完成B' }] })
    const id = r.createdTaskId
    const task = () => t.byId(r, id)
    let [a, b] = task().subtasks

    r = await t.call({ action: 'add_subtask', taskId: id, title: 'C', doneWhen: '完成C', position: 'end', requestId: 'add-c' })
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(task().subtasks.map((s) => s.title), ['A', 'B', 'C'])
    let c = task().subtasks.find((s) => s.title === 'C')
    assert.equal(c.status, 'pending')
    const same = await t.call({ action: 'add_subtask', taskId: id, title: 'C', doneWhen: '完成C', position: 'end', requestId: 'add-c' })
    assert.equal(same.ok, true)
    assert.equal(task().subtasks.length, 3, 'same requestId + same payload must not duplicate')
    const stale = await t.call({ action: 'add_subtask', taskId: id, title: 'D', doneWhen: '完成C', position: 'end', requestId: 'add-c' })
    assert.equal(stale.ok, false)
    assert.deepEqual(task().subtasks.map((s) => s.title), ['A', 'B', 'C'])

    r = await t.call({ action: 'add_subtask', taskId: id, title: 'BeforeB', doneWhen: 'x', beforeSubtaskId: b.id, requestId: 'add-before' })
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(task().subtasks.map((s) => s.title), ['A', 'BeforeB', 'B', 'C'])
    r = await t.call({ action: 'add_subtask', taskId: id, title: 'AfterA', doneWhen: 'y', afterSubtaskId: a.id, requestId: 'add-after' })
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(task().subtasks.map((s) => s.title), ['A', 'AfterA', 'BeforeB', 'B', 'C'])
    const invalidPos = await t.call({ action: 'add_subtask', taskId: id, title: 'bad', position: 'middle' })
    assert.equal(invalidPos.ok, false)
    const bothAnchors = await t.call({ action: 'add_subtask', taskId: id, title: 'bad', afterSubtaskId: a.id, beforeSubtaskId: b.id })
    assert.equal(bothAnchors.ok, false)

    a = task().subtasks.find((s) => s.title === 'A')
    let edited = await t.call({ action: 'edit_subtask', taskId: id, subtaskId: a.id, title: 'A-renamed', evidence: '已有证据' })
    assert.equal(edited.ok, true, edited.message)
    r = edited
    a = task().subtasks.find((s) => s.id === a.id)
    assert.equal(a.title, 'A-renamed')
    assert.equal(a.evidence, '已有证据')
    assert.equal(a.status, 'in_progress', 'editing title/evidence must not reset an active subtask')

    let checkpoint = await t.call({ action: 'check', taskId: id, subtaskId: a.id, status: 'in_progress', evidence: '阶段证据', nextAction: '继续A', planChange: '无' })
    assert.equal(checkpoint.ok, true, checkpoint.message)
    r = checkpoint
    a = task().subtasks.find((s) => s.id === a.id)
    assert.equal(a.status, 'in_progress')
    assert.equal(a.evidence, '阶段证据')
    const noEvidence = await t.call({ action: 'check', taskId: id, subtaskId: a.id, status: 'completed', evidence: '  ' })
    assert.equal(noEvidence.ok, false)
    assert.equal(task().subtasks.find((s) => s.id === a.id).status, 'in_progress')
    const wrongActive = await t.call({ action: 'check', taskId: id, subtaskId: b.id, status: 'completed', evidence: '越级' })
    assert.equal(wrongActive.ok, false, 'check must not complete a non-active subtask')
    assert.equal(task().subtasks.find((s) => s.id === b.id).status, 'pending')
    const doneA = await t.call({ action: 'check', taskId: id, subtaskId: a.id, status: 'completed', evidence: 'A 已验收' })
    assert.equal(doneA.ok, true, doneA.message)
    r = doneA
    assert.equal(task().subtasks.find((s) => s.id === a.id).status, 'completed')
    assert.equal(task().subtasks.find((s) => s.title === 'AfterA').status, 'in_progress', 'next pending subtask starts in list order')

    const before = task().subtasks.find((s) => s.title === 'BeforeB')
    const toggled = await t.call({ action: 'toggle_subtask', taskId: id, subtaskId: before.id, done: true, evidence: '勾选证据' })
    assert.equal(toggled.ok, true, toggled.message)
    r = toggled
    assert.equal(task().subtasks.find((s) => s.id === before.id).status, 'completed')
    assert.equal(task().subtasks.find((s) => s.id === before.id).evidence, '勾选证据')
    const toggleNoEvidence = await t.call({ action: 'toggle_subtask', taskId: id, subtaskId: b.id, done: true })
    assert.equal(toggleNoEvidence.ok, false)
    const reopened = await t.call({ action: 'toggle_subtask', taskId: id, subtaskId: before.id, done: false })
    assert.equal(reopened.ok, true, reopened.message)
    r = reopened
    assert.equal(task().subtasks.find((s) => s.id === before.id).status, 'pending')
    assert.equal(task().subtasks.find((s) => s.id === before.id).evidence, '')

    const conflict = await t.call({ action: 'set_subtask_status', taskId: id, subtaskId: before.id, status: 'in_progress' })
    assert.equal(conflict.ok, false, 'only one subtask in a task may be active')
    assert.equal(task().subtasks.find((s) => s.id === before.id).status, 'pending')
    const invalidStatus = await t.call({ action: 'set_subtask_status', taskId: id, subtaskId: before.id, status: 'bogus' })
    assert.equal(invalidStatus.ok, false)
    const noEvidence2 = await t.call({ action: 'set_subtask_status', taskId: id, subtaskId: before.id, status: 'completed' })
    assert.equal(noEvidence2.ok, false)
    const completeB = await t.call({ action: 'set_subtask_status', taskId: id, subtaskId: before.id, status: 'completed', evidence: 'B完成' })
    assert.equal(completeB.ok, true, completeB.message)
    r = completeB
    assert.equal(task().subtasks.find((s) => s.id === before.id).status, 'completed')

    r = await t.call({ action: 'remove_subtask', taskId: id, subtaskId: c.id })
    assert.equal(r.ok, true, r.message)
    assert.equal(task().subtasks.some((s) => s.id === c.id), false)
    const resurrect = await t.call({ action: 'add_subtask', taskId: id, title: 'C', doneWhen: '完成C', position: 'end', requestId: 'add-c' })
    assert.equal(resurrect.ok, true)
    assert.equal(task().subtasks.some((s) => s.title === 'C'), false, 'a retried removed subtask must not resurrect')
    const missing = await t.call({ action: 'remove_subtask', taskId: id, subtaskId: 'sub_missing' })
    assert.equal(missing.ok, false)
    passed++
    console.log('PASS | add positions/replay/tombstone, edit, checkpoint, evidence, toggle, set_subtask_status, remove')
  }

  // ── 3. full completion, awaiting confirmation, every confirm outcome ───────
  {
    current = 'confirmation lifecycle'
    const t = await fresh('confirm')
    let r = await t.call({ action: 'create', title: '需要确认', requiresConfirmation: true, subtasks: [{ title: 'S1', doneWhen: '验收' }] })
    const id = r.createdTaskId
    let sub = t.byId(r, id).subtasks[0]
    const earlyHttp = await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'complete' })
    assert.equal(earlyHttp.status, 400)
    assert.equal(earlyHttp.body.ok, false, 'cannot confirm before all subtasks are complete')
    assert.equal(t.byId(earlyHttp.body, id).status, 'in_progress')
    const checkDone = await t.call({ action: 'check', taskId: id, subtaskId: sub.id, status: 'completed', evidence: '完成证据' })
    assert.equal(checkDone.ok, true, checkDone.message)
    assert.equal(t.byId(checkDone, id).status, 'in_progress', 'all-done awaiting tasks stay in progress until the user decides')
    assert.ok(checkDone.awaiting.includes(id), 'requiresConfirmation + all done must await the user')
    const modelCannotConfirm = await t.call({ action: 'confirm', taskId: id, optionId: 'complete' })
    assert.equal(modelCannotConfirm.ok, false)
    assert.match(modelCannotConfirm.message, /user-only/i, 'the model tool must never impersonate the user confirmation')
    const badOptionHttp = await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'ship' })
    const badOption = badOptionHttp.body
    assert.equal(badOption.ok, false)
    const emptyCustom = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'custom', customText: ' ' })).body
    assert.equal(emptyCustom.ok, false)
    const deferred = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'defer', label: '先等等' })).body
    assert.equal(deferred.ok, true, deferred.message)
    assert.equal(t.byId(deferred, id).status, 'pending')
    assert.equal(t.byId(deferred, id).confirmation.optionId, 'defer')
    // Re-requesting confirmation clears the old decision; the task can then be
    // resumed and completed through a fresh user confirmation.
    r = await t.call({ action: 'request_confirmation', taskId: id })
    assert.equal(r.ok, true, r.message)
    assert.equal(t.byId(r, id).confirmation, null)
    const resumed = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'continue' })).body
    assert.equal(resumed.ok, true, resumed.message)
    assert.equal(t.byId(resumed, id).status, 'in_progress')
    const again = await t.call({ action: 'request_confirmation', taskId: id })
    assert.equal(again.ok, true)
    // `continue` above retained completed subtasks, so the re-request has to
    // re-enter the awaiting-confirmation state rather than staying parked.
    const reAwait = t.byId(again, id)
    assert.ok(again.awaiting.includes(id), 'task with all-done work should await after re-request')
    const completed = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: id, optionId: 'complete', label: '确认完成' })).body
    assert.equal(completed.ok, true, completed.message)
    assert.equal(t.byId(completed, id).status, 'completed')
    assert.equal(t.byId(completed, id).confirmation.optionId, 'complete')
    assert.equal(completed.awaiting.includes(id), false)

    // Custom and cancel outcomes on separate tasks.
    let r2 = await t.call({ action: 'create', title: '自定义反馈', subtasks: [{ title: 'S', doneWhen: '验收' }] })
    await t.call({ action: 'check', taskId: r2.createdTaskId, subtaskId: t.byId(r2, r2.createdTaskId).subtasks[0].id, status: 'completed', evidence: '完成' })
    await t.call({ action: 'request_confirmation', taskId: r2.createdTaskId })
    let custom = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: r2.createdTaskId, optionId: 'custom', customText: '请补一个边界测试', label: '自定义' })).body
    assert.equal(custom.ok, true, custom.message)
    assert.equal(t.byId(custom, r2.createdTaskId).confirmation.customText, '请补一个边界测试')
    let r3 = await t.call({ action: 'create', title: '取消确认', subtasks: [{ title: 'S', doneWhen: '验收' }] })
    await t.call({ action: 'check', taskId: r3.createdTaskId, subtaskId: t.byId(r3, r3.createdTaskId).subtasks[0].id, status: 'completed', evidence: '完成' })
    await t.call({ action: 'request_confirmation', taskId: r3.createdTaskId })
    let cancelled = (await t.http({ action: 'confirm', sessionId: t.sid, taskId: r3.createdTaskId, optionId: 'cancel' })).body
    assert.equal(cancelled.ok, true, cancelled.message)
    assert.equal(t.byId(cancelled, r3.createdTaskId).status, 'cancelled')
    passed++
    console.log('PASS | awaiting gate, defer/continue/complete/custom/cancel, request_confirmation reset')
  }

  // ── 4. set_status guards / parked pending / delete / session-scoped clear ──
  {
    current = 'set_status delete clear_all'
    const t = await fresh('status')
    let r = await t.call({ action: 'create', title: '任务甲', subtasks: [{ title: '甲一', doneWhen: '完' }] })
    const idA = r.createdTaskId
    const sa = t.byId(r, idA).subtasks[0]
    let r2 = await t.call({ action: 'create', title: '任务乙', subtasks: [{ title: '乙一', doneWhen: '完' }] })
    const idB = r2.createdTaskId
    assert.equal(t.byId(r2, idA).status, 'in_progress')
    assert.equal(t.byId(r2, idB).status, 'pending', 'second task waits behind the holder')
    const cannotStart = await t.call({ action: 'set_status', taskId: idB, status: 'in_progress' })
    assert.equal(cannotStart.ok, false)
    assert.equal(t.byId(cannotStart, idB).status, 'pending')
    const cannotComplete = await t.call({ action: 'set_status', taskId: idA, status: 'completed' })
    assert.equal(cannotComplete.ok, false)
    const parked = await t.call({ action: 'set_status', taskId: idA, status: 'pending' })
    assert.equal(parked.ok, true, parked.message)
    assert.equal(t.byId(parked, idA).parked, true)
    assert.equal(t.byId(parked, idA).subtasks[0].status, 'pending')
    assert.equal(t.byId(parked, idB).status, 'in_progress', 'parking the holder frees the queue')
    const resumedA = await t.call({ action: 'set_status', taskId: idA, status: 'in_progress' })
    assert.equal(resumedA.ok, false, 'cannot start while B holds the step')
    assert.equal(t.byId(resumedA, idB).status, 'in_progress')
    const doneB = await t.call({ action: 'check', taskId: idB, subtaskId: t.byId(resumedA, idB).subtasks[0].id, status: 'completed', evidence: '乙完' })
    assert.equal(doneB.ok, true, doneB.message)
    assert.equal(t.byId(doneB, idB).status, 'completed')
    // A fresh task on the same session must not overwrite either existing task.
    const r3 = await t.call({ action: 'create', title: '任务丙', subtasks: [{ title: '丙一', doneWhen: '完' }] })
    assert.equal(r3.tasks.length, 3)
    assert.equal(t.byId(r3, idA).title, '任务甲')
    assert.equal(t.byId(r3, idB).subtasks.length, 1)
    assert.equal(t.byId(r3, idA).status, 'pending', 'manually parked A stays parked even when another task finishes')
    assert.equal(t.byId(r3, idA).parked, true)
    const idC = r3.createdTaskId
    assert.equal(t.byId(r3, idC).status, 'in_progress', 'new work can start while A stays parked')
    const cannotUnpark = await t.call({ action: 'set_status', taskId: idA, status: 'in_progress' })
    assert.equal(cannotUnpark.ok, false)
    const doneC = await t.call({ action: 'check', taskId: idC, subtaskId: t.byId(r3, idC).subtasks[0].id, status: 'completed', evidence: '丙完' })
    assert.equal(doneC.ok, true, doneC.message)
    const unparkedA = await t.call({ action: 'set_status', taskId: idA, status: 'in_progress' })
    assert.equal(unparkedA.ok, true, 'A can explicitly re-enter after the holder is done')
    assert.equal(t.byId(unparkedA, idA).parked, false)
    assert.equal(t.byId(unparkedA, idA).subtasks[0].status, 'in_progress')
    const deleted = await t.call({ action: 'delete', taskId: idA })
    assert.equal(deleted.ok, true, deleted.message)
    assert.equal(t.byId(deleted, idA), undefined)
    assert.equal(deleted.tasks.length, 2)

    // A second session is isolated from both clear_all and delete.
    const otherSid = 'session-core-other-' + seq
    let other = await t.callFor(otherSid, { action: 'create', title: '其他会话任务' })
    assert.equal(other.ok, true, other.message)
    const otherId = other.createdTaskId
    let demo = await t.callFor('session-core-demo-' + seq, { action: 'seed_demo' })
    assert.equal(demo.ok, true, demo.message)
    assert.ok(demo.tasks.length >= 1)
    assert.equal(demo.awaiting.length > 0, true, 'seed_demo should include an awaiting example')
    const noDupDemo = await t.call({ action: 'seed_demo' })
    assert.equal(noDupDemo.tasks.filter((task) => task.title.startsWith('一、')).length <= 1, true)
    const clearedOwn = await t.call({ action: 'clear_all' })
    assert.equal(clearedOwn.ok, true, clearedOwn.message)
    assert.equal(clearedOwn.tasks.length, 0)
    const otherNow = await t.callFor(otherSid, { action: 'list' })
    assert.equal(otherNow.tasks.length, 1, 'clear_all must only clear the calling session')
    assert.equal(otherNow.tasks[0].id, otherId)
    const missingClear = await t.callFor('', { action: 'clear_all' })
    assert.equal(missingClear.ok, false)
    passed++
    console.log('PASS | set_status guards/parking, delete, session-scoped clear_all, seed_demo')
  }

  // ── 5. settings validation and persistence ────────────────────────────────
  {
    current = 'notice frequency settings'
    const t = await fresh('settings')
    let r = await t.call({ action: 'set_notice_frequency', preset: 'off' })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.noticeMode, 'off')
    r = await t.call({ action: 'set_notice_frequency', preset: 'always' })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.noticeMode, 'always')
    r = await t.call({ action: 'set_notice_frequency', noticeMode: 'throttled', normalEvery: 9 })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.noticeMode, 'throttled')
    assert.equal(r.settings.normalEvery, 9)
    r = await t.call({ action: 'set_notice_frequency', normalEvery: 7, noticeEvery: 7, noticeMode: 'throttled' })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.normalEvery, 7)
    const before = r.settings
    for (const bad of [
      { preset: 'norml' },
      {},
      { noticeMode: 'loud' },
      { normalEvery: 0 },
      { normalEvery: 51 },
      { normalEvery: 3.5 },
      { normalEvery: '4' },
      { normalEvery: true },
      { noticeEvery: 3.9 },
      { normalEvery: 4, noticeEvery: 5 },
    ]) {
      const res = await t.call({ action: 'set_notice_frequency', ...bad })
      assert.equal(res.ok, false, 'must reject invalid settings: ' + JSON.stringify(bad))
      assert.deepEqual(t.byId ? res.settings : res.settings, before, 'invalid settings must not partially mutate state')
    }
    r = await t.call({ action: 'set_notice_frequency', preset: 'high' })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.noticeMode, 'throttled')
    assert.equal(r.settings.normalEvery, 7, 'retuning the normal tier survives preset switching')
    assert.equal(r.settings.noticeEvery, 2)
    r = await t.call({ action: 'set_notice_frequency', noticeEvery: 4 })
    assert.equal(r.ok, true, r.message)
    assert.equal(r.settings.normalEvery, 4)
    const persisted = JSON.parse(fs.readFileSync(path.join(t.dataDir, 'tasks.json'), 'utf8'))
    assert.equal(persisted.settings.normalEvery, 4)
    assert.equal(persisted.settings.noticeMode, 'throttled')
    passed++
    console.log('PASS | notice frequency presets, retuning, invalid-input atomicity and persistence')
  }
} catch (error) {
  console.error('FAIL | ' + current + ' | ' + (error?.stack || error))
  process.exitCode = 1
}
if (!process.exitCode) console.log(`CORE ACTIONS PASSED (${passed} groups)`)

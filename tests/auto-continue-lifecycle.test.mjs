// End-to-end lifecycle of the automatic continuation hook:
//   • an unfinished manual task is steered without changing which step is active;
//   • the per-turn budget stops at the documented cap and leaves a visible reason;
//   • a fresh turn resets the budget and clears the old stop reason;
//   • completed / awaiting-confirmation tasks are not resurrected;
//   • config.autoContinue=false opts out completely.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-auto-continue-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
async function fresh(label, config = {}) {
  seq += 1
  const dataDir = path.join(root, `${label}-${seq}`)
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  const handlers = new Map()
  let tool
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on(name, fn) { const list = handlers.get(name) || []; list.push(fn); handlers.set(name, list); return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?autoContinue=' + seq + '-' + Date.now())
  mod.apply(ctx, config)
  const sid = 'session-auto-continue-' + seq
  const call = (args) => tool.execute(args, { agent: { id: sid }, signal: { throwIfAborted() {} } })
  const fire = (type, data = undefined) => {
    for (const fn of handlers.get('session/event') || []) fn({ id: sid }, { type, data })
  }
  const steered = []
  const agent = { id: sid, steer(message) { steered.push(message) } }
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-' + seq, phase: 'stopping' } })
    return steered.length
  }
  const disk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'))
  const taskOnDisk = (id) => disk().tasks.find((item) => item.id === id)
  return { sid, call, fire, steered, turnStopping, disk, taskOnDisk }
}

let current = ''
try {
  current = 'per-turn cap and reset'
  {
    const t = await fresh('cap')
    const created = await t.call({
      action: 'create',
      title: '自动续跑预算任务',
      subtasks: [
        { title: '步骤一', doneWhen: '产出结果一' },
        { title: '步骤二', doneWhen: '产出结果二' },
      ],
    })
    assert.equal(created.ok, true, created.message)
    const id = created.createdTaskId
    const initial = created.tasks.find((x) => x.id === id)
    const activeId = initial.subtasks.find((x) => x.status === 'in_progress').id

    for (let i = 1; i <= 8; i += 1) {
      assert.equal(t.turnStopping(), i, `continuation #${i} should steer`)
      const msg = t.steered[i - 1]
      assert.equal(msg.source?.kind, 'task-window-popup/continue')
      assert.match(msg.content.map((p) => p.text || '').join('\n'), /自动续跑预算任务/u)
    }
    const atCap = t.taskOnDisk(id)
    assert.equal(atCap.status, 'in_progress')
    assert.equal(atCap.nextAction, '', 'cap reason must not appear before the cap')
    assert.equal(atCap.subtasks.find((x) => x.id === activeId).status, 'in_progress')

    // The ninth callback in one turn must not steer or silently mutate the plan.
    assert.equal(t.turnStopping(), 8, 'continuation cap of 8 must be enforced')
    const stopped = t.taskOnDisk(id)
    assert.match(stopped.nextAction, /Auto-continue stopped after 8 steps/u)
    assert.equal(stopped.status, 'in_progress')
    assert.equal(stopped.subtasks.find((x) => x.id === activeId).status, 'in_progress')
    const listed = (await t.call({ action: 'list' })).tasks.find((x) => x.id === id)
    assert.match(listed.nextAction, /Auto-continue stopped after 8 steps/u)

    // A genuinely new turn owns a fresh budget and clears the old stop notice.
    t.fire('turn/start')
    const nextTurn = (await t.call({ action: 'list' })).tasks.find((x) => x.id === id)
    assert.equal(nextTurn.nextAction, '', 'new turn must clear the exhausted-budget notice')
    assert.equal(t.turnStopping(), 9, 'new turn must restore the continuation budget')
    assert.equal(t.steered.length, 9)
    console.log('PASS | unfinished plan steers, stops at 8 with a persisted reason, and resets on a new turn')
  }

  current = 'terminal and awaiting states are not auto-continued'
  {
    const t = await fresh('terminal')
    const waiting = await t.call({
      action: 'create',
      title: '等待用户确认',
      requiresConfirmation: true,
      subtasks: [{ title: '唯一子任务', doneWhen: '完成' }],
    })
    assert.equal(waiting.ok, true, waiting.message)
    const wId = waiting.createdTaskId
    const subId = waiting.tasks.find((x) => x.id === wId).subtasks[0].id
    const checked = await t.call({ action: 'check', taskId: wId, subtaskId: subId, status: 'completed', evidence: '已完成' })
    assert.equal(checked.ok, true, checked.message)
    assert.ok(checked.awaiting.includes(wId))
    assert.equal(t.turnStopping(), 0, 'awaiting-confirmation task must not be steered')
    assert.equal(t.taskOnDisk(wId).status, 'in_progress')

    const done = await t.call({
      action: 'create',
      title: '无需确认直接完成',
      subtasks: [{ title: '唯一子任务', doneWhen: '完成' }],
    })
    assert.equal(done.ok, true, done.message)
    const dId = done.createdTaskId
    const dSub = done.tasks.find((x) => x.id === dId).subtasks[0].id
    const finished = await t.call({ action: 'check', taskId: dId, subtaskId: dSub, status: 'completed', evidence: '已完成' })
    assert.equal(finished.ok, true, finished.message)
    assert.equal(t.taskOnDisk(dId).status, 'completed')
    assert.equal(t.turnStopping(), 0, 'completed task must not be steered')
    console.log('PASS | awaiting-confirmation and completed tasks are never auto-continued')
  }

  current = 'opt out via config'
  {
    const t = await fresh('off', { autoContinue: false })
    const created = await t.call({
      action: 'create',
      title: '禁用自动续跑',
      subtasks: [{ title: '步骤一', doneWhen: '产出' }],
    })
    assert.equal(created.ok, true, created.message)
    const id = created.createdTaskId
    assert.equal(t.turnStopping(), 0, 'autoContinue=false must disable steering')
    assert.equal(t.taskOnDisk(id).status, 'in_progress')
    assert.equal(t.taskOnDisk(id).nextAction, '')
    console.log('PASS | autoContinue=false opts out without changing the task')
  }
} catch (error) {
  console.error('FAIL | ' + current + ' | ' + (error?.stack || error))
  process.exitCode = 1
}
if (!process.exitCode) console.log('AUTO-CONTINUE LIFECYCLE SUITE PASSED')

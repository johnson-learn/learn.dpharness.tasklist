// Regression probe for the 2026-12-31 lost-update report:
// two DSH windows/processes each load tasks.json at startup and later write a
// full in-memory snapshot. The second save overwrites the first task even
// though the two writes touched different sessions and different tasks.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-concurrent-state-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR
const DATA_DIR = path.join(root, 'data')
process.env.DSH_TASK_WINDOW_DATA_DIR = DATA_DIR

async function freshInstance(tag) {
  let tool
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on() { return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?concurrent=' + tag + '-' + Date.now())
  mod.apply(ctx, {})
  const sid = 'session-' + tag
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }
  return {
    sid,
    call: (args) => tool.execute(args, exec),
  }
}

const readDisk = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tasks.json'), 'utf8'))
let failed = null
try {
  // Both windows boot before either one writes: neither sees the other's tasks.
  const windowA = await freshInstance('A')
  const windowB = await freshInstance('B')

  const a = await windowA.call({
    action: 'create',
    title: 'TASK_CREATED_IN_WINDOW_A',
    subtasks: [{ title: 'A 的子任务', doneWhen: '完成 A' }],
  })
  const b = await windowB.call({
    action: 'create',
    title: 'TASK_CREATED_IN_WINDOW_B',
    subtasks: [{ title: 'B 的子任务', doneWhen: '完成 B' }],
  })
  assert.ok(a.createdTaskId, 'window A create should succeed')
  assert.ok(b.createdTaskId, 'window B create should succeed')

  const diskAfterB = readDisk()
  const titlesAfterB = diskAfterB.tasks.map((task) => task.title)
  assert.ok(
    titlesAfterB.includes('TASK_CREATED_IN_WINDOW_A'),
    'TASK_CREATED_IN_WINDOW_A was lost when the second cold instance saved its stale snapshot',
  )
  assert.ok(titlesAfterB.includes('TASK_CREATED_IN_WINDOW_B'))
  assert.ok(Array.isArray(diskAfterB.tasks[0]?.subtasks), 'the saved state must keep the normal task shape')

  // Alternating edits must not erase the other window's task either.
  const bUpdated = await windowB.call({
    action: 'update_task',
    taskId: b.createdTaskId,
    title: 'TASK_B_UPDATED_BY_WINDOW_B',
  })
  assert.ok(bUpdated.ok)
  assert.ok(
    readDisk().tasks.some((task) => task.title === 'TASK_CREATED_IN_WINDOW_A'),
    'window B update dropped window A task',
  )
  const aUpdated = await windowA.call({
    action: 'update_task',
    taskId: a.createdTaskId,
    title: 'TASK_A_UPDATED_BY_WINDOW_A',
  })
  assert.ok(aUpdated.ok)
  const titlesAfterUpdates = readDisk().tasks.map((task) => task.title)
  assert.ok(titlesAfterUpdates.includes('TASK_A_UPDATED_BY_WINDOW_A'))
  assert.ok(titlesAfterUpdates.includes('TASK_B_UPDATED_BY_WINDOW_B'))

  // The stale window must reload/merge the newer disk state before its next
  // write too; otherwise every later save drops the other window's work again.
  const a2 = await windowA.call({
    action: 'create',
    title: 'SECOND_TASK_CREATED_IN_WINDOW_A',
    subtasks: [{ title: 'A2 的子任务', doneWhen: '完成 A2' }],
  })
  assert.ok(a2.createdTaskId)
  assert.equal(a2.createdTaskId, a.createdTaskId, 'window A reuses its unique session table')
  assert.equal(a2.tasks.length, 1, 'window A must not create a second competing root')
  const titlesAfterA2 = readDisk().tasks.map((task) => task.title)
  assert.ok(titlesAfterA2.includes('TASK_A_UPDATED_BY_WINDOW_A'))
  assert.ok(titlesAfterA2.includes('TASK_B_UPDATED_BY_WINDOW_B'))
  assert.equal(titlesAfterA2.includes('SECOND_TASK_CREATED_IN_WINDOW_A'), false, 'an unfinished plan keeps its title while merging new work')
  assert.ok(readDisk().tasks.find((task) => task.id === a.createdTaskId).subtasks.some((item) => item.title === 'A2 的子任务'))

  const listA = (await windowA.call({ action: 'list' })).tasks.map((task) => task.title)
  assert.ok(listA.includes('TASK_A_UPDATED_BY_WINDOW_A'))
  assert.equal(listA.includes('SECOND_TASK_CREATED_IN_WINDOW_A'), false)
  const listB = (await windowB.call({ action: 'list' })).tasks.map((task) => task.title)
  assert.ok(listB.includes('TASK_B_UPDATED_BY_WINDOW_B'))

  // Reloading inside the lock must preserve the established recovery path: a
  // damaged primary is kept aside and its healthy .bak is adopted, never
  // overwritten with an empty state.
  fs.writeFileSync(path.join(DATA_DIR, 'tasks.json'), '{ not valid json', 'utf8')
  const recovered = await windowA.call({ action: 'list' })
  assert.ok(recovered.ok)
  assert.match(recovered.recoveryNotice || '', /recovered from .*tasks\.json\.bak/)
  const afterRecovery = readDisk().tasks.map((task) => task.title)
  assert.ok(afterRecovery.includes('TASK_A_UPDATED_BY_WINDOW_A'))
  assert.ok(afterRecovery.includes('TASK_B_UPDATED_BY_WINDOW_B'))
  assert.ok(
    fs.readdirSync(DATA_DIR).some((name) => name.startsWith('tasks.json.corrupt-')),
    'recovery must keep the corrupt primary aside',
  )
  console.log('PASS | concurrent instances preserve both tasks across writes')
} catch (error) {
  failed = error
  console.log('FAIL | ' + (error?.message || error))
}
if (failed) process.exit(1)

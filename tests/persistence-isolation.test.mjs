// Data-integrity coverage: Unicode round-trips through disk, actions are
// strictly session-scoped, and clearing one session never touches another.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-persistence-isolation-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
let passed = 0
let current = ''

async function fresh(label, dataDir = path.join(root, `${label}-${++seq}`)) {
  seq += 1
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  const handlers = new Map()
  const routes = new Map()
  let tool
  const ctx = {
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    on(name, fn) { const list = handlers.get(name) ?? []; list.push(fn); handlers.set(name, list); return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: (def) => { routes.set(def.path, def); return () => {} } },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?persistence=' + seq + '-' + Date.now())
  mod.apply(ctx, {})
  const callFor = (session, args) => tool.execute(args, { agent: { id: session }, signal: { throwIfAborted() {} } })
  return { callFor, dataDir, handlers, routes, tool }
}

try {
  const t = await fresh('persist')
  const sidA = 'session-private-A-' + seq
  const sidB = 'session-private-B-' + seq

  current = 'create interleaved tasks in two sessions'
  const unicodeTitle = '任务🚀 α & β <安全> 「引号」'
  const unicodeNotes = '第一行\n第二行 "double" \'single\' <b>不是HTML</b> \\ backslash'
  const unicodeDoneWhen = '验收：中文 ✓ emoji 🧪 换行\n第二行 & <标签>'
  let r = await t.callFor(sidA, {
    action: 'create', requestId: 'persist-A-1', title: unicodeTitle, notes: unicodeNotes,
    subtasks: [{ title: "A步骤 'one' <tag>", doneWhen: unicodeDoneWhen }],
  })
  assert.equal(r.ok, true, r.message)
  const aTask = r.tasks.find((task) => task.id === r.createdTaskId)
  const aSub = aTask.subtasks[0]
  r = await t.callFor(sidB, {
    action: 'create', requestId: 'persist-B-1', title: '会话B-私有任务', notes: 'B-only note',
    subtasks: [{ title: 'B步骤-不可被A看到或修改', doneWhen: '仅B可操作' }],
  })
  assert.equal(r.ok, true, r.message)
  const bTask = r.tasks.find((task) => task.id === r.createdTaskId)
  const bSub = bTask.subtasks[0]
  r = await t.callFor(sidA, {
    action: 'create', requestId: 'persist-A-2', title: '会话A-第二任务',
    subtasks: [{ title: 'A第二步骤', doneWhen: '只属于A' }],
  })
  assert.equal(r.ok, true, r.message)
  const a2Task = r.tasks.find((task) => task.id === r.createdTaskId)
  assert.equal((await t.callFor(sidA, { action: 'list' })).tasks.length, 2)
  assert.equal((await t.callFor(sidB, { action: 'list' })).tasks.length, 1)
  assert.equal((await t.callFor(sidA, { action: 'list' })).tasks.some((x) => x.id === bTask.id), false)
  assert.equal((await t.callFor(sidB, { action: 'list' })).tasks.some((x) => x.id === aTask.id), false)
  passed += 1
  console.log('PASS | alternating creates across two sessions stay isolated and ordered')

  current = 'structured Unicode text survives validation, checkpoints and reload'
  assert.equal(aTask.title, unicodeTitle)
  assert.equal(aTask.notes, unicodeNotes)
  assert.equal(aSub.doneWhen, unicodeDoneWhen)
  let checkpoint = await t.callFor(sidA, {
    action: 'check', taskId: aTask.id, subtaskId: aSub.id, status: 'in_progress',
    evidence: '证据📌\n<raw> "quotes" & \\path\\to\\file', nextAction: '继续 🚀',
  })
  assert.equal(checkpoint.ok, true, checkpoint.message)
  const aTaskAfter = checkpoint.tasks.find((task) => task.id === aTask.id)
  const aSubAfter = aTaskAfter.subtasks[0]
  assert.equal(aSubAfter.evidence, '证据📌\n<raw> "quotes" & \\path\\to\\file')
  assert.equal(aTaskAfter.nextAction, '继续 🚀')
  const rawDisk = fs.readFileSync(path.join(t.dataDir, 'tasks.json'), 'utf8')
  assert.ok(rawDisk.includes(unicodeTitle), 'unicode title is stored as UTF-8, not mojibake')
  assert.ok(rawDisk.includes('证据📌'), 'unicode evidence is stored as UTF-8')

  const restarted = await fresh('reload', t.dataDir)
  const reloadedA = await restarted.callFor(sidA, { action: 'list' })
  const reloadedB = await restarted.callFor(sidB, { action: 'list' })
  assert.equal(reloadedA.ok, true)
  assert.equal(reloadedB.ok, true)
  const aReload = reloadedA.tasks.find((task) => task.id === aTask.id)
  assert.equal(aReload.title, unicodeTitle)
  assert.equal(aReload.notes, unicodeNotes)
  assert.equal(aReload.subtasks[0].doneWhen, unicodeDoneWhen)
  assert.equal(aReload.subtasks[0].evidence, '证据📌\n<raw> "quotes" & \\path\\to\\file')
  assert.equal(aReload.nextAction, '继续 🚀')
  assert.ok(reloadedA.tasks.some((task) => task.id === a2Task.id))
  assert.deepEqual(reloadedB.tasks.map((task) => task.id), [bTask.id])
  passed += 1
  console.log('PASS | Unicode/emoji/markup-like text round-trips through disk and plugin restart')

  current = 'cross-session IDs are rejected for every mutation'
  const bBefore = JSON.stringify((await restarted.callFor(sidB, { action: 'list' })).tasks)
  const attacks = [
    { action: 'update_task', taskId: bTask.id, title: '被A篡改', notes: 'bad' },
    { action: 'add_subtask', taskId: bTask.id, title: '被A添加', doneWhen: 'bad' },
    { action: 'remove_subtask', taskId: bTask.id, subtaskId: bSub.id },
    { action: 'edit_subtask', taskId: bTask.id, subtaskId: bSub.id, title: '被A改名' },
    { action: 'toggle_subtask', taskId: bTask.id, subtaskId: bSub.id, done: true, evidence: '伪造' },
    { action: 'set_subtask_status', taskId: bTask.id, subtaskId: bSub.id, status: 'completed', evidence: '伪造' },
    { action: 'check', taskId: bTask.id, subtaskId: bSub.id, status: 'completed', evidence: '伪造' },
    { action: 'request_confirmation', taskId: bTask.id },
    { action: 'set_status', taskId: bTask.id, status: 'cancelled' },
    { action: 'delete', taskId: bTask.id },
  ]
  for (const payload of attacks) {
    const denied = await restarted.callFor(sidA, payload)
    assert.equal(denied.ok, false, `${payload.action} must not cross the session boundary`)
    assert.equal(JSON.stringify((await restarted.callFor(sidB, { action: 'list' })).tasks), bBefore, `${payload.action} must not alter B`)
  }
  // Also prove the B session itself can still mutate its task after the denied attempts.
  const allowed = await restarted.callFor(sidB, { action: 'update_task', taskId: bTask.id, notes: 'B 自己修改成功' })
  assert.equal(allowed.ok, true, allowed.message)
  assert.equal(allowed.tasks.find((task) => task.id === bTask.id).notes, 'B 自己修改成功')
  const bAfterOwnEdit = JSON.stringify((await restarted.callFor(sidB, { action: 'list' })).tasks)
  passed += 1
  console.log('PASS | cross-session update/add/edit/remove/toggle/check/confirm/status/delete are all refused')

  current = 'clear_all only removes the requesting session'
  let cleared = await restarted.callFor(sidA, { action: 'clear_all' })
  assert.equal(cleared.ok, true, cleared.message)
  assert.equal(cleared.tasks.length, 0)
  assert.equal(JSON.stringify((await restarted.callFor(sidB, { action: 'list' })).tasks), bAfterOwnEdit)
  const rawAfter = JSON.parse(fs.readFileSync(path.join(t.dataDir, 'tasks.json'), 'utf8'))
  assert.equal(rawAfter.tasks.filter((task) => task.sessionId === sidA).length, 0)
  assert.equal(rawAfter.tasks.filter((task) => task.sessionId === sidB).length, 1)
  const third = await fresh('reload-after-clear', t.dataDir)
  assert.equal((await third.callFor(sidA, { action: 'list' })).tasks.length, 0)
  assert.equal((await third.callFor(sidB, { action: 'list' })).tasks[0].notes, 'B 自己修改成功')
  passed += 1
  console.log('PASS | clear_all is session-scoped and the surviving session reloads intact')

  console.log('PERSISTENCE AND ISOLATION REGRESSION SUITE PASSED (' + passed + ' scenarios)')
} catch (error) {
  console.error(`FAIL | ${current}`)
  console.error(error)
  process.exitCode = 1
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

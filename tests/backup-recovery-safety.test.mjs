// Recovery and non-destructive failure behavior around tasks.json / .bak.
// These tests reboot a fresh host module against the same isolated data dir.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-backup-recovery-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
async function boot(dataDir) {
  seq += 1
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  let tool
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on() { return () => {} },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + '?backupSafety=' + seq + '-' + Date.now())
  mod.apply(ctx, {})
  const call = (sessionId, args) => tool.execute(args, {
    agent: { id: sessionId },
    signal: { throwIfAborted() {} },
  })
  return { call }
}

const listing = (res) => {
  assert.equal(res.ok, true, res.message)
  return res.tasks
}

let current = ''
try {
  current = 'corrupt primary falls back to last healthy backup and preserves evidence'
  {
    const dir = path.join(root, 'recover-primary')
    const primary = path.join(dir, 'tasks.json')
    const backup = primary + '.bak'
    const sid = 'S-backup'
    const first = await boot(dir)
    const a = listing(await first.call(sid, {
      action: 'create', requestId: 'backup-a', title: '备份中的任务 A',
      subtasks: [{ title: 'A.1', doneWhen: '完成 A' }],
    }))
    const aId = a.find((t) => t.title === '备份中的任务 A').id
    const b = listing(await first.call(sid, {
      action: 'create', requestId: 'backup-b', title: '任务 B 旧标题',
      subtasks: [{ title: 'B.1', doneWhen: '完成 B' }],
    }))
    const bId = b.find((t) => t.title === '任务 B 旧标题').id
    // The write below copies A+B (with B's old title) into .bak, then publishes
    // the new title. The backup is therefore a valid, slightly older snapshot.
    const edited = listing(await first.call(sid, { action: 'update_task', taskId: bId, title: '任务 B 新标题' }))
    assert.equal(edited.find((t) => t.id === bId).title, '任务 B 新标题')
    assert.ok(fs.existsSync(backup), 'a second save must create the backup')

    const damaged = '{"tasks":[{"id":"torn-write"'
    fs.writeFileSync(primary, damaged, 'utf8')
    const recoveredHost = await boot(dir)
    const recovered = await recoveredHost.call(sid, { action: 'list' })
    assert.equal(recovered.ok, true, recovered.message)
    assert.match(recovered.recoveryNotice, /recovered from .*tasks\.json\.bak/u)
    assert.match(recovered.message, /INFO:.*recovered from .*tasks\.json\.bak/u)
    const tasks = recovered.tasks
    assert.deepEqual(tasks.map((t) => t.id).sort(), [aId, bId].sort(), 'both earlier committed tasks must survive')
    assert.equal(tasks.find((t) => t.id === aId).subtasks.length, 1)
    assert.equal(tasks.find((t) => t.id === bId).title, '任务 B 旧标题', 'backup restores the last complete prior snapshot')

    const corruptCopies = fs.readdirSync(dir).filter((name) => name.startsWith('tasks.json.corrupt-'))
    assert.equal(corruptCopies.length, 1, 'damaged primary must be kept aside')
    assert.equal(fs.readFileSync(path.join(dir, corruptCopies[0]), 'utf8'), damaged)
    const healed = JSON.parse(fs.readFileSync(primary, 'utf8'))
    assert.equal(healed.tasks.length, 2, 'healthy recovery is persisted back to primary')

    // A new write after recovery is durable across another reboot.
    const c = listing(await recoveredHost.call(sid, {
      action: 'create', requestId: 'backup-c', title: '恢复后新增任务 C',
      subtasks: [{ title: 'C.1', doneWhen: '完成 C' }],
    }))
    assert.ok(c.some((t) => t.title === '恢复后新增任务 C'))
    const third = await boot(dir)
    const afterRestart = await third.call(sid, { action: 'list' })
    assert.equal(afterRestart.recoveryNotice, '')
    assert.deepEqual(afterRestart.tasks.map((t) => t.title).sort(), ['任务 B 旧标题', '恢复后新增任务 C', '备份中的任务 A'].sort())
    console.log('PASS | corrupt primary recovers from .bak, preserves corrupt copy, and stays durable after restart')
  }

  current = 'missing primary recovers from backup'
  {
    const dir = path.join(root, 'missing-primary')
    const primary = path.join(dir, 'tasks.json')
    const backup = primary + '.bak'
    const sid = 'S-missing'
    const first = await boot(dir)
    const a = listing(await first.call(sid, { action: 'create', title: 'A' }))
    const aId = a[0].id
    // Force a second save so the backup contains A rather than the initial empty state.
    listing(await first.call(sid, { action: 'update_task', taskId: aId, notes: 'changed' }))
    const beforeDelete = JSON.parse(fs.readFileSync(backup, 'utf8'))
    assert.equal(beforeDelete.tasks[0].title, 'A')
    fs.unlinkSync(primary)

    const recoveredHost = await boot(dir)
    const recovered = await recoveredHost.call(sid, { action: 'list' })
    assert.equal(recovered.ok, true, recovered.message)
    assert.match(recovered.recoveryNotice, /recovered from .*tasks\.json\.bak/u)
    assert.equal(recovered.tasks.length, 1)
    assert.equal(recovered.tasks[0].id, aId)
    assert.equal(recovered.tasks[0].title, 'A')
    assert.ok(fs.existsSync(primary), 'recovered primary should be materialized again')
    console.log('PASS | deleted primary recovers the valid backup without treating it as an empty new state')
  }

  current = 'both copies corrupt refuses mutation and keeps evidence'
  {
    const dir = path.join(root, 'both-corrupt')
    const primary = path.join(dir, 'tasks.json')
    const backup = primary + '.bak'
    const sid = 'S-both-corrupt'
    const first = await boot(dir)
    listing(await first.call(sid, { action: 'create', title: '原始有效任务' }))
    listing(await first.call(sid, { action: 'create', title: '第二个任务' }))
    const badPrimary = 'not-json-primary'
    const badBackup = '{"tasks":"wrong-shape"}'
    fs.writeFileSync(primary, badPrimary, 'utf8')
    fs.writeFileSync(backup, badBackup, 'utf8')

    const unavailable = await boot(dir)
    const listed = await unavailable.call(sid, { action: 'list' })
    assert.equal(listed.ok, true)
    assert.deepEqual(listed.tasks, [])
    assert.ok(listed.loadError.length > 0, 'list must surface the damaged-store warning')
    assert.match(listed.message, /DATA WARNING/u)
    const refused = await unavailable.call(sid, { action: 'create', title: '不应覆盖损坏文件的新任务' })
    assert.equal(refused.ok, false)
    assert.match(refused.message, /refusing to overwrite/u)
    const corruptCopies = fs.readdirSync(dir).filter((name) => name.startsWith('tasks.json.corrupt-'))
    assert.equal(corruptCopies.length, 1)
    assert.equal(fs.readFileSync(path.join(dir, corruptCopies[0]), 'utf8'), badPrimary, 'damaged evidence is preserved')
    assert.equal(fs.readFileSync(backup, 'utf8'), badBackup, 'refused mutation must not replace the damaged backup')
    assert.equal(fs.existsSync(primary), false, 'refused mutation must not create a fresh empty primary over evidence')
    console.log('PASS | two unreadable copies stay intact, return a data warning, and refuse overwriting mutations')
  }
} catch (error) {
  console.error('FAIL | ' + current + ' | ' + (error?.stack || error))
  process.exitCode = 1
}
if (!process.exitCode) console.log('BACKUP / RECOVERY SAFETY SUITE PASSED')

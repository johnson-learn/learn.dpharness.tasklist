// Permanent black-box regression matrix for the plugin state machine.
// Covers creation origins, timing, queue hand-off, deleting running tasks,
// review-debt ordering, and queued direct answers. Uses only isolated temp data.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url))
const EXPECTED_SCENARIOS = 537
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-probe-matrix-'))
const home = path.join(root, 'home')
fs.mkdirSync(home, { recursive: true })
process.env.USERPROFILE = home
process.env.HOME = home
delete process.env.DSH_HOME
delete process.env.DSH_PROFILE_DIR

let seq = 0
const results = []
const failures = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function fresh(label) {
  seq += 1
  const dataDir = path.join(root, `case-${seq}-${label.replace(/[^a-z0-9_-]/gi, '_')}`)
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir
  const handlers = new Map()
  const routes = new Map()
  let tool
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
    on(name, fn) {
      const list = handlers.get(name) || []
      list.push(fn)
      handlers.set(name, list)
      return () => {}
    },
    tools: { register(def) { tool = def; return () => {} } },
    webServer: { register(def) { routes.set(def.path, def); return () => {} } },
    systemPrompt: { section: () => () => {} },
    get() { return undefined },
  }
  const mod = await import(pathToFileURL(PLUGIN).href + `?probe=${seq}-${Date.now()}`)
  mod.apply(ctx, {})
  const sid = `session-probe-${seq}`
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } }
  const call = (args) => tool.execute(args, exec)
  const fire = (event) => {
    for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event)
  }
  let messageSeq = 0
  const userMessage = (text, id) => {
    messageSeq += 1
    fire({
      type: 'user/message',
      data: {
        source: { kind: 'user' },
        message: {
          id: id || `${label}-m${messageSeq}`,
          source: { kind: 'user' },
          content: [{ type: 'text', text }],
        },
      },
    })
  }
  const deliverAnswer = (text = 'visible final answer') => fire({
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  })
  const steered = []
  const agent = { id: sid, steer(message) { steered.push(message) } }
  const turnStopping = () => {
    const before = steered.length
    for (const fn of handlers.get('agent/turn-stopping') || []) {
      fn({ agent, turn: { id: `turn-${seq}`, phase: 'stopping' } })
    }
    return steered.length > before
  }
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'))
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
    const res = {
      writeHead(code) { status = code },
      end(text) { raw = text },
    }
    await route.handler(req, res)
    return { status, body: JSON.parse(raw) }
  }
  return { sid, call, http, fire, userMessage, deliverAnswer, turnStopping, steered, onDisk }
}

function visibleState(result) {
  assert.equal(result.ok, true, result.message)
  assert.ok(Array.isArray(result.tasks), 'result.tasks must be an array')
  return result.tasks
}

async function probe(label, fn) {
  try {
    const detail = await fn()
    results.push({ label, ok: true, detail })
  } catch (error) {
    failures.push({ label, error: error.stack || String(error) })
  }
}

// ── 1. Cross-origin creation matrix: 4^3 origin sequences × 3 delay profiles
// origin: message draft, explicit tool taskId adoption, tool create, UI(HTTP) create
const ORIGINS = ['message', 'adopt', 'tool', 'ui']
const DELAYS = [0, 4, 18]
const createdTitle = (origin, i) => `${origin.toUpperCase()}-${i}`

async function createVia(t, origin, label, i, blockNumber) {
  if (origin === 'message') {
    t.userMessage(label, `${t.sid}-msg-${i}`)
    const tasks = visibleState(await t.call({ action: 'list' }))
    const draft = tasks.find((task) => task.autoDraft === true && task.requestMessageId === `${t.sid}-msg-${i}`)
    assert.ok(draft, 'user/message must create a draft')
    return draft.id
  }
  if (origin === 'adopt') {
    t.userMessage(`adopted request ${i}`, `${t.sid}-adopt-${i}`)
    const tasks = visibleState(await t.call({ action: 'list' }))
    const draft = tasks.find((task) => task.autoDraft === true && task.requestMessageId === `${t.sid}-adopt-${i}`)
    assert.ok(draft, 'adoption starts from a draft')
    const created = await t.call({
      action: 'create', taskId: draft.id, requestId: `${t.sid}-adopt-${i}`,
      title: label, subtasks: [{ title: `做${i}`, doneWhen: `完成${i}` }],
    })
    visibleState(created)
    return created.createdTaskId
  }
  if (origin === 'tool') {
    const created = await t.call({
      action: 'create', requestId: `${t.sid}-tool-${i}`, title: label,
      subtasks: [{ title: `做${i}`, doneWhen: `完成${i}` }],
    })
    visibleState(created)
    return created.createdTaskId
  }
  const reply = await t.http({
    sessionId: t.sid, action: 'create', requestId: `${t.sid}-ui-${i}`, title: label,
    subtasks: [{ title: `做${i}`, doneWhen: `完成${i}` }],
  })
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  visibleState(reply.body)
  return reply.body.createdTaskId
}

async function finishInVisibleOrder(t, ids, labels) {
  const finished = []
  for (let cycle = 0; cycle < 30; cycle += 1) {
    const tasks = visibleState(await t.call({ action: 'list' }))
    if (tasks.every((task) => task.status === 'completed')) break
    const holder = tasks.find((task) => task.status === 'in_progress')
    if (!holder) {
      assert.equal(t.turnStopping(), true, 'no holder and turn-stopping produced no hand-off')
      continue
    }
    assert.equal(tasks.filter((task) => task.status === 'in_progress').length, 1, 'more than one holder')
    if (holder.autoDraft === true) {
      if (holder.triageOutcome !== 'answered') {
        const triaged = visibleState(await t.call({
          action: 'triage_draft', taskId: holder.id, outcome: 'answered', note: 'simple look-up',
        }))
        const after = triaged.find((task) => task.id === holder.id)
        assert.equal(after.replyPending, true)
      }
      t.deliverAnswer(`answer for ${holder.title}`)
      const afterDeliver = visibleState(await t.call({ action: 'list' }))
      const archived = afterDeliver.find((task) => task.id === holder.id)
      assert.equal(archived.status, 'completed')
      assert.equal(archived.archived, false)
      finished.push(holder.id)
      continue
    }
    if (holder.subtasks.length === 0) {
      const completed = visibleState(await t.call({
        action: 'set_status', taskId: holder.id, status: 'completed',
      }))
      assert.equal(completed.find((task) => task.id === holder.id).status, 'completed')
      finished.push(holder.id)
      continue
    }
    const active = holder.subtasks.find((sub) => sub.status === 'in_progress')
      || holder.subtasks.find((sub) => sub.status === 'pending')
    assert.ok(active, 'manual holder has no actionable subtask')
    const checked = visibleState(await t.call({
      action: 'check', taskId: holder.id, subtaskId: active.id,
      status: 'completed', evidence: 'probe evidence',
    }))
    if (checked.find((task) => task.id === holder.id).status === 'completed') finished.push(holder.id)
  }
  assert.deepEqual(finished, ids, 'completion/hand-off order must match visible list order')
  assert.deepEqual(labels, ids.map((id) => labels[ids.indexOf(id)]))
}

for (const a of ORIGINS) for (const b of ORIGINS) for (const c of ORIGINS) {
  for (let delayIndex = 0; delayIndex < DELAYS.length; delayIndex += 1) {
    const pattern = [a, b, c]
    await probe(`create ${pattern.join(' > ')} delay=${DELAYS[delayIndex]}`, async () => {
      const t = await fresh('matrix')
      const ids = []
      const labels = []
      for (let i = 0; i < pattern.length; i += 1) {
        if (i > 0 && DELAYS[delayIndex] > 0) await sleep(DELAYS[delayIndex])
        const label = createdTitle(pattern[i], i + 1)
        const id = await createVia(t, pattern[i], label, i + 1)
        assert.ok(id && !ids.includes(id), `new operation must allocate a distinct root id ${JSON.stringify({ id, ids, origin: pattern[i], i: i + 1 })}`)
        ids.push(id)
        labels.push(label)
        const tasks = visibleState(await t.call({ action: 'list' }))
        assert.deepEqual(tasks.map((task) => task.id), ids, 'root ids/order must not be rewritten')
        assert.deepEqual(tasks.map((task) => task.title), labels)
        for (let j = 0; j < tasks.length; j += 1) {
          assert.equal(tasks[j].status, j === 0 ? 'in_progress' : 'pending')
          assert.equal(tasks[j].autoDraft, pattern[j] === 'message')
          if (pattern[j] === 'adopt') {
            assert.equal(tasks[j].autoDraft, false)
            assert.equal(tasks[j].triageOutcome, 'created')
            assert.equal(tasks[j].requestMessageId, `${t.sid}-adopt-${j + 1}`)
            assert.match(tasks[j].requestText, new RegExp(`^adopted request ${j + 1}$`))
          }
        }
        const disk = t.onDisk().tasks.filter((task) => task.sessionId === t.sid)
        assert.deepEqual(disk.map((task) => task.id), ids, 'disk order must match UI order')
      }
      await finishInVisibleOrder(t, ids, labels)
      return `${ids.length} tasks, ${t.sid}`
    })
  }
}

// ── 2. Replays, duplicate titles, repeated message delivery, gaps, before/after
await probe('idempotent replays and identical titles do not merge/disturb draft', async () => {
  const t = await fresh('replay')
  t.userMessage('待分类消息', `${t.sid}-m1`)
  const draft = visibleState(await t.call({ action: 'list' }))[0]
  const r1 = (await t.http({ sessionId: t.sid, action: 'create', requestId: 'same-ui-key', title: '同名任务' })).body
  const r2 = (await t.http({ sessionId: t.sid, action: 'create', requestId: 'same-ui-key', title: '同名任务' })).body
  const r3 = (await t.http({ sessionId: t.sid, action: 'create', requestId: 'other-ui-key', title: '同名任务' })).body
  visibleState(r1); visibleState(r2); visibleState(r3)
  const first = r1
  const second = r2
  assert.equal(second.createdTaskId, first.createdTaskId)
  assert.equal(r2.tasks.length, 2)
  const third = r3
  assert.notEqual(third.createdTaskId, first.createdTaskId)
  assert.equal(r3.tasks.length, 3)
  const unchanged = r3.tasks.find((task) => task.id === draft.id)
  assert.equal(unchanged.autoDraft, true)
  assert.equal(unchanged.requestText, '待分类消息')
  t.userMessage('待分类消息', `${t.sid}-m1`)
  assert.equal(visibleState(await t.call({ action: 'list' })).length, 3, 'same message id replay is idempotent')
  const conflict = await t.http({ sessionId: t.sid, action: 'create', requestId: 'same-ui-key', title: '不同内容' })
  assert.equal(conflict.body.ok, false)
  assert.equal(visibleState(await t.call({ action: 'list' })).length, 3)
})

await probe('long gap and before/after insertion keep list order and single holder', async () => {
  const t = await fresh('gap')
  const q = (await t.http({ sessionId: t.sid, action: 'create', requestId: 'q-later', title: '先完成的后任务', subtasks: [{ title: '活', doneWhen: '可验收' }] })).body
  visibleState(q)
  await sleep(45)
  const p = (await t.http({ sessionId: t.sid, action: 'create', requestId: 'p-before', title: '前插任务', subtasks: [{ title: '活', doneWhen: '可验收' }], beforeTaskId: q.createdTaskId })).body
  visibleState(p)
  await sleep(45)
  const r = await t.call({ action: 'create', requestId: 'r-after', title: '后插任务', subtasks: [{ title: '活', doneWhen: '可验收' }], afterTaskId: q.createdTaskId })
  visibleState(r)
  assert.deepEqual(r.tasks.map((task) => [task.title, task.status]), [
    ['前插任务', 'pending'], ['先完成的后任务', 'in_progress'], ['后插任务', 'pending'],
  ])
  const pTask = r.tasks.find((task) => task.id === p.createdTaskId)
  const qTask = r.tasks.find((task) => task.id === q.createdTaskId)
  const rTask = r.tasks.find((task) => task.id === r.createdTaskId)
  assert.ok(pTask.createdAt > qTask.createdAt, 'front-insert has newer timestamp')
  let s = visibleState(await t.call({ action: 'check', taskId: q.createdTaskId, subtaskId: qTask.subtasks[0].id, status: 'completed', evidence: 'done' }))
  assert.deepEqual(s.map((task) => [task.title, task.status]), [
    ['前插任务', 'in_progress'], ['先完成的后任务', 'completed'], ['后插任务', 'pending'],
  ])
  s = visibleState(await t.call({ action: 'check', taskId: p.createdTaskId, subtaskId: pTask.subtasks[0].id, status: 'completed', evidence: 'done' }))
  assert.deepEqual(s.map((task) => [task.title, task.status]), [
    ['前插任务', 'completed'], ['先完成的后任务', 'completed'], ['后插任务', 'in_progress'],
  ])
  // A task with pending subtasks completes through check, not set_status.
  s = visibleState(await t.call({ action: 'check', taskId: r.createdTaskId, subtaskId: rTask.subtasks[0].id, status: 'completed', evidence: 'done' }))
  assert.deepEqual(s.map((task) => [task.title, task.status]), [
    ['前插任务', 'completed'], ['先完成的后任务', 'completed'], ['后插任务', 'completed'],
  ])
})

// ── 3. Deletion matrix
async function addTask(t, origin, label, withSubtasks = true) {
  const sub = withSubtasks ? [{ title: `工作-${label}`, doneWhen: '完成并验证' }] : undefined
  if (origin === 'ui') {
    const reply = await t.http({ sessionId: t.sid, action: 'create', requestId: `ui-${label}`, title: label, ...(sub ? { subtasks: sub } : {}) })
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body.createdTaskId
  }
  if (origin === 'tool') {
    const result = await t.call({ action: 'create', requestId: `tool-${label}`, title: label, ...(sub ? { subtasks: sub } : {}) })
    visibleState(result)
    return result.createdTaskId
  }
  if (origin === 'adopted') {
    t.userMessage(`原始消息${label}`, `${t.sid}-msg-${label}`)
    const draft = visibleState(await t.call({ action: 'list' })).find((task) => task.requestMessageId === `${t.sid}-msg-${label}`)
    const result = await t.call({ action: 'create', taskId: draft.id, requestId: `adopt-${label}`, title: label, ...(sub ? { subtasks: sub } : {}) })
    visibleState(result)
    return result.createdTaskId
  }
  t.userMessage(label, `${t.sid}-msg-${label}`)
  return visibleState(await t.call({ action: 'list' })).find((task) => task.requestMessageId === `${t.sid}-msg-${label}`).id
}

async function prepareDeletion(kind, position, otherState, actor) {
  const t = await fresh('del')
  const specs = []
  for (let i = 0; i < 3; i += 1) specs.push({ origin: 'tool', label: `T${i + 1}`, withSubtasks: true })
  specs[position].origin = kind === 'message-answered' ? 'message' : kind
  if (kind === 'ui-planless') specs[position].withSubtasks = false
  if (kind === 'tool-planless') specs[position].withSubtasks = false
  // Create all real/planless tasks first. Message drafts are added at their slot.
  for (const spec of specs) {
    if (spec.origin === 'message') spec.id = await addTask(t, 'message', spec.label)
    else {
      if (spec.origin === 'ui') {
        const reply = await t.http({ sessionId: t.sid, action: 'create', requestId: `ui-${spec.label}`, title: spec.label, ...(spec.withSubtasks ? { subtasks: [{ title: `work-${spec.label}`, doneWhen: 'done' }] } : {}) })
        assert.equal(reply.status, 200, JSON.stringify(reply.body))
        spec.id = reply.body.createdTaskId
      } else if (spec.origin === 'tool') {
        const result = await t.call({ action: 'create', requestId: `tool-${spec.label}`, title: spec.label, ...(spec.withSubtasks ? { subtasks: [{ title: `work-${spec.label}`, doneWhen: 'done' }] } : {}) })
        visibleState(result)
        spec.id = result.createdTaskId
      } else if (spec.origin === 'adopted') {
        t.userMessage(`request-${spec.label}`, `${t.sid}-msg-${spec.label}`)
        const draft = visibleState(await t.call({ action: 'list' })).find((task) => task.requestMessageId === `${t.sid}-msg-${spec.label}`)
        const result = await t.call({ action: 'create', taskId: draft.id, requestId: `adopt-${spec.label}`, title: spec.label, subtasks: [{ title: `work-${spec.label}`, doneWhen: 'done' }] })
        visibleState(result)
        spec.id = result.createdTaskId
      }
    }
  }
  let state = visibleState(await t.call({ action: 'list' }))
  const target = specs[position]
  assert.equal(state.find((task) => task.id === target.id).status, 'in_progress', 'target must be holder before deletion')
  // Advance tasks before target to completed; target must then be promoted to holder.
  for (let i = 0; i < position; i += 1) {
    const before = state.find((task) => task.id === specs[i].id)
    if (before.subtasks.length === 0) {
      state = visibleState(await t.call({ action: 'set_status', taskId: before.id, status: 'completed' }))
    } else if (before.autoDraft === true) {
      state = visibleState(await t.call({ action: 'triage_draft', taskId: before.id, outcome: 'answered', note: 'answered' }))
      t.deliverAnswer('done')
      state = visibleState(await t.call({ action: 'list' }))
    } else {
      const sub = before.subtasks.find((item) => item.status === 'in_progress') || before.subtasks[0]
      state = visibleState(await t.call({ action: 'check', taskId: before.id, subtaskId: sub.id, status: 'completed', evidence: 'done' }))
    }
  }
  assert.equal(state.find((task) => task.id === target.id).status, 'in_progress', 'target promoted')
  // Apply the chosen state to remaining non-target rows after target.
  for (let i = position + 1; i < specs.length; i += 1) {
    const other = state.find((task) => task.id === specs[i].id)
    if (other.autoDraft === true && other.triageOutcome !== 'answered') {
      // For now drafts behind the holder remain unclassified unless requested queued-reply.
      if (otherState === 'queued-reply') {
        const response = await t.call({ action: 'triage_draft', taskId: other.id, outcome: 'answered', note: 'quick answer, wait' })
        assert.equal(response.ok, true, response.message)
        assert.equal(response.tasks.find((task) => task.id === other.id).replyQueued, true)
      }
    } else if (otherState === 'parked') {
      const response = await t.call({ action: 'set_status', taskId: other.id, status: 'pending' })
      assert.equal(response.ok, true, response.message)
    } else if (otherState === 'cancelled') {
      const response = await t.call({ action: 'set_status', taskId: other.id, status: 'cancelled' })
      assert.equal(response.ok, true, response.message)
    } else if (otherState === 'needs_review') {
      const response = await t.call({ action: 'set_status', taskId: other.id, status: 'needs_review' })
      assert.equal(response.ok, true, response.message)
    }
  }
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((task) => task.id === target.id).status, 'in_progress')
  if (kind === 'message-answered') {
    const triaged = visibleState(await t.call({ action: 'triage_draft', taskId: target.id, outcome: 'answered', note: 'simple answer' }))
    const tt = triaged.find((task) => task.id === target.id)
    assert.equal(tt.replyPending, true)
    assert.equal(tt.replyDeliveryArmed, true)
    assert.equal(tt.status, 'in_progress')
  }
  return { t, specs, targetId: target.id }
}

const KINDS = ['tool', 'ui', 'ui-planless', 'tool-planless', 'adopted', 'message-answered', 'message-draft']
const ACTORS = ['ui', 'tool']
const OTHER_STATES = ['pending', 'queued-reply', 'needs_review', 'parked', 'cancelled', 'mixed']

async function runDeleteCase(kind, position, otherState, actor) {
  const t = await fresh('delcase')
  const specs = [0, 1, 2].map((i) => ({ origin: 'tool', label: `T${i + 1}`, withSubtasks: true }))
  // Create in list order. Put the target's requested origin where applicable.
  for (let i = 0; i < 3; i += 1) {
    const s = specs[i]
    const isTarget = i === position
    if (isTarget) {
      if (kind === 'tool') s.origin = 'tool'
      else if (kind === 'ui') s.origin = 'ui'
      else if (kind === 'ui-planless' || kind === 'tool-planless') s.origin = kind === 'ui-planless' ? 'ui' : 'tool'
      else if (kind === 'adopted' || kind === 'message-answered' || kind === 'message-draft') s.origin = kind === 'adopted' ? 'adopted' : 'message'
      if (kind === 'ui-planless' || kind === 'tool-planless') s.withSubtasks = false
    }
  }
  for (const s of specs) s.id = await addTask(t, s.origin, s.label, s.withSubtasks)
  let state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.length, 3)
  // Finish (or otherwise move aside) rows before target so target becomes holder.
  for (let i = 0; i < position; i += 1) {
    const row = state.find((x) => x.id === specs[i].id)
    const sub = row.subtasks.find((x) => x.status === 'in_progress') || row.subtasks.find((x) => x.status === 'pending')
    state = visibleState(await t.call({ action: 'check', taskId: row.id, subtaskId: sub.id, status: 'completed', evidence: 'done' }))
  }
  assert.equal(state.find((x) => x.id === specs[position].id).status, 'in_progress')
  // Apply other state to remaining rows after target BEFORE turning the target
  // into an armed pending reply: that reply intentionally locks further tool
  // writes until its visible answer is delivered.
  for (let i = position + 1; i < specs.length; i += 1) {
    const row = state.find((x) => x.id === specs[i].id)
    const chosen = otherState === 'mixed' ? (i === position + 1 ? 'parked' : 'queued-reply') : otherState
    if (chosen === 'parked') {
      state = visibleState(await t.call({ action: 'set_status', taskId: row.id, status: 'pending' }))
    } else if (chosen === 'cancelled') {
      state = visibleState(await t.call({ action: 'set_status', taskId: row.id, status: 'cancelled' }))
    } else if (chosen === 'needs_review') {
      state = visibleState(await t.call({ action: 'set_status', taskId: row.id, status: 'needs_review' }))
    } else if (chosen === 'queued-reply') {
      // Convert this real pending task into a queued reply if still a message draft; otherwise skip.
      // To cover a queued reply after holder, this function is supplemented below by dedicated cases.
    }
  }
  // Triage a message target into a pending direct reply only after arranging the
  // rest of the queue.
  if (kind === 'message-answered') {
    state = visibleState(await t.call({ action: 'triage_draft', taskId: specs[position].id, outcome: 'answered', note: 'simple' }))
    assert.equal(state.find((x) => x.id === specs[position].id).replyPending, true)
  }
  // Delete target as requested actor.
  let deletion
  if (actor === 'ui') {
    const reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: specs[position].id })
    deletion = { status: reply.status, body: reply.body }
  } else {
    deletion = await t.call({ action: 'delete', taskId: specs[position].id })
  }
  return { t, specs, position, otherState, actor, deletion }
}

// For each combination, delete the actual holder and report the resulting queue/holder/hand-off.
for (const kind of KINDS) for (let position = 0; position < 3; position += 1) for (const otherState of ['pending', 'needs_review', 'parked', 'cancelled']) {
  for (const actor of ACTORS) {
    if ((kind === 'message-answered' || kind === 'ui-planless' || kind === 'tool-planless') && actor === 'tool' && false) continue
    await probe(`delete ${kind} pos=${position} other=${otherState} by=${actor}`, async () => {
      const { t, specs, deletion } = await runDeleteCase(kind, position, otherState, actor)
      const result = actor === 'ui' ? deletion.body : deletion
      if (actor === 'tool' && (kind === 'message-answered' || kind === 'message-draft')) {
        assert.equal(result.ok, false, 'tool deletion of protected draft must be blocked')
        assert.match(result.message, kind === 'message-answered' ? /pending delivery/ : /cannot be deleted with the task tool/)
        const unchanged = visibleState(await t.call({ action: 'list' }))
        assert.ok(unchanged.some((x) => x.id === specs[position].id), 'blocked delete must preserve target')
        return 'blocked as expected; target retained'
      }
      assert.equal(result.ok, true, result.message || JSON.stringify(result))
      const state = visibleState(await t.call({ action: 'list' }))
      assert.equal(state.some((x) => x.id === specs[position].id), false, 'deleted target gone')
      const remaining = state.map((x) => x.label)
      const after = specs.slice(position + 1).filter((s) => otherState !== 'cancelled')
      const holders = state.filter((x) => x.status === 'in_progress')
      let expectedHolder = after[0]?.id
      if (otherState === 'parked') expectedHolder = undefined
      if (otherState === 'needs_review') expectedHolder = after[0]?.id
      if (after.length === 0) expectedHolder = undefined
      const messages = []
      messages.push(`holder=${holders.map((x) => x.title).join(',') || 'none'} expected=${expectedHolder ? specs.find((s) => s.id === expectedHolder)?.label : 'none'}`)
      assert.ok(holders.length <= 1, 'never more than one holder')
      if (expectedHolder) {
        assert.equal(holders.length, 1, `expected next eligible task ${expectedHolder} to become holder; got ${holders.map((x) => x.title)}`)
        assert.equal(holders[0].id, expectedHolder)
      } else {
        assert.equal(holders.length, 0, `no holder expected after deleting with remaining ${JSON.stringify(after)}`)
      }
      // Read-only disk verification.
      const disk = t.onDisk().tasks.filter((x) => x.sessionId === t.sid)
      assert.equal(disk.some((x) => x.id === specs[position].id), false, 'deleted target must be gone from disk')
      assert.deepEqual(disk.map((x) => x.id).filter((id) => state.some((s) => s.id === id)), state.map((x) => x.id))
      return messages.join('; ')
    })
  }
}

// ── 4. needs_review is review debt, not a pause: completing a holder must hand
// the step to an earlier needs_review task before any later pending row.
for (const resumeFrom of ['check-completion']) {
  await probe(`needs_review successor resumes on ${resumeFrom}`, async () => {
    const t = await fresh('review-next')
    const aId = await addTask(t, 'tool', 'A', true)
    const bId = await addTask(t, 'tool', 'B', true)
    const cId = await addTask(t, 'tool', 'C', true)
    let state = visibleState(await t.call({ action: 'set_status', taskId: bId, status: 'needs_review' }))
    assert.equal(state.find((x) => x.id === aId).status, 'in_progress')
    assert.equal(state.find((x) => x.id === bId).status, 'needs_review')
    const a = state.find((x) => x.id === aId)
    state = visibleState(await t.call({ action: 'check', taskId: aId, subtaskId: a.subtasks[0].id, status: 'completed', evidence: 'done' }))
    const b = state.find((x) => x.id === bId)
    assert.equal(b.status, 'in_progress', 'earlier needs_review row must resume before a later pending row')
    assert.equal(b.subtasks.filter((x) => x.status === 'in_progress').length, 1)
    assert.equal(state.find((x) => x.id === cId).status, 'pending')
    state = visibleState(await t.call({ action: 'check', taskId: bId, subtaskId: b.subtasks[0].id, status: 'completed', evidence: 'done' }))
    assert.equal(state.find((x) => x.id === cId).status, 'in_progress')
    assert.equal(state.filter((x) => x.status === 'in_progress').length, 1)
    return 'A -> B(needs_review) -> C'
  })
}

// Scheduled occurrences keep their own lifecycle: a finished needs_review run is
// not re-armed simply because a session read happens.
await probe('scheduled needs_review is not auto-promoted', async () => {
  const t = await fresh('sched-review')
  t.fire({
    type: 'user/message',
    data: {
      source: { kind: 'schedule' },
      message: {
        id: `${t.sid}-scheduled-1`,
        source: { kind: 'schedule' },
        content: [{ type: 'text', text: '[SCHEDULE REMINDER]\nreminder_prompt_json: "检查项目"\nschedule_id_json: "sched-probe-1"\noccurrence_at: "2026-12-31T02:00:00.000Z"' }],
      },
    },
  })
  let state = visibleState(await t.call({ action: 'list' }))
  const scheduled = state.find((x) => x.kind === 'scheduled')
  assert.ok(scheduled, 'scheduled fixture created')
  state = visibleState(await t.call({ action: 'set_status', taskId: scheduled.id, status: 'needs_review' }))
  assert.equal(state.find((x) => x.id === scheduled.id).status, 'needs_review')
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === scheduled.id).status, 'needs_review')
  assert.equal(state.filter((x) => x.status === 'in_progress').length, 0)
  return 'scheduled run left in needs_review for its next occurrence'
})

// ── 5. States on rows BEFORE and AFTER the deleted holder. (Earlier rows can
// be parked/cancelled/review-only; the holder is the middle row.)
const BEFORE_STATES = ['parked', 'needs_review', 'cancelled']
const AFTER_STATES = ['pending', 'needs_review', 'parked', 'cancelled']
for (const kind of KINDS) for (const beforeState of BEFORE_STATES) for (const afterState of AFTER_STATES) for (const actor of ACTORS) {
  await probe(`delete-around ${kind} before=${beforeState} after=${afterState} by=${actor}`, async () => {
    const t = await fresh('around')
    const aId = await addTask(t, 'tool', 'A-before', true)
    const withSubtasks = kind !== 'ui-planless' && kind !== 'tool-planless'
    const target = kind === 'tool-planless' ? 'tool' : kind === 'ui-planless' ? 'ui' : kind === 'adopted' ? 'adopted' : kind === 'message-answered' || kind === 'message-draft' ? 'message' : kind
    const targetId = await addTask(t, target, 'T-middle', withSubtasks)
    const cId = await addTask(t, 'tool', 'C-after', true)
    let state = visibleState(await t.call({ action: 'set_status', taskId: aId, status: 'pending' }))
    if (beforeState === 'needs_review') state = visibleState(await t.call({ action: 'set_status', taskId: aId, status: 'needs_review' }))
    if (beforeState === 'cancelled') state = visibleState(await t.call({ action: 'set_status', taskId: aId, status: 'cancelled' }))
    assert.equal(state.find((x) => x.id === targetId).status, 'in_progress', 'middle target becomes holder')
    if (afterState === 'parked') state = visibleState(await t.call({ action: 'set_status', taskId: cId, status: 'pending' }))
    if (afterState === 'needs_review') state = visibleState(await t.call({ action: 'set_status', taskId: cId, status: 'needs_review' }))
    if (afterState === 'cancelled') state = visibleState(await t.call({ action: 'set_status', taskId: cId, status: 'cancelled' }))
    assert.equal(state.find((x) => x.id === targetId).status, 'in_progress')
    if (kind === 'message-answered') {
      state = visibleState(await t.call({ action: 'triage_draft', taskId: targetId, outcome: 'answered', note: 'simple' }))
      const answeredTarget = state.find((x) => x.id === targetId)
      if (beforeState === 'needs_review') {
        // The earlier manual task still owes work, so this later answer must be
        // queued instead of receiving the pending-reply slot right now.
        assert.equal(answeredTarget.replyQueued, true)
        assert.equal(answeredTarget.replyPending, false)
        assert.equal(answeredTarget.status, 'pending')
      } else {
        assert.equal(answeredTarget.replyPending, true)
        assert.equal(answeredTarget.replyQueued, false)
      }
    }
    const protectedDraft = kind === 'message-answered' || kind === 'message-draft'
    let deletion
    if (actor === 'ui') {
      const reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: targetId })
      assert.equal(reply.status, 200)
      deletion = reply.body
    } else deletion = await t.call({ action: 'delete', taskId: targetId })
    if (actor === 'tool' && protectedDraft) {
      assert.equal(deletion.ok, false)
      state = visibleState(await t.call({ action: 'list' }))
      const retained = state.find((x) => x.id === targetId)
      if (kind === 'message-answered' && beforeState === 'needs_review') {
        assert.equal(retained.replyQueued, true)
        assert.equal(retained.status, 'pending')
      } else {
        assert.equal(retained.status, 'in_progress')
      }
      return 'protected draft retained'
    }
    assert.equal(deletion.ok, true, deletion.message)
    state = visibleState(await t.call({ action: 'list' }))
    assert.equal(state.some((x) => x.id === targetId), false)
    const nextEligible = beforeState === 'needs_review' ? aId : ['pending', 'needs_review'].includes(afterState) ? cId : undefined
    const holders = state.filter((x) => x.status === 'in_progress')
    assert.equal(holders.length, nextEligible ? 1 : 0, JSON.stringify(state.map((x) => [x.title, x.status, x.parked])))
    if (nextEligible) {
      assert.equal(holders[0].id, nextEligible, `first eligible by list order: ${JSON.stringify(state.map((x) => [x.title, x.status, x.parked]))}`)
      if (holders[0].subtasks.length > 0) assert.equal(holders[0].subtasks.filter((x) => x.status === 'in_progress').length, 1)
    }
    return `next=${nextEligible === aId ? 'A-before' : nextEligible === cId ? 'C-after' : 'none'}`
  })
}

// ── 6. Queued direct answers around deletion/completion. They remain pending
// behind earlier work and are activated only at the dedicated turn-stopping hand-off.
await probe('delete holder with later manual task queued before direct answer', async () => {
  const t = await fresh('queued-after-b')
  const aId = await addTask(t, 'tool', 'A', true)
  const bId = await addTask(t, 'tool', 'B', true)
  t.userMessage('后来的一问', `${t.sid}-q`)
  let state = visibleState(await t.call({ action: 'list' }))
  const q = state.find((x) => x.requestMessageId === `${t.sid}-q`)
  state = visibleState(await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: 'quick' }))
  const queued = state.find((x) => x.id === q.id)
  assert.equal(queued.status, 'pending')
  assert.equal(queued.replyQueued, true)
  let reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: aId })
  assert.equal(reply.body.ok, true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === bId).status, 'in_progress')
  assert.equal(state.find((x) => x.id === q.id).replyQueued, true)
  const b = state.find((x) => x.id === bId)
  state = visibleState(await t.call({ action: 'check', taskId: bId, subtaskId: b.subtasks[0].id, status: 'completed', evidence: 'done' }))
  assert.equal(state.filter((x) => x.status === 'in_progress').length, 0)
  assert.equal(state.find((x) => x.id === q.id).replyQueued, true)
  assert.equal(t.turnStopping(), true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).replyPending, true)
  assert.equal(state.find((x) => x.id === q.id).status, 'in_progress')
  t.deliverAnswer('quick answer')
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).status, 'completed')
  assert.equal(state.find((x) => x.id === q.id).archived, false)
  return 'B finished before later reply; reply got the turn-stopping hand-off'
})

await probe('delete holder when direct answer precedes a later manual task', async () => {
  const t = await fresh('queued-before-b')
  const aId = await addTask(t, 'tool', 'A', true)
  t.userMessage('排在后面的任务之前的一问', `${t.sid}-q`)
  let state = visibleState(await t.call({ action: 'list' }))
  const q = state.find((x) => x.requestMessageId === `${t.sid}-q`)
  state = visibleState(await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: 'quick' }))
  const bId = await addTask(t, 'tool', 'B-created-after-answer', true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).status, 'pending')
  assert.equal(state.find((x) => x.id === bId).status, 'pending')
  let reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: aId })
  assert.equal(reply.body.ok, true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.filter((x) => x.status === 'in_progress').length, 0)
  assert.equal(state.find((x) => x.id === q.id).replyQueued, true)
  assert.equal(t.turnStopping(), true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).status, 'in_progress')
  assert.equal(state.find((x) => x.id === bId).status, 'pending')
  t.deliverAnswer('quick first')
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).status, 'completed')
  assert.equal(state.find((x) => x.id === bId).status, 'in_progress')
  return 'queued earlier reply ran before later task B'
})

await probe('queued reply followed by needs_review row keeps list order', async () => {
  const t = await fresh('queued-then-review')
  const aId = await addTask(t, 'tool', 'A', true)
  t.userMessage('先于审阅任务的一问', `${t.sid}-q`)
  let state = visibleState(await t.call({ action: 'list' }))
  const q = state.find((x) => x.requestMessageId === `${t.sid}-q`)
  state = visibleState(await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: 'quick' }))
  const bId = await addTask(t, 'tool', 'B-review', true)
  state = visibleState(await t.call({ action: 'set_status', taskId: bId, status: 'needs_review' }))
  let reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: aId })
  assert.equal(reply.body.ok, true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.filter((x) => x.status === 'in_progress').length, 0, 'queued reply waits for hand-off and blocks later work')
  assert.equal(t.turnStopping(), true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.find((x) => x.id === q.id).status, 'in_progress')
  t.deliverAnswer('reply first')
  state = visibleState(await t.call({ action: 'list' }))
  const b = state.find((x) => x.id === bId)
  assert.equal(b.status, 'in_progress')
  assert.equal(b.subtasks.filter((x) => x.status === 'in_progress').length, 1)
  return 'reply -> needs_review row B'
})

await probe('UI deletion of queued reply while holder runs leaves holder untouched', async () => {
  const t = await fresh('queued-delete-ui')
  const aId = await addTask(t, 'tool', 'A', true)
  t.userMessage('排队问题', `${t.sid}-q`)
  let state = visibleState(await t.call({ action: 'list' }))
  const q = state.find((x) => x.requestMessageId === `${t.sid}-q`)
  state = visibleState(await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: 'quick' }))
  assert.equal(state.find((x) => x.id === q.id).replyQueued, true)
  const reply = await t.http({ sessionId: t.sid, action: 'delete', taskId: q.id })
  assert.equal(reply.body.ok, true)
  state = visibleState(await t.call({ action: 'list' }))
  assert.deepEqual(state.map((x) => x.id), [aId])
  assert.equal(state[0].status, 'in_progress')
  // The live holder A still owes its own closing work, so turn-stopping may
  // steer A; it must never resurrect the deleted queued reply.
  const steered = t.turnStopping()
  assert.equal(t.steered.length, steered ? 1 : 0)
  state = visibleState(await t.call({ action: 'list' }))
  assert.deepEqual(state.map((x) => x.id), [aId])
  assert.equal(state[0].replyPending, false)
  return 'queued reply removed; A still sole holder'
})

await probe('tool deletion of queued reply is blocked', async () => {
  const t = await fresh('queued-delete-tool')
  const aId = await addTask(t, 'tool', 'A', true)
  t.userMessage('排队问题', `${t.sid}-q`)
  let state = visibleState(await t.call({ action: 'list' }))
  const q = state.find((x) => x.requestMessageId === `${t.sid}-q`)
  state = visibleState(await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: 'quick' }))
  const blocked = await t.call({ action: 'delete', taskId: q.id })
  assert.equal(blocked.ok, false)
  state = visibleState(await t.call({ action: 'list' }))
  assert.equal(state.some((x) => x.id === q.id), true)
  assert.equal(state.find((x) => x.id === aId).status, 'in_progress')
  return blocked.message
})

const attempted = results.length + failures.length
if (attempted !== EXPECTED_SCENARIOS) {
  failures.push({ label: 'matrix cardinality', error: `expected ${EXPECTED_SCENARIOS} scenarios, observed ${attempted}` })
}
const labels = [...results, ...failures].map((row) => row.label)
if (new Set(labels).size !== labels.length) {
  failures.push({ label: 'matrix uniqueness', error: 'scenario labels must be unique' })
}
fs.rmSync(root, { recursive: true, force: true })
console.log(`MATRIX scenarios=${attempted} passed=${results.length} failed=${failures.length}`)
for (const f of failures) {
  console.log(`FAIL ${f.label}`)
  console.log(String(f.error).split('\n').slice(0, 5).join('\n'))
}
if (failures.length === 0) console.log(`PASS state-machine matrix: ${EXPECTED_SCENARIOS} scenarios`)
process.exitCode = failures.length ? 1 : 0

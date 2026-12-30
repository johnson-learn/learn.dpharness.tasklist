// v0.5 single-session-table contract: one manual task table per session,
// in-place follow-up phases, provisional-row claiming, continuation without
// parking, and migration of legacy multi-root state.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-single-table-'));
const home = path.join(root, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
process.env.HOME = home;
delete process.env.DSH_HOME;
delete process.env.DSH_PROFILE_DIR;

let seq = 0;
async function fresh(options = {}) {
  seq += 1;
  const dataDir = path.join(root, 'case-' + seq);
  if (options.seed) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify(options.seed), 'utf8');
  }
  process.env.DSH_TASK_WINDOW_DATA_DIR = dataDir;
  const handlers = new Map();
  let tool;
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
    on(name, handler) { const list = handlers.get(name) || []; list.push(handler); handlers.set(name, list); return () => {}; },
    tools: { register(def) { tool = def; return () => {}; } },
    webServer: { register: () => () => {} },
    systemPrompt: { section: () => () => {} },
    get() { return undefined; },
  };
  const mod = await import(pathToFileURL(PLUGIN).href + '?single-table=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = options.sid || ('session-single-' + seq);
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text, options = {}) => {
    messageSeq += 1;
    fire({
      type: 'user/message',
      data: {
        source: { kind: options.sourceKind || 'user' },
        message: {
          id: options.id || (options.sid ? 'm-ignored-' + messageSeq : 'm' + messageSeq),
          source: { kind: options.sourceKind || 'user' },
          content: [{ type: 'text', text }],
        },
      },
    });
  };
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  return { call, fire, userMessage, turnStopping, steered, textOf, sid, dataDir, onDisk };
}

// 1. A finished phase stays as history inside the same root; a follow-up prompt
// queues one provisional row in place; create claims it without a second root.
{
  const t = await fresh();
  t.userMessage('第一项任务');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  const first = await t.call({
    action: 'create',
    taskId: draft.id,
    title: '第一项任务',
    subtasks: [{ title: '步骤一', doneWhen: '第一项验收' }],
  });
  await t.call({
    action: 'check',
    taskId: draft.id,
    subtaskId: first.tasks[0].subtasks[0].id,
    status: 'completed',
    evidence: '第一项完成证据',
  });
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'completed');

  t.userMessage('第二项任务');
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1, 'new prompt must not open a second root');
  assert.equal(tasks[0].id, draft.id, 'the only table keeps its identity');
  assert.equal(tasks[0].title, '第二项任务');
  assert.equal(tasks[0].status, 'in_progress');
  assert.equal(tasks[0].subtasks.length, 2);
  assert.equal(tasks[0].subtasks[0].status, 'completed', 'completed history stays visible');
  assert.equal(tasks[0].subtasks[1].provisional, true, 'follow-up is represented by one provisional row');
  assert.equal(tasks[0].subtasks[1].status, 'in_progress');

  const follow = await t.call({
    action: 'create',
    taskId: draft.id,
    title: '第二项任务',
    subtasks: [
      { title: '步骤二', doneWhen: '第二项验收' },
      { title: '步骤三', doneWhen: '第三项验收' },
    ],
  });
  assert.equal(follow.createdTaskId, draft.id);
  assert.equal(follow.tasks.length, 1);
  assert.equal(follow.tasks[0].title, '第二项任务');
  assert.deepEqual(follow.tasks[0].subtasks.map((item) => item.title), ['步骤一', '步骤二', '步骤三']);
  assert.deepEqual(follow.tasks[0].subtasks.map((item) => item.status), ['completed', 'in_progress', 'pending']);
  assert.equal(follow.tasks[0].subtasks.some((item) => item.provisional === true), false);
  console.log('PASS | completed phase + follow-up prompt reuse the same table and preserve history');
}

// 2. add_subtask can claim the provisional follow-up row by filtering it out.
{
  const t = await fresh();
  const first = await t.call({
    action: 'create',
    title: '第一阶段',
    subtasks: [{ title: '旧步骤', doneWhen: '完成旧步骤' }],
  });
  await t.call({
    action: 'check',
    taskId: first.createdTaskId,
    subtaskId: first.tasks[0].subtasks[0].id,
    status: 'completed',
    evidence: '旧阶段完成',
  });
  t.userMessage('第二阶段请求');
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].subtasks.some((item) => item.provisional === true), true);
  const added = await t.call({
    action: 'add_subtask',
    taskId: first.createdTaskId,
    title: '真实新步骤',
    doneWhen: '新步骤验收',
  });
  tasks = added.tasks;
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].subtasks.map((item) => item.title), ['旧步骤', '真实新步骤']);
  assert.equal(tasks[0].subtasks[0].status, 'completed');
  assert.equal(tasks[0].subtasks[1].status, 'in_progress');
  assert.equal(tasks[0].subtasks.some((item) => item.provisional === true), false);
  console.log('PASS | add_subtask claims provisional follow-up row without leaving a ghost row');
}

// 3. Repeated create while work is unfinished merges only genuinely new work.
{
  const t = await fresh();
  const first = await t.call({
    action: 'create',
    title: '原计划',
    subtasks: [
      { title: 'A', doneWhen: '完成 A' },
      { title: 'B', doneWhen: '完成 B' },
    ],
  });
  const merged = await t.call({
    action: 'create',
    title: '另一个名字',
    subtasks: [
      { title: 'A', doneWhen: '完成 A' },
      { title: 'C', doneWhen: '完成 C' },
    ],
  });
  assert.equal(merged.createdTaskId, first.createdTaskId);
  assert.equal(merged.tasks.length, 1);
  assert.equal(merged.tasks[0].title, '原计划');
  assert.deepEqual(merged.tasks[0].subtasks.map((item) => item.title), ['A', 'B', 'C']);
  assert.deepEqual(merged.tasks[0].subtasks.map((item) => item.status), ['in_progress', 'pending', 'pending']);
  const duplicate = await t.call({
    action: 'create',
    title: '原计划',
    subtasks: [{ title: 'B', doneWhen: '完成 B' }],
  });
  assert.equal(duplicate.tasks[0].subtasks.length, 3, 'identical rows are never added twice');
  console.log('PASS | repeated create merges novel subtasks and keeps the incomplete plan');
}

// 4. There is no parking escape hatch while the unique table has open work, and
// finishing the active row promotes the next row plus AUTO-CONTINUE steering.
{
  const t = await fresh();
  const created = await t.call({
    action: 'create',
    title: '连续执行',
    subtasks: [
      { title: '第一步', doneWhen: '完成一' },
      { title: '第二步', doneWhen: '完成二' },
    ],
  });
  const task = created.tasks[0];
  const refused = await t.call({ action: 'set_status', taskId: task.id, status: 'pending' });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /ONE task table|unfinished work/u);
  assert.equal(refused.tasks[0].status, 'in_progress');
  assert.equal(refused.tasks[0].parked, false);

  const checked = await t.call({
    action: 'check',
    taskId: task.id,
    subtaskId: task.subtasks[0].id,
    status: 'completed',
    evidence: '第一步完成',
  });
  assert.equal(checked.tasks[0].status, 'in_progress');
  assert.equal(checked.tasks[0].subtasks[1].status, 'in_progress');
  const steered = t.turnStopping();
  assert.equal(steered.length, 1);
  assert.match(t.textOf(steered[0]), /AUTO-CONTINUE/u);
  assert.match(t.textOf(steered[0]), new RegExp(task.id, 'u'));
  console.log('PASS | unfinished table refuses parking and auto-continues to its next row');
}

// 5. Upgrade migration folds legacy competing roots and planless drafts into
// one primary table, keeps scheduled runs independent, and persists the result.
{
  const sid = 'legacy-session';
  const base = { sessionId: sid, kind: 'manual', notes: '', priority: 'medium', requiresConfirmation: false, confirmation: null, parked: false, autoDraft: false, reviewRequired: false, createdAt: 1000, updatedAt: 1000 };
  const seed = {
    version: 6,
    tasks: [
      {
        ...base, id: 'task_old_active', title: '旧任务A：当前执行', status: 'in_progress',
        subtasks: [{ id: 'sub_a1', title: '未完成A', doneWhen: '完成A', status: 'pending', done: false }],
      },
      {
        ...base, id: 'task_old_done', title: '旧任务B：已完成', status: 'completed', updatedAt: 1200,
        subtasks: [{ id: 'sub_b1', title: '已完成B', doneWhen: '完成B', status: 'completed', done: true, evidence: '旧证据' }],
      },
      {
        ...base, id: 'task_old_draft', title: '旧草稿请求', status: 'pending', autoDraft: true, updatedAt: 1300, subtasks: [],
      },
      {
        ...base, id: 'task_sched_1', kind: 'scheduled', scheduleId: 'sched-1', title: '定时任务：独立运行', status: 'completed', updatedAt: 1400,
        subtasks: [{ id: 'sub_s1', title: '定时步骤', doneWhen: '完成', status: 'completed', done: true, evidence: 'ok' }],
      },
    ],
    createKeys: {},
  };
  const t = await fresh({ seed, sid });
  const listed = await t.call({ action: 'list' });
  const manual = listed.tasks.filter((item) => item.kind === 'manual');
  assert.equal(manual.length, 1, 'all legacy manual roots fold into one table');
  assert.equal(manual[0].id, 'task_old_active');
  assert.equal(manual[0].status, 'in_progress');
  assert.equal(manual[0].parked, false);
  assert.deepEqual(
    manual[0].subtasks.map((item) => item.title),
    ['未完成A', '已完成B', '旧草稿请求'],
  );
  assert.equal(manual[0].subtasks.filter((item) => item.status === 'in_progress').length, 1);
  assert.equal(listed.tasks.filter((item) => item.kind === 'scheduled').length, 1, 'scheduled task remains independent');

  await t.call({
    action: 'check',
    taskId: manual[0].id,
    subtaskId: manual[0].subtasks[0].id,
    status: 'completed',
    evidence: '迁移后完成A',
  });
  const persisted = t.onDisk();
  assert.equal(persisted.tasks.filter((item) => item.kind === 'manual').length, 1);
  assert.equal(persisted.tasks.filter((item) => item.kind === 'scheduled').length, 1);
  console.log('PASS | legacy multi-root table migrates into one primary and persists');
}

// 6. A legacy parked table with unfinished work is revived on load; a fresh
// explicit create after a clean completion replaces the old phase in place.
{
  const sid = 'legacy-parked';
  const t = await fresh({
    sid,
    seed: {
      version: 6,
      tasks: [{
        id: 'task_parked', sessionId: sid, kind: 'manual', title: '被搁置的旧任务', notes: '', priority: 'medium',
        status: 'pending', parked: true, requiresConfirmation: false, confirmation: null, reviewRequired: false, autoDraft: false,
        createdAt: 1000, updatedAt: 1000,
        subtasks: [{ id: 'sub_waiting', title: '仍然欠着的工作', doneWhen: '完成', status: 'pending', done: false }],
      }],
      createKeys: {},
    },
  });
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, 'in_progress');
  assert.equal(tasks[0].parked, false);
  assert.equal(tasks[0].subtasks[0].status, 'in_progress');
  assert.equal(t.turnStopping().length, 1, 'restored unfinished work must be continuable');

  await t.call({
    action: 'check',
    taskId: tasks[0].id,
    subtaskId: tasks[0].subtasks[0].id,
    status: 'completed',
    evidence: '完成旧任务',
  });
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks[0].status, 'completed');
  const next = await t.call({
    action: 'create',
    title: '全新的阶段',
    subtasks: [{ title: '新步骤', doneWhen: '验收新步骤' }],
  });
  assert.equal(next.tasks.length, 1);
  assert.equal(next.createdTaskId, 'task_parked', 'same table id is reused for the new phase');
  assert.equal(next.tasks[0].title, '全新的阶段');
  assert.deepEqual(next.tasks[0].subtasks.map((item) => item.title), ['新步骤']);
  assert.equal(next.tasks[0].status, 'in_progress');
  console.log('PASS | parked unfinished legacy work revives and clean phases restart in place');
}

// 7. Retry and duplicate delivery are idempotent: they never add a second
// provisional row, including when the same message is replayed after claim.
{
  const t = await fresh();
  t.userMessage('开始处理', { id: 'msg-real-1' });
  const draft = (await t.call({ action: 'list' })).tasks[0];
  await t.call({
    action: 'create',
    taskId: draft.id,
    title: '开始处理',
    subtasks: [{ title: '第一步', doneWhen: '完成第一步' }],
  });
  // A retry source is a transport retry, not a new human request.
  t.userMessage('开始处理', { id: 'msg-retry-1', sourceKind: 'retry' });
  let table = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(table.subtasks.length, 1);
  assert.equal(table.subtasks.some((item) => item.provisional === true), false);
  // Replaying the already claimed message must also stay idempotent.
  t.userMessage('开始处理', { id: 'msg-real-1' });
  table = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(table.subtasks.length, 1);
  assert.equal(table.subtasks.some((item) => item.provisional === true), false);
  // A genuinely new message still queues its provisional row in the same root.
  t.userMessage('补充一项验收', { id: 'msg-real-2' });
  table = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(table.id, draft.id);
  assert.equal(table.subtasks.length, 2);
  assert.equal(table.subtasks[1].provisional, true);
  assert.equal(table.subtasks[1].status, 'pending');
  assert.equal(table.lastUserMessageId, 'msg-real-2');
  // Deliver msg-real-2 twice: the queued provisional row is not duplicated.
  t.userMessage('补充一项验收', { id: 'msg-real-2' });
  table = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(table.subtasks.length, 2);
  console.log('PASS | retry and duplicate user-message deliveries never duplicate work rows');
}

console.log('SINGLE-SESSION TABLE REGRESSION SUITE PASSED');

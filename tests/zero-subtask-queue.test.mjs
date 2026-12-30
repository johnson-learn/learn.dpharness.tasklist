// Regression probe for the 2026-12-30 report:
// a task created with no subtasks while another task holds the session step is
// queued as `pending`, then stranded after the holder completes because every
// continuation/promotion path required a pending subtask to exist.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-zero-sub-'));
const home = path.join(root, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
process.env.HOME = home;
delete process.env.DSH_HOME;
delete process.env.DSH_PROFILE_DIR;

let seq = 0;
async function fresh() {
  seq += 1;
  process.env.DSH_TASK_WINDOW_DATA_DIR = path.join(root, 'case-' + seq);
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?zero=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-zero-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  const postExecute = async (name = 'read') => {
    let output
    for (const fn of handlers.get('tools/post-execute') || []) {
      output = await fn(
        { agent: { id: sid }, name, parent: undefined },
        {},
        async () => ({ additionalContexts: [] }),
      )
    }
    return (output && Array.isArray(output.additionalContexts) ? output.additionalContexts : []).map(textOf)
  };
  return { call, fire, turnStopping, steered, textOf, handlers, sid, postExecute };
}

const t = await fresh();
const a = await t.call({
  action: 'create',
  title: '任务一：先完成的工作',
  subtasks: [{ title: '唯一子任务', doneWhen: '验收通过' }],
});
const taskA = a.tasks[0];
assert.equal(taskA.status, 'in_progress');

const b = await t.call({ action: 'create', title: '任务二：零子任务排队' });
const taskB = b.tasks.find((task) => task.id === b.createdTaskId);
assert.equal(taskB.subtasks.length, 0);
assert.equal(taskB.status, 'pending', 'precondition: task B is queued behind the holder');
assert.notEqual(taskB.parked, true, 'precondition: task B is queued, not parked by the user');

await t.call({
  action: 'check',
  taskId: taskA.id,
  subtaskId: taskA.subtasks[0].id,
  status: 'completed',
  evidence: '任务一完成',
});
const after = await t.call({ action: 'list' });
assert.equal(after.tasks.find((x) => x.id === taskA.id).status, 'completed');

const steered = t.turnStopping();
const remaining = (await t.call({ action: 'list' })).tasks.find((x) => x.id === taskB.id);
console.log(JSON.stringify({ afterA: after.tasks.map((x) => [x.id, x.status, x.subtasks.length]), taskB: remaining.status, parked: remaining.parked, steered: steered.length }, null, 2));
assert.equal(steered.length, 1, 'BUG REPRODUCED: task B is still pending, but the turn stopped without steering');
const text = t.textOf(steered[0]);
assert.match(text, /AUTO-CONTINUE/u);
assert.match(text, new RegExp(taskB.id, 'u'), 'the continuation must name the stranded zero-subtask task');
assert.match(text, /add_subtask/u, 'the continuation must tell the model to add acceptance-checkable subtasks');
assert.equal(remaining.status, 'in_progress', 'the queued zero-subtask task must become the current task');
console.log('ZERO-SUBTASK QUEUE PROBE PASSED');

// Case 2: with nobody holding the session, a title-only task is immediately the
// current task, gets explicit self-state guidance, and starts its first subtask
// once the model adds the plan.
const t2 = await fresh();
const c = await t2.call({ action: 'create', title: '新任务：零子任务直接开始' });
const taskC = c.tasks.find((task) => task.id === c.createdTaskId);
assert.equal(taskC.status, 'in_progress', 'a lone zero-subtask task must start, not sit pending');
const notices = await t2.postExecute();
assert.equal(notices.length, 1, 'the first non-task tool result should carry the self-state for the planless task');
assert.match(notices[0], /PLAN INCOMPLETE/u);
assert.match(notices[0], new RegExp(taskC.id, 'u'));
assert.match(notices[0], /add_subtask/u);
const steered2 = t2.turnStopping();
assert.equal(steered2.length, 1);
const text2 = t2.textOf(steered2[0]);
assert.match(text2, /AUTO-CONTINUE/u);
assert.match(text2, new RegExp(taskC.id, 'u'));
assert.match(text2, /add_subtask/u);
const added = await t2.call({
  action: 'add_subtask',
  taskId: taskC.id,
  title: '拆分后的第一项',
  doneWhen: '验收条件明确',
});
const taskC2 = added.tasks.find((task) => task.id === taskC.id);
assert.equal(taskC2.status, 'in_progress');
assert.equal(taskC2.subtasks.length, 1);
assert.equal(taskC2.subtasks[0].status, 'in_progress', 'adding the first subtask starts it');
console.log('PLANLESS DIRECT-START + SELF-STATE + ADD_SUBTASK PASSED');

// Case 3: an explicitly parked title-only task must stay parked. The repair
// paths must not mistake parking for an accidental queue stall.
const t3 = await fresh();
const a3 = await t3.call({
  action: 'create',
  title: '任务一：占位',
  subtasks: [{ title: '唯一子任务', doneWhen: '验收通过' }],
});
const taskA3 = a3.tasks[0];
const b3 = await t3.call({ action: 'create', title: '任务二：用户暂停' });
const taskB3 = b3.tasks.find((task) => task.id === b3.createdTaskId);
assert.equal(taskB3.status, 'pending');
const parked = await t3.call({ action: 'set_status', taskId: taskB3.id, status: 'pending' });
assert.equal(parked.tasks.find((task) => task.id === taskB3.id).parked, true);
await t3.call({
  action: 'check',
  taskId: taskA3.id,
  subtaskId: taskA3.subtasks[0].id,
  status: 'completed',
  evidence: '完成',
});
assert.equal(t3.turnStopping().length, 0, 'a parked zero-subtask task must not be auto-resumed');
const after3 = (await t3.call({ action: 'list' })).tasks.find((task) => task.id === taskB3.id);
assert.equal(after3.status, 'pending');
assert.equal(after3.parked, true);
console.log('PARKED PLANLESS TASK STAYS PARKED');

// Case 4: two title-only tasks are waiting behind an earlier task. Promotion
// must follow the user's list order (the earlier task first), not "latest one".
const t4 = await fresh();
const a4 = await t4.call({
  action: 'create',
  title: '任务一：先做',
  subtasks: [{ title: '唯一子任务', doneWhen: '完成' }],
});
const taskA4 = a4.tasks[0];
const b4 = await t4.call({ action: 'create', title: '任务二：先排队' });
const taskB4 = b4.tasks.find((task) => task.id === b4.createdTaskId);
const d4 = await t4.call({ action: 'create', title: '任务四：后排队' });
const taskD4 = d4.tasks.find((task) => task.id === d4.createdTaskId);
await t4.call({
  action: 'check',
  taskId: taskA4.id,
  subtaskId: taskA4.subtasks[0].id,
  status: 'completed',
  evidence: '完成',
});
let list4 = (await t4.call({ action: 'list' })).tasks;
assert.equal(list4.find((task) => task.id === taskB4.id).status, 'in_progress', 'the earlier queued task must go first');
assert.equal(list4.find((task) => task.id === taskD4.id).status, 'pending', 'the later queued task must wait');
const steer4 = t4.turnStopping();
assert.equal(steer4.length, 1);
assert.match(t4.textOf(steer4[0]), new RegExp(taskB4.id, 'u'));
assert.doesNotMatch(t4.textOf(steer4[0]), new RegExp(taskD4.id, 'u'));
await t4.call({ action: 'set_status', taskId: taskB4.id, status: 'completed' });
list4 = (await t4.call({ action: 'list' })).tasks;
assert.equal(list4.find((task) => task.id === taskD4.id).status, 'in_progress', 'after task B is completed the next queued task starts');
console.log('QUEUED PLANLESS TASKS FOLLOW LIST ORDER');


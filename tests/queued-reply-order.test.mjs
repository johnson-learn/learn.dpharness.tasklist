// session-392806c4 incident: while 婺源攻略 held the step and 矿泉水/南昌天气
// were waiting, the later simple question 鼠标的作用 was classified answered.
// A later direct answer must be registered as 排队待答, never delivered or
// completed ahead of older unfinished work; it becomes 待答复 only when every
// earlier manual item has finished.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-queued-reply-order-'));
const home = path.join(root, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
process.env.HOME = home;
delete process.env.DSH_HOME;
delete process.env.DSH_PROFILE_DIR;

let seq = 0;
async function fresh() {
  seq += 1;
  const dataDir = path.join(root, 'case-' + seq);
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?queuedReplyOrder=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-queued-reply-order-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text, id) => {
    messageSeq += 1;
    fire({
      type: 'user/message',
      data: { source: { kind: 'user' }, message: { id: id || 'm' + messageSeq, source: { kind: 'user' }, content: [{ type: 'text', text }] } },
    });
  };
  const deliverAnswer = (text) => fire({
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  });
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  const render = (value) => tool.output.render({}, value)[0].text;
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  return { call, userMessage, deliverAnswer, turnStopping, steered, textOf, onDisk, render };
}

// 1. Exact incident shape: two real tasks ahead, then a later simple Q&A.
{
  const t = await fresh();
  const aCreated = await t.call({
    action: 'create', title: '婺源攻略',
    subtasks: [{ title: '整理两日路线', doneWhen: '给出可执行的婺源两日路线' }],
  });
  assert.equal(aCreated.ok, true);
  const aId = aCreated.createdTaskId;
  const bCreated = await t.call({
    action: 'create', title: '矿泉水天天喝好吗',
    subtasks: [{ title: '核实饮用建议', doneWhen: '给出有依据的适量饮用建议' }],
  });
  assert.equal(bCreated.ok, true);
  const bId = bCreated.createdTaskId;
  const bSubId = bCreated.tasks.find((item) => item.id === bId).subtasks[0].id;
  const initial = await t.call({ action: 'list' });
  assert.deepEqual(initial.tasks.map((item) => [item.title, item.status]), [
    ['婺源攻略', 'in_progress'],
    ['矿泉水天天喝好吗', 'pending'],
  ]);

  t.userMessage('鼠标的作用', 'm-mouse');
  const withDraft = await t.call({ action: 'list' });
  const mouse = withDraft.tasks.find((item) => item.autoDraft === true);
  assert.ok(mouse);
  assert.equal(mouse.status, 'pending');
  assert.equal(mouse.replyPending, false);
  assert.equal(mouse.triageOutcome, '');
  assert.deepEqual(withDraft.tasks.map((item) => item.title), ['婺源攻略', '矿泉水天天喝好吗', '鼠标的作用']);
  assert.match(t.render(withDraft), /\[待整理\].*鼠标的作用/u);

  // The model is allowed to classify the simple question immediately, but it
  // must not be allowed to answer or mutate it ahead of A and B.
  const queued = await t.call({
    action: 'triage_draft', taskId: mouse.id, outcome: 'answered', note: '常见硬件常识，简洁说明鼠标用途即可',
  });
  assert.equal(queued.ok, true);
  assert.equal(queued.triage.pending, true);
  assert.equal(queued.triage.queued, true);
  const queuedMouse = queued.tasks.find((item) => item.id === mouse.id);
  assert.equal(queuedMouse.status, 'pending');
  assert.equal(queuedMouse.replyQueued, true);
  assert.equal(queuedMouse.replyPending, false);
  assert.equal(queuedMouse.triageOutcome, 'answered');
  assert.equal(queuedMouse.archived, false);
  assert.match(t.render(queued), /\[排队待答\].*鼠标的作用/u);
  assert.doesNotMatch(t.render(queued), /\[待答复\].*鼠标的作用/u);
  const queuedOnDisk = t.onDisk().tasks.find((item) => item.id === mouse.id);
  assert.equal(queuedOnDisk.replyQueued, true);
  assert.equal(queuedOnDisk.replyPending, false);

  for (const payload of [
    { action: 'create', taskId: mouse.id, title: '越序认领', subtasks: [] },
    { action: 'triage_draft', taskId: mouse.id, outcome: 'dismissed', note: '越序修改' },
    { action: 'delete', taskId: mouse.id },
  ]) {
    const refused = await t.call(payload);
    assert.equal(refused.ok, false, JSON.stringify(payload));
    assert.match(refused.message, /排队待答/u);
  }
  assert.equal(t.onDisk().tasks.find((item) => item.id === mouse.id).status, 'pending');

  // A visible text emitted while the mouse reply is still queued cannot mark it
  // delivered. It is not 待答复 yet, so finalizeDeliveredReplies must ignore it.
  t.deliverAnswer('鼠标用于移动光标、点击和选择。');
  const afterEarlyText = t.onDisk().tasks.find((item) => item.id === mouse.id);
  assert.equal(afterEarlyText.replyQueued, true);
  assert.equal(afterEarlyText.autoDraft, true);
  assert.equal(afterEarlyText.status, 'pending');

  // A finishes first; B is next in list order, while the later mouse reply stays
  // parked exactly where it is.
  const aSubId = initial.tasks[0].subtasks[0].id;
  const aDone = await t.call({ action: 'check', taskId: aId, subtaskId: aSubId, status: 'completed', evidence: '两日路线和交通住宿已核对' });
  assert.equal(aDone.ok, true);
  assert.deepEqual(aDone.tasks.map((item) => [item.title, item.status, item.replyQueued === true, item.replyPending === true]), [
    ['婺源攻略', 'completed', false, false],
    ['矿泉水天天喝好吗', 'in_progress', false, false],
    ['鼠标的作用', 'pending', true, false],
  ]);

  // Finishing B leaves the mouse reply queued until turn-stopping explicitly
  // hands it over. Only then is it 待答复 and blocks non-list task tools.
  const bDone = await t.call({ action: 'check', taskId: bId, subtaskId: bSubId, status: 'completed', evidence: '已给出适量饮水建议' });
  assert.equal(bDone.ok, true);
  const stillQueuedMouse = bDone.tasks.find((item) => item.id === mouse.id);
  assert.equal(stillQueuedMouse.status, 'pending');
  assert.equal(stillQueuedMouse.replyQueued, true);
  assert.equal(stillQueuedMouse.replyPending, false);
  assert.equal(stillQueuedMouse.replyDeliveryArmed, false);
  assert.match(t.render(bDone), /\[排队待答\].*鼠标的作用/u);
  // B's own closing answer is not the mouse answer.
  t.deliverAnswer('这是矿泉水饮用建议的正式收尾。');
  assert.equal(t.onDisk().tasks.find((item) => item.id === mouse.id).status, 'pending');
  assert.equal(t.onDisk().tasks.find((item) => item.id === mouse.id).replyDeliveredAt, null);
  const handoff = t.turnStopping();
  assert.equal(handoff.length, 1);
  assert.match(t.textOf(handoff[0]), new RegExp(mouse.id, 'u'));
  const activeMouse = t.onDisk().tasks.find((item) => item.id === mouse.id);
  assert.equal(activeMouse.status, 'in_progress');
  assert.equal(activeMouse.replyQueued, false);
  assert.equal(activeMouse.replyPending, true);
  assert.equal(activeMouse.replyDeliveryArmed, true);
  assert.match(t.render(await t.call({ action: 'list' })), /\[待答复\].*鼠标的作用/u);
  const blocked = await t.call({ action: 'update_task', taskId: aId, notes: '现在不能操作' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /still pending delivery/u);

  t.deliverAnswer('鼠标用于移动光标、点击按钮和选择内容。');
  const final = await t.call({ action: 'list' });
  assert.deepEqual(final.tasks.map((item) => [item.id, item.status]), [
    [aId, 'completed'], [bId, 'completed'], [mouse.id, 'completed'],
  ]);
  assert.ok(final.tasks.every((item) => item.archived === false));
  assert.equal(final.tasks[2].autoDraft, false);
  assert.ok(final.tasks[2].replyDeliveredAt > 0);
  console.log('PASS | real incident: later simple Q&A queues as 排队待答, cannot jump A/B, auto-activates only after earlier work');
}

// 2. Multiple queued direct answers are promoted one at a time in list order.
{
  const t = await fresh();
  const made = await t.call({
    action: 'create', title: '先做的正式任务',
    subtasks: [{ title: '完成正式工作', doneWhen: '完成检查' }],
  });
  const taskId = made.createdTaskId;
  const subId = made.tasks[0].subtasks[0].id;
  t.userMessage('第一个简单问题', 'm-q1');
  t.userMessage('第二个简单问题', 'm-q2');
  let listed = await t.call({ action: 'list' });
  const q1 = listed.tasks.find((item) => item.title === '第一个简单问题');
  const q2 = listed.tasks.find((item) => item.title === '第二个简单问题');
  assert.ok(q1 && q2 && q1.id !== q2.id);
  for (const id of [q1.id, q2.id]) {
    const result = await t.call({ action: 'triage_draft', taskId: id, outcome: 'answered', note: '简单常识，直接回答' });
    assert.equal(result.ok, true);
    assert.equal(result.triage.queued, true);
  }
  listed = (await t.call({ action: 'check', taskId, subtaskId: subId, status: 'completed', evidence: '正式任务完成' })).tasks;
  assert.deepEqual(listed.map((item) => [item.title, item.status, item.replyPending === true, item.replyQueued === true]), [
    ['先做的正式任务', 'completed', false, false],
    ['第一个简单问题', 'pending', false, true],
    ['第二个简单问题', 'pending', false, true],
  ]);
  // Closing prose from the formal task cannot consume the first queued reply.
  t.deliverAnswer('这是正式任务的收尾正文，不是任何前置问题的答案。');
  assert.equal(t.onDisk().tasks.find((item) => item.id === q1.id).replyDeliveredAt, null);
  assert.equal(t.onDisk().tasks.find((item) => item.id === q1.id).replyQueued, true);
  let handoff = t.turnStopping();
  assert.equal(handoff.length, 1);
  assert.match(t.textOf(handoff[0]), new RegExp(q1.id, 'u'));
  let disk = t.onDisk().tasks;
  assert.equal(disk.find((item) => item.id === q1.id).status, 'in_progress');
  assert.equal(disk.find((item) => item.id === q1.id).replyPending, true);
  assert.equal(disk.find((item) => item.id === q1.id).replyDeliveryArmed, true);
  assert.equal(disk.find((item) => item.id === q2.id).replyQueued, true);
  t.deliverAnswer('第一题的可见答案');
  disk = t.onDisk().tasks;
  assert.equal(disk.find((item) => item.id === q1.id).status, 'completed');
  assert.equal(disk.find((item) => item.id === q2.id).status, 'pending');
  assert.equal(disk.find((item) => item.id === q2.id).replyPending, false);
  assert.equal(disk.find((item) => item.id === q2.id).replyQueued, true);
  handoff = t.turnStopping();
  assert.equal(handoff.length, 2);
  assert.match(t.textOf(handoff[1]), new RegExp(q2.id, 'u'));
  disk = t.onDisk().tasks;
  assert.equal(disk.find((item) => item.id === q2.id).status, 'in_progress');
  assert.equal(disk.find((item) => item.id === q2.id).replyPending, true);
  assert.equal(disk.find((item) => item.id === q2.id).replyQueued, false);
  assert.equal(disk.find((item) => item.id === q2.id).replyDeliveryArmed, true);
  t.deliverAnswer('第二题的可见答案');
  disk = t.onDisk().tasks;
  assert.ok(disk.every((item) => item.status === 'completed' && item.archived === false));
  console.log('PASS | two direct answers queued behind a holder unlock strictly one at a time in FIFO order');
}

// 3. A later answered draft also cannot skip an earlier *unclassified* draft.
{
  const t = await fresh();
  t.userMessage('最早还未整理的请求', 'm-first-open');
  t.userMessage('稍后的直接问答', 'm-later-answer');
  let listed = (await t.call({ action: 'list' })).tasks;
  assert.deepEqual(listed.map((item) => [item.title, item.status]), [
    ['最早还未整理的请求', 'in_progress'],
    ['稍后的直接问答', 'pending'],
  ]);
  const later = listed[1];
  const queued = await t.call({ action: 'triage_draft', taskId: later.id, outcome: 'answered', note: '简单问答也只排队' });
  assert.equal(queued.ok, true);
  assert.equal(queued.triage.queued, true);
  assert.equal(queued.tasks[1].replyQueued, true);
  assert.equal(queued.tasks[1].replyPending, false);
  // The earlier draft remains untouched and unclassified; only adopting it can
  // move it into real work.
  const adopted = await t.call({
    action: 'create', taskId: listed[0].id, title: '第一件正式任务',
    subtasks: [{ title: '处理第一件', doneWhen: '完成第一件' }],
  });
  assert.equal(adopted.ok, true);
  assert.equal(adopted.tasks[1].replyQueued, true);
  assert.equal(adopted.tasks[1].replyPending, false);
  const done = await t.call({
    action: 'check', taskId: listed[0].id, subtaskId: adopted.tasks[0].subtasks[0].id,
    status: 'completed', evidence: '第一件已经完成',
  });
  assert.equal(done.ok, true);
  assert.equal(done.tasks[1].id, later.id);
  assert.equal(done.tasks[1].status, 'pending');
  assert.equal(done.tasks[1].replyPending, false);
  assert.equal(done.tasks[1].replyQueued, true);
  const unlock = t.turnStopping();
  assert.equal(unlock.length, 1);
  assert.match(t.textOf(unlock[0]), new RegExp(later.id, 'u'));
  assert.equal(t.onDisk().tasks[1].status, 'in_progress');
  assert.equal(t.onDisk().tasks[1].replyPending, true);
  assert.equal(t.onDisk().tasks[1].replyQueued, false);
  assert.equal(t.onDisk().tasks[1].replyDeliveryArmed, true);
  t.deliverAnswer('稍后的直接问答，现在才轮到回答。');
  const final = t.onDisk().tasks;
  assert.deepEqual(final.map((item) => item.status), ['completed', 'completed']);
  console.log('PASS | later answered draft waits behind earlier unclassified intake and unlocks only after its real task completes');
}

console.log('QUEUED REPLY ORDER REGRESSION SUITE PASSED');

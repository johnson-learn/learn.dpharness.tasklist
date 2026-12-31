// session-d62b645a incident: a task finishing its final tool check must not
// immediately turn an older queued Q&A into "待答复". The model still has to
// deliver the task's own closing answer. Only an explicit turn-stopping handoff
// arms a pending reply, and only that armed reply may consume a final message.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-delayed-reply-'));
const home = path.join(root, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
process.env.HOME = home;
delete process.env.DSH_HOME;
delete process.env.DSH_PROFILE_DIR;

let seq = 0;
async function fresh(configureSteer) {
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?delayedReply=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-delayed-reply-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text) => {
    messageSeq += 1;
    fire({
      type: 'user/message',
      data: { source: { kind: 'user' }, message: { id: 'm' + messageSeq, source: { kind: 'user' }, content: [{ type: 'text', text }] } },
    });
  };
  const deliverAnswer = (text) => fire({
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
  });
  const deliverWithTool = (text) => fire({
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text }, { type: 'tool-call', id: 'tc' }] } },
  });
  const steered = [];
  const agent = {
    id: sid,
    steer(message) {
      if (configureSteer) configureSteer(message);
      steered.push(message);
    },
  };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  const task = (id) => t.onDisk().tasks.find((item) => item.id === id);
  const t = {
    call, userMessage, deliverAnswer, deliverWithTool, turnStopping, steered, textOf, onDisk: () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8')),
    render: (value) => tool.output.render({}, value)[0].text, task,
  };
  return t;
}

// 1. Exact incident: formal A is about to finish, Q1 is queued behind it, formal B
// is next in line, and Q2 is also queued. Finishing A and delivering A's closing
// answer must not credit Q1. Each queued answer is handed off by its own
// turn-stopping steer only when every earlier manual item is completed.
{
  const t = await fresh();
  const a = await t.call({
    action: 'create', title: '开发LLM的公司有哪些',
    subtasks: [
      { title: '梳理名单', doneWhen: '名单完成' },
      { title: '各家靠什么赚钱', doneWhen: '业务核心完成' },
    ],
  });
  assert.equal(a.ok, true);
  const aId = a.createdTaskId;
  const a1 = a.tasks.find((x) => x.id === aId).subtasks[0].id;
  const a2 = a.tasks.find((x) => x.id === aId).subtasks[1].id;
  await t.call({ action: 'check', taskId: aId, subtaskId: a1, status: 'completed', evidence: '名单已交付' });

  t.userMessage('钢笔的优势');
  let listed = (await t.call({ action: 'list' })).tasks;
  const pen = listed.find((x) => x.title === '钢笔的优势');
  const penTriage = await t.call({ action: 'triage_draft', taskId: pen.id, outcome: 'answered', note: '常识问答，直接答' });
  assert.equal(penTriage.triage.queued, true);
  assert.notEqual(penTriage.tasks.find((x) => x.id === pen.id).replyDeliveryArmed, true);

  const b = await t.call({
    action: 'create', title: '查询南昌天气',
    subtasks: [{ title: '采集南昌天气', doneWhen: '给出天气与建议' }],
  });
  assert.equal(b.ok, true);
  const bId = b.createdTaskId;
  const bSubId = b.tasks.find((x) => x.id === bId).subtasks[0].id;
  assert.equal(b.tasks.find((x) => x.id === bId).status, 'pending');

  t.userMessage('茶杯的历史');
  listed = (await t.call({ action: 'list' })).tasks;
  const cup = listed.find((x) => x.title === '茶杯的历史');
  const cupTriage = await t.call({ action: 'triage_draft', taskId: cup.id, outcome: 'answered', note: '常识问答，排在南昌后' });
  assert.equal(cupTriage.triage.queued, true);
  assert.deepEqual(cupTriage.tasks.map((x) => [x.id, x.status]), [[aId, 'in_progress'], [pen.id, 'pending'], [bId, 'pending'], [cup.id, 'pending']]);

  // A's final tool check still leaves A's own closing prose to be emitted. The
  // runtime must NOT unqueue 钢笔 at this point.
  const aDone = await t.call({ action: 'check', taskId: aId, subtaskId: a2, status: 'completed', evidence: '各家业务核心完成' });
  assert.equal(aDone.ok, true);
  const penAfterCheck = aDone.tasks.find((x) => x.id === pen.id);
  assert.equal(penAfterCheck.replyQueued, true, 'finishing A must not activate the queued answer');
  assert.equal(penAfterCheck.replyPending, false);
  assert.notEqual(penAfterCheck.replyDeliveryArmed, true);
  assert.equal(aDone.tasks.find((x) => x.id === bId).status, 'pending');
  assert.match(t.render(aDone), /\[排队待答\].*钢笔的优势/u);

  // Progress prose accompanying a tool call is not an answer; and the later
  // standalone closing text belongs to A, not to the queued 钢笔 card.
  t.deliverWithTool('已核实全部名单，下面是各家靠什么赚钱。');
  t.deliverAnswer('各家LLM公司的业务核心：靠什么赚钱……这是一份很长的正式任务收尾报告。');
  assert.equal(t.task(pen.id).replyQueued, true);
  assert.equal(t.task(pen.id).replyPending, false);
  assert.equal(t.task(pen.id).status, 'pending');
  assert.equal(t.task(pen.id).replyDeliveredAt, null);
  assert.equal(t.task(pen.id).autoDraft, true);
  assert.equal(t.task(bId).status, 'pending');
  assert.equal(t.task(cup.id).replyQueued, true);

  // Turn-stopping is the dedicated handoff: one steer for 钢笔, armed now.
  const firstSteer = t.turnStopping();
  assert.equal(firstSteer.length, 1);
  assert.match(t.textOf(firstSteer[0]), new RegExp(pen.id, 'u'));
  const penArmed = t.task(pen.id);
  assert.equal(penArmed.replyQueued, false);
  assert.equal(penArmed.replyPending, true);
  assert.equal(penArmed.replyDeliveryArmed, true);
  assert.equal(penArmed.status, 'in_progress');
  assert.equal(t.task(bId).status, 'pending');
  assert.equal(t.task(cup.id).replyQueued, true);

  // A non-list task tool revokes the pending answer and must also disarm it.
  // (The revoked queue is unrelated here; continue with a clean fresh case.)
  t.deliverAnswer('钢笔出墨稳定、适合长时间书写，这是钢笔的正式答复。');
  assert.equal(t.task(pen.id).status, 'completed');
  assert.equal(t.task(pen.id).replyDeliveredAt > 0, true);
  assert.equal(t.task(pen.id).autoDraft, false);
  assert.equal(t.task(pen.id).replyDeliveryArmed, false);

  // Ending 钢笔 advances only to formal B, never over it to the later 茶杯.
  assert.equal(t.task(bId).status, 'in_progress');
  assert.equal(t.task(cup.id).replyQueued, true);
  assert.equal(t.task(cup.id).replyDeliveryArmed, false);

  // B's closing prose is also not a 茶杯 answer while 茶杯 is only queued.
  await t.call({ action: 'check', taskId: bId, subtaskId: bSubId, status: 'completed', evidence: '南昌天气已核实' });
  assert.equal(t.task(cup.id).replyQueued, true);
  t.deliverAnswer('南昌今天多云，气温偏低，请注意保暖。这是南昌天气的正式答复。');
  assert.equal(t.task(cup.id).replyQueued, true, 'B closing prose must not complete 茶杯的历史');
  assert.equal(t.task(cup.id).status, 'pending');
  assert.equal(t.task(cup.id).replyPending, false);
  assert.equal(t.task(cup.id).replyDeliveryArmed, false);
  assert.equal(t.task(cup.id).replyDeliveredAt, null);
  assert.equal(t.task(cup.id).autoDraft, true);
  assert.equal(t.onDisk().tasks.some((x) => x.title === '茶杯的历史' && x.replyDeliveredAt !== null), false);

  // Only now does turn-stopping hand 茶杯 to the model. Its answer completes it.
  const secondSteer = t.turnStopping();
  assert.equal(secondSteer.length, 2);
  assert.match(t.textOf(secondSteer[1]), new RegExp(cup.id, 'u'));
  assert.equal(t.task(cup.id).replyPending, true);
  assert.equal(t.task(cup.id).replyDeliveryArmed, true);
  t.deliverAnswer('茶杯起源于中国古代，早期用于饮茶，后来逐渐发展为茶文化的重要器具。这是茶杯历史的完整答复。');
  assert.equal(t.task(cup.id).status, 'completed');
  assert.equal(t.task(cup.id).replyDeliveryArmed, false);
  assert.equal(t.task(cup.id).replyDeliveredAt > 0, true);
  assert.equal(t.task(cup.id).autoDraft, false);
  assert.ok(t.onDisk().tasks.every((x) => x.archived === false));
  console.log('PASS | finishing a task cannot steal its closing prose or auto-complete a later queued answer; each reply is armed and delivered in turn');
}

// 2. A single immediate Q&A still uses the fast path: triage answered arms it,
// and a final text message completes it; an accompanying tool call does not.
{
  const t = await fresh();
  t.userMessage('查询南京天气');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  const result = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '单一简单查询' });
  assert.equal(result.triage.queued, false);
  assert.equal(result.tasks[0].replyPending, true);
  assert.equal(result.tasks[0].replyDeliveryArmed, true);
  t.deliverWithTool('正在查询天气');
  assert.equal(t.task(draft.id).replyPending, true);
  t.deliverAnswer('南京今日多云，气温偏低。');
  assert.equal(t.task(draft.id).status, 'completed');
  assert.equal(t.task(draft.id).archived, false);
  console.log('PASS | immediate direct answer is armed by triage and finalized only by a later plain-text answer');
}

// 3. A failed steer rolls back queue activation and arming, leaving no phantom
// pending reply on disk.
{
  const t = await fresh(() => { throw new Error('steer unavailable'); });
  const made = await t.call({ action: 'create', title: '正式任务', subtasks: [{ title: '完成一项', doneWhen: '结束后给出结论' }] });
  const id = made.createdTaskId;
  const sub = made.tasks[0].subtasks[0].id;
  t.userMessage('简单问题');
  const q = (await t.call({ action: 'list' })).tasks.find((x) => x.autoDraft === true);
  await t.call({ action: 'triage_draft', taskId: q.id, outcome: 'answered', note: '直接回答即可' });
  await t.call({ action: 'check', taskId: id, subtaskId: sub, status: 'completed', evidence: '完成一项并将在下一段文本给结论' });
  const beforeSteer = t.task(q.id);
  assert.equal(beforeSteer.replyQueued, true);
  assert.equal(beforeSteer.replyPending, false);
  assert.equal(beforeSteer.replyDeliveryArmed, false);
  assert.equal(t.turnStopping().length, 0);
  const after = t.task(q.id);
  assert.equal(after.status, 'pending');
  assert.equal(after.replyQueued, true);
  assert.equal(after.replyPending, false);
  assert.equal(after.replyDeliveryArmed, false);
  console.log('PASS | failed turn-stopping steer restores queue status and never arms delivery');
}

console.log('DELAYED REPLY DELIVERY REGRESSION SUITE PASSED');

// Regression for the real session-87f54c1c incident: the first and only request
// was a direct weather answer. The model followed the two-phase reply protocol,
// but delivery archived the sole card and left the popup claiming "0 tasks".
// A delivered direct answer must become visible completed history, while an old
// archived draft without delivery proof must stay hidden.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-first-answer-'));
const home = path.join(root, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
process.env.HOME = home;
delete process.env.DSH_HOME;
delete process.env.DSH_PROFILE_DIR;

let seq = 0;
async function fresh(existingDataDir = '', existingSessionId = '') {
  seq += 1;
  const dataDir = existingDataDir || path.join(root, 'case-' + seq);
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?firstAnswer=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = existingSessionId || 'session-first-answer-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text, id) => {
    messageSeq += 1;
    const messageId = id || 'm' + messageSeq;
    fire({
      type: 'user/message',
      data: { source: { kind: 'user' }, message: { id: messageId, source: { kind: 'user' }, content: [{ type: 'text', text }] } },
    });
  };
  const assistant = (content) => fire({ type: 'assistant/message', data: { message: { role: 'assistant', content } } });
  const deliverAnswer = (text) => assistant([{ type: 'text', text }]);
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  const writeDisk = (value) => fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify(value));
  return { sid, dataDir, call, userMessage, assistant, deliverAnswer, onDisk, writeDisk, render: (value) => tool.output.render({}, value)[0].text };
}

// 1. A first/only direct reply stays visible after real delivery. A subsequent
// request still gets its own independent draft and both answered receipts stay.
{
  const t = await fresh();
  t.userMessage('查询南京天气', 'm-only-question');
  const initial = await t.call({ action: 'list' });
  assert.equal(initial.tasks.length, 1);
  const first = initial.tasks[0];
  assert.equal(first.autoDraft, true);
  assert.equal(first.status, 'in_progress');
  assert.equal(first.archived, false);

  const registered = await t.call({
    action: 'triage_draft', taskId: first.id, outcome: 'answered', note: '实时天气，直接检索并回答',
  });
  assert.equal(registered.ok, true);
  assert.equal(registered.tasks.length, 1);
  assert.equal(registered.tasks[0].replyPending, true);
  assert.equal(registered.tasks[0].autoDraft, true);
  assert.equal(registered.tasks[0].archived, false);
  assert.match(t.render(registered), /\[待答复\].*查询南京天气.* autoDraft/u);

  // Progress text and tool calls are not a delivered answer.
  t.assistant([{ type: 'reasoning', text: '正在查询天气' }, { type: 'tool-call', id: 'weather-search' }]);
  const stillPending = await t.call({ action: 'list' });
  assert.equal(stillPending.tasks.length, 1);
  assert.equal(stillPending.tasks[0].replyPending, true);
  assert.equal(stillPending.tasks[0].archived, false);

  t.deliverAnswer('南京今天晴，气温适宜，出门注意保暖。');
  const completed = await t.call({ action: 'list' });
  assert.equal(completed.tasks.length, 1, 'the first answered request must not erase the entire task list');
  const receipt = completed.tasks[0];
  assert.equal(receipt.id, first.id);
  assert.equal(receipt.requestText, '查询南京天气');
  assert.equal(receipt.archived, false);
  assert.equal(receipt.autoDraft, false);
  assert.equal(receipt.status, 'completed');
  assert.equal(receipt.replyPending, false);
  assert.equal(receipt.triageOutcome, 'answered');
  assert.equal(receipt.triageNote, '实时天气，直接检索并回答');
  assert.ok(receipt.replyDeliveredAt > 0);
  assert.equal(receipt.subtasks.length, 0);
  const rendered = t.render(completed);
  assert.match(rendered, /Tasks \(1;/u);
  assert.match(rendered, /查询南京天气/u);
  assert.match(rendered, /completed/u);
  assert.equal(t.onDisk().tasks[0].archived, false, 'new delivered answers are persisted as visible records');

  // The completed receipt is history, not a holder: a new message is processed
  // normally and its own delivered answer also remains visible.
  t.userMessage('再查询上海天气', 'm-second-question');
  const twoDrafts = await t.call({ action: 'list' });
  assert.equal(twoDrafts.tasks.length, 2);
  const second = twoDrafts.tasks[1];
  assert.equal(second.autoDraft, true);
  assert.equal(second.status, 'in_progress');
  assert.equal(second.archived, false);
  await t.call({ action: 'triage_draft', taskId: second.id, outcome: 'answered', note: '第二个实时天气问题' });
  t.deliverAnswer('上海今天多云，气温略低。');
  const finalList = await t.call({ action: 'list' });
  assert.equal(finalList.tasks.length, 2);
  assert.deepEqual(finalList.tasks.map((item) => item.id), [first.id, second.id]);
  assert.deepEqual(finalList.tasks.map((item) => item.status), ['completed', 'completed']);
  assert.deepEqual(finalList.tasks.map((item) => item.triageOutcome), ['answered', 'answered']);
  assert.ok(finalList.tasks.every((item) => item.archived === false && item.autoDraft === false && item.replyDeliveredAt > 0));
  console.log('PASS | first/only delivered answer remains visible as completed history; later requests do not overwrite it');
}

// 2. Legacy 0.5.6 delivered receipt: archived=true, but replyDeliveredAt proves
// the user received a final answer. Normalization restores only that visible
// completed record without changing its identity, request, or delivered time.
{
  const original = await fresh();
  original.userMessage('旧的南京天气问题', 'm-legacy-delivered');
  const id = (await original.call({ action: 'list' })).tasks[0].id;
  await original.call({ action: 'triage_draft', taskId: id, outcome: 'answered', note: '旧版已交付答案' });
  original.deliverAnswer('南京昨天晴。');
  const legacy = original.onDisk();
  const oldRecord = legacy.tasks[0];
  const deliveredAt = oldRecord.replyDeliveredAt;
  assert.ok(deliveredAt > 0);
  oldRecord.archived = true; // simulate the 0.5.6 shape
  oldRecord.autoDraft = false;
  original.writeDisk(legacy);

  const reloaded = await fresh(original.dataDir, original.sid);
  const listed = await reloaded.call({ action: 'list' });
  assert.equal(listed.tasks.length, 1, 'a legacy delivered first answer is restored to the visible list');
  const restored = listed.tasks[0];
  assert.equal(restored.id, id);
  assert.equal(restored.title, '旧的南京天气问题');
  assert.equal(restored.requestText, '旧的南京天气问题');
  assert.equal(restored.archived, false);
  assert.equal(restored.autoDraft, false);
  assert.equal(restored.status, 'completed');
  assert.equal(restored.triageOutcome, 'answered');
  assert.equal(restored.replyDeliveredAt, deliveredAt);
  assert.match(reloaded.render(listed), /Tasks \(1;[\s\S]*completed/u);
  console.log('PASS | legacy archived answer with delivery proof is restored visibly without rewriting identity or content');
}

// 3. Audit rows archived before any real delivery proof stay hidden. They must
// not be resurrected as if they were completed answers.
{
  const original = await fresh();
  original.userMessage('旧版本误归档的草稿', 'm-legacy-unproven');
  const legacy = original.onDisk();
  Object.assign(legacy.tasks[0], {
    archived: true,
    autoDraft: false,
    autoDraftMessageId: '',
    status: 'completed',
    replyPending: false,
    triageOutcome: 'answered',
    replyDeliveredAt: null,
  });
  original.writeDisk(legacy);

  const reloaded = await fresh(original.dataDir, original.sid);
  const listed = await reloaded.call({ action: 'list' });
  assert.equal(listed.tasks.length, 0, 'an old answered audit row without delivery proof remains hidden');
  assert.match(reloaded.render(listed), /0 task\(s\) in this session/u);
  console.log('PASS | pre-delivery archived audit rows without replyDeliveredAt stay hidden');
}

console.log('FIRST ANSWER HISTORY REGRESSION SUITE PASSED');

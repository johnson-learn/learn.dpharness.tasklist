// session-f65752be incident: while two ordinary user questions were still
// unclassified drafts, the user created unrelated manual tasks from the UI.
// UI create has no taskId. The host used to "adopt" the only unclassified draft,
// turning "开发LLM的公司有哪些" into "被子的历史" and "钢笔的优势" into "茶杯的用途".
// Creating a manual task must never rewrite a message draft, and later work must
// still run in visible list order.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-manual-create-isolation-'));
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?manualCreateIsolation=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-manual-create-isolation-' + seq;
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
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  return { call, userMessage, deliverAnswer, turnStopping, steered, textOf, onDisk };
}

// 1. Exact incident shape: two incoming questions, with two unrelated UI tasks
// created in between. Neither create request carries taskId.
{
  const t = await fresh();
  t.userMessage('开发LLM的公司有哪些');
  const first = (await t.call({ action: 'list' })).tasks;
  assert.equal(first.length, 1);
  const llm = first[0];
  assert.equal(llm.autoDraft, true);
  assert.equal(llm.requestText, '开发LLM的公司有哪些');
  assert.equal(llm.status, 'in_progress');

  // This is what client.js saveTask sends for "新增任务": requestId but no taskId.
  const quiltCreated = await t.call({
    action: 'create', requestId: 'ui-new-task-quilt', title: '被子的历史', notes: '用户手工创建',
  });
  assert.equal(quiltCreated.ok, true);
  assert.match(quiltCreated.message, /independent task; 1 unclassified message draft/u);
  assert.notEqual(quiltCreated.createdTaskId, llm.id, 'UI creation must allocate a new task id');
  let listed = quiltCreated.tasks;
  assert.deepEqual(listed.map((item) => [item.title, item.status, item.autoDraft === false]), [
    ['开发LLM的公司有哪些', 'in_progress', false],
    ['被子的历史', 'pending', true],
  ]);
  const llmAfterQuilt = listed.find((item) => item.id === llm.id);
  assert.equal(llmAfterQuilt.requestText, '开发LLM的公司有哪些');
  assert.equal(llmAfterQuilt.requestMessageId, llm.requestMessageId);
  assert.equal(llmAfterQuilt.createdAt, llm.createdAt);
  assert.deepEqual(llmAfterQuilt.subtasks, []);
  const quilt = listed.find((item) => item.id === quiltCreated.createdTaskId);
  assert.equal(quilt.requestText, '');
  assert.equal(quilt.triageOutcome, '');

  t.userMessage('钢笔的优势');
  listed = (await t.call({ action: 'list' })).tasks;
  const pen = listed.find((item) => item.autoDraft === true && item.title === '钢笔的优势');
  assert.ok(pen, 'the second incoming question kept its own draft');
  assert.notEqual(pen.id, quilt.id);
  assert.equal(pen.status, 'pending');
  assert.equal(pen.requestText, '钢笔的优势');

  const cupCreated = await t.call({
    action: 'create', requestId: 'ui-new-task-cup', title: '茶杯的用途', notes: '用户手工创建',
  });
  assert.equal(cupCreated.ok, true);
  assert.match(cupCreated.message, /independent task; 2 unclassified message draft\(s\)/u);
  assert.notEqual(cupCreated.createdTaskId, pen.id, 'the second UI create must not reuse the pen draft id');
  listed = cupCreated.tasks;
  assert.deepEqual(listed.map((item) => item.title), [
    '开发LLM的公司有哪些', '被子的历史', '钢笔的优势', '茶杯的用途',
  ]);
  const penAfterCup = listed.find((item) => item.id === pen.id);
  assert.equal(penAfterCup.requestText, '钢笔的优势');
  assert.equal(penAfterCup.requestMessageId, pen.requestMessageId);
  assert.equal(penAfterCup.createdAt, pen.createdAt);
  assert.equal(penAfterCup.triageOutcome, '');
  assert.equal(penAfterCup.autoDraft, true);
  assert.deepEqual(penAfterCup.subtasks, []);
  const cup = listed.find((item) => item.id === cupCreated.createdTaskId);
  assert.equal(cup.requestText, '');
  assert.equal(cup.triageOutcome, '');

  // Give each manual task one concrete subtask before any pending reply arms
  // the delivery lock (which allows only task_window list until its answer).
  const quiltAdded = await t.call({
    action: 'add_subtask', taskId: quilt.id, title: '查被子起源', doneWhen: '给出可信的历史脉络',
  });
  assert.equal(quiltAdded.ok, true);
  const quiltSubId = quiltAdded.tasks.find((item) => item.id === quilt.id).subtasks[0].id;
  const cupAdded = await t.call({
    action: 'add_subtask', taskId: cup.id, title: '列茶杯用途', doneWhen: '给出常见用途',
  });
  assert.equal(cupAdded.ok, true);
  const cupSubId = cupAdded.tasks.find((item) => item.id === cup.id).subtasks[0].id;

  // The model's old triage call still targets a real unclassified draft, not a
  // user-authored task. It is accepted but queued behind earlier list entries.
  const triagedPen = await t.call({
    action: 'triage_draft', taskId: pen.id, outcome: 'answered', note: '钢笔优势属于简单常识问答',
  });
  assert.equal(triagedPen.ok, true);
  const queuedPen = triagedPen.tasks.find((item) => item.id === pen.id);
  assert.equal(queuedPen.replyQueued, true);
  assert.equal(queuedPen.replyPending, false);
  assert.equal(queuedPen.triageOutcome, 'answered');

  // The first draft is still the active request and may be answered first.
  const triagedLlm = await t.call({
    action: 'triage_draft', taskId: llm.id, outcome: 'answered', note: '罗列主流公司即可',
  });
  assert.equal(triagedLlm.ok, true);
  assert.equal(triagedLlm.tasks.find((item) => item.id === llm.id).replyPending, true);
  assert.equal(triagedLlm.tasks.find((item) => item.id === llm.id).replyQueued, false);

  // Visible answer for the oldest incoming request completes only that draft.
  t.deliverAnswer('OpenAI、Anthropic、Google、Meta、Mistral、Cohere 等。');
  listed = (await t.call({ action: 'list' })).tasks;
  assert.deepEqual(listed.map((item) => [item.title, item.status, item.replyPending === true, item.replyQueued === true]), [
    ['开发LLM的公司有哪些', 'completed', false, false],
    ['被子的历史', 'in_progress', false, false],
    ['钢笔的优势', 'pending', false, true],
    ['茶杯的用途', 'pending', false, false],
  ]);

  // A text produced while the earlier manual task is running must not complete
  // the queued pen reply. Finish "被子的历史" first.
  t.deliverAnswer('这不是钢笔的回答。');
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).status, 'pending');
  const quiltDone = await t.call({
    action: 'check', taskId: quilt.id, subtaskId: quiltSubId, status: 'completed', evidence: '已完成被子历史调研',
  });
  assert.equal(quiltDone.ok, true);
  assert.deepEqual(quiltDone.tasks.map((item) => [item.title, item.status]), [
    ['开发LLM的公司有哪些', 'completed'],
    ['被子的历史', 'completed'],
    ['钢笔的优势', 'pending'],
    ['茶杯的用途', 'pending'],
  ]);
  assert.equal(quiltDone.tasks.find((item) => item.id === pen.id).replyQueued, true);

  // At its FIFO turn, only the turn-stopping handoff activates the queued reply.
  const handoff = t.turnStopping();
  assert.ok(handoff.some((message) => t.textOf(message).includes(pen.id)));
  listed = (await t.call({ action: 'list' })).tasks;
  assert.equal(listed.find((item) => item.id === pen.id).replyPending, true);
  assert.equal(listed.find((item) => item.id === pen.id).status, 'in_progress');
  assert.equal(listed.find((item) => item.id === cup.id).status, 'pending');

  t.deliverAnswer('钢笔耐用、书写清晰，适合练习书法和日常记录。');
  listed = (await t.call({ action: 'list' })).tasks;
  assert.deepEqual(listed.map((item) => [item.title, item.status]), [
    ['开发LLM的公司有哪些', 'completed'],
    ['被子的历史', 'completed'],
    ['钢笔的优势', 'completed'],
    ['茶杯的用途', 'in_progress'],
  ]);

  const cupDone = await t.call({
    action: 'check', taskId: cup.id, subtaskId: cupSubId, status: 'completed', evidence: '已完成茶杯用途调研',
  });
  assert.equal(cupDone.ok, true);
  assert.ok(cupDone.tasks.every((item) => item.status === 'completed'));
  assert.ok(cupDone.tasks.every((item) => item.archived === false));
  console.log('PASS | UI create without taskId never adopts/reuses a message draft; drafts, provenance, list order and FIFO delivery survive');
}

// 2. Even one unclassified draft must not be guessed as the target of an
// unrelated explicit create request. Only create(taskId=draft.id) adopts.
{
  const t = await fresh();
  t.userMessage('这是一个尚未分类的问题');
  const before = (await t.call({ action: 'list' })).tasks;
  assert.equal(before.length, 1);
  const draft = before[0];
  const made = await t.call({ action: 'create', title: '独立的正式任务', subtasks: [{ title: '步骤', doneWhen: '完成步骤' }] });
  assert.equal(made.ok, true);
  assert.match(made.message, /independent task; 1 unclassified message draft/u);
  assert.notEqual(made.createdTaskId, draft.id);
  const after = made.tasks;
  assert.deepEqual(after.map((item) => item.title), ['这是一个尚未分类的问题', '独立的正式任务']);
  assert.equal(after[0].autoDraft, true);
  assert.equal(after[0].requestText, '这是一个尚未分类的问题');
  assert.equal(after[1].autoDraft, false);
  console.log('PASS | one unclassified draft is not implicitly adopted by create without taskId');
}

console.log('MANUAL CREATE ISOLATION REGRESSION SUITE PASSED');

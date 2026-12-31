// Regression for the intake inbox: every genuine message owns an independent
// draft with its original text. Classification uses triage_draft (with an audit
// outcome and target where required) or create(taskId) for independent work.
// Unclassified drafts can never be erased through the task tool, and a queued
// task cannot complete a subtask while another task owns the session step.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-draft-triage-actions-'));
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?triageActions=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-triage-actions-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text, options = {}) => {
    messageSeq += 1;
    const id = options.id || 'm' + messageSeq;
    const sourceKind = options.sourceKind || 'user';
    fire({
      type: 'user/message',
      data: { source: { kind: sourceKind }, message: { id, source: { kind: sourceKind }, content: [{ type: 'text', text }] } },
    });
  };
  const turnEnd = (kind) => fire({ type: 'turn/end', data: kind === undefined ? {} : { reason: { kind } } });
  const turnStart = () => fire({ type: 'turn/start', data: {} });
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  const assistantMessage = (content) => fire({
    type: 'assistant/message',
    data: { message: { role: 'assistant', content } },
  });
  const deliverAnswer = (text) => assistantMessage([{ type: 'text', text }]);
  return { tool, call, userMessage, turnEnd, turnStart, onDisk, assistantMessage, deliverAnswer, render: (value) => tool.output.render({}, value)[0].text };
}

// 1. Schema, visible ORIGINAL REQUEST, invalid action guesses, and tool-level
// delete/clear_all protection: the data must stay byte-for-byte unchanged.
{
  const t = await fresh();
  const allowed = t.tool.parameters.properties.action.enum;
  assert.ok(allowed.includes('triage_draft'));
  assert.ok(allowed.includes('delete'));
  assert.ok(!allowed.includes('remove_task'));
  assert.ok(!allowed.includes('delete_task'));
  assert.deepEqual(t.tool.parameters.properties.outcome.enum, ['merged', 'duplicate', 'answered', 'dismissed']);

  t.userMessage('LLM有哪些公司在开发', { id: 'm-question' });
  const listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks.length, 1);
  const draft = listed.tasks[0];
  assert.equal(draft.autoDraft, true);
  assert.equal(draft.status, 'in_progress');
  assert.equal(draft.subtasks.length, 0);
  assert.equal(draft.requestText, 'LLM有哪些公司在开发');
  assert.equal(draft.requestMessageId, 'm-question');
  const draftText = t.render(listed);
  assert.match(draftText, /\[整理中\] 一、LLM有哪些公司在开发 id=.* autoDraft/u);
  assert.match(draftText, /ORIGINAL REQUEST: LLM有哪些公司在开发/u);
  assert.match(draftText, /OPEN REQUEST DRAFTS \(1\)/u);
  assert.match(draftText, /triage_draft with outcome merged/u);
  assert.match(draftText, /Never delete an unclassified draft with delete or clear_all/u);

  const before = JSON.stringify(t.onDisk().tasks);
  for (const action of ['remove_task', 'delete_task']) {
    const rejected = await t.call({ action, taskId: draft.id });
    assert.equal(rejected.ok, false, action + ' must be rejected');
    assert.match(rejected.message, new RegExp('Unknown action "' + action + '"'));
    assert.match(rejected.message, /Never invent action names/u);
  }
  const blockedDelete = await t.call({ action: 'delete', taskId: draft.id });
  assert.equal(blockedDelete.ok, false, 'canonical tool delete must not erase an unclassified request');
  assert.match(blockedDelete.message, /unclassified user request draft cannot be deleted/u);
  assert.match(blockedDelete.message, /triage_draft/u);
  const blockedClear = await t.call({ action: 'clear_all' });
  assert.equal(blockedClear.ok, false, 'tool clear_all must not erase unclassified drafts');
  assert.match(blockedClear.message, /Cannot clear tasks while unclassified user request drafts remain/u);
  const missingOutcome = await t.call({ action: 'triage_draft', taskId: draft.id });
  assert.equal(missingOutcome.ok, false);
  assert.match(missingOutcome.message, /outcome must be one of: merged, duplicate, answered, dismissed/u);
  assert.equal(JSON.stringify(t.onDisk().tasks), before, 'refused tool calls must not mutate disk state');
  assert.equal((await t.call({ action: 'list' })).tasks.length, 1);
  console.log('PASS | draft is distinct and readable; tool delete/clear_all cannot erase it');
}

// 2. "answered" is a two-phase direct reply: it keeps the card open and blocks
// other task calls until visible assistant text is delivered. Dismissal remains
// an immediate archive. Invalid triage payloads stay atomic.
{
  const t = await fresh();
  t.userMessage('first independent question', { id: 'm-a' });
  t.userMessage('second queued follow-up', { id: 'm-b' });
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 2);
  const [a, b] = tasks;
  assert.equal(a.status, 'in_progress');
  assert.equal(b.status, 'pending');
  assert.notEqual(a.id, b.id);
  const before = JSON.stringify(t.onDisk().tasks);
  for (const payload of [
    { action: 'triage_draft', taskId: b.id, outcome: 'bogus', note: 'x' },
    { action: 'triage_draft', taskId: b.id, outcome: 'merged', note: 'missing target' },
    { action: 'triage_draft', taskId: b.id, outcome: 'merged', targetTaskId: b.id, note: 'self' },
    { action: 'triage_draft', taskId: b.id, outcome: 'merged', targetTaskId: a.id, note: 'target is still a draft' },
    { action: 'triage_draft', taskId: b.id, outcome: 'answered', targetTaskId: a.id, note: 'no target allowed' },
  ]) {
    const rejected = await t.call(payload);
    assert.equal(rejected.ok, false, JSON.stringify(payload));
  }
  assert.equal(JSON.stringify(t.onDisk().tasks), before, 'invalid triage attempts leave drafts untouched');

  const answerA = await t.call({ action: 'triage_draft', taskId: a.id, outcome: 'answered', note: '已直接回答，不建立任务' });
  assert.equal(answerA.ok, true);
  assert.equal(answerA.triage.pending, true);
  assert.equal(answerA.tasks.length, 2, 'answered draft must remain visible until the actual reply is delivered');
  assert.equal(answerA.tasks[0].id, a.id);
  assert.equal(answerA.tasks[0].replyPending, true);
  assert.equal(answerA.tasks[0].archived, false);
  assert.match(t.render(answerA), /\[待答复\].*first independent question/u);
  assert.equal(answerA.triage.draftId, a.id);
  const blockedNext = await t.call({ action: 'triage_draft', taskId: b.id, outcome: 'dismissed', note: '不能抢先处理下一张' });
  assert.equal(blockedNext.ok, false, 'a pending direct answer must block work on the next draft');
  assert.match(blockedNext.message, /still pending delivery/u);
  assert.equal((await t.call({ action: 'list' })).tasks.filter((item) => item.archived === true).length, 0);
  t.assistantMessage([{ type: 'reasoning', text: '还在组织答案，尚未输出' }, { type: 'tool-call', id: 'search-1' }]);
  assert.equal(t.onDisk().tasks.find((item) => item.id === a.id).archived, false, 'reasoning and tool calls are not delivered answers');
  const dismissedB = await t.call({ action: 'triage_draft', taskId: b.id, outcome: 'dismissed', note: '普通寒暄，无需任务' });
  assert.equal(dismissedB.ok, false, 'still blocked before visible text delivery');
  t.deliverAnswer('这是第一条请求的完整可见答复。');
  const delivered = await t.call({ action: 'triage_draft', taskId: b.id, outcome: 'dismissed', note: '普通寒暄，无需任务' });
  assert.equal(delivered.ok, true);
  assert.equal(delivered.tasks.length, 1, 'the delivered direct answer remains visible as completed history');
  assert.equal(delivered.tasks[0].id, a.id);
  assert.equal(delivered.tasks[0].archived, false);
  assert.equal(delivered.tasks[0].triageOutcome, 'answered');
  const ledger = t.onDisk().tasks;
  assert.equal(ledger.length, 2);
  assert.deepEqual(ledger.map((item) => [item.id, item.archived, item.autoDraft, item.status, item.triageOutcome]), [
    [a.id, false, false, 'completed', 'answered'],
    [b.id, true, false, 'completed', 'dismissed'],
  ]);
  assert.equal(ledger[0].requestText, 'first independent question');
  assert.equal(ledger[1].requestText, 'second queued follow-up');
  assert.equal(ledger[0].triageTargetId, '');
  assert.equal(ledger[1].triageTargetId, '');
  assert.match(ledger[0].triageNote, /直接回答/u);
  assert.ok(ledger[0].triageAt > 0);
  const repeated = await t.call({ action: 'triage_draft', taskId: a.id, outcome: 'dismissed' });
  assert.equal(repeated.ok, false, 'an archived draft cannot be triaged twice');
  console.log('PASS | answered stays pending/blocking until visible delivery, then remains visible; dismissed hides immediately; audit fields and atomic validation hold');
}

// 3. merge requires a real existing task target and atomically appends the
// original request as a new pending subtask. duplicate links without adding work.
{
  const t = await fresh();
  const old = await t.call({
    action: 'create', title: '主任务A', subtasks: [
      { title: 'A步骤1', doneWhen: 'A的子任务仍在运行' },
      { title: 'A步骤2', doneWhen: '后续步骤' },
    ],
  });
  const a = old.tasks[0];
  // create with 2 subtasks when no holder exists: second remains pending.
  assert.equal(a.subtasks.length, 2);
  const foreignRoot = await fresh();
  const foreign = await foreignRoot.call({ action: 'create', title: '其它会话任务', subtasks: [] });
  const foreignId = foreign.tasks[0].id;
  t.userMessage('补充要求：结果附回归证据', { id: 'm-merge' });
  let tasks = (await t.call({ action: 'list' })).tasks;
  const b = tasks.find((item) => item.autoDraft === true);
  assert.ok(b);
  assert.equal(b.status, 'pending');
  for (const payload of [
    { action: 'triage_draft', taskId: b.id, outcome: 'merged', note: 'missing target' },
    { action: 'triage_draft', taskId: b.id, outcome: 'duplicate', note: 'missing target' },
    { action: 'triage_draft', taskId: b.id, outcome: 'merged', targetTaskId: foreignId, note: 'cross-session target' },
    { action: 'triage_draft', taskId: b.id, outcome: 'duplicate', targetTaskId: 'task_missing', note: 'missing task' },
  ]) {
    const rejected = await t.call(payload);
    assert.equal(rejected.ok, false, JSON.stringify(payload));
  }
  assert.equal((await t.call({ action: 'list' })).tasks.length, 2);

  const merged = await t.call({
    action: 'triage_draft', taskId: b.id, outcome: 'merged', targetTaskId: a.id,
    note: '补充要求已纳入主任务验收',
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.triage.outcome, 'merged');
  assert.equal(merged.triage.targetTaskId, a.id);
  assert.equal(merged.tasks.length, 1);
  assert.equal(merged.tasks[0].id, a.id);
  assert.equal(merged.tasks[0].subtasks.length, 3);
  const appended = merged.tasks[0].subtasks[2];
  assert.equal(merged.triage.appendedSubtaskId, appended.id);
  assert.equal(appended.status, 'pending');
  assert.match(appended.title, /补充要求：结果附回归证据/u);
  assert.match(appended.doneWhen, /补充要求：结果附回归证据/u);
  assert.equal(appended.sourceDraftId, b.id);
  assert.equal(appended.sourceRequestMessageId, 'm-merge');
  assert.equal(merged.tasks[0].status, 'in_progress');
  assert.equal(merged.tasks[0].subtasks[0].status, 'in_progress', 'merging must not disturb the already running step');
  const disk = t.onDisk().tasks.find((item) => item.id === b.id);
  assert.equal(disk.archived, true);
  assert.equal(disk.triageOutcome, 'merged');
  assert.equal(disk.triageTargetId, a.id);
  assert.equal(disk.requestText, '补充要求：结果附回归证据');
  assert.equal(t.onDisk().tasks.find((item) => item.id === a.id).archived, false);
  const targetOnDisk = t.onDisk().tasks.find((item) => item.id === a.id);
  assert.equal(targetOnDisk.subtasks.length, 3);
  assert.equal(targetOnDisk.subtasks[2].sourceDraftId, b.id);
  // duplicate closes immediately, retains the original link, and adds no work.
  t.userMessage('同一个LLM问题的重复投递', { id: 'm-dup' });
  const duplicateDraft = (await t.call({ action: 'list' })).tasks.find((item) => item.autoDraft === true);
  const duplicated = await t.call({ action: 'triage_draft', taskId: duplicateDraft.id, outcome: 'duplicate', targetTaskId: a.id, note: '已由原任务覆盖' });
  assert.equal(duplicated.ok, true);
  assert.equal(duplicated.triage.appendedSubtaskId, '');
  assert.equal(duplicated.tasks.find((item) => item.id === a.id).subtasks.length, 3);
  const duplicateOnDisk = t.onDisk().tasks.find((item) => item.id === duplicateDraft.id);
  assert.equal(duplicateOnDisk.archived, true);
  assert.equal(duplicateOnDisk.triageOutcome, 'duplicate');
  assert.equal(duplicateOnDisk.triageTargetId, a.id);
  console.log('PASS | merged atomically appends the original request as a pending subtask; duplicate adds no work');
}

// 4. Independent adoption keeps original provenance and queues behind a holder.
// Queued tasks cannot complete subtasks until the holder releases the step.
{
  const t = await fresh();
  const created = await t.call({
    action: 'create', title: '原始长任务', subtasks: [
      { title: '原始步骤1', doneWhen: '步骤1完成' },
      { title: '原始步骤2', doneWhen: '步骤2完成' },
    ],
  });
  const holder = created.tasks[0];
  assert.equal(holder.status, 'in_progress');
  assert.equal(holder.subtasks[0].status, 'in_progress');
  assert.equal(holder.subtasks[1].status, 'pending');

  t.userMessage('另一个需要独立研究的请求', { id: 'm-adopt' });
  let listed = await t.call({ action: 'list' });
  const draft = listed.tasks.find((item) => item.autoDraft === true);
  assert.ok(draft);
  assert.equal(draft.status, 'pending');
  assert.match(t.render(listed), /OPEN REQUEST DRAFTS \(1\)/u);
  assert.match(t.render(listed), /ORIGINAL REQUEST: 另一个需要独立研究的请求/u);

  const adopted = await t.call({
    action: 'create', taskId: draft.id, title: '独立研究任务', subtasks: [
      { title: '范围', doneWhen: '明确范围与口径' },
      { title: '核对', doneWhen: '逐项核对来源' },
      { title: '整理', doneWhen: '交付带来源的结论' },
    ],
  });
  assert.equal(adopted.ok, true);
  assert.equal(adopted.createdTaskId, draft.id);
  assert.equal(adopted.tasks.length, 2);
  const task = adopted.tasks.find((item) => item.id === draft.id);
  assert.equal(task.autoDraft, false);
  assert.equal(task.status, 'pending', 'new independent work must wait behind the original holder');
  assert.equal(task.requestText, '另一个需要独立研究的请求');
  assert.equal(task.requestMessageId, 'm-adopt');
  assert.equal(task.requestSourceKind, 'user');
  assert.equal(task.triageOutcome, 'created');
  assert.equal(task.triageTargetId, draft.id);
  assert.equal(task.subtasks.length, 3);
  assert.ok(task.subtasks.every((sub) => sub.status === 'pending'));
  assert.equal(adopted.tasks.find((item) => item.id === holder.id).status, 'in_progress');

  const queuedSub = task.subtasks[0];
  const checkBlocked = await t.call({ action: 'check', taskId: task.id, subtaskId: queuedSub.id, status: 'completed', evidence: '越权完成' });
  assert.equal(checkBlocked.ok, false);
  assert.match(checkBlocked.message, /still holds this session's current step/u);
  const setBlocked = await t.call({ action: 'set_subtask_status', taskId: task.id, subtaskId: queuedSub.id, status: 'completed', evidence: '越权完成' });
  assert.equal(setBlocked.ok, false);
  assert.match(setBlocked.message, /still holds this session's current step/u);
  const toggleBlocked = await t.call({ action: 'toggle_subtask', taskId: task.id, subtaskId: queuedSub.id, done: true, evidence: '越权完成' });
  assert.equal(toggleBlocked.ok, false);
  assert.match(toggleBlocked.message, /Cannot complete subtask/u);
  let current = await t.call({ action: 'list' });
  assert.equal(current.tasks.find((item) => item.id === task.id).subtasks[0].status, 'pending', 'blocked completions leave queued subtask untouched');

  // Holder's own completion is allowed, then the queue promotes the next task.
  const holderDone = await t.call({
    action: 'check', taskId: holder.id, subtaskId: holder.subtasks[0].id,
    status: 'completed', evidence: '原始步骤1验证通过',
  });
  assert.equal(holderDone.ok, true);
  assert.equal(holderDone.tasks.find((item) => item.id === holder.id).subtasks[1].status, 'in_progress');
  const holderDone2 = await t.call({
    action: 'check', taskId: holder.id, subtaskId: holder.subtasks[1].id,
    status: 'completed', evidence: '原始步骤2验证通过',
  });
  assert.equal(holderDone2.ok, true);
  assert.equal(holderDone2.tasks.find((item) => item.id === holder.id).status, 'completed');
  current = await t.call({ action: 'list' });
  const promoted = current.tasks.find((item) => item.id === task.id);
  assert.equal(promoted.status, 'in_progress');
  assert.equal(promoted.subtasks[0].status, 'in_progress');
  const firstCheck = await t.call({
    action: 'check', taskId: task.id, subtaskId: promoted.subtasks[0].id,
    status: 'completed', evidence: '范围已确定',
  });
  assert.equal(firstCheck.ok, true);
  assert.equal(firstCheck.tasks.find((item) => item.id === task.id).subtasks[1].status, 'in_progress');
  console.log('PASS | create(taskId) preserves provenance, queues behind holder; queued completion blocked until promotion');
}

// 5. Sources and docs carry the new contract, not the old delete/claim wording.
{
  const t = await fresh();
  const source = fs.readFileSync(PLUGIN, 'utf8');
  assert.match(source, /Every genuine user message opens its OWN unclassified intake draft/u);
  assert.match(source, /Never delete an unclassified draft with delete or clear_all/u);
  assert.match(source, /ORIGINAL REQUEST/u);
  assert.match(source, /triage_draft/u);
  assert.match(t.tool.description, /Every genuine user message opens its OWN unclassified intake draft/u);
  assert.match(t.tool.description, /triage_draft/u);
  assert.match(t.tool.description, /Never delete an unclassified draft/u);
  assert.doesNotMatch(t.tool.description, /Manual tasks are per-turn/u);
  assert.equal(t.tool.parameters.properties.outcome.type, 'string');
  assert.equal(t.tool.parameters.properties.targetTaskId.type, 'string');
  assert.equal(t.tool.parameters.properties.note.type, 'string');
  console.log('PASS | prompt/schema/source document per-message drafts and auditable triage');
}

console.log('AUTO-DRAFT TRIAGE ACTIONS REGRESSION SUITE PASSED');

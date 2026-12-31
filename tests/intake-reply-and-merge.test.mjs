// Reproduction of the real session-4372c58f incident: five user requests arrived
// before earlier ones were answered. A direct answer was archived when merely
// classified, and a "merged" follow-up only changed a sentence in the final
// report without changing the target plan. These tests pin the two-phase reply
// contract and the atomic, durable effect of merging an intake draft.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-intake-reply-merge-'));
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?intakeIncident=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-intake-incident-' + seq;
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
  const assistant = (content, role = 'assistant') => fire({
    type: 'assistant/message',
    data: { message: { role, content } },
  });
  const deliverAnswer = (text) => assistant([{ type: 'text', text }]);
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  return { dataDir, call, userMessage, assistant, deliverAnswer, turnStopping, textOf, onDisk, render: (value) => tool.output.render({}, value)[0].text };
}

// Real incident: A direct answer must be delivered before B is adopted; C's
// country question must become real pending work in B rather than just prose;
// D/E direct answers must each wait for their own visible reply.
{
  const t = await fresh();
  t.userMessage('查询南京天气', 'm-nanjing');
  t.userMessage('开发LLM的公司有哪些', 'm-llm');
  t.userMessage('LLM公司分别属于哪些国家', 'm-countries');
  t.userMessage('查询南昌天气', 'm-nanchang');
  t.userMessage('钢笔的优势', 'm-pen');

  let listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks.length, 5);
  assert.deepEqual(listed.tasks.map((item) => item.title), ['查询南京天气', '开发LLM的公司有哪些', 'LLM公司分别属于哪些国家', '查询南昌天气', '钢笔的优势']);
  assert.deepEqual(listed.tasks.map((item) => item.status), ['in_progress', 'pending', 'pending', 'pending', 'pending']);
  assert.ok(listed.tasks.every((item) => item.autoDraft === true && item.subtasks.length === 0));
  const [nanjing, llm, countries, nanchang, pen] = listed.tasks;

  const first = await t.call({ action: 'triage_draft', taskId: nanjing.id, outcome: 'answered', note: '实时天气，直接回答' });
  assert.equal(first.ok, true);
  assert.equal(first.triage.pending, true);
  assert.equal(first.tasks.length, 5, 'classification alone must not hide the unanswered request');
  assert.match(t.render(first), /\[待答复\] .*查询南京天气.* autoDraft/u);
  const pendingOnDisk = t.onDisk().tasks.find((item) => item.id === nanjing.id);
  assert.equal(pendingOnDisk.archived, false);
  assert.equal(pendingOnDisk.autoDraft, true);
  assert.equal(pendingOnDisk.replyPending, true);
  assert.equal(pendingOnDisk.triageOutcome, 'answered');

  const beforeBlocked = JSON.stringify(t.onDisk().tasks);
  const blockedAdopt = await t.call({
    action: 'create', taskId: llm.id, title: '开发LLM的公司有哪些',
    subtasks: [{ title: '梳理海外公司', doneWhen: '给出有来源的名单' }],
  });
  assert.equal(blockedAdopt.ok, false);
  assert.match(blockedAdopt.message, /still pending delivery/u);
  const blockedMerge = await t.call({ action: 'triage_draft', taskId: countries.id, outcome: 'merged', targetTaskId: llm.id, note: '抢先合并' });
  assert.equal(blockedMerge.ok, false);
  assert.match(blockedMerge.message, /still pending delivery/u);
  assert.equal((await t.call({ action: 'list' })).tasks.length, 5);
  assert.equal(JSON.stringify(t.onDisk().tasks), beforeBlocked, 'blocked calls leave state byte-for-byte unchanged');

  t.assistant([{ type: 'reasoning', text: '还在等待天气检索结果' }, { type: 'tool-call', id: 'search-1' }]);
  t.assistant([{ type: 'text', text: '我先检索一下天气。' }, { type: 'tool-call', id: 'search-2' }]);
  t.assistant([{ type: 'text', text: '忽略的普通文本' }], 'user');
  assert.equal(t.onDisk().tasks.find((item) => item.id === nanjing.id).archived, false, 'reasoning, progress text with a tool call, and user text are not final assistant delivery');

  t.deliverAnswer('南京今天晴，气温适宜，出门注意保暖。');
  const afterNanjing = t.onDisk().tasks.find((item) => item.id === nanjing.id);
  assert.equal(afterNanjing.replyPending, false);
  assert.equal(afterNanjing.archived, false);
  assert.equal(afterNanjing.autoDraft, false);
  assert.equal(afterNanjing.status, 'completed');
  assert.equal(afterNanjing.triageOutcome, 'answered');
  assert.ok(afterNanjing.replyDeliveredAt > 0);
  const afterNanjingList = await t.call({ action: 'list' });
  assert.equal(afterNanjingList.tasks.length, 5, 'the delivered direct answer stays visible as a completed record');
  assert.equal(afterNanjingList.tasks.find((item) => item.id === nanjing.id).archived, false);

  const created = await t.call({
    // The real model copied the list's derived ordinal into its title.
    action: 'create', taskId: llm.id, title: '二、开发LLM的公司有哪些',
    subtasks: [
      { title: '梳理海外主要LLM公司', doneWhen: '列出海外主要开发者并核对来源' },
      { title: '梳理国内主要LLM公司', doneWhen: '列出国内主要开发者并核对来源' },
      { title: '汇总公司名单', doneWhen: '按类别给出带来源的完整名单' },
    ],
  });
  assert.equal(created.ok, true);
  assert.equal(created.createdTaskId, llm.id);
  assert.equal(created.tasks.length, 5);
  assert.equal(created.tasks.find((item) => item.id === llm.id).title, '开发LLM的公司有哪些', 'a copied list ordinal is not stored twice');
  assert.equal(created.tasks.find((item) => item.id === llm.id).status, 'in_progress');
  assert.equal(created.tasks.find((item) => item.id === llm.id).subtasks[0].status, 'in_progress');
  assert.equal(created.tasks.find((item) => item.id === countries.id).autoDraft, true);
  assert.equal(created.tasks.find((item) => item.id === countries.id).triageOutcome, '');

  // Model drifted to B/C style work: merging C must now append real pending work
  // to B at the same time the draft is archived; it cannot be satisfied by prose.
  const merged = await t.call({
    action: 'triage_draft', taskId: countries.id, outcome: 'merged', targetTaskId: llm.id,
    note: '同一 LLM 话题追问，补充国别归属核查',
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.triage.outcome, 'merged');
  assert.equal(merged.triage.targetTaskId, llm.id);
  assert.ok(merged.triage.appendedSubtaskId !== '');
  const target = merged.tasks.find((item) => item.id === llm.id);
  assert.equal(target.subtasks.length, 4);
  const appended = target.subtasks[3];
  assert.equal(appended.id, merged.triage.appendedSubtaskId);
  assert.equal(appended.status, 'pending');
  assert.match(appended.title, /LLM公司分别属于哪些国家/u);
  assert.match(appended.doneWhen, /LLM公司分别属于哪些国家/u);
  assert.equal(appended.sourceDraftId, countries.id);
  assert.equal(appended.sourceRequestMessageId, 'm-countries');
  assert.equal(target.status, 'in_progress');
  assert.equal(target.subtasks[0].status, 'in_progress', 'append must not steal the active step');
  assert.equal(merged.tasks.some((item) => item.id === countries.id), false);
  const mergedLedger = t.onDisk().tasks.find((item) => item.id === countries.id);
  assert.equal(mergedLedger.archived, true);
  assert.equal(mergedLedger.triageOutcome, 'merged');
  assert.equal(mergedLedger.triageTargetId, llm.id);
  const duplicateTriage = await t.call({ action: 'triage_draft', taskId: countries.id, outcome: 'merged', targetTaskId: llm.id, note: '重复归档' });
  assert.equal(duplicateTriage.ok, false, 'an archived draft cannot be merged twice');

  // Completing all three originally-authored subtasks must reveal the appended
  // country question as the next real step, not complete the target prematurely.
  let currentTarget = target;
  for (const sub of target.subtasks.slice(0, 3)) {
    const checked = await t.call({
      action: 'check', taskId: llm.id, subtaskId: sub.id, status: 'completed',
      evidence: '已核对公开来源并汇总 ' + sub.title,
    });
    assert.equal(checked.ok, true);
    currentTarget = checked.tasks.find((item) => item.id === llm.id);
  }
  assert.equal(currentTarget.status, 'in_progress');
  assert.equal(currentTarget.subtasks[3].status, 'in_progress', 'the merged follow-up is now the active step');
  assert.equal(currentTarget.subtasks[3].evidence, '');

  // D arrives behind a real holder and is classified as a direct answer. It must
  // not overtake older unfinished work: registration turns it into 排队待答.
  const nanchangTriage = await t.call({ action: 'triage_draft', taskId: nanchang.id, outcome: 'answered', note: '实时天气，直接回答' });
  assert.equal(nanchangTriage.ok, true);
  assert.equal(nanchangTriage.triage.queued, true, 'a later direct answer queues behind older unfinished work');
  const pendingNanchang = nanchangTriage.tasks.find((item) => item.id === nanchang.id);
  assert.equal(pendingNanchang.status, 'pending');
  assert.equal(pendingNanchang.replyPending, false);
  assert.equal(pendingNanchang.replyQueued, true);
  assert.equal(pendingNanchang.archived, false);
  assert.match(t.render(nanchangTriage), /\[排队待答\] .*查询南昌天气.* autoDraft/u);
  const blockedQueuedAdopt = await t.call({ action: 'create', taskId: nanchang.id, title: '越序认领', subtasks: [] });
  assert.equal(blockedQueuedAdopt.ok, false);
  assert.match(blockedQueuedAdopt.message, /排队待答/u);
  const blockedCheck = await t.call({
    action: 'check', taskId: llm.id, subtaskId: appended.id, status: 'completed',
    evidence: '补充国别归属：美国、中国等，按公司逐项列出并核对来源。',
  });
  assert.equal(blockedCheck.ok, true, 'the older holder continues while D waits in the queue');
  assert.equal(blockedCheck.tasks.find((item) => item.id === llm.id).status, 'completed');
  const queuedNanchang = blockedCheck.tasks.find((item) => item.id === nanchang.id);
  assert.equal(queuedNanchang.status, 'pending', 'finishing the tool check alone does not hand over the queued answer');
  assert.equal(queuedNanchang.replyPending, false);
  assert.equal(queuedNanchang.replyQueued, true);
  assert.equal(queuedNanchang.replyDeliveryArmed, false);
  assert.match(t.render(blockedCheck), /\[排队待答\] .*查询南昌天气.* autoDraft/u);

  // The formal task's own closing prose belongs to that task, not to the queued
  // Q&A. Only turn-stopping hands the reply over and arms its delivery.
  t.deliverAnswer('已将合并的国别归属核查并入最终 LLM 报告；以下是完整收尾。');
  const stillQueued = t.onDisk().tasks.find((item) => item.id === nanchang.id);
  assert.equal(stillQueued.status, 'pending');
  assert.equal(stillQueued.replyQueued, true);
  assert.equal(stillQueued.replyDeliveredAt, null);

  // 钢笔 is still unclassified. Unclassified intake must be triaged first; it
  // queues behind 南昌 rather than preempting the earlier registered reply.
  const intakeHandoff = t.turnStopping();
  assert.equal(intakeHandoff.length, 1);
  assert.match(t.textOf(intakeHandoff[0]), new RegExp(pen.id, 'u'));
  const penTriage = await t.call({ action: 'triage_draft', taskId: pen.id, outcome: 'answered', note: '常识问答，直接回答' });
  assert.equal(penTriage.ok, true);
  assert.equal(penTriage.triage.queued, true);
  assert.match(t.render(penTriage), /\[排队待答\].*钢笔的优势.* autoDraft/u);
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).replyDeliveryArmed, false);

  // Now the earliest ready queued reply is 南昌; turn-stopping hands over exactly
  // that one and arms its delivery, while 钢笔 remains queued behind it.
  const handoff = t.turnStopping();
  assert.equal(handoff.length, 2);
  assert.match(t.textOf(handoff[1]), new RegExp(nanchang.id, 'u'));
  const activeNanchang = (await t.call({ action: 'list' })).tasks.find((item) => item.id === nanchang.id);
  assert.equal(activeNanchang.status, 'in_progress');
  assert.equal(activeNanchang.replyPending, true);
  assert.equal(activeNanchang.replyQueued, false);
  assert.equal(activeNanchang.replyDeliveryArmed, true);
  assert.match(t.render(await t.call({ action: 'list' })), /\[待答复\] .*查询南昌天气.* autoDraft/u);
  const blockedAfterPromotion = await t.call({ action: 'update_task', taskId: llm.id, notes: '不应修改' });
  assert.equal(blockedAfterPromotion.ok, false);
  assert.match(blockedAfterPromotion.message, /still pending delivery/u);

  t.deliverAnswer('南昌今天多云，气温略低。');
  assert.equal(t.onDisk().tasks.find((item) => item.id === nanchang.id).archived, false);
  assert.equal(t.onDisk().tasks.find((item) => item.id === nanchang.id).status, 'completed');
  assert.equal(t.onDisk().tasks.find((item) => item.id === nanchang.id).replyQueued, false);
  assert.equal(t.onDisk().tasks.find((item) => item.id === llm.id).status, 'completed');

  // Delivering 南昌 cannot settle 钢笔. Another turn-stopping hands over 钢笔.
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).status, 'pending');
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).replyDeliveryArmed, false);
  const penHandoff = t.turnStopping();
  assert.equal(penHandoff.length, 3);
  assert.match(t.textOf(penHandoff[2]), new RegExp(pen.id, 'u'));
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).status, 'in_progress');
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).replyDeliveryArmed, true);
  t.deliverAnswer('钢笔书写顺滑、便于长期保存，适合签名和正式书写。');
  assert.equal(t.onDisk().tasks.find((item) => item.id === pen.id).status, 'completed');

  const finalList = await t.call({ action: 'list' });
  assert.equal(finalList.tasks.length, 4);
  assert.deepEqual(finalList.tasks.map((item) => item.id), [nanjing.id, llm.id, nanchang.id, pen.id]);
  assert.deepEqual(finalList.tasks.map((item) => item.status), ['completed', 'completed', 'completed', 'completed']);
  assert.deepEqual(finalList.tasks.map((item) => item.triageOutcome), ['answered', 'created', 'answered', 'answered']);
  assert.ok(finalList.tasks.every((item) => item.archived === false));
  assert.match(t.render(finalList), /Tasks \(4;/u);
  assert.ok(finalList.tasks.filter((item) => item.id !== llm.id).every((item) => item.subtasks.length === 0));
  const finalLlm = finalList.tasks.find((item) => item.id === llm.id);
  assert.equal(finalLlm.title, '开发LLM的公司有哪些');
  assert.equal(finalLlm.subtasks.length, 4);
  assert.ok(finalLlm.subtasks.every((sub) => sub.status === 'completed'));
  const finalLedger = t.onDisk().tasks;
  assert.equal(finalLedger.length, 5, 'all five genuine requests remain auditable on disk');
  assert.deepEqual(
    finalLedger.map((item) => [item.requestText, item.archived, item.autoDraft, item.status, item.triageOutcome]),
    [
      ['查询南京天气', false, false, 'completed', 'answered'],
      ['开发LLM的公司有哪些', false, false, 'completed', 'created'],
      ['LLM公司分别属于哪些国家', true, false, 'completed', 'merged'],
      ['查询南昌天气', false, false, 'completed', 'answered'],
      ['钢笔的优势', false, false, 'completed', 'answered'],
    ],
  );
  assert.equal(finalLedger[0].replyPending, false);
  assert.equal(finalLedger[3].replyPending, false);
  assert.equal(finalLedger[4].replyPending, false);
  console.log('PASS | incident flow: later replies queue behind earlier work, promote in order, then block until delivery; merged requests become real pending work');
}

// Merging into a completed task with no holder reopens it and starts the new
// pending subtask. A duplicate still adds nothing.
{
  const t = await fresh();
  const made = await t.call({
    action: 'create', title: 'LLM公司名单', subtasks: [{ title: '列名单', doneWhen: '给出名单' }],
  });
  const taskId = made.tasks[0].id;
  const done = await t.call({ action: 'check', taskId, subtaskId: made.tasks[0].subtasks[0].id, status: 'completed', evidence: '名单完成' });
  assert.equal(done.tasks[0].status, 'completed');
  const renamed = await t.call({ action: 'update_task', taskId, title: '二、LLM公司名单（更新）' });
  assert.equal(renamed.tasks[0].title, 'LLM公司名单（更新）');
  t.userMessage('再补充：这些公司分别属于哪些国家', 'm-follow');
  const draft = (await t.call({ action: 'list' })).tasks.find((item) => item.autoDraft === true);
  const merged = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'merged', targetTaskId: taskId, note: '补充国别归属' });
  assert.equal(merged.ok, true);
  const reopened = merged.tasks.find((item) => item.id === taskId);
  assert.equal(reopened.status, 'in_progress');
  assert.equal(reopened.subtasks.length, 2);
  assert.equal(reopened.subtasks[0].status, 'completed');
  assert.equal(reopened.subtasks[1].status, 'in_progress', 'reopened work gets the active step when no other holder exists');
  assert.equal(reopened.subtasks[1].status === 'in_progress', true);
  assert.ok(reopened.planRevision >= 2);
  console.log('PASS | merging into a completed task reopens it and activates the appended follow-up');
}

// Persisted records written by the previous build may already contain the
// duplicated derived ordinal. Normalizing on load repairs the display without
// changing task identity, status, history, or the semantic title text.
{
  const t = await fresh();
  await t.call({ action: 'create', title: '旧数据标题', subtasks: [{ title: '步骤', doneWhen: '做完' }] });
  const disk = t.onDisk();
  disk.tasks[0].title = '二、旧数据标题';
  fs.writeFileSync(path.join(t.dataDir, 'tasks.json'), JSON.stringify(disk));
  const listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks[0].title, '旧数据标题');
  assert.equal(listed.tasks[0].id, disk.tasks[0].id);
  const versioned = await t.call({ action: 'update_task', taskId: disk.tasks[0].id, title: 'v2.0 发布说明' });
  assert.equal(versioned.tasks[0].title, 'v2.0 发布说明', 'version-like titles are untouched');
  console.log('PASS | legacy duplicated list ordinals are normalized on read; version prefixes remain intact');
}

console.log('INTAKE REPLY AND MERGE REGRESSION SUITE PASSED');

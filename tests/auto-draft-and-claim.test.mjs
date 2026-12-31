// Regression suite for ordinary user messages: each genuine message owns an
// independent intake draft with its original text. Replayed delivery is
// idempotent; create(taskId) adopts only that draft, and triage_draft is the
// auditable closure path instead of deleting user requests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-auto-draft-'));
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?autoDraft=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-auto-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text, options = {}) => {
    messageSeq += 1;
    const sourceKind = options.sourceKind === undefined ? 'user' : options.sourceKind;
    const id = options.id || 'm' + messageSeq;
    fire({
      type: 'user/message',
      data: {
        source: { kind: sourceKind },
        message: { id, source: { kind: sourceKind }, content: [{ type: 'text', text }] },
      },
    });
    return id;
  };
  const turnStart = () => fire({ type: 'turn/start', data: {} });
  const turnEnd = (kind) => fire({ type: 'turn/end', data: kind === undefined ? {} : { reason: { kind } } });
  const steered = [];
  const agent = { id: sid, steer(message) { steered.push(message); } };
  const turnStopping = () => {
    for (const fn of handlers.get('agent/turn-stopping') || []) fn({ agent, turn: { id: 'turn-1', phase: 'stopping' } });
    return steered;
  };
  const textOf = (message) => (Array.isArray(message.content) ? message.content : [])
    .map((part) => (part && part.type === 'text' ? part.text : '')).join('\n');
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  return {
    tool, call, fire, userMessage, turnStart, turnEnd, turnStopping, steered, textOf, sid, dataDir, onDisk,
    render: (value) => tool.output.render({}, value)[0].text,
  };
}

// 1. Every genuine message owns its intake card. Delivery replay is idempotent,
// a second message is never merged into the first draft, and explicit
// create(taskId) adopts only the named draft with a full plan.
{
  const t = await fresh();
  t.userMessage('帮我检查登录问题并修复\n第二行是补充细节', { id: 'msg-one' });
  let list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 1, 'one genuine user prompt must show one task card immediately');
  const draft = list.tasks[0];
  assert.equal(draft.autoDraft, true);
  assert.equal(draft.autoDraftMessageId, 'msg-one');
  assert.equal(draft.requestMessageId, 'msg-one');
  assert.equal(draft.requestText, '帮我检查登录问题并修复\n第二行是补充细节');
  assert.equal(draft.title, '帮我检查登录问题并修复');
  assert.equal(draft.status, 'in_progress');
  assert.equal(draft.subtasks.length, 0);
  assert.equal(t.onDisk().tasks[0].autoDraft, true, 'draft provenance must survive persistence');

  t.userMessage('帮我检查登录问题并修复\n第二行是补充细节', { id: 'msg-one' });
  assert.equal((await t.call({ action: 'list' })).tasks.length, 1, 'same delivery id must be idempotent');
  t.userMessage('继续处理上面的登录问题', { id: 'msg-two' });
  list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 2, 'a new message must create its own draft instead of overwriting the first');
  assert.equal(list.tasks[0].id, draft.id);
  assert.equal(list.tasks[0].title, draft.title, 'a follow-up keeps the original request title');
  const secondDraft = list.tasks[1];
  assert.notEqual(secondDraft.id, draft.id);
  assert.equal(secondDraft.title, '继续处理上面的登录问题');
  assert.equal(secondDraft.requestText, '继续处理上面的登录问题');
  assert.equal(secondDraft.requestMessageId, 'msg-two');
  assert.equal(secondDraft.status, 'pending', 'a second draft queues behind the holder');

  // Legacy retry without its original id reuses only an open draft; it never creates a third card.
  t.userMessage('继续处理上面的登录问题（重投）', { id: 'msg-retry', sourceKind: 'retry' });
  list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 2);
  assert.equal(list.tasks[1].id, secondDraft.id);
  assert.equal(list.tasks[1].requestText, '继续处理上面的登录问题');
  assert.equal(list.tasks[1].autoDraftMessageId, 'msg-retry');

  // Omitting taskId means "create an independent task", even when unresolved
  // drafts exist. This is the UI create path: it must leave every draft intact
  // instead of silently rewriting the only (or first) draft it sees.
  const independent = await t.call({
    action: 'create', title: '第三个任务', subtasks: [{ title: '独立步骤', doneWhen: '完成' }],
  });
  assert.equal(independent.ok, true, 'create without taskId is an independent task, not draft adoption');
  assert.notEqual(independent.createdTaskId, draft.id);
  assert.notEqual(independent.createdTaskId, secondDraft.id);
  list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 3);
  assert.equal(list.tasks.filter((item) => item.autoDraft === true).length, 2);
  assert.equal(list.tasks.find((item) => item.id === draft.id).title, '帮我检查登录问题并修复');
  assert.equal(list.tasks.find((item) => item.id === secondDraft.id).title, '继续处理上面的登录问题');

  const claimed = await t.call({
    action: 'create', taskId: draft.id, requestId: 'claim-login-fix', title: '修复登录问题',
    notes: '检查并验证登录链路', priority: 'high',
    subtasks: [
      { title: '复现登录失败', doneWhen: '得到稳定失败用例' },
      { title: '修复登录逻辑', doneWhen: '失败用例转为通过' },
      { title: '回归验证', doneWhen: '原有登录流程保持通过' },
    ],
  });
  assert.equal(claimed.ok, true);
  assert.equal(claimed.createdTaskId, draft.id, 'create must return the draft identity');
  assert.equal(claimed.tasks.length, 3, 'adopting one draft must leave the other draft and manual task intact');
  const task = claimed.tasks.find((item) => item.id === draft.id);
  assert.equal(task.autoDraft, false);
  assert.equal(task.autoDraftMessageId, '');
  assert.equal(task.title, '修复登录问题');
  assert.equal(task.notes, '检查并验证登录链路');
  assert.equal(task.priority, 'high');
  assert.equal(task.requestText, '帮我检查登录问题并修复\n第二行是补充细节');
  assert.equal(task.requestMessageId, 'msg-one');
  assert.equal(task.triageOutcome, 'created');
  assert.equal(task.subtasks.length, 3);
  assert.equal(task.subtasks[0].status, 'in_progress');
  assert.equal(task.createdAt, draft.createdAt);
  assert.equal(t.onDisk().tasks.find((item) => item.id === draft.id).autoDraft, false);

  const replay = await t.call({
    action: 'create', taskId: draft.id, requestId: 'claim-login-fix', title: '修复登录问题',
    notes: '检查并验证登录链路', priority: 'high',
    subtasks: [
      { title: '复现登录失败', doneWhen: '得到稳定失败用例' },
      { title: '修复登录逻辑', doneWhen: '失败用例转为通过' },
      { title: '回归验证', doneWhen: '原有登录流程保持通过' },
    ],
  });
  assert.equal(replay.createdTaskId, draft.id);
  assert.equal(replay.tasks.length, 3, 'lost-response replay stays idempotent after adoption');
  assert.equal(replay.tasks.find((item) => item.id === secondDraft.id).autoDraft, true);
  assert.equal(replay.tasks.find((item) => item.id === draft.id).subtasks.length, 3);

  const secondClaim = await t.call({
    action: 'create', taskId: secondDraft.id, title: '继续处理登录问题',
    subtasks: [{ title: '检查重试说明', doneWhen: '确认没有遗漏补充信息' }],
  });
  assert.equal(secondClaim.createdTaskId, secondDraft.id);
  assert.equal(secondClaim.tasks.length, 3);
  assert.equal(secondClaim.tasks.find((item) => item.id === secondDraft.id).requestText, '继续处理上面的登录问题');

  // With zero drafts, create without taskId creates a new queued task.
  const third = await t.call({
    action: 'create', title: '第二个独立请求', subtasks: [{ title: '独立步骤', doneWhen: '完成' }],
  });
  assert.equal(third.ok, true);
  assert.notEqual(third.createdTaskId, draft.id);
  assert.notEqual(third.createdTaskId, secondDraft.id);
  assert.equal(third.tasks.length, 4);
  assert.equal(third.tasks.find((item) => item.id === draft.id).title, '修复登录问题');
  assert.equal(third.tasks.find((item) => item.id === third.createdTaskId).status, 'pending');
  console.log('PASS | each message opens its own draft, replay is idempotent, create(taskId) adopts in place');
}

// 2. Direct authoring with add_subtask / update_task consumes the addressed draft too;
// a later create can never overwrite authored content.
{
  const t = await fresh();
  t.userMessage('整理发布说明');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  const authored = await t.call({
    action: 'add_subtask', taskId: draft.id, title: '收集变更', doneWhen: '列出全部用户可见变更',
  });
  const edited = authored.tasks[0];
  assert.equal(edited.autoDraft, false);
  assert.equal(edited.subtasks.length, 1);
  assert.equal(edited.subtasks[0].status, 'in_progress');

  const created = await t.call({
    action: 'create', title: '另一个任务', subtasks: [{ title: '后续工作', doneWhen: '完成后续工作' }],
  });
  assert.equal(created.tasks.length, 2);
  const kept = created.tasks.find((item) => item.id === draft.id);
  assert.equal(kept.title, '整理发布说明');
  assert.equal(kept.subtasks.length, 1);
  assert.equal(kept.autoDraft, false);
  assert.notEqual(created.createdTaskId, draft.id);

  const t2 = await fresh();
  t2.userMessage('原始标题');
  const draft2 = (await t2.call({ action: 'list' })).tasks[0];
  await t2.call({ action: 'update_task', taskId: draft2.id, title: '用户手动改过的标题' });
  const created2 = await t2.call({
    action: 'create', title: '全新任务', subtasks: [{ title: '步骤', doneWhen: '可验收' }],
  });
  assert.equal(created2.tasks.length, 2);
  assert.equal(created2.tasks.find((item) => item.id === draft2.id).title, '用户手动改过的标题');
  assert.equal(created2.tasks.find((item) => item.id === draft2.id).requestText, '原始标题');
  console.log('PASS | add_subtask and update_task claim the addressed draft before any create');
}

// 3. Only genuine human prompt sources may auto-open; plugin notices, action
// cards, schedules and generic user-role injections must not become phantom tasks.
{
  const t = await fresh();
  for (const kind of ['task-window-popup', 'task-window-popup/continue', 'action-cards', 'agent-instructions', 'goal', 'subagent']) {
    t.userMessage('内部通知：AUTO-CONTINUE 请继续执行任务', { sourceKind: kind });
  }
  assert.equal((await t.call({ action: 'list' })).tasks.length, 0, 'internal user-role messages are not new user requests');

  t.userMessage('[SCHEDULE REMINDER]\nreminder_prompt_json: "检查项目"\nschedule_id_json: "sched-1"\noccurrence_at: "2026-12-31T02:00:00.000Z"', { sourceKind: 'schedule' });
  const scheduled = (await t.call({ action: 'list' })).tasks;
  assert.equal(scheduled.length, 1, 'schedule framing still creates exactly the scheduled task');
  assert.equal(scheduled[0].kind, 'scheduled');
  assert.equal(scheduled[0].autoDraft, false);
  assert.match(scheduled[0].title, /^定时任务：/u);
  assert.equal(scheduled[0].status, 'in_progress');

  // A human pasting the marker with an explicit user source is ordinary text,
  // not a schedule, and still gets its own request draft.
  t.userMessage('[SCHEDULE REMINDER]\nreminder_prompt_json: "这是我从别处粘贴的"', { sourceKind: 'user', id: 'pasted-marker' });
  const afterPaste = (await t.call({ action: 'list' })).tasks;
  assert.equal(afterPaste.filter((item) => item.kind === 'scheduled').length, 1);
  assert.equal(afterPaste.filter((item) => item.autoDraft === true).length, 1);
  assert.equal(afterPaste.find((item) => item.autoDraft === true).requestMessageId, 'pasted-marker');
  console.log('PASS | draft sources exclude internal notices and scheduled tasks');
}

// 4. A new prompt while another task owns the step creates a queued draft, and
// create(taskId) claims that queued draft without disturbing the holder.
{
  const t = await fresh();
  const old = await t.call({
    action: 'create', title: '旧任务仍在执行', subtasks: [{ title: '旧步骤', doneWhen: '完成旧步骤' }],
  });
  const oldTask = old.tasks[0];
  t.userMessage('新的请求需要排队');
  let tasks = (await t.call({ action: 'list' })).tasks;
  const draft = tasks.find((item) => item.autoDraft === true);
  assert.ok(draft);
  assert.equal(draft.status, 'pending', 'queued draft must not start a second parallel step');
  assert.equal(tasks.find((item) => item.id === oldTask.id).status, 'in_progress');

  await t.call({
    action: 'check', taskId: oldTask.id, subtaskId: oldTask.subtasks[0].id,
    status: 'completed', evidence: '旧步骤已完成',
  });
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.find((item) => item.id === draft.id).status, 'in_progress', 'queued draft starts when the holder completes');

  const claimed = await t.call({
    action: 'create', taskId: draft.id, title: '新的请求', subtasks: [{ title: '新步骤', doneWhen: '完成新步骤' }],
  });
  assert.equal(claimed.tasks.length, 2);
  assert.equal(claimed.tasks.find((item) => item.id === draft.id).title, '新的请求');
  assert.equal(claimed.tasks.find((item) => item.id === draft.id).status, 'in_progress');
  assert.equal(claimed.tasks.find((item) => item.id === oldTask.id).status, 'completed');
  console.log('PASS | queued draft respects single holder and is claimed in place');
}

// 5. Unclassified drafts survive normal turn end and interruption; every new
// message appends its own intake record until it is explicitly triaged/adopted.
{
  const t = await fresh();
  t.userMessage('第一轮没来得及拆解', { id: 'm-first' });
  t.turnStart();
  const first = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(first.autoDraft, true);
  assert.equal(t.turnStopping().length, 1, 'an unplanned draft must still trigger AUTO-CONTINUE');
  assert.match(t.textOf(t.steered[0]), /ORIGINAL REQUEST:\n第一轮没来得及拆解/u);
  assert.match(t.textOf(t.steered[0]), /triage_draft/u);
  t.turnEnd();
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.find((item) => item.id === first.id).status, 'in_progress', 'normal turn end must preserve an awaiting draft');
  assert.equal(tasks.find((item) => item.id === first.id).autoDraft, true);

  t.userMessage('第二轮的新问题', { id: 'm-second' });
  t.turnStart();
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 2, 'the old unclassified request is not pruned when a new one arrives');
  const second = tasks.find((item) => item.id !== first.id);
  assert.equal(second.autoDraft, true);
  assert.equal(second.status, 'pending');
  assert.equal(second.title, '第二轮的新问题');
  assert.equal(second.requestText, '第二轮的新问题');
  assert.equal(second.requestMessageId, 'm-second');

  t.turnEnd('interrupted');
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 2);
  assert.equal(tasks.find((item) => item.id === first.id).autoDraft, true);
  t.userMessage('补充说明：继续处理第二轮', { id: 'm-followup' });
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 3);
  assert.equal(tasks[0].id, first.id, 'intake cards keep visible list order');
  assert.equal(tasks[1].id, second.id);
  const third = tasks[2];
  assert.notEqual(third.id, second.id);
  assert.equal(third.autoDraft, true);
  assert.equal(third.title, '补充说明：继续处理第二轮');
  assert.equal(tasks[1].autoDraftMessageId, 'm-second');

  const claim = await t.call({
    action: 'create', taskId: second.id, title: '第二轮问题处理',
    subtasks: [{ title: '检查原因', doneWhen: '找到原因' }],
  });
  assert.equal(claim.createdTaskId, second.id);
  assert.equal(claim.tasks.length, 3, 'adopting the middle draft preserves the other two records');
  assert.equal(claim.tasks.find((item) => item.id === second.id).autoDraft, false);
  assert.equal(claim.tasks.find((item) => item.id === second.id).status, 'pending');
  console.log('PASS | concurrent drafts stay independent across turn boundaries and interruption');
}

// 6. Triage (not blind claiming): updating existing work keeps the draft until
// it is explicitly archived with an auditable outcome; tool delete is blocked.
{
  const t = await fresh();
  const old = await t.call({
    action: 'create', title: '旧任务仍在执行', subtasks: [{ title: '旧步骤', doneWhen: '完成旧步骤' }],
  });
  const oldTask = old.tasks[0];
  t.userMessage('补充：结果要包含回归证据', { id: 'msg-triage' });
  let rendered = t.render(await t.call({ action: 'list' }));
  let tasks = (await t.call({ action: 'list' })).tasks;
  const draft = tasks.find((item) => item.autoDraft === true);
  assert.ok(draft);
  assert.equal(draft.status, 'pending');
  assert.equal(draft.requestText, '补充：结果要包含回归证据');
  assert.match(rendered, /OPEN REQUEST DRAFTS \(1\)/u);
  assert.match(rendered, /ORIGINAL REQUEST: 补充：结果要包含回归证据/u);
  assert.match(rendered, /triage_draft/u);

  const updated = await t.call({ action: 'update_task', taskId: oldTask.id, title: '旧任务（含补充要求）' });
  assert.equal(updated.ok, true);
  assert.equal(updated.tasks.length, 2, 'updating existing work must not silently turn the draft into a task');
  assert.equal(updated.tasks.find((item) => item.id === draft.id).autoDraft, true);

  const blocked = await t.call({ action: 'delete', taskId: draft.id });
  assert.equal(blocked.ok, false, 'tool delete must not erase an unclassified user request');
  assert.match(blocked.message, /unclassified user request draft cannot be deleted/u);
  assert.equal((await t.call({ action: 'list' })).tasks.length, 2);

  const archived = await t.call({
    action: 'triage_draft', taskId: draft.id, outcome: 'merged', targetTaskId: oldTask.id,
    note: '补充证据要求已并入旧任务标题，下一步核对验收标准',
  });
  assert.equal(archived.ok, true);
  assert.equal(archived.triage.outcome, 'merged');
  assert.equal(archived.triage.targetTaskId, oldTask.id);
  assert.equal(archived.tasks.length, 1, 'archived draft is hidden from the visible snapshot');
  assert.equal(archived.tasks[0].id, oldTask.id);
  assert.equal(archived.tasks[0].title, '旧任务（含补充要求）');
  assert.equal(archived.tasks[0].subtasks.length, 2);
  assert.equal(archived.tasks[0].subtasks[1].status, 'pending');
  assert.match(archived.tasks[0].subtasks[1].title, /补充：结果要包含回归证据/u);
  assert.match(archived.tasks[0].subtasks[1].doneWhen, /补充：结果要包含回归证据/u);
  assert.equal(archived.tasks[0].subtasks[1].sourceDraftId, draft.id);
  assert.equal(archived.tasks[0].subtasks[1].sourceRequestMessageId, 'msg-triage');
  const ledger = t.onDisk().tasks.find((item) => item.id === draft.id);
  assert.equal(ledger.archived, true);
  assert.equal(ledger.autoDraft, false);
  assert.equal(ledger.status, 'completed');
  assert.equal(ledger.triageOutcome, 'merged');
  assert.equal(ledger.triageTargetId, oldTask.id);
  assert.match(ledger.triageNote, /补充证据要求/u);
  assert.equal(ledger.requestText, '补充：结果要包含回归证据');

  t.userMessage('普通问答不应变成长期任务', { id: 'msg-qa' });
  tasks = (await t.call({ action: 'list' })).tasks;
  const qaDraft = tasks.find((item) => item.autoDraft === true);
  assert.ok(qaDraft);
  t.turnEnd();
  tasks = (await t.call({ action: 'list' })).tasks;
  // The merged follow-up is now real pending work on oldTask. At turn end the
  // previous step auto-finalizes and that appended work takes over the holder,
  // so the later qaDraft must wait in the queue rather than jump ahead of it.
  assert.equal(tasks.find((item) => item.id === oldTask.id).subtasks[1].status, 'in_progress',
    'the appended follow-up inherits the holder step at turn end');
  assert.equal(tasks.find((item) => item.id === qaDraft.id).status, 'pending',
    'a later intake draft stays queued behind the reopened merged follow-up');
  assert.equal(tasks.find((item) => item.id === qaDraft.id).archived, false, 'turn end must not close intake work');
  t.turnStart();
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.some((item) => item.id === qaDraft.id), true, 'untriaged draft is retained across turns');
  assert.equal(tasks.find((item) => item.id === qaDraft.id).requestText, '普通问答不应变成长期任务');
  assert.equal(tasks.filter((item) => item.id === oldTask.id).length, 1);
  console.log('PASS | archive-on-merge with audit ledger; no silent delete or turn-end pruning');
}

// 7. The system prompt and tool description teach source-preserving triage.
{
  const t = await fresh();
  const source = fs.readFileSync(PLUGIN, 'utf8');
  assert.match(source, /autoDraft: true/u);
  assert.match(source, /Every genuine user message opens its OWN unclassified intake draft/u);
  assert.match(source, /triage_draft/u);
  assert.match(source, /ORIGINAL REQUEST/u);
  assert.match(source, /Never delete an unclassified draft/u);
  assert.match(t.tool.description, /triage_draft/u);
  assert.match(t.tool.description, /ORIGINAL REQUEST/u);
  console.log('PASS | prompt protocol documents per-message drafts and auditable triage');
}

console.log('AUTO-DRAFT + CLAIM REGRESSION SUITE PASSED');

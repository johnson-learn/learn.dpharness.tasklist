// Regression suite for ordinary conversations that never showed a task card:
// the host publishes a genuine user/message, the plugin must open a visible
// provisional task immediately, and the model's later `create` must claim that
// SAME card instead of appending a duplicate or losing the request.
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
    call, fire, userMessage, turnStart, turnEnd, turnStopping, steered, textOf, sid, dataDir, onDisk,
    render: (value) => tool.output.render({}, value)[0].text,
  };
}

// 1. Ordinary prompt appears immediately, duplicate/retry messages reuse it,
// and create(taskId) claims the same card with a full plan.
{
  const t = await fresh();
  t.userMessage('帮我检查登录问题并修复\n第二行是补充细节', { id: 'msg-one' });
  let list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 1, 'one genuine user prompt must show one task card immediately');
  const draft = list.tasks[0];
  assert.equal(draft.autoDraft, true);
  assert.equal(draft.autoDraftMessageId, 'msg-one');
  assert.equal(draft.title, '帮我检查登录问题并修复');
  assert.equal(draft.status, 'in_progress');
  assert.equal(draft.subtasks.length, 0);
  assert.equal(t.onDisk().tasks[0].autoDraft, true, 'draft provenance must survive persistence');

  t.userMessage('帮我检查登录问题并修复\n第二行是补充细节', { id: 'msg-one' });
  t.userMessage('继续处理上面的登录问题', { id: 'msg-retry', sourceKind: 'retry' });
  list = await t.call({ action: 'list' });
  assert.equal(list.tasks.length, 1, 'replayed or retried delivery must not open another card');
  assert.equal(list.tasks[0].id, draft.id);
  assert.equal(list.tasks[0].title, draft.title, 'a follow-up keeps the original request title');
  assert.equal(list.tasks[0].autoDraftMessageId, 'msg-retry');

  const claimed = await t.call({
    action: 'create',
    taskId: draft.id,
    requestId: 'claim-login-fix',
    title: '修复登录问题',
    notes: '检查并验证登录链路',
    priority: 'high',
    subtasks: [
      { title: '复现登录失败', doneWhen: '得到稳定失败用例' },
      { title: '修复登录逻辑', doneWhen: '失败用例转为通过' },
      { title: '回归验证', doneWhen: '原有登录流程保持通过' },
    ],
  });
  assert.equal(claimed.createdTaskId, draft.id, 'create must return the draft identity');
  assert.equal(claimed.tasks.length, 1, 'claiming must replace the draft in place, not append');
  const task = claimed.tasks[0];
  assert.equal(task.autoDraft, false);
  assert.equal(task.autoDraftMessageId, '');
  assert.equal(task.title, '修复登录问题');
  assert.equal(task.notes, '检查并验证登录链路');
  assert.equal(task.priority, 'high');
  assert.equal(task.subtasks.length, 3);
  assert.equal(task.subtasks[0].status, 'in_progress');
  assert.equal(task.createdAt, draft.createdAt);
  assert.equal(t.onDisk().tasks[0].autoDraft, false);

  const replay = await t.call({
    action: 'create',
    taskId: draft.id,
    requestId: 'claim-login-fix',
    title: '修复登录问题',
    notes: '检查并验证登录链路',
    priority: 'high',
    subtasks: [
      { title: '复现登录失败', doneWhen: '得到稳定失败用例' },
      { title: '修复登录逻辑', doneWhen: '失败用例转为通过' },
      { title: '回归验证', doneWhen: '原有登录流程保持通过' },
    ],
  });
  assert.equal(replay.createdTaskId, draft.id);
  assert.equal(replay.tasks.length, 1, 'lost-response replay stays idempotent after adoption');

  const second = await t.call({
    action: 'create',
    title: '第二个请求',
    subtasks: [{ title: '独立步骤', doneWhen: '完成' }],
  });
  assert.notEqual(second.createdTaskId, draft.id);
  assert.equal(second.tasks.length, 2, 'after a claim, another create must make a new task');
  assert.equal(second.tasks.find((item) => item.id === draft.id).title, '修复登录问题');
  assert.equal(second.tasks.find((item) => item.id === second.createdTaskId).status, 'pending');
  console.log('PASS | ordinary message opens draft, create claims same id without duplicate');
}

// 2. Direct authoring with add_subtask / update_task consumes the draft too;
// a later create can never overwrite authored content.
{
  const t = await fresh();
  t.userMessage('整理发布说明');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  const authored = await t.call({
    action: 'add_subtask',
    taskId: draft.id,
    title: '收集变更',
    doneWhen: '列出全部用户可见变更',
  });
  const edited = authored.tasks[0];
  assert.equal(edited.autoDraft, false);
  assert.equal(edited.subtasks.length, 1);
  assert.equal(edited.subtasks[0].status, 'in_progress');

  const created = await t.call({
    action: 'create',
    title: '另一个任务',
    subtasks: [{ title: '后续工作', doneWhen: '完成后续工作' }],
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
    action: 'create',
    title: '全新任务',
    subtasks: [{ title: '步骤', doneWhen: '可验收' }],
  });
  assert.equal(created2.tasks.length, 2);
  assert.equal(created2.tasks.find((item) => item.id === draft2.id).title, '用户手动改过的标题');
  console.log('PASS | add_subtask and update_task claim draft before any create');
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
  // not a schedule, and still gets a draft card.
  t.userMessage('[SCHEDULE REMINDER]\nreminder_prompt_json: "这是我从别处粘贴的"', { sourceKind: 'user' });
  const afterPaste = (await t.call({ action: 'list' })).tasks;
  assert.equal(afterPaste.filter((item) => item.kind === 'scheduled').length, 1);
  assert.equal(afterPaste.filter((item) => item.autoDraft === true).length, 1);
  console.log('PASS | draft sources exclude internal notices and scheduled tasks');
}

// 4. A new prompt while another task owns the step creates a queued draft, and
// create(taskId) claims that queued draft without disturbing the holder.
{
  const t = await fresh();
  const old = await t.call({
    action: 'create',
    title: '旧任务仍在执行',
    subtasks: [{ title: '旧步骤', doneWhen: '完成旧步骤' }],
  });
  const oldTask = old.tasks[0];
  t.userMessage('新的请求需要排队');
  let tasks = (await t.call({ action: 'list' })).tasks;
  const draft = tasks.find((item) => item.autoDraft === true);
  assert.ok(draft);
  assert.equal(draft.status, 'pending', 'queued draft must not start a second parallel step');
  assert.equal(tasks.find((item) => item.id === oldTask.id).status, 'in_progress');

  await t.call({
    action: 'check',
    taskId: oldTask.id,
    subtaskId: oldTask.subtasks[0].id,
    status: 'completed',
    evidence: '旧步骤已完成',
  });
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.find((item) => item.id === draft.id).status, 'in_progress', 'queued draft starts when the holder completes');

  const claimed = await t.call({
    action: 'create',
    taskId: draft.id,
    title: '新的请求',
    subtasks: [{ title: '新步骤', doneWhen: '完成新步骤' }],
  });
  assert.equal(claimed.tasks.length, 2);
  assert.equal(claimed.tasks.find((item) => item.id === draft.id).title, '新的请求');
  assert.equal(claimed.tasks.find((item) => item.id === draft.id).status, 'in_progress');
  assert.equal(claimed.tasks.find((item) => item.id === oldTask.id).status, 'completed');
  console.log('PASS | queued draft respects single holder and is claimed in place');
}

// 5. Unclaimed normal-turn draft is cancelled and dropped at the next turn,
// while an interrupted draft is reused and steered rather than stranding work.
{
  const t = await fresh();
  t.userMessage('第一轮没来得及拆解');
  t.turnStart();
  const first = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(first.autoDraft, true);
  assert.equal(t.turnStopping().length, 1, 'an unplanned draft must still trigger AUTO-CONTINUE');
  t.turnEnd();
  let tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.find((item) => item.id === first.id).status, 'cancelled', 'unclaimed planless draft is not falsely completed');

  t.userMessage('第二轮的新问题');
  t.turnStart();
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1, 'old cancelled draft is pruned when the next turn starts');
  const second = tasks[0];
  assert.equal(second.autoDraft, true);
  assert.notEqual(second.id, first.id);
  assert.equal(second.status, 'in_progress');

  t.turnEnd('interrupted');
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.find((item) => item.id === second.id).status, 'in_progress');
  assert.equal(tasks.find((item) => item.id === second.id).autoDraft, true);
  t.userMessage('补充说明：继续处理第二轮', { id: 'msg-followup' });
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, second.id, 'interrupted draft is reused by the next user message');
  assert.equal(tasks[0].title, '第二轮的新问题');
  assert.equal(tasks[0].autoDraftMessageId, 'msg-followup');

  const claim = await t.call({
    action: 'create',
    title: '第二轮问题处理',
    subtasks: [{ title: '检查原因', doneWhen: '找到原因' }],
  });
  assert.equal(claim.createdTaskId, second.id);
  assert.equal(claim.tasks.length, 1);
  console.log('PASS | unclaimed draft lifecycle: cancel, prune, reuse after interruption');
}

// 6. Triage (not blind claiming): a queued draft is clearly reported as an
// inbox placeholder; updating existing work keeps the draft removable; a draft
// left untouched behind another holder is cancelled at normal turn end and
// pruned on the next turn instead of accumulating as a fake task.
{
  const t = await fresh();
  const old = await t.call({
    action: 'create',
    title: '旧任务仍在执行',
    subtasks: [{ title: '旧步骤', doneWhen: '完成旧步骤' }],
  });
  const oldTask = old.tasks[0];
  t.userMessage('补充：结果要包含回归证据', { id: 'msg-triage' });
  let rendered = t.render(await t.call({ action: 'list' }));
  let tasks = (await t.call({ action: 'list' })).tasks;
  const draft = tasks.find((item) => item.autoDraft === true);
  assert.ok(draft);
  assert.equal(draft.status, 'pending');
  assert.match(rendered, /INBOX DRAFTS \(1\)/u);
  assert.match(rendered, /delete the draft placeholder/u);
  assert.match(rendered, /Never duplicate its text as a new task or ask the user to claim it/u);

  const updated = await t.call({
    action: 'update_task',
    taskId: oldTask.id,
    title: '旧任务（含补充要求）',
  });
  assert.equal(updated.tasks.length, 2, 'updating existing work must not silently turn the draft into a task');
  assert.equal(updated.tasks.find((item) => item.id === draft.id).autoDraft, true);
  const dismissed = await t.call({ action: 'delete', taskId: draft.id });
  assert.equal(dismissed.tasks.length, 1, 'deleting the draft placeholder must leave only the updated task');
  assert.equal(dismissed.tasks[0].id, oldTask.id);
  assert.equal(dismissed.tasks[0].title, '旧任务（含补充要求）');
  assert.equal(dismissed.tasks[0].subtasks.length, 1);

  t.userMessage('普通问答不应变成任务', { id: 'msg-qa' });
  tasks = (await t.call({ action: 'list' })).tasks;
  const qaDraft = tasks.find((item) => item.autoDraft === true);
  assert.ok(qaDraft);
  t.turnEnd();
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(
    tasks.find((item) => item.id === qaDraft.id).status,
    'cancelled',
    'an untouched draft queued behind a holder must be cancelled at normal turn end',
  );
  t.turnStart();
  tasks = (await t.call({ action: 'list' })).tasks;
  assert.equal(tasks.some((item) => item.autoDraft === true), false, 'stale draft is pruned on the next turn start');
  assert.equal(tasks.length, 1, 'only the real existing task remains');
  console.log('PASS | inbox draft triage: update existing + delete placeholder; untouched queued draft auto-pruned');
}

// 7. The system prompt and tool description teach triage without unnecessary tasks.
{
  const t = await fresh();
  // The text is stable in source; checking through the persisted tool registration
  // is intentionally omitted because the tool object is captured by fresh().
  const source = fs.readFileSync(PLUGIN, 'utf8');
  assert.match(source, /autoDraft: true/u);
  assert.match(source, /temporary inbox draft/u);
  assert.match(source, /Never leave a copied\/untouched draft behind/u);
  assert.match(source, /delete the draft placeholder/u);
  console.log('PASS | prompt protocol documents triage of the auto-draft');
}

console.log('AUTO-DRAFT + CLAIM REGRESSION SUITE PASSED');

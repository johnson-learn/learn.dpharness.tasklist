// Regression for the real session-4f608c77 incident: a request for a
// comprehensive, multi-source 6G progress analysis ran 13 web searches/fetches
// under an unclassified intake draft and was then labelled "answered". The
// direct-answer path is a fast path for one simple atomic question, not a way
// to bypass task decomposition for research or reports.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-direct-answer-scope-'));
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
  let prompt = '';
  const ctx = {
    effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d(); }; },
    on(name, handler) { const list = handlers.get(name) || []; list.push(handler); handlers.set(name, list); return () => {}; },
    tools: { register(def) { tool = def; return () => {}; } },
    webServer: { register: () => () => {} },
    systemPrompt: { section(def) { prompt = def.text; return () => {}; } },
    get() { return undefined; },
  };
  const mod = await import(pathToFileURL(PLUGIN).href + '?directAnswerScope=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-direct-answer-scope-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  let messageSeq = 0;
  const userMessage = (text) => {
    messageSeq += 1;
    fire({
      type: 'user/message',
      data: {
        source: { kind: 'user' },
        message: { id: 'm' + messageSeq, source: { kind: 'user' }, content: [{ type: 'text', text }] },
      },
    });
  };
  const assistant = (content) => fire({ type: 'assistant/message', data: { message: { role: 'assistant', content } } });
  const deliverAnswer = (text) => assistant([{ type: 'text', text }]);
  const textOf = (message) => (Array.isArray(message?.content) ? message.content : [])
    .map((part) => (part?.type === 'text' ? part.text : '')).join('\n');
  // Exercise the plugin's tools/post-execute hook exactly like a real tool
  // result. `parent !== undefined` models a nested/child call and must not count.
  const postExecute = async (name, { parent } = {}) => {
    let output;
    for (const fn of handlers.get('tools/post-execute') || []) {
      output = await fn(
        { agent: { id: sid }, name, parent },
        {},
        async () => ({ additionalContexts: [] }),
      );
    }
    return (output?.additionalContexts || []).map(textOf).join('\n');
  };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  return { tool, prompt, call, userMessage, deliverAnswer, postExecute, onDisk };
}

const researchSubtasks = [
  { title: '界定调研范围', doneWhen: '列出需要覆盖的议题、来源类型与时间范围' },
  { title: '检索并核验多来源资料', doneWhen: '给出带来源和关键事实的记录' },
  { title: '比较分析并形成报告', doneWhen: '交付结构清晰、结论有据的完整报告' },
]

// A. Real incident analogue: thirteen research calls stay under the
// unclassified draft. The fast path is blocked both by guidance and by a hard
// refusal, and create(taskId) turns the same draft into a real checkable plan.
{
  const t = await fresh();
  t.userMessage('调研6G最新技术进展并做横向比较，给出综合分析和建议');
  let listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks.length, 1);
  const draft = listed.tasks[0];
  assert.equal(draft.autoDraft, true);
  assert.equal(draft.intakeToolCalls, 0);
  assert.equal(draft.directAnswerRevoked, false);

  // Child tools belong to a parent call and are not counted separately.
  await t.postExecute('web_fetch', { parent: { name: 'parallel_tool' } });
  let afterChild = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(afterChild.intakeToolCalls, 0, 'nested tool calls must not double-count');

  for (let i = 1; i <= 2; i += 1) {
    const notice = await t.postExecute(i === 1 ? 'web_search' : 'web_fetch');
    assert.match(notice, /DIRECT_ANSWER_BLOCKED/u, `explicit research deliverable is already ineligible after call ${i}`);
    assert.match(notice, /explicitly asks for analysis, research, comparison, or a report deliverable/u);
  }
  let afterTwo = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(afterTwo.intakeToolCalls, 2);
  assert.equal(afterTwo.directAnswerRevoked, false);

  const third = await t.postExecute('web_search');
  assert.match(third, /DIRECT_ANSWER_BLOCKED/u, 'third call injects an immediate budget stop notice');
  assert.match(third, /3 non-task tool calls/u);
  assert.match(third, /create\(taskId\)|"action":"create"/u);
  // A real incident ran 13 calls before trying to close the draft as answered.
  for (let i = 4; i <= 13; i += 1) await t.postExecute(i <= 10 ? 'web_search' : 'web_fetch');
  listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks[0].intakeToolCalls, 13);
  const rendered = t.tool.output.render({}, listed)[0].text;
  assert.match(rendered, /13\/2 non-task tool call\(s\) used/u);
  assert.match(rendered, /FAST PATH BLOCKED/u);
  assert.match(t.tool.description, /ACTION ROUTING \(runtime-enforced\)/u, 'tool description exposes the enforced scope');
  assert.match(t.prompt, /direct answer vs formal task \(hard rule\)/u);
  assert.match(t.prompt, /multi-source or cross-entity comparison/u);
  assert.match(t.prompt, /triage_draft outcome \\?"answered\\?" is refused/u);
  assert.match(t.prompt, /ANY non-task tool before delivering the reply/u);
  assert.match(t.tool.parameters.properties.outcome.description, /ONLY a fast-path.*at most 2 non-task tool calls/u);

  const before = JSON.stringify(t.onDisk().tasks);
  const refused = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '直接写长答' });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /Cannot triage_draft as "answered"/u);
  assert.match(refused.message, /simple direct-answer budget of 2|exceeding/u);
  assert.match(refused.message, /create/u);
  assert.equal(JSON.stringify(t.onDisk().tasks), before, 'refusal leaves the draft untouched');

  const adopted = await t.call({
    action: 'create', taskId: draft.id, title: '6G最新技术进展综合分析', subtasks: researchSubtasks,
  });
  assert.equal(adopted.ok, true);
  assert.equal(adopted.createdTaskId, draft.id, 'adopts the original request draft in place');
  assert.equal(adopted.tasks.length, 1);
  const plan = adopted.tasks[0];
  assert.equal(plan.autoDraft, false);
  assert.equal(plan.triageOutcome, 'created');
  assert.equal(plan.archived, false);
  assert.equal(plan.intakeToolCalls, 13, 'the earlier research work remains recorded for audit');
  assert.equal(plan.status, 'in_progress');
  assert.equal(plan.subtasks.length, 3);
  assert.deepEqual(plan.subtasks.map((s) => s.status), ['in_progress', 'pending', 'pending']);
  console.log('PASS | multi-source research over direct-answer budget is refused, then adopted as a checkable plan');
}

// B. Even after an early answered classification (within two calls), doing
// more research revokes the fast path. The card is never delivered/archived,
// the revocation is durable, a retry of answered is refused, and create can
// still rescue the same request with a concrete plan.
{
  const t = await fresh();
  t.userMessage('先查一下今天南京天气，再查一下南昌天气');
  let draft = (await t.call({ action: 'list' })).tasks[0];
  await t.postExecute('web_search');
  await t.postExecute('web_fetch');
  const early = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '错误地提前走快速答复' });
  assert.equal(early.ok, true);
  assert.equal(early.triage.pending, true);
  assert.equal(t.onDisk().tasks[0].replyPending, true);

  const revoked = await t.postExecute('web_search');
  assert.match(revoked, /DIRECT_ANSWER_REVOKED/u);
  assert.match(revoked, /has been revoked and the request is again unclassified/u);
  assert.match(revoked, /create/u);
  const afterRevoke = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(afterRevoke.autoDraft, true, 'revoked fast path is again an unclassified draft');
  assert.equal(afterRevoke.archived, false, 'it was not archived as answered');
  assert.equal(afterRevoke.replyPending, false);
  assert.equal(afterRevoke.replyDeliveredAt, null);
  assert.equal(afterRevoke.triageOutcome, '');
  assert.equal(afterRevoke.triageNote, '');
  assert.equal(afterRevoke.triageAt, null);
  assert.equal(afterRevoke.directAnswerRevoked, true);
  assert.equal(afterRevoke.intakeToolCalls, 3);
  assert.equal(afterRevoke.replyDeliveredAt, null);
  assert.equal(afterRevoke.status, 'in_progress');
  const diskRevoked = t.onDisk().tasks[0];
  assert.equal(diskRevoked.directAnswerRevoked, true);
  assert.equal(diskRevoked.triageOutcome, '');
  assert.equal(t.tool.output.render({}, { tasks: [afterRevoke] })[0].text.includes('FAST PATH BLOCKED'), true);

  const refused = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '尝试重新标记' });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /revoked after 3 non-task tool call/u);
  assert.equal(t.onDisk().tasks[0].archived, false);
  const adopted = await t.call({ action: 'create', taskId: draft.id, title: '南京天气与6G多来源分析', subtasks: researchSubtasks });
  assert.equal(adopted.ok, true);
  assert.equal(adopted.createdTaskId, draft.id);
  assert.equal(adopted.tasks[0].autoDraft, false);
  assert.equal(adopted.tasks[0].subtasks.length, 3);
  assert.equal(adopted.tasks[0].directAnswerRevoked, true, 'revocation evidence is retained after adoption');
  console.log('PASS | working past an early answered classification revokes it and forces formal decomposition');
}

// C. Preserve the intended quick path: a simple atomic question with no tools
// can still be answered once, delivered, and retained as a completed history
// record.
{
  const t = await fresh();
  t.userMessage('钢笔有什么优点？');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  const fast = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '稳定常识的直接问答，无需工具' });
  assert.equal(fast.ok, true);
  assert.equal(fast.triage.pending, true);
  t.deliverAnswer('钢笔书写顺滑、可更换墨水，适合长时间手写。');
  const listed = await t.call({ action: 'list' });
  assert.equal(listed.tasks.length, 1);
  const record = listed.tasks[0];
  assert.equal(record.archived, false);
  assert.equal(record.autoDraft, false);
  assert.equal(record.status, 'completed');
  assert.equal(record.triageOutcome, 'answered');
  assert.equal(record.replyPending, false);
  assert.ok(record.replyDeliveredAt > 0);
  assert.equal(record.intakeToolCalls, 0);
  assert.equal(record.directAnswerRevoked, false);
  console.log('PASS | zero-tool atomic Q&A still uses the fast path and remains visible as history');
}

// D. Audit/loading defaults for old state and unblocked task-tool calls: the
// task tool itself never counts as research, and nested tool calls are ignored.
{
  const t = await fresh();
  t.userMessage('请只查今天南京天气');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  await t.postExecute('task_window');
  await t.postExecute('web_search');
  await t.postExecute('web_search');
  const atBudget = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(atBudget.intakeToolCalls, 2);
  assert.equal(t.tool.output.render({}, { tasks: [atBudget] })[0].text.includes('FAST PATH BLOCKED'), false);
  const allowed = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '两次查询足够' });
  assert.equal(allowed.ok, true);
  console.log('PASS | task-tool calls do not consume the direct-answer budget and a two-call quick lookup remains allowed');
}

// E. Zero tool calls is not a loophole for an explicit report/synthesis
// deliverable: the conservative request-text gate refuses answered and keeps
// the draft open for create(taskId), while the same path remains open to a
// genuinely simple question.
{
  const t = await fresh();
  t.userMessage('请就全球6G技术最新进展做一份综合分析和研究报告，并给出后续建议');
  const draft = (await t.call({ action: 'list' })).tasks[0];
  assert.equal(draft.intakeToolCalls, 0);
  const refused = await t.call({ action: 'triage_draft', taskId: draft.id, outcome: 'answered', note: '想凭记忆直接写长答' });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /explicitly asks for analysis, research, comparison, or a report deliverable/u);
  assert.equal(t.onDisk().tasks[0].autoDraft, true);
  assert.equal(t.onDisk().tasks[0].archived, false);
  const adopted = await t.call({ action: 'create', taskId: draft.id, title: '全球6G技术进展综合研究', subtasks: researchSubtasks });
  assert.equal(adopted.ok, true);
  assert.equal(adopted.tasks[0].subtasks.length, 3);
  assert.deepEqual(adopted.tasks[0].subtasks.map((s) => s.status), ['in_progress', 'pending', 'pending']);
  console.log('PASS | zero-tool explicit comprehensive report request is routed to create(taskId), not answered');
}

console.log('DIRECT ANSWER SCOPE REGRESSION SUITE PASSED');

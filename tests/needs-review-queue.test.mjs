// A manual task in needs_review still owes review debt, not a user pause.
// When it is the next row and still has pending subtasks, losing the holder must
// resume it instead of stopping the queue or letting later pending work jump ahead.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = process.env.TWP_HOST_PLUGIN || fileURLToPath(new URL('../index.js', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-needs-review-queue-'));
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
  const mod = await import(pathToFileURL(PLUGIN).href + '?needsReviewQueue=' + seq + '-' + Date.now());
  mod.apply(ctx, {});
  const sid = 'session-needs-review-queue-' + seq;
  const exec = { agent: { id: sid }, signal: { throwIfAborted() {} } };
  const call = (args) => tool.execute(args, exec);
  const fire = (event) => { for (const fn of handlers.get('session/event') || []) fn({ id: sid }, event); };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  return { sid, call, fire, onDisk };
}

async function create(t, title) {
  const result = await t.call({
    action: 'create', requestId: `req-${title}`, title,
    subtasks: [{ title: `work-${title}`, doneWhen: `complete-${title}` }],
  });
  assert.equal(result.ok, true, result.message);
  return result.createdTaskId;
}

// 1. Deleting the only holder wakes the next needs_review task that still has work.
{
  const t = await fresh();
  const aId = await create(t, 'A-holder');
  const bId = await create(t, 'B-review-next');
  let state = await t.call({ action: 'set_status', taskId: bId, status: 'needs_review' });
  assert.equal(state.ok, true, state.message);
  assert.equal(state.tasks.find((x) => x.id === bId).status, 'needs_review');
  state = await t.call({ action: 'delete', taskId: aId });
  assert.equal(state.ok, true, state.message);
  assert.equal(state.tasks.some((x) => x.id === aId), false);
  const b = state.tasks.find((x) => x.id === bId);
  assert.equal(b.status, 'in_progress', 'review-only successor must take the released step');
  assert.equal(b.parked, false);
  assert.equal(b.subtasks.filter((x) => x.status === 'in_progress').length, 1);
  assert.equal(state.tasks.filter((x) => x.status === 'in_progress').length, 1);
  const disk = t.onDisk().tasks.filter((x) => x.sessionId === t.sid).find((x) => x.id === bId);
  assert.equal(disk.status, 'in_progress');
  assert.equal(disk.subtasks[0].status, 'in_progress');
  console.log('PASS | deleting holder resumes earlier needs_review task instead of stopping queue');
}

// 2. A later pending task must not jump over an earlier needs_review task when the holder completes.
{
  const t = await fresh();
  const aId = await create(t, 'A-holder');
  const bId = await create(t, 'B-review-before-C');
  const cId = await create(t, 'C-pending-after');
  let state = await t.call({ action: 'set_status', taskId: bId, status: 'needs_review' });
  assert.equal(state.ok, true, state.message);
  const a = state.tasks.find((x) => x.id === aId);
  state = await t.call({ action: 'check', taskId: aId, subtaskId: a.subtasks[0].id, status: 'completed', evidence: 'done' });
  assert.equal(state.ok, true, state.message);
  const b = state.tasks.find((x) => x.id === bId);
  assert.equal(b.status, 'in_progress', 'earlier needs_review row runs before a later pending row');
  assert.equal(b.subtasks[0].status, 'in_progress');
  assert.equal(state.tasks.find((x) => x.id === cId).status, 'pending');
  assert.equal(state.tasks.filter((x) => x.status === 'in_progress').length, 1);
  state = await t.call({ action: 'check', taskId: bId, subtaskId: b.subtasks[0].id, status: 'completed', evidence: 'done' });
  assert.equal(state.ok, true, state.message);
  assert.equal(state.tasks.find((x) => x.id === cId).status, 'in_progress');
  console.log('PASS | completion resumes earlier needs_review task before later pending work');
}

// 3. Scheduled occurrences keep their own lifecycle; a finished needs_review run is not re-armed by a read.
{
  const t = await fresh();
  t.fire({
    type: 'user/message',
    data: {
      source: { kind: 'schedule' },
      message: {
        id: `${t.sid}-scheduled-1`,
        source: { kind: 'schedule' },
        content: [{ type: 'text', text: '[SCHEDULE REMINDER]\nreminder_prompt_json: "检查项目"\nschedule_id_json: "sched-1"\noccurrence_at: "2026-12-31T02:00:00.000Z"' }],
      },
    },
  });
  let state = await t.call({ action: 'list' });
  const scheduled = state.tasks.find((x) => x.kind === 'scheduled');
  assert.ok(scheduled);
  state = await t.call({ action: 'set_status', taskId: scheduled.id, status: 'needs_review' });
  assert.equal(state.ok, true, state.message);
  state = await t.call({ action: 'list' });
  assert.equal(state.tasks.find((x) => x.id === scheduled.id).status, 'needs_review');
  assert.equal(state.tasks.filter((x) => x.status === 'in_progress').length, 0);
  console.log('PASS | scheduled needs_review run is not auto-promoted before its next occurrence');
}

console.log('NEEDS-REVIEW QUEUE REGRESSION SUITE PASSED');

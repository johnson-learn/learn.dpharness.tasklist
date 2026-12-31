import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/**
 * Host half of 任务弹窗.
 *
 * It owns the durable task state, the HTTP route the browser page uses, and the
 * `task_window` agent tool. The browser never writes localStorage: the profile
 * file is the single source of truth, so the page, the agent tool, and a
 * reloaded GUI all see the same task list.
 */

export const inject = ['tools', 'webServer', 'systemPrompt']

const API_PREFIX = '/task-window-popup/api'
const TOOL_NAME = 'task_window'
const STATUSES = ['pending', 'in_progress', 'needs_review', 'completed', 'cancelled']
const SUBTASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled']
const PRIORITIES = ['high', 'medium', 'low']
const OPTION_IDS = ['complete', 'continue', 'defer', 'cancel', 'custom']
// 6: the replay ledgers became key maps (`createKeys`, per-task `requestKeys`)
// instead of capacity-windowed arrays. Loading still migrates v5 arrays, so a
// rollback to an older build degrades to "no idempotency" rather than corrupting.
const STATE_VERSION = 6
const SELF_STATE_SOURCE_KIND = 'task-window-popup'
const SELF_STATE_OVERDUE_CALLS = 8
const SELF_STATE_SUMMARY = 'Task self-state'
const SCHEDULED_NOTES_PREFIX = '[scheduled-run'
// DSH writes this exact origin line between the reminder marker and the payload
// (SCHEDULED_MESSAGE_FRAMING); framing detection requires it verbatim.
const SCHEDULED_MESSAGE_FRAMING = 'This is a scheduled message from the user'
const SCHEDULED_MIN_SUBTASKS = 3
const MAX_SUBTASKS = 100
// An idempotency key is honoured forever, so the durable records are maps keyed
// by the key itself, never a bounded list. A list with a capacity window silently
// forgets keys once it rolls over: a retried request then looks new, which either
// resurrects a subtask the user deleted or duplicates a task. Capacity limits are
// deliberately absent here; only an explicit delete or clear removes a key.
// A notice every tool result costs tokens on every call; pay only when the
// state actually changed or the self-check went overdue.
const SELF_STATE_RECHECK_CALLS = 3

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function profileDirFromArgv() {
  for (const arg of process.argv.slice(1)) {
    if (typeof arg !== 'string' || arg === '' || !isAbsolute(arg) || !isDirectory(arg)) continue
    try {
      const manifest = JSON.parse(readFileSync(join(arg, 'package.json'), 'utf8'))
      if (manifest !== null && typeof manifest === 'object' && manifest.dsh && manifest.dsh.profile) {
        return arg
      }
    } catch {
      // Not a DSH profile directory.
    }
  }
  return ''
}

function resolveDataDir(config) {
  const configured =
    config !== null && config !== undefined && typeof config.dataDir === 'string'
      ? config.dataDir.trim()
      : ''
  if (configured !== '') return configured
  const explicit = typeof process.env.DSH_TASK_WINDOW_DATA_DIR === 'string'
    ? process.env.DSH_TASK_WINDOW_DATA_DIR.trim()
    : ''
  if (explicit !== '') return explicit
  if (typeof process.env.DSH_PROFILE_DIR === 'string' && isDirectory(process.env.DSH_PROFILE_DIR)) {
    return join(process.env.DSH_PROFILE_DIR, 'plugin-data', 'task-window-popup')
  }
  // DSH passes its profile directory as a Host process argument. This avoids
  // depending on an environment variable that the Desktop Host may not export.
  const profileDir = profileDirFromArgv()
  if (profileDir !== '') return join(profileDir, 'plugin-data', 'task-window-popup')
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== '') {
    return join(process.env.DSH_HOME.trim(), 'plugin-data', 'task-window-popup')
  }
  return join(homedir(), '.dsh', 'task-window-popup')
}

let dataDir = ''
let dataFile = ''
let legacyDataFile = join(homedir(), '.dsh', 'task-window-popup', 'tasks.json')
let state = { version: STATE_VERSION, tasks: [], createKeys: {}, updatedAt: 0 }
// A DSH desktop window is its own Host process. Several windows can therefore
// have the same profile's tasks.json open at once. Every state transaction
// takes this cross-process lock, reloads the newest on-disk snapshot, applies
// its change and atomically writes it back. Without that, the last window to
// save wins and every task created by another window disappears.
let stateLockDepth = 0
const stateLockWait = new Int32Array(new SharedArrayBuffer(4))
const STATE_LOCK_TIMEOUT_MS = 8000
const STATE_LOCK_STALE_MS = 30000

function acquireStateLock() {
  if (stateLockDepth > 0) {
    stateLockDepth += 1
    return
  }
  if (dataFile === '') throw new Error('Task state is not initialized.')
  mkdirSync(dataDir, { recursive: true })
  const lockPath = `${dataFile}.lock`
  const deadline = Date.now() + STATE_LOCK_TIMEOUT_MS
  let delay = 8
  while (true) {
    try {
      writeFileSync(
        lockPath,
        JSON.stringify({ pid: process.pid, createdAt: Date.now(), nonce: randomUUID() }),
        { encoding: 'utf8', flag: 'wx' },
      )
      stateLockDepth = 1
      return
    } catch (error) {
      if (!error || typeof error !== 'object' || error.code !== 'EEXIST') {
        throw new Error(`Cannot acquire task state lock: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    let stale = false
    try {
      const raw = readFileSync(lockPath, 'utf8')
      let info = null
      try {
        info = JSON.parse(raw)
      } catch {
        info = null
      }
      const created = info && Number(info.createdAt)
      if (Number.isFinite(created) && Date.now() - created > STATE_LOCK_STALE_MS) stale = true
      const pid = info && Number(info.pid)
      if (!stale && Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
        try {
          process.kill(pid, 0)
        } catch (probe) {
          if (probe && probe.code === 'ESRCH') stale = true
        }
      }
      if (!stale && (!info || !Number.isFinite(created))) {
        try {
          if (Date.now() - statSync(lockPath).mtimeMs > STATE_LOCK_STALE_MS) stale = true
        } catch {
          // The holder may have released it between our reads; simply retry.
        }
      }
    } catch (probe) {
      if (probe && probe.code === 'ENOENT') continue
    }
    if (stale) {
      try {
        unlinkSync(lockPath)
      } catch {
        // Another waiter may already have recovered the stale lock.
      }
      continue
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for task state lock ${lockPath}`)
    }
    Atomics.wait(stateLockWait, 0, 0, delay)
    delay = Math.min(delay * 2, 150)
  }
}

function releaseStateLock() {
  if (stateLockDepth <= 0) return
  stateLockDepth -= 1
  if (stateLockDepth > 0) return
  try {
    unlinkSync(`${dataFile}.lock`)
  } catch (error) {
    if (!error || typeof error !== 'object' || error.code !== 'ENOENT') {
      console.error('[task-window-popup] failed to release task state lock:', error)
    }
  }
}

function adoptStateSettings() {
  const persisted = normalizeSettings(state.settings, {
    noticeMode,
    noticeEvery,
    normalEvery,
    noticePreset,
  })
  noticeMode = persisted.noticeMode
  noticeEvery = persisted.noticeEvery
  normalEvery = persisted.normalEvery
  noticePreset = persisted.noticePreset
  state.settings = { ...persisted }
}

function refreshStateFromDiskLocked() {
  if (loadError !== '') return false
  const primary = readStateFile(dataFile)
  if (primary.state !== null) {
    state = primary.state
    adoptStateSettings()
    return true
  }
  if (primary.missing === true) return false
  const loaded = loadState()
  if (loaded.recoveredFrom !== '') {
    state = loaded.state
    adoptStateSettings()
    recoveredFrom = loaded.recoveredFrom
    recoveryNotice = loaded.error
    loadError = ''
    try {
      saveState()
      return true
    } catch (error) {
      loadError =
        `${loaded.error}; recovered state could not be written: ` +
        (error instanceof Error ? error.message : String(error))
      return false
    }
  }
  // Never replace healthy in-memory tasks with an unreadable file's empty
  // fallback. Applying a mutation is refused until the corruption is repaired
  // (initializeState has the same no-overwrite rule for a fresh startup).
  loadError = loaded.error
  return false
}

function withStateTransaction(fn) {
  acquireStateLock()
  try {
    refreshStateFromDiskLocked()
    return fn()
  } finally {
    releaseStateLock()
  }
}
// Read-only snapshot access. If the data directory itself is unusable (for
// example a configured dataDir points at a regular file), the host must still
// activate and serve a degraded snapshot with loadError instead of throwing out
// of apply() or out of every UI poll. Mutating paths stay strict and reject the
// write before touching state.
function withStateRead(fn) {
  try {
    acquireStateLock()
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error)
    return fn()
  }
  try {
    refreshStateFromDiskLocked()
    return fn()
  } finally {
    releaseStateLock()
  }
}
let loadError = ''
// A migration or backup recovery is informational, not a failure: it must not
// keep painting an error banner (or inject DATA WARNING) forever.
let recoveryNotice = ''
const lastNotice = new Map()
let recoveredFrom = ''
const lastTouchedTask = new Map()
// Self-state notices are the plugin's largest recurring token cost. "throttled"
// (default) injects on state change, when self-check goes overdue, and every few
// calls; "always" restores the old one-per-result behaviour; "off" disables them.
let noticeMode = 'throttled'
// How many unchanged tool calls may pass between periodic self-state notices.
let noticeEvery = SELF_STATE_RECHECK_CALLS
// The "default" preset is the only tier whose interval the user may edit; it is
// persisted so a custom value survives a restart.
let normalEvery = SELF_STATE_RECHECK_CALLS
// The tier the user last selected. This is stored explicitly because a retuned
// default can share its interval with another tier, and identity must not depend
// on that collision.
let noticePreset = 'normal'
// Whether a turn whose plan still has untouched subtasks asks the loop to run
// another step instead of closing. DSH exposes exactly one supported hook for
// this: `agent/turn-stopping` fires after the model owes no further response and
// before the turn boundary commits; a listener that steers puts another message
// on the next-step inbox and the loop keeps going (agent-loop: after dispatch it
// breaks the turn only while `inbox.nextStep.length === 0`). Without this a turn
// that ends with `2.2` running and `2.3` pending simply stops, which is the bug
// the user reported as "还有任务没完成，怎么停了".
let autoContinue = true
// How many times one turn may be steered to continue. The cap keeps a model that
// never finishes its own plan from looping forever, and a plan that legitimately
// needs more than this is a sign the plan itself wants splitting.
const AUTO_CONTINUE_LIMIT = 8
const AUTO_CONTINUE_SOURCE_KIND = 'task-window-popup/continue'
const autoContinueCount = new Map()

// Ordered from the quietest throttled preset to the loudest, then off/always.
// "normal" is the default tier and the only one whose interval is user-editable,
// so its interval is resolved at call time from `normalEvery`.
const NOTICE_PRESETS = [
  { id: 'low', noticeMode: 'throttled', noticeEvery: 7, editable: false },
  { id: 'medium', noticeMode: 'throttled', noticeEvery: 5, editable: false },
  { id: 'normal', noticeMode: 'throttled', noticeEvery: 3, editable: true },
  { id: 'high', noticeMode: 'throttled', noticeEvery: 2, editable: false },
  { id: 'off', noticeMode: 'off', noticeEvery: 3, editable: false },
  { id: 'always', noticeMode: 'always', noticeEvery: 3, editable: false },
]

function presetInterval(preset) {
  if (preset === undefined) return SELF_STATE_RECHECK_CALLS
  return preset.editable === true ? normalEvery : preset.noticeEvery
}

function settingsForPreset(preset) {
  return {
    noticeMode: preset.noticeMode,
    noticeEvery: presetInterval(preset),
    normalEvery,
    // The selected tier must be stored, not re-derived from the interval: once the
    // user retunes "normal" to 5 it collides with "medium" (also 5), and matching by
    // interval would report the wrong tier and make the cycle button appear stuck.
    noticePreset: preset.id,
  }
}

// Aliases keep states written by earlier versions loadable.
const NOTICE_PRESET_ALIASES = {
  off: 'off',
  low: 'low',
  medium: 'medium',
  mid: 'medium',
  normal: 'normal',
  default: 'normal',
  high: 'high',
  always: 'always',
  every: 'always',
  max: 'always',
}

function findNoticePreset(id) {
  const key = typeof id === 'string' ? id.trim().toLowerCase() : ''
  const canonical = NOTICE_PRESET_ALIASES[key]
  return canonical === undefined ? undefined : NOTICE_PRESETS.find((item) => item.id === canonical)
}

// Recover a tier name for settings written before `noticePreset` existed.
// 0.3.0 shipped low=6, so a stored interval that no current tier declares must
// still resolve to the tier the user actually chose instead of "normal".
const LEGACY_PRESET_INTERVALS = { 6: 'low' }

function inferNoticePreset(mode, every, normal) {
  if (mode === 'off') return 'off'
  if (mode === 'always') return 'always'
  // A retuned default keeps its identity: it is the only editable tier and its
  // interval is the one that actually runs.
  if (Number(normal) !== SELF_STATE_RECHECK_CALLS && Number(every) === Number(normal)) return 'normal'
  const match = NOTICE_PRESETS.find(
    (preset) =>
      preset.editable !== true &&
      preset.noticeMode === 'throttled' &&
      preset.noticeEvery === Number(every),
  )
  if (match !== undefined) return match.id
  const legacy = LEGACY_PRESET_INTERVALS[Number(every)]
  return legacy === undefined ? 'normal' : legacy
}

function normalizeSettings(raw, fallback) {
  const base = fallback !== null && typeof fallback === 'object'
    ? fallback
    : {
        noticeMode: 'throttled',
        noticeEvery: SELF_STATE_RECHECK_CALLS,
        normalEvery: SELF_STATE_RECHECK_CALLS,
        noticePreset: 'normal',
      }
  const mode = raw !== null && raw !== undefined && typeof raw.noticeMode === 'string'
    ? raw.noticeMode.trim().toLowerCase()
    : ''
  const every = raw !== null && raw !== undefined && Number.isFinite(Number(raw.noticeEvery))
    ? Math.floor(Number(raw.noticeEvery))
    : Number.NaN
  const normal =
    raw !== null && raw !== undefined && Number.isFinite(Number(raw.normalEvery))
      ? Math.floor(Number(raw.normalEvery))
      : Number.NaN
  const validNormal =
    Number.isFinite(normal) && normal >= 1 && normal <= 50
      ? normal
      : Number.isFinite(Number(base.normalEvery)) && Number(base.normalEvery) >= 1
        ? Math.floor(Number(base.normalEvery))
        : SELF_STATE_RECHECK_CALLS
  const validMode = mode === 'always' || mode === 'off' || mode === 'throttled' ? mode : base.noticeMode
  const validEvery = Number.isFinite(every) && every >= 1 && every <= 50 ? every : base.noticeEvery
  const stored = raw !== null && raw !== undefined && typeof raw.noticePreset === 'string'
    ? findNoticePreset(raw.noticePreset)
    : undefined
  // Without an explicit tier, derive it from the settings that will actually run:
  // carrying the previous tier forward would desync it from a mode change.
  const presetId = stored !== undefined ? stored.id : inferNoticePreset(validMode, validEvery, validNormal)
  const presetDef = findNoticePreset(presetId)
  // Keep the three values mutually consistent: a fixed tier always advertises its
  // own interval, and the editable tier's interval IS `normalEvery`. Without this a
  // migrated or partially supplied setting could show one tier while the timer ran
  // another interval, and the next blur would silently retune it.
  let consistentEvery = validEvery
  let consistentNormal = validNormal
  if (presetDef !== undefined && presetDef.editable !== true) {
    consistentEvery = presetInterval(presetDef)
  } else if (consistentEvery !== consistentNormal) {
    consistentNormal = consistentEvery
  }
  return {
    noticeMode: validMode,
    noticeEvery: consistentEvery,
    normalEvery: consistentNormal,
    noticePreset: presetId,
  }
}

function nowMs() {
  return Date.now()
}

function newId(prefix) {
  return `${prefix}_${randomUUID()}`
}

function seedTasks(sessionId) {
  const now = nowMs()
  const make = (offset, title, notes, priority, status, requiresConfirmation, subtasks) => ({
    id: newId('task'),
    sessionId,
    kind: 'manual',
    scheduleId: '',
    occurrenceAt: '',
    runCount: 1,
    history: [],
    reviewRequired: false,
    title,
    notes,
    priority,
    status,
    requiresConfirmation,
    confirmation: null,
    planRevision: 1,
    lastSelfCheckAt: null,
    nextAction: '',
    planChange: '',
    callsSinceCheck: 0,
    subtasks: subtasks.map(([subtitle, done]) => ({
      id: newId('sub'),
      title: subtitle,
      doneWhen: '',
      status: done ? 'completed' : 'pending',
      done,
      evidence: done ? 'Seeded example.' : '',
      autoFinalized: false,
      updatedAt: now - offset,
    })),
    createdAt: now - offset,
    updatedAt: now - offset,
  })
  return [
    make(300000, '梳理任务弹窗的实时更新规则', '借鉴 skill 的思路：先建窗，完成一项就更新一项。', 'high', 'completed', false, [
      ['阅读 task_tracking_skill', true],
      ['提炼状态推进规则', true],
      ['写入任务弹窗说明', true],
    ]),
    make(180000, '实现任务弹窗插件', '会话内任务条 + 任务列表 + 子任务联动 + 确认弹窗。', 'high', 'in_progress', false, [
      ['搭建插件包骨架', true],
      ['实现 Host 任务存储与工具', true],
      ['实现 Client 任务弹窗', true],
      ['验证确认弹窗', false],
    ]),
    make(60000, '确认任务弹窗交付效果', '这是示例待确认任务：子任务已全部完成，等待用户选择处理方式。', 'medium', 'in_progress', true, [
      ['会话内任务条可见', true],
      ['任务列表显示正常', true],
      ['确认弹窗选项可用', true],
    ]),
  ]
}

function scheduleIdFromNotes(notes) {
  if (typeof notes !== 'string') return ''
  const match = notes.match(/^\[scheduled-run:([^\]]+)\]$/)
  return match === null ? '' : match[1]
}

function normalizeHistoryRun(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const subtasks = Array.isArray(raw.subtasks)
    ? raw.subtasks
        .map((sub) => {
          if (sub === null || typeof sub !== 'object' || typeof sub.title !== 'string' || sub.title.trim() === '') {
            return null
          }
          const status = SUBTASK_STATUSES.includes(sub.status)
            ? sub.status
            : sub.done === true
              ? 'completed'
              : 'pending'
          return {
            title: sub.title.trim(),
            status,
            evidence: typeof sub.evidence === 'string' ? sub.evidence.trim() : '',
            autoFinalized: sub.autoFinalized === true,
          }
        })
        .filter(Boolean)
    : []
  return {
    occurrenceAt: typeof raw.occurrenceAt === 'string' ? raw.occurrenceAt : '',
    status: STATUSES.includes(raw.status) ? raw.status : 'completed',
    reviewRequired: raw.reviewRequired === true || subtasks.some((sub) => sub.autoFinalized === true),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : nowMs(),
    subtasks,
  }
}

function normalizeTask(raw) {
  if (raw === null || typeof raw !== 'object' || typeof raw.title !== 'string' || raw.title.trim() === '') return null
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : nowMs()
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt
  const subtasks = Array.isArray(raw.subtasks)
    ? raw.subtasks
        .map((sub) => {
          if (sub === null || typeof sub !== 'object' || typeof sub.title !== 'string' || sub.title.trim() === '') return null
          const subStatus =
            typeof sub.status === 'string' && SUBTASK_STATUSES.includes(sub.status)
              ? sub.status
              : sub.done === true
                ? 'completed'
                : 'pending'
          const normalized = {
            id: typeof sub.id === 'string' && sub.id !== '' ? sub.id : newId('sub'),
            title: sub.title.trim(),
            doneWhen: typeof sub.doneWhen === 'string' ? sub.doneWhen.trim() : '',
            status: subStatus,
            done: subStatus === 'completed',
            evidence: typeof sub.evidence === 'string' ? sub.evidence.trim() : '',
            autoFinalized: sub.autoFinalized === true,
            updatedAt: Number.isFinite(Number(sub.updatedAt)) ? Number(sub.updatedAt) : updatedAt,
          }
          // Assign rather than declare with `undefined`: a present-but-undefined
          // property is not lossless JSON, and the tool channel rejects the result.
          if (typeof sub.requestId === 'string' && sub.requestId !== '') {
            normalized.requestId = sub.requestId
          }
          // Persisted alongside the key so a replay can be compared against the
          // placement that was actually applied; older records default to "end".
          if (typeof sub.requestPlacement === 'string' && sub.requestPlacement !== '') {
            normalized.requestPlacement = sub.requestPlacement
          }
          if (typeof sub.sourceDraftId === 'string' && sub.sourceDraftId !== '') {
            normalized.sourceDraftId = sub.sourceDraftId
          }
          if (typeof sub.sourceRequestMessageId === 'string' && sub.sourceRequestMessageId !== '') {
            normalized.sourceRequestMessageId = sub.sourceRequestMessageId
          }
          return normalized
        })
        .filter(Boolean)
    : []
  const confirmation =
    raw.confirmation !== null &&
    typeof raw.confirmation === 'object' &&
    OPTION_IDS.includes(raw.confirmation.optionId)
      ? {
          optionId: raw.confirmation.optionId,
          label: typeof raw.confirmation.label === 'string' ? raw.confirmation.label : '',
          customText: typeof raw.confirmation.customText === 'string' ? raw.confirmation.customText : '',
          at: Number.isFinite(Number(raw.confirmation.at)) ? Number(raw.confirmation.at) : updatedAt,
          acknowledgedAt:
            Number.isFinite(Number(raw.confirmation.acknowledgedAt)) &&
            Number(raw.confirmation.acknowledgedAt) > 0
              ? Number(raw.confirmation.acknowledgedAt)
              : null,
          keepForOneTurn: raw.confirmation.keepForOneTurn === true,
        }
      : null
  const notes = typeof raw.notes === 'string' ? raw.notes : ''
  const scheduleId =
    typeof raw.scheduleId === 'string' && raw.scheduleId !== ''
      ? raw.scheduleId
      : scheduleIdFromNotes(notes)
  const kind = raw.kind === 'scheduled' || scheduleId !== '' ? 'scheduled' : 'manual'
  const reviewRequired = raw.reviewRequired === true || subtasks.some((sub) => sub.autoFinalized === true)
  const rawStatus = STATUSES.includes(raw.status) ? raw.status : 'pending'
  // 0.5.6 closed direct answers with archived=true even after their visible
  // final reply had actually been delivered. That made a first/only Q&A
  // request disappear and left an empty popup. Restore only delivered answer
  // receipts (replyDeliveredAt is proof of delivery); pre-delivery audit rows
  // from older builds stay hidden. The in-memory normalization repairs legacy
  // data on every read without rewriting the user's file just to display it.
  const deliveredAnswerReceipt =
    raw.archived === true &&
    raw.autoDraft !== true &&
    kind === 'manual' &&
    rawStatus === 'completed' &&
    raw.triageOutcome === 'answered' &&
    raw.replyPending !== true &&
    Number.isFinite(Number(raw.replyDeliveredAt)) &&
    Number(raw.replyDeliveredAt) > 0 &&
    subtasks.length === 0
  // Older records predate the tombstone ledger; their request ids live only on
  // the surviving subtasks, so seed the ledger from them for forward replays.
  const storedKeys = normalizeSubtaskKeysWithLegacy(raw.requestKeys, raw.requestLog)
  const knownIds = new Set(Object.keys(storedKeys))
  for (const sub of subtasks) {
    if (typeof sub.requestId !== 'string' || sub.requestId === '' || knownIds.has(sub.requestId)) continue
    knownIds.add(sub.requestId)
    storedKeys[sub.requestId] = {
      title: sub.title,
      doneWhen: sub.doneWhen,
      placement:
        typeof sub.requestPlacement === 'string' && sub.requestPlacement !== ''
          ? sub.requestPlacement
          : 'end',
      // A subtask stored without a placement did not record one; the "end"
      // above is a display default, not an observation.
      placementKnown:
        typeof sub.requestPlacement === 'string' && sub.requestPlacement !== '',
      subtaskId: sub.id,
      outcome: 'inserted',
      at: sub.updatedAt,
    }
  }
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : newId('task'),
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId !== '' ? raw.sessionId : null,
    kind,
    scheduleId,
    occurrenceAt: typeof raw.occurrenceAt === 'string' ? raw.occurrenceAt : '',
    runCount: Number.isFinite(Number(raw.runCount)) && Number(raw.runCount) >= 1
      ? Math.floor(Number(raw.runCount))
      : 1,
    history: Array.isArray(raw.history)
      ? raw.history.map(normalizeHistoryRun).filter(Boolean).slice(-10)
      : [],
    reviewRequired,
    title: stripDerivedRootOrdinal(raw.title),
    notes,
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
    status: rawStatus === 'completed' && reviewRequired ? 'needs_review' : rawStatus,
    // `pending` means two different things and they must not be confused: a task
    // QUEUED behind another one waits for its turn and must be promoted, while a
    // task the user PARKED must stay put. Without this flag set_status(pending)
    // was undone by the queue repair on the very next read, so the user could
    // never take a task out of the rotation.
    parked: raw.parked === true,
    requiresConfirmation: raw.requiresConfirmation === true,
    confirmation,
    planRevision: Number.isFinite(Number(raw.planRevision)) && Number(raw.planRevision) >= 1
      ? Math.floor(Number(raw.planRevision))
      : 1,
    lastSelfCheckAt:
      raw.lastSelfCheckAt === null || raw.lastSelfCheckAt === undefined
        ? null
        : Number.isFinite(Number(raw.lastSelfCheckAt)) && Number(raw.lastSelfCheckAt) > 0
          ? Number(raw.lastSelfCheckAt)
          : null,
    nextAction: typeof raw.nextAction === 'string' ? raw.nextAction : '',
    planChange: typeof raw.planChange === 'string' ? raw.planChange : '',
    // Every genuine user message owns an independent intake draft. Keep the full
    // original request separate from its short display title so later turns can
    // classify the message against the task list. Closing an intake records an
    // outcome; it never physically erases the request record.
    requestText: typeof raw.requestText === 'string' ? raw.requestText : '',
    requestMessageId:
      typeof raw.requestMessageId === 'string'
        ? raw.requestMessageId
        : raw.autoDraft === true && typeof raw.autoDraftMessageId === 'string'
          ? raw.autoDraftMessageId
          : '',
    requestSourceKind: typeof raw.requestSourceKind === 'string' ? raw.requestSourceKind : '',
    triageOutcome: typeof raw.triageOutcome === 'string' ? raw.triageOutcome : '',
    triageTargetId: typeof raw.triageTargetId === 'string' ? raw.triageTargetId : '',
    triageNote: typeof raw.triageNote === 'string' ? raw.triageNote : '',
    triageAt: Number.isFinite(Number(raw.triageAt)) && Number(raw.triageAt) > 0 ? Number(raw.triageAt) : null,
    archived: raw.archived === true && !deliveredAnswerReceipt,
    // An `answered` draft stays open until a user-visible assistant answer is
    // actually delivered. Treating the classification itself as delivery closed
    // the card while the user could still see only searches and an empty reply.
    replyPending:
      raw.replyPending === true &&
      raw.autoDraft === true &&
      raw.archived !== true &&
      (raw.status === 'pending' || raw.status === 'in_progress'),
    // A simple Q&A classified while older manual work is unfinished is queued
    // in list order. It becomes replyPending only when its turn reaches front.
    replyQueued:
      raw.replyQueued === true &&
      raw.replyPending !== true &&
      raw.autoDraft === true &&
      raw.archived !== true &&
      raw.triageOutcome === 'answered' &&
      (raw.status === 'pending' || raw.status === 'in_progress'),
    // A visible assistant message only closes the specific reply the runtime
    // has handed to the model. A task's own closing prose is not an answer to
    // whichever queued Q&A happened to follow it.
    replyDeliveryArmed:
      raw.replyDeliveryArmed === true &&
      raw.replyPending === true &&
      raw.autoDraft === true &&
      raw.archived !== true &&
      raw.triageOutcome === 'answered' &&
      (raw.status === 'pending' || raw.status === 'in_progress'),
    replyDeliveredAt:
      Number.isFinite(Number(raw.replyDeliveredAt)) && Number(raw.replyDeliveredAt) > 0
        ? Number(raw.replyDeliveredAt)
        : null,
    // A direct answer is only a fast path for one atomic, simple request.
    // Count top-level tool work performed while the intake draft is still being
    // classified, so a multi-source research report cannot be relabelled as a
    // quick answer after the fact. `directAnswerRevoked` records the stricter
    // violation: doing more tool work after registering an answered draft.
    intakeToolCalls:
      Number.isFinite(Number(raw.intakeToolCalls)) && Number(raw.intakeToolCalls) >= 0
        ? Math.floor(Number(raw.intakeToolCalls))
        : 0,
    directAnswerRevoked: raw.directAnswerRevoked === true,
    // A genuine user message opens a provisional task card before the model has
    // had a chance to classify it. Old records default to an ordinary authored
    // task. `autoDraftMessageId` is retained for compatibility with earlier data.
    autoDraft: raw.autoDraft === true,
    autoDraftMessageId: typeof raw.autoDraftMessageId === 'string' ? raw.autoDraftMessageId : '',
    callsSinceCheck: Number.isFinite(Number(raw.callsSinceCheck)) && Number(raw.callsSinceCheck) >= 0
      ? Math.floor(Number(raw.callsSinceCheck))
      : 0,
    // A key map, not a list: see normalizeSubtaskKeys for why a capacity window
    // must never decide whether a replay is still recognised.
    requestKeys: storedKeys,
    subtasks,
    createdAt,
    updatedAt,
  }
}

function emptyState() {
  return {
    version: STATE_VERSION,
    tasks: [],
    createKeys: {},
    updatedAt: nowMs(),
    settings: { noticeMode, noticeEvery },
  }
}

// A subtask's own requestId disappears with the subtask; the task-level key map
// is the durable record that the key was already honoured. Each record keeps the
// payload it was accepted with, so a later replay is compared field by field
// instead of trusted blindly.
//
// This is a MAP, not a list. A bounded list loses the key when it rolls over and
// the retry then looks brand new; because the failure is silent, a resurrection
// only shows up later as a subtask the user had deleted coming back. Keys are
// therefore never evicted by volume - not on write, and not when loading a file
// back either. A load-time capacity window is the same bug wearing a different
// hat: it kept the OLDEST N keys and dropped the newest, so the keys a session
// was most likely to retry were exactly the ones forgotten.
function normalizeSubtaskKeyRecord(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const title = typeof raw.title === 'string' ? raw.title : ''
  return {
    title,
    doneWhen: typeof raw.doneWhen === 'string' ? raw.doneWhen : '',
    // Older ledgers predate placement tracking. "end" is only a rendering
    // default there, so the record is marked legacy and a replay compares
    // title/doneWhen alone instead of rejecting a request that never declared
    // a position.
    placement: typeof raw.placement === 'string' && raw.placement !== '' ? raw.placement : 'end',
    placementKnown:
      raw.placementKnown === true || (typeof raw.placement === 'string' && raw.placement !== ''),
    subtaskId: typeof raw.subtaskId === 'string' ? raw.subtaskId : '',
    outcome: raw.outcome === 'removed' ? 'removed' : 'inserted',
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : nowMs(),
  }
}

function normalizeSubtaskKeys(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result = {}
  for (const [key, value] of Object.entries(raw)) {
    const requestId = typeof key === 'string' ? key.trim() : ''
    if (requestId === '') continue
    const record = normalizeSubtaskKeyRecord(value)
    if (record === null) continue
    result[requestId] = record
  }
  return result
}

// Migrate a pre-map ledger (`requestLog` array) into the key map once. Payloads
// are preserved, and a tombstone always wins over an insert for the same key.
function migrateRequestLogArray(raw) {
  if (!Array.isArray(raw)) return {}
  const result = {}
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const requestId = typeof entry.requestId === 'string' ? entry.requestId.trim() : ''
    if (requestId === '') continue
    const record = normalizeSubtaskKeyRecord(entry)
    if (record === null) continue
    const previous = result[requestId]
    if (previous !== undefined && previous.outcome === 'removed' && record.outcome !== 'removed') {
      continue
    }
    result[requestId] = record
  }
  return result
}

function normalizeSubtaskKeysWithLegacy(rawKeys, rawLegacyLog) {
  const keys = normalizeSubtaskKeys(rawKeys)
  const legacy = migrateRequestLogArray(rawLegacyLog)
  for (const [requestId, record] of Object.entries(legacy)) {
    const previous = keys[requestId]
    if (previous === undefined) {
      keys[requestId] = record
      continue
    }
    if (previous.outcome === 'removed') continue
    if (record.outcome === 'removed' || record.at > previous.at) keys[requestId] = record
  }
  return keys
}

function findRequestKey(task, requestId) {
  if (requestId === '' || task === null || task === undefined) return undefined
  const keys = task.requestKeys
  if (keys === null || typeof keys !== 'object' || Array.isArray(keys)) return undefined
  const record = keys[requestId]
  return record !== null && typeof record === 'object' ? record : undefined
}

function recordRequestKey(task, requestId, record) {
  if (requestId === '') return
  if (
    task.requestKeys === null ||
    typeof task.requestKeys !== 'object' ||
    Array.isArray(task.requestKeys)
  ) {
    task.requestKeys = {}
  }
  task.requestKeys[requestId] = record
}

function markRequestKeyRemoved(task, requestId) {
  const record = findRequestKey(task, requestId)
  if (record === undefined) return false
  record.outcome = 'removed'
  record.at = nowMs()
  return true
}

// ---- Durable create ledger -------------------------------------------------
// A task does not exist yet when its create request arrives, so its idempotency
// key cannot live on the task. It is a map keyed by "<sessionId>\n<requestId>":
// no TTL and no slot count, because expiring a key makes its replay create a
// duplicate task that the user can neither predict nor undo.
//
// The record stores the accepted payload so a replay can be checked rather than
// trusted, plus the outcome, so a key whose task was deleted answers "already
// honoured, task since deleted" instead of creating it again.
function createKeyId(sessionId, requestId) {
  if (sessionId === '' || requestId === '') return ''
  return `${sessionId}\n${requestId}`
}

function normalizeCreateKeyRecord(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const title = typeof raw.title === 'string' ? raw.title : ''
  return {
    title,
    subtaskCount: Number.isFinite(Number(raw.subtaskCount)) ? Math.floor(Number(raw.subtaskCount)) : -1,
    // A recorder that stored no payload leaves this empty; comparisons treat an
    // empty signature as "unknown" instead of "mismatched".
    signature: typeof raw.signature === 'string' ? raw.signature : '',
    taskId: typeof raw.taskId === 'string' ? raw.taskId : '',
    outcome: raw.outcome === 'removed' ? 'removed' : 'created',
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : nowMs(),
  }
}

// One definition of "what this create request asks for", used BOTH to build the
// task and to sign the idempotency ledger. A create accepts several shapes: a
// subtask may be a plain string or an object, its text is trimmed, blank rows are
// dropped, and the list is cut to MAX_SUBTASKS. Signing the RAW payload while
// storing the signature of the NORMALISED one made a byte-identical retry look
// like a different request: the caller was told to fetch a fresh key, and a user
// who followed that advice while the first write had landed got a second task.
function normalizeCreateSubtask(sub) {
  const text =
    typeof sub === 'string'
      ? sub.trim()
      : sub !== null && typeof sub === 'object' && typeof sub.title === 'string'
        ? sub.title.trim()
        : ''
  if (text === '') return null
  const doneWhen =
    sub !== null && typeof sub === 'object' && typeof sub.doneWhen === 'string'
      ? sub.doneWhen.trim()
      : ''
  const status =
    sub !== null && typeof sub === 'object' && SUBTASK_STATUSES.includes(sub.status)
      ? sub.status
      : sub !== null && typeof sub === 'object' && sub.done === true
        ? 'completed'
        : 'pending'
  const evidence =
    sub !== null && typeof sub === 'object' && typeof sub.evidence === 'string'
      ? sub.evidence.trim()
      : ''
  return { title: text, doneWhen, status, evidence }
}

function normalizeCreateSubtasks(raw) {
  return Array.isArray(raw)
    ? raw
        .slice(0, MAX_SUBTASKS)
        .map((sub) => normalizeCreateSubtask(sub))
        .filter(Boolean)
    : []
}

// The canonical, deterministic form of a create payload. Only fields READ FROM
// THE REQUEST belong here: the resolved task status depends on whether another
// task currently holds the session step, so signing it would refuse a legitimate
// replay just because the queue moved. `requestedStatus`/placement record what the
// caller asked for instead.
function canonicalCreatePayload(payload, title) {
  const after =
    typeof payload.afterTaskId === 'string' && payload.afterTaskId !== '' ? payload.afterTaskId : ''
  const before =
    typeof payload.beforeTaskId === 'string' && payload.beforeTaskId !== '' ? payload.beforeTaskId : ''
  return {
    title,
    notes: typeof payload.notes === 'string' ? payload.notes : '',
    subtasks: normalizeCreateSubtasks(payload.subtasks),
    priority: PRIORITIES.includes(payload.priority) ? payload.priority : 'medium',
    requiresConfirmation: payload.requiresConfirmation === true,
    requestedStatus: STATUSES.includes(payload.status) ? payload.status : '',
    afterTaskId: after,
    beforeTaskId: before,
  }
}

// A single JSON value rather than a delimiter-joined string. Joining subtask
// title and doneWhen with "|" made the inverse ambiguous exactly when a title
// contained one: the record was then treated as "no payload stored" and the
// conflict message blamed a legacy record instead of naming the real change.
function createPayloadSignature(canonical) {
  return JSON.stringify({
    v: 2,
    title: canonical.title,
    notes: canonical.notes,
    subtasks: canonical.subtasks.map((sub) => [sub.title, sub.doneWhen, sub.status, sub.evidence]),
    priority: canonical.priority,
    requiresConfirmation: canonical.requiresConfirmation,
    requestedStatus: canonical.requestedStatus,
    afterTaskId: canonical.afterTaskId,
    beforeTaskId: canonical.beforeTaskId,
  })
}

// A signature written before the canonical form existed (or derived from a task
// that is already on disk) cannot answer for priority/confirmation/placement, so
// the fields it never recorded are marked UNKNOWN (null) and skipped by the
// comparison. Filling them with a plausible default ("", "pending", "medium")
// does not work: the default is indistinguishable from a caller who really asked
// for it, so a byte-identical replay of a legacy create was refused with
// "stored pending, requested completed" for a status the record never held.
function parseCreateSignature(signature) {
  if (typeof signature !== 'string' || signature === '') return null
  if (signature.startsWith('{')) {
    let parsed
    try {
      parsed = JSON.parse(signature)
    } catch {
      return null
    }
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.subtasks)) return null
    if (typeof parsed.title !== 'string' || typeof parsed.notes !== 'string') return null
    const subtasks = []
    for (const row of parsed.subtasks) {
      if (!Array.isArray(row) || typeof row[0] !== 'string') return null
      subtasks.push({
        title: row[0],
        doneWhen: typeof row[1] === 'string' ? row[1] : '',
        status: typeof row[2] === 'string' ? row[2] : 'pending',
        evidence: typeof row[3] === 'string' ? row[3] : '',
      })
    }
    // A v2 row carries all four subtask fields; a row written before that only
    // had title/doneWhen, and the missing pair must stay unknown rather than
    // default to the "fresh" value.
    return {
      partial: false,
      title: parsed.title,
      notes: parsed.notes,
      subtasks: subtasks.map((sub, index) => {
        const row = Array.isArray(parsed.subtasks[index]) ? parsed.subtasks[index] : []
        return {
          title: sub.title,
          doneWhen: sub.doneWhen,
          status: typeof row[2] === 'string' ? row[2] : null,
          evidence: typeof row[3] === 'string' ? row[3] : null,
        }
      }),
      priority: typeof parsed.priority === 'string' ? parsed.priority : null,
      requiresConfirmation:
        typeof parsed.requiresConfirmation === 'boolean' ? parsed.requiresConfirmation : null,
      requestedStatus: typeof parsed.requestedStatus === 'string' ? parsed.requestedStatus : null,
      afterTaskId: typeof parsed.afterTaskId === 'string' ? parsed.afterTaskId : null,
      beforeTaskId: typeof parsed.beforeTaskId === 'string' ? parsed.beforeTaskId : null,
    }
  }
  // Version 1: `title=…\u0001notes=…\u0001subtasks=N\u0001"t"|"d"…`.
  const parts = signature.split('\u0001')
  if (parts.length < 3) return null
  if (!parts[0].startsWith('title=') || !parts[1].startsWith('notes=') || !parts[2].startsWith('subtasks=')) {
    return null
  }
  const readJson = (text) => {
    try {
      const value = JSON.parse(text)
      return typeof value === 'string' ? value : null
    } catch {
      return null
    }
  }
  const title = readJson(parts[0].slice('title='.length))
  const notes = readJson(parts[1].slice('notes='.length))
  const count = Number(parts[2].slice('subtasks='.length))
  if (title === null || notes === null || !Number.isFinite(count)) return null
  const subtasks = []
  for (const part of parts.slice(3)) {
    // The separator is ambiguous on its own: JSON.stringify leaves "|" alone,
    // so a title or doneWhen containing one gives several candidate splits.
    // Accept the split only when BOTH halves are valid JSON strings; that is
    // deterministic, and a record that cannot be read that way is treated as
    // unreadable instead of being silently mis-parsed.
    let parsedRow = null
    for (let split = part.indexOf('|'); split !== -1; split = part.indexOf('|', split + 1)) {
      const subTitle = readJson(part.slice(0, split))
      const doneWhen = readJson(part.slice(split + 1))
      if (subTitle !== null && doneWhen !== null) {
        parsedRow = { title: subTitle, doneWhen, status: 'pending', evidence: '' }
        break
      }
    }
    if (parsedRow === null) return null
    subtasks.push(parsedRow)
  }
  if (subtasks.length !== count) return null
  // v1 kept only `title|doneWhen` per row, and nothing about priority,
  // confirmation, the requested task status or placement. Those stay null.
  return {
    partial: true,
    title,
    notes,
    subtasks: subtasks.map((sub) => ({
      title: sub.title,
      doneWhen: sub.doneWhen,
      status: null,
      evidence: null,
    })),
    priority: null,
    requiresConfirmation: null,
    requestedStatus: null,
    afterTaskId: null,
    beforeTaskId: null,
  }
}

// A legacy record has no opinion about fields it never stored. `null` on the
// stored side means exactly that, and comparing it would report a difference that
// does not exist — which is what refused every byte-identical replay of a create
// made before status/evidence/placement were recorded.
function fieldKnown(stored) {
  return stored !== null && stored !== undefined
}

// Field-by-field, so the refusal names what actually differs. Empty means the
// payloads matched and this is not a conflict at all.
function describeCreateDifference(stored, requested) {
  if (stored === null || requested === null) return []
  const differences = []
  const differs = (before, after) => fieldKnown(before) && before !== after
  if (differs(stored.title, requested.title)) {
    differences.push(`title (stored ${JSON.stringify(stored.title)}, requested ${JSON.stringify(requested.title)})`)
  }
  if (differs(stored.notes, requested.notes)) {
    differences.push(`notes (stored ${JSON.stringify(stored.notes)}, requested ${JSON.stringify(requested.notes)})`)
  }
  if (stored.subtasks.length !== requested.subtasks.length) {
    differences.push(
      `subtask count (stored ${stored.subtasks.length}, requested ${requested.subtasks.length})`,
    )
  }
  const shared = Math.min(stored.subtasks.length, requested.subtasks.length)
  for (let index = 0; index < shared; index += 1) {
    const before = stored.subtasks[index]
    const after = requested.subtasks[index]
    if (differs(before.title, after.title)) {
      differences.push(
        `subtask ${index + 1} title (stored ${JSON.stringify(before.title)}, requested ${JSON.stringify(after.title)})`,
      )
    }
    if (differs(before.doneWhen, after.doneWhen)) {
      differences.push(
        `subtask ${index + 1} doneWhen (stored ${JSON.stringify(before.doneWhen)}, ` +
          `requested ${JSON.stringify(after.doneWhen)})`,
      )
    }
    // Checked BEFORE the value comparison: a record that predates status
    // tracking stored no status, so the request cannot contradict it.
    if (differs(before.status, after.status)) {
      differences.push(
        `subtask ${index + 1} status (stored ${JSON.stringify(before.status)}, requested ${JSON.stringify(after.status)})`,
      )
    }
    if (differs(before.evidence, after.evidence)) {
      differences.push(
        `subtask ${index + 1} evidence (stored ${JSON.stringify(before.evidence)}, ` +
          `requested ${JSON.stringify(after.evidence)})`,
      )
    }
  }
  if (differs(stored.priority, requested.priority)) {
    differences.push(`priority (stored ${JSON.stringify(stored.priority)}, requested ${JSON.stringify(requested.priority)})`)
  }
  if (differs(stored.requiresConfirmation, requested.requiresConfirmation)) {
    differences.push(
      `requiresConfirmation (stored ${stored.requiresConfirmation}, requested ${requested.requiresConfirmation})`,
    )
  }
  if (differs(stored.requestedStatus, requested.requestedStatus)) {
    differences.push(
      `requested status (stored ${JSON.stringify(stored.requestedStatus)}, ` +
        `requested ${JSON.stringify(requested.requestedStatus)})`,
    )
  }
  if (differs(stored.afterTaskId, requested.afterTaskId)) {
    differences.push(
      `afterTaskId (stored ${JSON.stringify(stored.afterTaskId)}, requested ${JSON.stringify(requested.afterTaskId)})`,
    )
  }
  if (differs(stored.beforeTaskId, requested.beforeTaskId)) {
    differences.push(
      `beforeTaskId (stored ${JSON.stringify(stored.beforeTaskId)}, requested ${JSON.stringify(requested.beforeTaskId)})`,
    )
  }
  return differences
}

// Whether a replay asks for the same work. A partial record is compared on the
// fields it kept; a full record is compared on everything.
function createPayloadsDiffer(stored, requested) {
  if (stored === null || requested === null) return true
  if (describeCreateDifference(stored, requested).length > 0) return true
  return false
}

function normalizeCreateKeys(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key === '') continue
    const record = normalizeCreateKeyRecord(value)
    if (record === null) continue
    result[key] = record
  }
  return result
}

// Migrate the pre-map ledger (`createLog` array) once. Its 7-day TTL is
// deliberately NOT applied: an expired key is exactly the case that duplicates a
// task, and dropping it during migration would reintroduce the bug being fixed.
function migrateCreateLogArray(raw) {
  if (!Array.isArray(raw)) return {}
  const result = {}
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const requestId = typeof entry.requestId === 'string' ? entry.requestId.trim() : ''
    const taskId = typeof entry.taskId === 'string' ? entry.taskId.trim() : ''
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : ''
    if (requestId === '' || taskId === '') continue
    const id = createKeyId(sessionId, requestId)
    if (id === '') continue
    result[id] = {
      // The old ledger did not keep the payload; an empty title means "payload
      // unknown" so the replay is answered from the known task instead of being
      // rejected for a mismatch it cannot prove.
      title: typeof entry.title === 'string' ? entry.title : '',
      subtaskCount: -1,
      taskId,
      outcome: 'created',
      at: Number.isFinite(Number(entry.at)) ? Number(entry.at) : nowMs(),
    }
  }
  return result
}

function normalizeCreateKeysWithLegacy(rawKeys, rawLegacyLog) {
  const keys = normalizeCreateKeys(rawKeys)
  const legacy = migrateCreateLogArray(rawLegacyLog)
  for (const [id, record] of Object.entries(legacy)) {
    const previous = keys[id]
    if (previous === undefined) {
      keys[id] = record
      continue
    }
    if (previous.outcome === 'removed') continue
    if (record.at > previous.at) keys[id] = record
  }
  return keys
}

function findCreateKey(sessionId, requestId) {
  const id = createKeyId(sessionId, requestId)
  if (id === '') return undefined
  const keys = state.createKeys
  if (keys === null || typeof keys !== 'object' || Array.isArray(keys)) return undefined
  const record = keys[id]
  return record !== null && typeof record === 'object' ? record : undefined
}

function recordCreateKey(sessionId, requestId, record) {
  const id = createKeyId(sessionId, requestId)
  if (id === '') return
  if (
    state.createKeys === null ||
    typeof state.createKeys !== 'object' ||
    Array.isArray(state.createKeys)
  ) {
    state.createKeys = {}
  }
  state.createKeys[id] = record
}

// A deleted task keeps its key as a tombstone. Without it the next retry of the
// same request recreates the task the user just deleted.
function markCreateKeyRemoved(sessionId, taskId) {
  const keys = state.createKeys
  if (keys === null || typeof keys !== 'object' || Array.isArray(keys)) return 0
  let marked = 0
  for (const record of Object.values(keys)) {
    if (record === null || typeof record !== 'object') continue
    if (record.taskId !== taskId || record.outcome === 'removed') continue
    record.outcome = 'removed'
    record.at = nowMs()
    marked += 1
  }
  return marked
}

// Deleting a task must not silently forget keys that still describe live work in
// another session; only keys whose task is gone for good are compacted.
function compactCreateKeys(liveTaskIds) {
  const keys = state.createKeys
  if (keys === null || typeof keys !== 'object' || Array.isArray(keys)) return false
  let changed = false
  for (const [id, record] of Object.entries(keys)) {
    if (record === null || typeof record !== 'object') {
      delete keys[id]
      changed = true
      continue
    }
    if (record.outcome === 'removed') continue
    if (liveTaskIds.has(record.taskId)) continue
    // The task vanished without a delete (a hand-edited file): keep the key but
    // record that it no longer has a live task, so a replay cannot resurrect it.
    record.outcome = 'removed'
    record.at = nowMs()
    changed = true
  }
  return changed
}

function readStateFile(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.tasks)) {
      throw new Error('tasks.json must contain a tasks array')
    }
    return {
      state: {
        version: STATE_VERSION,
        tasks: parsed.tasks.map(normalizeTask).filter(Boolean),
        createKeys: normalizeCreateKeysWithLegacy(parsed.createKeys, parsed.createLog),
        updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : nowMs(),
        settings: normalizeSettings(parsed.settings, { noticeMode, noticeEvery }),
      },
      error: null,
      missing: false,
    }
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { state: null, error: null, missing: true }
    }
    return {
      state: null,
      error: error instanceof Error ? error : new Error(String(error)),
      missing: false,
    }
  }
}

function loadState() {
  const primary = readStateFile(dataFile)
  if (primary.state !== null) return { state: primary.state, error: '', recoveredFrom: '' }

  let error = primary.error === null ? '' : `Cannot read ${dataFile}: ${primary.error.message}`
  if (primary.error !== null) {
    const corruptPath = `${dataFile}.corrupt-${Date.now()}`
    try {
      renameSync(dataFile, corruptPath)
      error += `; corrupt copy kept at ${corruptPath}`
    } catch {
      error += '; corrupt file could not be moved aside'
    }
  }

  const backup = readStateFile(`${dataFile}.bak`)
  if (backup.state !== null) {
    return {
      state: backup.state,
      error: `${error}; recovered from ${dataFile}.bak`,
      recoveredFrom: `${dataFile}.bak`,
    }
  }

  if (primary.missing && dataFile !== legacyDataFile) {
    const legacy = readStateFile(legacyDataFile)
    if (legacy.state !== null) {
      return {
        state: legacy.state,
        error: `Migrated legacy task data from ${legacyDataFile}`,
        recoveredFrom: legacyDataFile,
      }
    }
    if (legacy.error !== null) {
      error += `; legacy data unreadable: ${legacy.error.message}`
    }
  }

  return { state: emptyState(), error, recoveredFrom: '' }
}

function repairStalledTasks() {
  return promoteQueuedTasks()
}

// After this many steered steps the window stops driving the turn and says so on
// the task instead of looping silently.
const AUTO_CONTINUE_LIMIT_TEXT =
  `Auto-continue stopped after ${AUTO_CONTINUE_LIMIT} steps with this plan unfinished; ` +
  'split the remaining subtasks or tell the user what blocks them.'

// A title-only manual task is still real work the user asked for. It has no
// subtask to be "active", but while it is `in_progress` the task itself is the
// session's current step. Treating it as a holder is what lets the queue and
// auto-continue reach it instead of stranding it in `pending` forever.
function isPlanlessManualTask(task) {
  return (
    task !== null &&
    task !== undefined &&
    task.kind === 'manual' &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length === 0
  )
}

function isPlanlessHolder(task) {
  return isPlanlessManualTask(task) && task.status === 'in_progress'
}

function taskHoldsStep(task) {
  if (task === null || task === undefined) return false
  return activeSubtask(task) !== undefined || isPlanlessHolder(task)
}

// The plan is unfinished while a subtask is still waiting or running. This is the
// authority the user asked for: the list drives execution, so any pending or
// running subtask keeps the turn alive regardless of the task's own status.
//
// `needs_review` is NOT by itself a reason to stop. It means "some subtask was
// auto-finalized without a self-check", which is a debt to settle, not a question
// to the user. A task can be `needs_review` and still owe real work (2.2 running,
// 2.3/2.4 untouched), and stopping there is exactly the bug the user reported:
// 任务列表还有未完成项，会话却结束了. Only a task whose subtasks are ALL finished
// is a genuine question, and only that one is left to the user.
function needsContinuation(task) {
  if (task === null || task === undefined) return false
  if (task.archived === true) return false
  // An unclassified user request is unfinished intake work even while it is
  // queued behind another task. It needs the model to classify it, not to mark
  // it running or to ignore it because its holder is someone else.
  if (task.autoDraft === true) {
    return isPendingReplyDraft(task) || isQueuedReplyDraft(task) || isUnclaimedAutoDraft(task, task.sessionId || '')
  }
  // Scheduled runs are driven by their own occurrence, not by auto-continue: a
  // turn that ends must not re-arm yesterday's reminder.
  if (task.kind !== 'manual') return false
  if (task.status === 'cancelled' || task.status === 'completed') return false
  if (isAwaitingConfirmation(task)) return false
  if (!Array.isArray(task.subtasks)) return false
  if (task.subtasks.length === 0) return task.status === 'in_progress'
  return task.subtasks.some((sub) => sub.status === 'pending' || sub.status === 'in_progress')
}

// A retained task that owes work but is parked in a review/question status must be
// put back in motion before it can be continued, otherwise the steered step names
// a task the rest of the plugin still treats as finished.
function resumeForContinuation(task) {
  if (task.kind !== 'manual') return false
  if (task.status !== 'needs_review' && task.status !== 'pending') return false
  task.status = 'in_progress'
  task.updatedAt = nowMs()
  return true
}

// Only the task that actually holds this session's current step may be continued.
// Selecting by "any task with unfinished work" let a queued plan (or a scheduled
// reminder parked behind another task) be steered as if it were running, which is
// how a session ended up with two tasks claiming the same step.
function continuationTarget(sessionId) {
  reviveStalledSession(sessionId)
  // Process intake cards in visible list order before resuming the holder. A
  // later message must not jump ahead of an earlier unclassified one, and a
  // queued draft still has to be triaged even when another task owns the step.
  const pendingDraft = state.tasks.find(
    (task) =>
      task.sessionId === sessionId &&
      (isPendingReplyDraft(task) || isUnclaimedAutoDraft(task, sessionId)),
  )
  if (pendingDraft !== undefined) return pendingDraft
  const holder = sessionStepHolder(sessionId)
  if (holder !== undefined) return needsContinuation(holder) ? holder : undefined
  // A queued answer is handed to the model only here, at turn-stopping, after
  // every earlier manual item is finished (including its closing answer).
  const queuedReply = state.tasks.find(
    (task) =>
      task.sessionId === sessionId &&
      isQueuedReplyDraft(task) &&
      hasEarlierUnfinishedManualWork(task) === undefined &&
      !hasRunningStepInSession(sessionId, task.id),
  )
  return queuedReply
}

// Compose the message that keeps the turn alive. It states the current step and
// the remaining count so the model resumes the plan instead of re-planning, and
// it names the exact tool arguments so the next step is unambiguous.
function continuationText(task, active) {
  if (task.autoDraft === true) {
    if (isPendingReplyDraft(task)) {
      return [
        '<system-reminder>',
        `AUTO-CONTINUE: the request draft "${clipText(task.title, 100)}" (${task.id}) has been classified as a direct answer, but NO USER-VISIBLE ANSWER HAS BEEN DELIVERED YET.`,
        'ORIGINAL REQUEST:',
        clipText(task.requestText || task.title, 1800),
        'Deliver the complete answer to this request NOW in a normal assistant text message. The plugin only closes this card into its completed answer record and advances to the next request after visible text is delivered. Do not call task_window create/update/check/triage for another task while this reply is pending; only task_window list is allowed until you answer. If you reply with only a tool call or reasoning, the user still has not received an answer.',
        '</system-reminder>',
      ].join('\n')
    }
    return [
      '<system-reminder>',
      `AUTO-CONTINUE: this user message is an unclassified request draft ("${clipText(task.title, 100)}", ${task.id}, status ${task.status}).`,
      'ORIGINAL REQUEST:',
      clipText(task.requestText || task.title, 1800),
      `Direct-answer budget used: ${Number(task.intakeToolCalls) || 0}/${DIRECT_ANSWER_MAX_INTAKE_TOOLS} non-task tool calls. The direct-answer fast path is ONLY for one atomic, simple question. Research, multi-source comparison, comprehensive analysis, reports, and other multi-step work are formal tasks: call create(taskId) with 3–7 concrete subtasks BEFORE doing their research, then execute and check each subtask. Do not do research under an unclassified draft and then mark it answered.`,
      ...(directAnswerGateReason(task) === '' ? [] : [`DIRECT_ANSWER_BLOCKED: ${directAnswerGateReason(task)}. You MUST adopt this draft with create(taskId) and concrete subtasks now; triage_draft answered is refused.`]),
      'Before closing this turn, classify the OLDEST pending request draft with task_window list and compare its full original text with the existing task list:',
      `- merge into an existing task: {"action":"triage_draft","taskId":"${task.id}","outcome":"merged","targetTaskId":"<existing task id>","note":"<what to update>"}`,
      `- duplicate/answered/out of scope: triage_draft with outcome "duplicate", "answered", or "dismissed" and note. "answered" never jumps the queue: if this is the earliest unfinished manual item it becomes 待答复 and you deliver the visible answer in the next assistant message; otherwise it becomes 排队待答 and waits until all earlier manual tasks finish. Delivery keeps it as a visible completed answer record. "duplicate" and "dismissed" close and hide the draft immediately.`,
      `- genuinely new independent task: {"action":"create","taskId":"${task.id}","title":"<title>","subtasks":[...]}`,
      'Never delete an unclassified request draft with delete or clear_all. Do not turn every message into a new task or let task B/C jump ahead of A. Process every pending draft in list order; after triaging, return to the original holder and continue its next unfinished step.',
      '</system-reminder>',
    ].join('\n')
  }
  const total = task.subtasks.length
  const done = task.subtasks.filter((sub) => sub.status === 'completed').length
  const remaining = task.subtasks.filter((sub) => sub.status === 'pending').length
  if (total === 0) {
    return [
      '<system-reminder>',
      `AUTO-CONTINUE: the turn was about to close while the task "${clipText(task.title, 100)}" is unfinished and has no subtasks planned yet.`,
      `Task id: ${task.id}`,
      `Next: define 3–7 concrete subtasks with doneWhen via task_window {"action":"add_subtask","taskId":"${task.id}","title":"<subtask title>","doneWhen":"<acceptance criterion>"} (one call per subtask) before doing more work.`,
      'Do not restate the plan and do not ask the user to continue: add the subtasks, then keep working until every subtask is checked, or tell the user exactly what blocks you.',
      '</system-reminder>',
    ].join('\n')
  }
  const lines = [
    '<system-reminder>',
    `AUTO-CONTINUE: the turn was about to close while the plan "${clipText(task.title, 100)}" is unfinished (${done}/${total} done, ${remaining} pending).`,
  ]
  if (active === undefined || active === null) {
    lines.push('Current: no subtask is running; start the first pending one.')
  } else {
    const index = task.subtasks.indexOf(active) + 1
    lines.push(
      `Current: ${index}/${total} "${clipText(active.title, 100)}"` +
        ` · done when: ${clipText(active.doneWhen || 'not specified', 160)}`,
    )
    lines.push(`Task id: ${task.id}`)
    lines.push(`Subtask id: ${active.id}`)
    lines.push(
      `Next: finish it with evidence via task_window {"action":"check","taskId":"${task.id}","subtaskId":"${active.id}","status":"completed","evidence":"<what proves it>"}, then continue the next subtask.`,
    )
  }
  lines.push(
    'Do not restate the plan and do not ask the user to continue: keep working until every subtask is checked, or tell the user exactly what blocks you.',
  )
  lines.push('</system-reminder>')
  return lines.join('\n')
}

function continuationMessage(task, active) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: continuationText(task, active) }],
    source: { kind: AUTO_CONTINUE_SOURCE_KIND, form: 'notice', summary: 'Auto-continue' },
  }
}

// The DSH hook that lets the window keep itself moving. Returning void leaves the
// turn to close normally; calling `steer` puts a message on the next-step inbox,
// so the loop runs another step inside the same turn.
function maybeContinueTurn(agent, sessionId) {
  return withStateTransaction(() => maybeContinueTurnLocked(agent, sessionId))
}

function maybeContinueTurnLocked(agent, sessionId) {
  if (!autoContinue) return false
  // Capability first. Resuming a task and starting its subtask BEFORE checking
  // that this agent can be steered left memory saying "in_progress" while the
  // turn ended without any step, and the resume was never rolled back: the disk
  // still said needs_review and the two disagreed until the next turn.
  if (agent === null || agent === undefined || typeof agent.steer !== 'function') return false
  if (typeof sessionId !== 'string' || sessionId === '') return false
  const task = continuationTarget(sessionId)
  if (task === undefined) return false
  // Everything this function is about to mutate, captured BEFORE any of it.
  // Restoring only `status` was too narrow: the resume also flips
  // `reviewRequired` and `ensureActiveSubtask` promotes a pending subtask to
  // in_progress, so a failed steer left the disk claiming a *different* step was
  // running than the one the model had been looking at, and the review debt had
  // silently disappeared.
  const before = {
    status: task.status,
    reviewRequired: task.reviewRequired,
    updatedAt: task.updatedAt,
    replyPending: task.replyPending,
    replyQueued: task.replyQueued,
    replyDeliveryArmed: task.replyDeliveryArmed,
    replyDeliveredAt: task.replyDeliveredAt,
    subtasks: task.subtasks.map((sub) => ({
      id: sub.id,
      status: sub.status,
      done: sub.done,
      autoFinalized: sub.autoFinalized,
      updatedAt: sub.updatedAt,
    })),
  }
  const restoreBefore = () => {
    task.status = before.status
    task.reviewRequired = before.reviewRequired
    task.updatedAt = before.updatedAt
    task.replyPending = before.replyPending
    task.replyQueued = before.replyQueued
    task.replyDeliveryArmed = before.replyDeliveryArmed
    task.replyDeliveredAt = before.replyDeliveredAt
    for (const saved of before.subtasks) {
      const sub = task.subtasks.find((item) => item.id === saved.id)
      if (sub === undefined) continue
      sub.status = saved.status
      sub.done = saved.done
      sub.autoFinalized = saved.autoFinalized
      sub.updatedAt = saved.updatedAt
    }
  }
  const used = autoContinueCount.get(sessionId) ?? 0
  if (used >= AUTO_CONTINUE_LIMIT) {
    // The cap is a real answer, not a silent stop: record it on the task so the
    // user sees why the window stopped driving and can split the plan.
    if (task.nextAction !== AUTO_CONTINUE_LIMIT_TEXT) {
      task.nextAction = AUTO_CONTINUE_LIMIT_TEXT
      task.updatedAt = nowMs()
      try {
        saveState()
      } catch (error) {
        console.error('[task-window-popup] could not record the continuation cap:', error)
      }
    }
    return false
  }
  if (task.autoDraft === true) {
    const handingOffQueuedReply = isQueuedReplyDraft(task)
    if (handingOffQueuedReply && !activateQueuedReplyDraft(task)) return false
    const awaitingVisibleAnswer = handingOffQueuedReply || isPendingReplyDraft(task)
    // Arming is scoped to this one explicit handoff. Finalization refuses to
    // credit text to a reply the runtime has not handed over yet.
    if (awaitingVisibleAnswer) task.replyDeliveryArmed = true
    if (awaitingVisibleAnswer) {
      try {
        saveState()
      } catch (error) {
        console.error('[task-window-popup] could not persist the reply handoff:', error)
        restoreBefore()
        return false
      }
    }
    try {
      agent.steer(continuationMessage(task, undefined))
    } catch (error) {
      console.error('[task-window-popup] could not steer an intake draft:', error)
      if (awaitingVisibleAnswer) {
        restoreBefore()
        try {
          saveState()
        } catch {
          // The in-memory rollback is already complete.
        }
      }
      return false
    }
    autoContinueCount.set(sessionId, used + 1)
    return true
  }
  // Nothing left to start means the state, not the model, is stuck; repair first
  // so the steered step has a concrete current subtask. A task parked in a review
  // or pending status is also put back in motion here, so the steered step and the
  // rest of the plugin agree that this task is the one being worked on.
  const resumed = resumeForContinuation(task)
  if (activeSubtask(task) === undefined) ensureActiveSubtask(task)
  const active = activeSubtask(task)
  const mutated =
    resumed ||
    active === undefined ||
    before.subtasks.some((saved) => {
      const sub = task.subtasks.find((item) => item.id === saved.id)
      return sub !== undefined && sub.status !== saved.status
    })
  if (resumed) {
    try {
      saveState()
    } catch (error) {
      console.error('[task-window-popup] could not persist the resumed task:', error)
      // Could not persist the resume: undo it so memory matches the disk.
      restoreBefore()
      return false
    }
  }
  try {
    agent.steer(continuationMessage(task, active))
  } catch (error) {
    console.error('[task-window-popup] could not steer this turn:', error)
    if (mutated) {
      // Restore the WHOLE pre-steer shape, not just status: the resume clears the
      // review debt and the subtask promotion changes which step looks running.
      restoreBefore()
      try {
        saveState()
      } catch {
        // The rollback save is best effort; the in-memory status is already right.
      }
    }
    return false
  }
  autoContinueCount.set(sessionId, used + 1)
  return true
}

function initializeState(config) {
  dataDir = resolveDataDir(config)
  dataFile = join(dataDir, 'tasks.json')
  try {
    acquireStateLock()
  } catch (error) {
    // Keep activation alive in read-only degraded mode. The tool, HTTP handler
    // and UI then report loadError and refuse mutations instead of crashing the
    // Host or pretending that tasks were saved.
    state = emptyState()
    recoveredFrom = ''
    recoveryNotice = ''
    loadError = error instanceof Error ? error.message : String(error)
    lastTouchedTask.clear()
    return
  }
  try {
    initializeStateLocked(config)
  } finally {
    releaseStateLock()
  }
}

function initializeStateLocked(config) {
  const requestedMode =
    config !== null && config !== undefined && typeof config.noticeMode === 'string'
      ? config.noticeMode.trim().toLowerCase()
      : ''
  noticeMode = requestedMode === 'always' || requestedMode === 'off' ? requestedMode : 'throttled'
  const requestedEvery =
    config !== null && config !== undefined && Number.isFinite(Number(config.noticeEvery))
      ? Math.floor(Number(config.noticeEvery))
      : SELF_STATE_RECHECK_CALLS
  noticeEvery = requestedEvery >= 1 && requestedEvery <= 50 ? requestedEvery : SELF_STATE_RECHECK_CALLS
  normalEvery = noticeEvery
  noticePreset = 'normal'
  // Opting out is explicit: only a literal `false` disables continuation, so a
  // missing or malformed value keeps the default behaviour that makes the window
  // self-driving.
  autoContinue =
    config === null || config === undefined || config.autoContinue === undefined
      ? true
      : config.autoContinue !== false
  const loaded = loadState()
  state = loaded.state
  // A persisted user choice wins over the Config default, so the popup's own
  // frequency button survives restarts without editing the profile.
  const persisted = normalizeSettings(state.settings, { noticeMode, noticeEvery, normalEvery, noticePreset })
  noticeMode = persisted.noticeMode
  noticeEvery = persisted.noticeEvery
  normalEvery = persisted.normalEvery
  noticePreset = persisted.noticePreset
  state.settings = { ...persisted }
  recoveredFrom = loaded.recoveredFrom
  recoveryNotice = ''
  loadError = ''
  lastTouchedTask.clear()
  // A recovered or migrated state is safe to persist; a corrupt state without
  // recovery is not, so activation never overwrites the only damaged file.
  if (recoveredFrom !== '') {
    try {
      saveState()
      recoveryNotice = loaded.error
    } catch (error) {
      loadError =
        `${loaded.error}; recovered state could not be written: ` +
        (error instanceof Error ? error.message : String(error))
    }
  } else {
    loadError = loaded.error
  }
  // Loading is the one moment every stored task passes through, so a plan that
  // was written into the dead `pending`+subtasks state by an older build heals
  // on the next Host start instead of needing a manual edit.
  // A key whose task is gone is converted to a tombstone here: without this, a
  // hand-edited file (or a crash between saving a delete and saving the ledger)
  // leaves a `created` key with no task, which a retry would turn into a
  // resurrection instead of a clear refusal.
  const liveTaskIds = new Set(state.tasks.map((task) => task.id))
  const keysCompacted = compactCreateKeys(liveTaskIds)
  if ((repairStalledTasks() || keysCompacted) && loadError === '') {
    try {
      saveState()
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error)
    }
  }
}

function saveState() {
  if (stateLockDepth > 0) return saveStateUnlocked()
  acquireStateLock()
  try {
    return saveStateUnlocked()
  } finally {
    releaseStateLock()
  }
}

function saveStateUnlocked() {
  const temporary = `${dataFile}.tmp-${process.pid}-${Date.now()}`
  try {
    mkdirSync(dataDir, { recursive: true })
    // Serialize with the candidate revision and only adopt it once the bytes
    // are actually on disk: a failed save must not invalidate the client's
    // revision short-circuit, and must not look like a change.
    // The revision must be STRICTLY increasing, not merely "the current time":
    // two saves inside one millisecond produced the same value, so a client
    // holding that revision was told "unchanged" and silently missed the second
    // write. Monotonicity is enforced here, at the single place revisions are
    // minted, rather than trusted to the clock's resolution.
    const nextUpdatedAt = Math.max(nowMs(), state.updatedAt + 1)
    writeFileSync(temporary, JSON.stringify({ ...state, updatedAt: nextUpdatedAt }, null, 2), 'utf8')
    if (existsSync(dataFile)) {
      try {
        copyFileSync(dataFile, `${dataFile}.bak`)
      } catch (error) {
        console.error('[task-window-popup] backup failed:', error)
      }
    }
    try {
      renameSync(temporary, dataFile)
    } catch (error) {
      if (error !== null && typeof error === 'object' && (error.code === 'EEXIST' || error.code === 'EPERM')) {
        unlinkSync(dataFile)
        renameSync(temporary, dataFile)
      } else {
        throw error
      }
    }
    state.updatedAt = nextUpdatedAt
    return true
  } catch (error) {
    try {
      if (existsSync(temporary)) unlinkSync(temporary)
    } catch {
      // Leave the temporary file for diagnosis.
    }
    console.error('[task-window-popup] failed to save tasks:', error)
    throw new Error(`Cannot save task state: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function allSubtasksDone(task) {
  return task.subtasks.length > 0 &&
    task.subtasks.every((sub) => sub.status === 'completed' || sub.status === 'cancelled')
}

function isAwaitingConfirmation(task) {
  return (
    task.requiresConfirmation &&
    task.confirmation === null &&
    task.status !== 'cancelled' &&
    task.status !== 'needs_review' &&
    allSubtasksDone(task)
  )
}

// A user answer other than "complete"/"cancel" is an instruction to keep
// working, so it must never let a task fall into "completed" on its own.
function pendingUserInstruction(task) {
  if (task.confirmation === null || task.confirmation === undefined) return ''
  if (task.confirmation.instructionConsumed === true) return ''
  const optionId = task.confirmation.optionId
  if (optionId === 'complete' || optionId === 'cancel') return ''
  return typeof optionId === 'string' ? optionId : ''
}

// Any new work performed after the user asked to keep going consumes that
// instruction, so later completions are allowed to finish the task.
function consumeUserInstruction(task) {
  if (pendingUserInstruction(task) === '') return false
  task.confirmation.instructionConsumed = true
  return true
}

// A task still holds work the agent owes: a subtask nobody has finished, or a
// plan that was never started. Users may append to or edit any task, including
// one that had finished, so unfinished work is what decides retention - never
// the status alone, which is derived and can lag behind a fresh insertion.
function hasUnfinishedWork(task) {
  if (task === null || task === undefined) return false
  if (task.status === 'cancelled') return false
  if (task.status === 'in_progress' || task.status === 'pending') return true
  if (!Array.isArray(task.subtasks)) return false
  return task.subtasks.some((sub) => sub.status === 'pending' || sub.status === 'in_progress')
}

// `alsoKeepCompleted` carries the user's rule that a finished task is not wiped
// from the window while anything else in the session is still outstanding: the
// plan is a record of the whole request, not only of the current step.
function retainAcrossTurns(task, alsoKeepCompleted = false) {
  // Closed intake records are an audit ledger, never rendered as tasks and
  // never pruned by turn-boundary housekeeping.
  if (task.archived === true) return true
  // An unclaimed auto-draft is provisional: once the turn closed without any
  // work or an explicit task edit, it must disappear at the next turn start
  // even if completed siblings keep the rest of the window alive. Unfinished
  // drafts (for example a queued request behind another holder) still remain.
  if (
    task.autoDraft === true &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length === 0 &&
    !hasUnfinishedWork(task) &&
    task.reviewRequired !== true &&
    !isAwaitingConfirmation(task)
  ) {
    return false
  }
  if (task.kind === 'scheduled') return true
  if (task.reviewRequired === true || task.status === 'needs_review') return true
  if (hasUnfinishedWork(task)) return true
  if (isAwaitingConfirmation(task)) return true
  if (task.confirmation !== null) {
    if (task.confirmation.acknowledgedAt === null) return true
    if (task.status === 'in_progress') return true
  }
  if (alsoKeepCompleted && task.status !== 'cancelled') return true
  return false
}

function applyDerivedStatus(task) {
  if (task.status === 'cancelled') return task
  const total = task.subtasks.length
  if (total === 0) return task
  const cancelled = task.subtasks.filter((sub) => sub.status === 'cancelled').length
  if (cancelled === total) {
    task.status = 'cancelled'
    return task
  }
  const completed = task.subtasks.filter((sub) => sub.status === 'completed').length
  const active = task.subtasks.filter((sub) => sub.status === 'in_progress').length
  if (completed + cancelled === total) {
    const awaitingAnswer = task.requiresConfirmation && task.confirmation === null
    const keepWorking = pendingUserInstruction(task) !== ''
    task.status = task.reviewRequired
      ? 'needs_review'
      : awaitingAnswer || keepWorking
        ? 'in_progress'
        : 'completed'
  } else if (active > 0 || completed > 0 || task.status === 'in_progress') {
    task.status = 'in_progress'
  } else {
    task.status = 'pending'
  }
  return task
}

function refreshReviewRequired(task) {
  task.reviewRequired = task.subtasks.some((sub) => sub.autoFinalized === true)
  if (task.reviewRequired && task.status === 'completed') task.status = 'needs_review'
  return task.reviewRequired
}

// A subtask is the unit of "current step", so a task may run at most one of
// them. Two running steps in one task is not a cosmetic state: the turn-end
// reconciler finalizes only the first, the second keeps the session's step
// hostage, and `activeSubtask` reports a step nobody is working on. Every write
// path normalizes through here instead of trusting its caller.
function enforceSingleActiveSubtask(task) {
  if (task === null || task === undefined || !Array.isArray(task.subtasks)) return null
  const active = task.subtasks.filter((sub) => sub.status === 'in_progress')
  if (active.length === 0) return null
  // Keep the step the user is looking at. Without an explicit marker the first
  // in list order wins, which matches the rendering order of the panel.
  const keep =
    active.find((sub) => sub.id === task.currentSubtaskId) ?? active[0]
  let changed = false
  for (const extra of active) {
    if (extra.id === keep.id) continue
    // Returned to the queue, not completed: it never ran, so its work is still
    // owed and it becomes the next step after the kept one finishes.
    extra.status = 'pending'
    extra.done = false
    extra.autoFinalized = false
    extra.updatedAt = nowMs()
    changed = true
  }
  return changed ? keep : null
}

// Rejecting is honest here: silently demoting the caller's step left the tool
// answering "set to in_progress" about a subtask that was still pending.
function activeSubtaskConflict(task, sub) {
  const active = activeSubtask(task)
  if (active === undefined || active.id === sub.id) return null
  return (
    `Cannot run "${sub.title}" yet: "${active.title}" is already the active subtask of ` +
    `"${task.title}". Finish it with check(status:"completed", evidence:"...") or move it ` +
    'back to pending before starting another one.'
  )
}

// Taking this session's current step is a START event, whether it starts queued
// work, resumes review work, or reopens finished work: it must obey the same
// one-holder-per-session rule as every other start path. The queue guard only
// covered `status === 'pending'`, so a completed task skipped it, the fields were
// written, and ensureActiveSubtask then demoted the task again - the tool
// answered "in_progress" about a subtask that stayed pending, and the old
// completion was already destroyed. Checked before any field changes for that
// reason.
//
// The wording follows the task's own status: a queued task is being STARTED, a
// reviewed one RESUMED, a finished one REOPENED. Using one verb for all three
// told the caller to reopen work that had never been finished.
function stepHolderConflict(task, consequence = '') {
  if (task === null || task === undefined) return null
  if (typeof task.sessionId !== 'string' || task.sessionId === '') return null
  const holder = sessionStepHolder(task.sessionId, task.id)
  if (holder === undefined) return null
  const verb =
    task.status === 'pending' ? 'start' : task.status === 'needs_review' ? 'resume' : 'reopen'
  const target = typeof task.title === 'string' && task.title !== '' ? `"${task.title}"` : 'this task'
  return (
    `Cannot ${verb} ${target} yet: "${holder.title}" holds this session's current ` +
    `step. Finish or cancel it first, then ${verb} this one.` +
    // A caller needs to know whether the failed call changed anything; a bare
    // "cannot start" left a refused checkpoint reading like an accepted one.
    (consequence === '' ? '' : ` ${consequence}`)
  )
}

function ensureActiveSubtask(task) {
  if (task.status !== 'in_progress') return null
  // Repair before consulting. A task carrying two running steps used to look
  // "already active" here and be skipped, while the turn-end reconciler
  // finalized only the first one — so the extra step survived as a phantom
  // holder and the plan never advanced.
  enforceSingleActiveSubtask(task)
  if (task.subtasks.some((sub) => sub.status === 'in_progress')) return null
  // ONE holder per session, enforced at the single choke point every start path
  // goes through. Starting a subtask from a task that does not hold the current
  // step is what produced two `in_progress` tasks with two running subtasks: both
  // were then auto-finalized into needs_review at the turn end. A task that was
  // optimistically marked `in_progress` but cannot take the step is demoted back
  // to the queue instead of being left in a holder-shaped lie.
  if (sessionStepHolder(task.sessionId, task.id) !== undefined) {
    applyDerivedStatus(task)
    if (task.status === 'in_progress') task.status = 'pending'
    return null
  }
  const next = task.subtasks.find((sub) => sub.status === 'pending')
  if (next === undefined) return null
  next.status = 'in_progress'
  next.done = false
  next.autoFinalized = false
  next.updatedAt = nowMs()
  return next
}

// The one task in a session that currently owns the running step, if any.
function sessionStepHolder(sessionId, exceptTaskId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  return state.tasks.find(
    (task) =>
      task.sessionId === sessionId &&
      task.id !== exceptTaskId &&
      task.status !== 'cancelled' &&
      task.status !== 'completed' &&
      taskHoldsStep(task),
  )
}

// A task that still has unstarted work may legitimately sit at `pending`: it is
// QUEUED behind another task that holds this session's current step. What must
// never happen is a queue with no holder - the running task finishes, nothing
// promotes the next one, and the plan is stranded. That strand is not cosmetic:
// `activeTaskForSession` only reports tasks with a running step or a review, so a
// stranded plan is invisible to the plugin, the self-state notice stops, and the
// agent stops working on a task the user still sees as "待开始".
//
// So promotion is per SESSION, not per task: exactly one task in a session holds
// the current step, and the queued ones wait in the order the user sees them.
function hasRunningStepInSession(sessionId, exceptTaskId) {
  return sessionStepHolder(sessionId, exceptTaskId) !== undefined
}

function promoteQueuedTask(task, { ignoreOtherRunning = false } = {}) {
  if (task === null || task === undefined) return false
  if (task.parked === true) return false
  const canStart =
    task.status === 'pending' ||
    (task.kind === 'manual' && task.autoDraft !== true && task.status === 'needs_review')
  if (!canStart) return false
  const previousStatus = task.status
  if (!Array.isArray(task.subtasks)) return false
  const planless = isPlanlessManualTask(task)
  if (task.subtasks.length === 0 && !planless) return false
  if (activeSubtask(task) !== undefined) return false
  if (!planless && !task.subtasks.some((sub) => sub.status === 'pending')) return false
  if (!ignoreOtherRunning && hasRunningStepInSession(task.sessionId, task.id)) return false
  task.status = 'in_progress'
  if (planless) {
    task.updatedAt = nowMs()
    return true
  }
  const started = ensureActiveSubtask(task)
  if (started === null) {
    task.status = previousStatus
    return false
  }
  task.updatedAt = nowMs()
  return true
}

// Called at every turn boundary and before every read, so a queue whose holder
// went away is resumed on the very next chance rather than never.
//
// Runs of OLD state can still hold two running steps, because older builds let
// `set_status` and `create(status:"in_progress")` start a second task. Repair
// such a session before promoting anything: keep the first holder in the user's
// visible list order and demote the rest back to the queue. Do not sort by
// createdAt here: a task inserted at the front of the list is created later but
// must still run before older tasks below it.
function enforceSingleHolder(sessionId) {
  const holders = state.tasks.filter(
    (task) =>
      task.sessionId === sessionId &&
      task.status !== 'cancelled' &&
      task.status !== 'completed' &&
      taskHoldsStep(task),
  )
  if (holders.length <= 1) return false
  let changed = false
  for (const extra of holders.slice(1)) {
    const active = activeSubtask(extra)
    if (active === undefined) {
      if (isPlanlessHolder(extra)) {
        extra.status = 'pending'
        extra.updatedAt = nowMs()
        changed = true
      }
      continue
    }
    // A step that never ran is returned to pending so it is not lost; it will be
    // started for real when this task reaches the front of the queue.
    active.status = 'pending'
    active.done = false
    active.updatedAt = nowMs()
    applyDerivedStatus(extra)
    if (extra.status === 'in_progress') extra.status = 'pending'
    extra.updatedAt = nowMs()
    changed = true
  }
  return changed
}

// A task can owe real work while no subtask is running: a step was returned to
// pending, an auto-finalized step was reverted, or an older build wrote the state.
// Nothing repairs that on its own, and every read path depends on a holder, so the
// plan strands: the notice stops, auto-continue finds no target, and the row claims
// the task is running. Revive the session's front task before anything looks for a
// holder.
function reviveStalledSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return false
  if (hasRunningStepInSession(sessionId, '')) return false
  const candidate = state.tasks.find(
    (task) =>
      task.sessionId === sessionId &&
      task.kind === 'manual' &&
      task.parked !== true &&
      // Only repair a task that is ALREADY the running holder. Pending tasks
      // (including 排队待答 and older unclassified drafts) must be chosen by the
      // ordered promotion below; promoting a later pending draft here used to
      // bypass both an earlier queued reply and the single-holder rule.
      task.status === 'in_progress' &&
      Array.isArray(task.subtasks) &&
      activeSubtask(task) === undefined &&
      (task.subtasks.length === 0 || task.subtasks.some((sub) => sub.status === 'pending')) &&
      !isAwaitingConfirmation(task) &&
      // A classified simple reply waiting behind older work is not a stalled
      // task. reviveStalledSession must not flip it to a holder early; the
      // ordered promotion below hands it the slot only at its turn AND updates
      // replyQueued/replyPending together.
      !isQueuedReplyDraft(task),
  )
  if (candidate === undefined) return false
  const previous = candidate.status
  candidate.status = 'in_progress'
  if (candidate.subtasks.length > 0) {
    const started = ensureActiveSubtask(candidate)
    if (started === null) {
      candidate.status = previous
      return false
    }
  }
  candidate.updatedAt = nowMs()
  return true
}

function promoteQueuedTasks() {
  let changed = false
  const sessions = new Set()
  for (const task of state.tasks) {
    if (task.sessionId !== null && task.sessionId !== undefined) sessions.add(task.sessionId)
  }
  for (const sessionId of sessions) {
    // Repair per-task duplicates BEFORE the per-session one: a single task that
    // carries two running steps looks like one holder, so `enforceSingleHolder`
    // has nothing to fix while the turn end would finalize only one of them.
    for (const task of state.tasks) {
      if (task.sessionId !== sessionId) continue
      if (enforceSingleActiveSubtask(task) !== null) changed = true
    }
    if (enforceSingleHolder(sessionId)) changed = true
    if (reviveStalledSession(sessionId)) changed = true
    if (hasRunningStepInSession(sessionId, '')) continue
    const queued = state.tasks
      .filter(
        (task) =>
          task.sessionId === sessionId &&
          (isQueuedReplyDraft(task) || promoteQueuedCandidate(task)),
      )
    const next = queued[0]
    if (next === undefined) continue
    // A queued direct answer is not activated when another task merely finishes
    // a tool check. The finishing task may still be about to emit its own
    // closing answer; the turn-stopping hook hands the reply over afterwards.
    if (isQueuedReplyDraft(next)) continue
    if (promoteQueuedTask(next, { ignoreOtherRunning: true })) changed = true
  }
  return changed
}

function promoteQueuedCandidate(task) {
  if (isQueuedReplyDraft(task)) return false
  const planlessManual = isPlanlessManualTask(task) && task.status === 'pending'
  // A manual task in needs_review can still owe real queued work: the status
  // records review debt for earlier auto-finalized steps, not a user pause.
  // Leaving it out stranded the remaining tasks after its holder disappeared,
  // or let a later pending row jump ahead. Scheduled runs stay excluded: their
  // needs_review belongs to a finished occurrence and is re-armed by the next run.
  const manualReviewResume =
    task.kind === 'manual' && task.autoDraft !== true && task.status === 'needs_review'
  return (
    // A parked task is not waiting for its turn; the user took it out of the
    // rotation on purpose, so the queue repair must leave it alone.
    task.parked !== true &&
    // A scheduled run may be demoted to pending by add_subtask or by the holder
    // check; this repair is what puts it back, so it must cover scheduled tasks.
    // Re-arming a FINISHED run is prevented elsewhere: a finished run is
    // needs_review/completed, and auto-continue is manual-only.
    (task.status === 'pending' || manualReviewResume) &&
    Array.isArray(task.subtasks) &&
    activeSubtask(task) === undefined &&
    (
      (task.subtasks.length > 0 && task.subtasks.some((sub) => sub.status === 'pending')) ||
      planlessManual
    )
  )
}

function activeSubtask(task) {
  if (task === null || task === undefined || !Array.isArray(task.subtasks)) return undefined
  return task.subtasks.find((sub) => sub.status === 'in_progress')
}

function activeSubtaskIndex(task) {
  const active = activeSubtask(task)
  return active === undefined ? -1 : task.subtasks.indexOf(active)
}

function touchTask(sessionId, task) {
  if (task === undefined || task === null) return
  if (typeof sessionId === 'string' && sessionId !== '') lastTouchedTask.set(sessionId, task.id)
}

function markSelfCheck(task, { nextAction, planChange } = {}) {
  task.lastSelfCheckAt = nowMs()
  task.callsSinceCheck = 0
  // The auto-continue cap describes the turn that hit it, not this plan forever.
  // Real work on the task clears it, so a plan the window stopped driving on an
  // earlier turn does not keep claiming to have stopped now.
  if (task.nextAction === AUTO_CONTINUE_LIMIT_TEXT) task.nextAction = ''
  if (typeof nextAction === 'string') task.nextAction = nextAction
  if (typeof planChange === 'string' && planChange.trim() !== '') {
    task.planChange = planChange.trim()
    task.planRevision = (Number(task.planRevision) || 1) + 1
  }
}

function resetSelfCheckCount(task) {
  task.callsSinceCheck = 0
}

function clipText(value, max) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// Task ordinals ("一、", "二、" ...) are derived by the renderer from list
// position. Models sometimes copy the rendered ordinal into a title after a
// previous row was archived or reordered; storing it makes the UI display
// "二、二、…" when the row later moves. Keep the semantic title only. Do not
// strip decimal or version-like prefixes: only a Chinese ordinal followed by
// the list delimiter is derived numbering.
const DERIVED_ROOT_ORDINAL = /^\s*[零〇一二三四五六七八九十百千两]+、\s*/u
function stripDerivedRootOrdinal(value) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  const stripped = trimmed.replace(DERIVED_ROOT_ORDINAL, '').trim()
  return stripped === '' ? trimmed : stripped
}

function checkpointText(task) {
  if (task === null || task === undefined) return ''
  const active = activeSubtask(task)
  if (task.autoDraft === true && isUnclaimedAutoDraft(task, task.sessionId || '')) {
    const directGate = directAnswerGateReason(task)
    const directUsed = Number(task.intakeToolCalls) || 0
    return '\nSELF-STATE: unclassified user request draft.'
      + `\nRead its original request and classify it with task_window {"action":"triage_draft","taskId":"${task.id}","outcome":"merged|duplicate|answered|dismissed","targetTaskId":"<existing task if needed>","note":"<why>"} or adopt it with create(taskId) if it needs an independent plan.`
      + `\nDirect-answer fast path: ONLY for one simple, atomic reply needing at most ${DIRECT_ANSWER_MAX_INTAKE_TOOLS} lightweight tool calls (used ${directUsed}/${DIRECT_ANSWER_MAX_INTAKE_TOOLS}). Research, multi-source comparison, comprehensive analysis, reports, or multi-step deliverables must call create(taskId) BEFORE researching.`
      + `${directGate === '' ? '' : `\nDIRECT_ANSWER_BLOCKED: ${directGate}. Call create(taskId) with 3–7 concrete subtasks now; do not continue researching under this draft.`}`
      + '\nDo not delete an unclassified draft, and do not add plan subtasks before classifying it.'
  }
  if (task.autoDraft === true && isPendingReplyDraft(task)) {
    return '\nSELF-STATE: pending direct answer for an answered request draft.'
      + `\nDeliver the user-visible answer for: ${clipText(task.requestText || task.title, 400)}`
      + '\nDelivery turns this draft into a visible completed answer record; do not delete it or start another task first.'
  }
  if (active === undefined) {
    if (isPlanlessHolder(task)) {
      return '\nSELF-STATE: no subtasks planned yet.'
        + '\nAdd 3–7 concrete subtasks with doneWhen via'
        + ` task_window {"action":"add_subtask","taskId":"${task.id}","title":"<subtask title>","doneWhen":"<acceptance criterion>"}`
        + ' before doing more work.'
    }
    return task.subtasks.length > 0 && allSubtasksDone(task)
      ? '\nSELF-STATE: all subtasks are complete; no active subtask.'
      : ''
  }
  const index = task.subtasks.indexOf(active) + 1
  return `\nSELF-STATE: ${index}/${task.subtasks.length} "${clipText(active.title, 80)}"`
    + ` · done when: ${clipText(active.doneWhen || 'not specified', 120)}`
    + ` · revision ${task.planRevision}.`
    + `\nIf done, call task_window {"action":"check","taskId":"${task.id}","subtaskId":"${active.id}","status":"completed","evidence":"<what proves it>"}`
    + ' before starting the next subtask.'
}

function selfStateText(task, active) {
  const now = nowMs()
  const age = !task.lastSelfCheckAt
    ? 'never'
    : `${Math.max(0, Math.round((now - task.lastSelfCheckAt) / 1000))}s ago`
  const overdue = task.callsSinceCheck >= SELF_STATE_OVERDUE_CALLS
  const lines = [
    `Task self-state: ${clipText(task.title, 100)}`,
  ]
  if (task.autoDraft === true && isUnclaimedAutoDraft(task, task.sessionId || '')) {
    const triageLabel = task.status === 'pending' ? '待整理' : '整理中'
    lines.push(`Current: unclassified user request draft (${triageLabel}; ${task.id})`)
    lines.push(`Original request: ${clipText(task.requestText || task.title, 600)}`)
    lines.push(`Task id: ${task.id}`)
    const directUsed = Number(task.intakeToolCalls) || 0
    const directGate = directAnswerGateReason(task)
    lines.push(`Direct-answer budget: ${directUsed}/${DIRECT_ANSWER_MAX_INTAKE_TOOLS} lightweight tool calls used. The answered fast path is ONLY for one simple atomic reply; research, multi-source comparison, comprehensive analysis, progress reports, or other multi-step work must be adopted with create(taskId) BEFORE doing research.`)
    if (directGate !== '') {
      lines.push(`DIRECT_ANSWER_BLOCKED: ${directGate}. Stop researching under this draft; call create(taskId) with 3–7 concrete, checkable subtasks now.`)
    }
    lines.push('Next action: read the ORIGINAL REQUEST and compare it with existing tasks. Classify with task_window triage_draft (merged/duplicate require targetTaskId; answered/dismissed need a note), or adopt genuinely new work with create(taskId). Do not delete the draft or add plan subtasks before classifying it.')
  } else if (task.autoDraft === true && isPendingReplyDraft(task)) {
    lines.push(`Current: pending direct answer (待答复; ${task.id})`)
    lines.push(`Original request: ${clipText(task.requestText || task.title, 600)}`)
    lines.push(`Task id: ${task.id}`)
    lines.push('Next action: deliver the complete user-visible answer now in a normal assistant message. Delivery keeps this draft as a visible completed answer record; task-control calls are blocked until then.')
  } else if (active === null || active === undefined) {
    if (task.reviewRequired === true || task.status === 'needs_review') {
      const reviewItems = task.subtasks.filter((sub) => sub.autoFinalized === true).slice(0, 3)
      lines.push(`Current: needs review (${reviewItems.length} auto-finalized subtask(s)${reviewItems.length === 0 ? '; plan is incomplete' : ''})`)
      if (reviewItems.length > 0) {
        lines.push('Review items: ' + reviewItems.map((sub) => `${clipText(sub.title, 60)} (${sub.id})`).join('; '))
      }
      lines.push(`Task id: ${task.id}`)
      lines.push('Next action: call task_window check with status "completed", the taskId/subtaskId above, and concrete evidence. Add a subtask if the plan is incomplete.')
    } else {
      lines.push('Current: no subtask planned')
      lines.push(`Plan: ${task.subtasks.length} subtask(s)${task.kind === 'scheduled' ? `; scheduled runs need at least ${SCHEDULED_MIN_SUBTASKS}` : ''}`)
      if (isPlanlessManualTask(task)) {
        lines.push(`Task id: ${task.id}`)
        lines.push('PLAN INCOMPLETE: add 3–7 concrete subtasks with doneWhen via task_window {"action":"add_subtask","taskId":"' + task.id + '","title":"<subtask title>","doneWhen":"<acceptance criterion>"} before doing more work.')
      }
    }
  } else {
    const index = task.subtasks.indexOf(active) + 1
    lines.push(`Current: ${index}/${task.subtasks.length} "${clipText(active.title, 100)}"`)
    lines.push(`Done when: ${clipText(active.doneWhen || 'not specified', 160)}`)
    lines.push(`Evidence: ${clipText(active.evidence || 'none yet', 160)}`)
  }
  lines.push(
    `Last self-check: ${age} · ${task.callsSinceCheck} tool call(s) since check${overdue ? ' · SELF-CHECK OVERDUE' : ''}`,
    `Notice cadence: ${noticeMode === 'off' ? 'off' : noticeMode === 'always' ? 'every tool result' : `every ${noticeEvery} tool call(s), plus any state change`}`,
    `Next action: ${clipText(task.nextAction || 'continue the current subtask', 120)}`,
  )
  if (task.kind === 'scheduled' && task.subtasks.length < SCHEDULED_MIN_SUBTASKS) {
    lines.push(`PLAN INCOMPLETE: add at least ${SCHEDULED_MIN_SUBTASKS} subtasks with doneWhen before doing more work.`)
  }
  if (task.reviewRequired) {
    lines.push('REVIEW REQUIRED: this task has auto-finalized or under-planned subtasks; do not call it completed until each is checked with evidence.')
  }
  lines.push(
    isPlanlessManualTask(task)
      ? 'Start by adding the first subtask, then work through the plan; do not stop or ask the user to continue while work remains.'
      : 'If the current subtask is complete, call task_window check with status "completed" and evidence before starting anything else. If the plan changed, update subtasks immediately.',
  )
  return lines.join('\n')
}

function selfStateNotice(task, active) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: `<system-reminder>\n${selfStateText(task, active)}\n</system-reminder>` }],
    source: { kind: SELF_STATE_SOURCE_KIND, form: 'notice', summary: SELF_STATE_SUMMARY },
  }
}

// One notice per tool result is a token tax on every call. Inject only when the
// observable state changed, the self-check just went overdue, or a periodic
// refresh is due.
function noticeSignature(task, active) {
  return [
    task.id,
    task.status,
    task.planRevision,
    task.reviewRequired === true ? 'review' : '',
    active === undefined || active === null ? 'none' : active.id,
    active === undefined || active === null ? '' : clipText(active.evidence || '', 120),
    task.autoDraft === true ? String(Number(task.intakeToolCalls) || 0) : '',
    task.directAnswerRevoked === true ? 'direct-answer-revoked' : '',
  ].join('|')
}

function shouldInjectNotice(task, active) {
  if (noticeMode === 'off') return false
  if (noticeMode === 'always') return true
  const signature = noticeSignature(task, active)
  const previous = lastNotice.get(task.id)
  const overdue = task.callsSinceCheck >= SELF_STATE_OVERDUE_CALLS
  const periodic = task.callsSinceCheck > 0 && noticeEvery > 0 && task.callsSinceCheck % noticeEvery === 0
  const changed = previous === undefined || previous.signature !== signature
  const overdueTurn = overdue && (previous === undefined || previous.overdue !== true)
  if (changed || overdueTurn || periodic) {
    lastNotice.set(task.id, { signature, overdue })
    return true
  }
  return false
}

function activeTaskForSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const open = state.tasks.filter(
    (task) =>
      task.sessionId === sessionId &&
      task.status !== 'completed' &&
      task.status !== 'cancelled',
  )
  const pick = (candidates) => {
    if (candidates.length === 0) return undefined
    // Work through the list in the order the user sees it. `state.tasks` order
    // is authoritative even when a task was inserted at the front later, so its
    // createdAt is newer than the tasks it was inserted ahead of.
    const earliest = candidates[0]
    // A recently touched task is only a tiebreaker between tasks with the same
    // createdAt; it must never move a task ahead of an earlier waiting row.
    const touchedId = lastTouchedTask.get(sessionId)
    if (touchedId !== undefined && earliest.id !== touchedId) {
      const touched = candidates.find((task) => task.id === touchedId)
      if (touched !== undefined && (touched.createdAt || 0) === (earliest.createdAt || 0)) {
        return touched
      }
    }
    return earliest
  }
  // A task that actually holds the running step is the current work. A task
  // waiting only for post-turn review must not hijack the injected self-state
  // from a newer task that has real unfinished work; it remains the fallback
  // when nobody holds a step.
  const holders = open.filter(
    (task) =>
      taskHoldsStep(task) ||
      (task.kind === 'scheduled' && task.status === 'in_progress'),
  )
  const holder = pick(holders)
  if (holder !== undefined) return holder
  return pick(
    open.filter(
      (task) => task.reviewRequired === true || task.status === 'needs_review',
    ),
  )
}

function reconcileTurnEnd(sessionId, reasonKind) {
  return withStateTransaction(() => reconcileTurnEndLocked(sessionId, reasonKind))
}

function reconcileTurnEndLocked(sessionId, reasonKind) {
  const normal = reasonKind === undefined || reasonKind === 'completed'
  let changed = false
  for (const task of state.tasks) {
    if (task.sessionId !== sessionId) continue
    // A task must contribute at most one step. Older state (or a write path that
    // bypassed the guards) can carry several; keep one and return the rest to
    // the queue so the turn end cannot finalize one while stranding the others.
    if (enforceSingleActiveSubtask(task)) changed = true
    const active = task.subtasks.find((sub) => sub.status === 'in_progress')
    if (task.status !== 'in_progress' && active === undefined) continue
    if (normal) {
      if (task.subtasks.length === 0) {
        if (task.kind === 'scheduled') {
          task.status = 'needs_review'
          task.reviewRequired = true
          task.nextAction = 'No subtasks were planned; add 3–7 subtasks with doneWhen on the next run.'
        } else if (task.autoDraft === true) {
          // An unclassified request is intake work, not a failed plan. Keep its
          // status and original text untouched so the next step can triage it.
          continue
        } else {
          task.status = 'completed'
        }
        task.updatedAt = nowMs()
        changed = true
        continue
      }
      if (active !== undefined) {
        active.status = 'completed'
        active.done = true
        active.autoFinalized = true
        active.evidence = active.evidence || 'Auto-finalized at turn end without a self-check.'
        active.updatedAt = nowMs()
        changed = true
      }
      const tooFew = task.kind === 'scheduled' && task.subtasks.length < SCHEDULED_MIN_SUBTASKS
      task.reviewRequired = task.subtasks.some((sub) => sub.autoFinalized === true) || tooFew
      if (tooFew) {
        task.nextAction = `Only ${task.subtasks.length} subtask(s) were planned; scheduled runs need at least ${SCHEDULED_MIN_SUBTASKS}.`
      }
      applyDerivedStatus(task)
      if (task.reviewRequired) task.status = 'needs_review'
      // Auto-finalizing the active subtask must not orphan the rest of the plan:
      // a subtask left pending with nothing running reads as "finished" to the
      // agent, which then stops even though the user's plan is not done. A manual
      // task continues in the next turn, so promote the next pending subtask.
      // A scheduled run is its own unit of work: it stays needs_review until the
      // next occurrence starts a fresh run, which is where review items carry over.
      if (
        task.kind !== 'scheduled' &&
        task.status !== 'cancelled' &&
        activeSubtask(task) === undefined
      ) {
        const waiting = task.subtasks.find((sub) => sub.status === 'pending')
        if (waiting !== undefined) {
          waiting.status = 'in_progress'
          waiting.done = false
          waiting.autoFinalized = false
          waiting.updatedAt = nowMs()
          if (task.status === 'needs_review' || task.status === 'completed') {
            task.status = 'in_progress'
          }
        }
      }
    } else {
      // An aborted or interrupted turn is not a decision to drop the work. The
      // user still owns an unfinished request and will come back to it, so the
      // plan and its current step stay exactly as they were; only an explicit
      // cancel ends a task. Cancelling here also used to wipe the finished
      // siblings at the next turn start, because nothing unfinished remained.
      if (active !== undefined) {
        active.updatedAt = nowMs()
      }
      if (task.status === 'pending' && task.subtasks.length > 0) {
        task.status = 'in_progress'
      }
      task.nextAction = task.nextAction || 'The turn was interrupted; continue this task.'
      changed = true
    }
    task.updatedAt = nowMs()
    changed = true
  }
  // Unclassified request drafts are real pending intake work. Do not cancel or
  // prune them at turn end: the continuation hook below will steer the agent
  // to classify them on the next step. Only triage_draft records their closure.
  // The task that held this session's current step may have just finished, so
  // whoever was queued behind it inherits the step now. Doing this here is what
  // turns "queued" into "pending until its turn" instead of "pending forever".
  if (promoteQueuedTasks()) changed = true
  if (changed) saveState()
  return changed
}

function findTask(taskId) {
  return state.tasks.find((task) => task.id === taskId)
}

function messageText(message) {
  if (message === null || typeof message !== 'object') return ''
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (part && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter((text) => text !== '')
    .join('\n')
}

function firstContentLine(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '') ?? ''
}

function parseReminderValue(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return ''
  try {
    const parsed = JSON.parse(text)
    return typeof parsed === 'string' ? parsed : text
  } catch {
    return text.replace(/^["']|["']$/g, '')
  }
}

function reminderLine(text, names) {
  for (const name of names) {
    const prefix = name + ':'
    const line = text
      .split(/\r?\n/)
      .map((candidate) => candidate.trim())
      .find((candidate) => candidate.startsWith(prefix))
    if (line !== undefined) return parseReminderValue(line.slice(prefix.length))
  }
  return ''
}

function parseScheduledReminders(text, sourceKind) {
  const first = firstContentLine(text)
  const declared = typeof sourceKind === 'string' ? sourceKind.trim() : ''
  // An explicit non-schedule source wins: a user pasting the marker must not
  // turn into a scheduled task. Only a missing source falls back to framing,
  // and that fallback also demands the machine-readable reminder payload line
  // that DSH writes, not just the human-facing marker.
  const hasPayloadLines =
    text.includes('reminders_json:') ||
    text.includes('schedule_id_json:') ||
    text.includes('reminder_prompt_json:')
  // DSH always writes this exact origin line between the marker and the payload
  // (SCHEDULED_MESSAGE_FRAMING). Requiring it makes an accidental paste of the
  // marker plus a payload-looking line insufficient on its own.
  const hasOriginLine = text
    .split(/\r?\n/)
    .some((line) => line.trim() === SCHEDULED_MESSAGE_FRAMING)
  const framed =
    declared === '' &&
    (first === '[SCHEDULE REMINDER]' || first === '[SCHEDULE REMINDER BATCH]') &&
    hasOriginLine &&
    hasPayloadLines
  const looksLikeReminder = declared === 'schedule' || framed
  if (!looksLikeReminder) return []

  if (first === '[SCHEDULE REMINDER BATCH]' || text.includes('\n[SCHEDULE REMINDER BATCH]')) {
    const marker = 'reminders_json:'
    const at = text.indexOf(marker)
    if (at === -1) return []
    const jsonText = text.slice(at + marker.length).trim()
    for (let end = jsonText.lastIndexOf(']'); end >= 0; end = jsonText.lastIndexOf(']', end - 1)) {
      try {
        const parsed = JSON.parse(jsonText.slice(0, end + 1))
        if (Array.isArray(parsed)) {
          return parsed
            .filter((item) => item !== null && typeof item === 'object')
            .map((item) => ({
              schedule_id: typeof item.schedule_id === 'string' ? item.schedule_id : '',
              occurrence_at: typeof item.occurrence_at === 'string' ? item.occurrence_at : '',
              reminder_prompt: typeof item.reminder_prompt === 'string' ? item.reminder_prompt : '',
              title: typeof item.title === 'string' ? item.title : '',
            }))
        }
      } catch {
        // Try an earlier closing bracket.
      }
    }
    return []
  }

  if (first !== '[SCHEDULE REMINDER]') return []
  const scheduleId = reminderLine(text, ['schedule_id_json', 'schedule_id'])
  const occurrenceAt = reminderLine(text, ['occurrence_at'])
  const prompt = reminderLine(text, ['reminder_prompt_json', 'reminder_prompt'])
  if (scheduleId === '' && prompt === '') return []
  return [{
    schedule_id: scheduleId,
    occurrence_at: occurrenceAt,
    reminder_prompt: prompt,
    title: '',
  }]
}

function scheduledTitle(reminder) {
  const explicit = reminder && typeof reminder.title === 'string' ? reminder.title.trim() : ''
  if (explicit !== '') return explicit
  const prompt = reminder && typeof reminder.reminder_prompt === 'string' ? reminder.reminder_prompt : ''
  const firstLine = prompt
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '')
  if (firstLine === undefined) return '定时任务'
  const withoutIntro = firstLine.replace(/^你是[^。]*。\s*/u, '')
  const fileMatch = withoutIntro.match(/请更新本地文档[：:]\s*(.+)$/u)
  if (fileMatch !== null) {
    const target = fileMatch[1].trim()
    const base = target.split(/[\\/]/).pop() || target
    return `更新 ${base.replace(/\.md$/i, '')}`
  }
  return clipText(firstLine, 80)
}

async function refreshScheduledTitle(ctx, task) {
  if (task === undefined || task.scheduleId === '') return
  if (ctx === null || ctx === undefined || typeof ctx.get !== 'function') return
  let service
  try {
    service = ctx.get('schedule')
  } catch {
    return
  }
  if (service === null || service === undefined || typeof service.view !== 'function') return
  try {
    const entry = await service.view({ id: task.scheduleId })
    if (entry === null || entry === undefined || typeof entry.title !== 'string') return
    const title = '定时任务：' + entry.title.trim()
    if (title === '定时任务：') return
    withStateTransaction(() => {
      const current = findTask(task.id)
      if (current === undefined || current.occurrenceAt !== task.occurrenceAt) return
      if (current.title === title) return
      current.title = title
      current.updatedAt = nowMs()
      saveState()
    })
  } catch {
    // The schedule service is optional; keep the prompt-derived fallback title.
  }
}

function archiveScheduledRun(task) {
  if (task.occurrenceAt === '' && task.subtasks.length === 0) return
  const history = Array.isArray(task.history) ? task.history : []
  history.push({
    occurrenceAt: task.occurrenceAt,
    status: task.status,
    reviewRequired: task.reviewRequired === true,
    updatedAt: task.updatedAt,
    subtasks: task.subtasks.map((sub) => ({ ...sub })),
  })
  task.history = history.slice(-10)
}

function resetScheduledRun(task, occurrenceAt, title, now) {
  const carried = task.subtasks
    .filter((sub) => sub.autoFinalized === true)
    .map((sub) => ({
      id: newId('sub'),
      title: `复核上一轮：${sub.title}`,
      doneWhen: sub.doneWhen || '确认上一轮结果并补证据',
      status: 'pending',
      done: false,
      evidence: '',
      autoFinalized: false,
      updatedAt: now,
    }))
  if (task.reviewRequired === true && carried.length === 0) {
    carried.push({
      id: newId('sub'),
      title: `复核上一轮（${task.occurrenceAt || '未知时间'}）的计划不足`,
      doneWhen: '补足计划或确认上一轮结果并补证据',
      status: 'pending',
      done: false,
      evidence: '',
      autoFinalized: false,
      updatedAt: now,
    })
  }
  archiveScheduledRun(task)
  task.title = title
  task.kind = 'scheduled'
  task.occurrenceAt = occurrenceAt
  task.runCount = (Number(task.runCount) || 0) + 1
  task.status = 'in_progress'
  task.reviewRequired = false
  task.planRevision = 1
  task.lastSelfCheckAt = null
  task.nextAction = ''
  task.planChange = ''
  task.callsSinceCheck = 0
  task.confirmation = null
  task.subtasks = carried
  applyDerivedStatus(task)
  ensureActiveSubtask(task)
  task.updatedAt = now
}

function ensureScheduledTasks(sessionId, text, ctx, sourceKind) {
  return withStateTransaction(() => ensureScheduledTasksLocked(sessionId, text, ctx, sourceKind))
}

function ensureScheduledTasksLocked(sessionId, text, ctx, sourceKind) {
  const reminders = parseScheduledReminders(text, sourceKind)
  if (reminders.length === 0) return
  let changed = false
  for (const reminder of reminders) {
    const scheduleId =
      reminder && typeof reminder.schedule_id === 'string' ? reminder.schedule_id : ''
    const occurrenceAt =
      reminder && typeof reminder.occurrence_at === 'string' && reminder.occurrence_at !== ''
        ? reminder.occurrence_at
        : new Date(nowMs()).toISOString()
    const marker = scheduleId === '' ? '[scheduled-run]' : `[scheduled-run:${scheduleId}]`
    const existing = state.tasks.find(
      (task) =>
        task.sessionId === sessionId &&
        ((scheduleId !== '' && task.scheduleId === scheduleId) || task.notes === marker),
    )
    const now = nowMs()
    const title = '定时任务：' + scheduledTitle(reminder)
    if (existing !== undefined) {
      if (existing.occurrenceAt === occurrenceAt) {
        if (existing.title.startsWith('定时任务：你是') || existing.title === '定时任务：') {
          existing.title = title
        }
        existing.notes = marker
        existing.kind = 'scheduled'
        if (existing.scheduleId === '') existing.scheduleId = scheduleId
        if (existing.scheduleId !== '') void refreshScheduledTitle(ctx, existing)
        continue
      }
      resetScheduledRun(existing, occurrenceAt, title, now)
      existing.notes = marker
      existing.scheduleId = scheduleId
      touchTask(sessionId, existing)
      changed = true
      if (scheduleId !== '') void refreshScheduledTitle(ctx, existing)
      continue
    }
    const created = {
      id: newId('task'),
      sessionId,
      kind: 'scheduled',
      scheduleId,
      occurrenceAt,
      runCount: 1,
      history: [],
      reviewRequired: false,
      title,
      notes: marker,
      priority: 'medium',
      status: 'in_progress',
      requiresConfirmation: false,
      confirmation: null,
      planRevision: 1,
      lastSelfCheckAt: null,
      nextAction: '',
      planChange: '',
      callsSinceCheck: 0,
      subtasks: [],
      createdAt: now,
      updatedAt: now,
    }
    state.tasks.push(created)
    touchTask(sessionId, created)
    changed = true
    if (scheduleId !== '') void refreshScheduledTitle(ctx, created)
  }
  if (changed) saveState()
}

// Only real human-entered prompts open a task card. DSH emits many other
// user-role messages on the same event stream (self-state, action cards,
// schedules, goal/resume notices, etc.); treating those as new requests would
// create phantom tasks or endless draft loops.
const AUTO_DRAFT_SOURCE_KINDS = new Set(['user', 'retry', 'im'])
const AUTO_DRAFT_FALLBACK_TITLE = '待拆解的用户请求'
const AUTO_DRAFT_TITLE_MAX_CHARS = 72
// A weather lookup can legitimately take one search plus one fetch. Anything
// beyond this is multi-step work and belongs in a formal, checkable plan.
const DIRECT_ANSWER_MAX_INTAKE_TOOLS = 2
// Conservative, explicit deliverable wording that is never one atomic quick
// answer, even if the model believes it can answer from memory. We do not try
// to classify every sentence; the tool-call budget catches research-heavy work
// and these unambiguous report/synthesis patterns close the zero-tool loophole.
const FORMAL_WORK_PATTERNS = [
  /(?:综合|全面|系统|深入|详细|深度|整体|多维度|多来源|跨来源|横向)\s*(?:分析|研究|调研|梳理|比较|评估|综述)/u,
  /(?:调研|研究|撰写|编写|产出|生成|整理|提交).{0,24}(?:报告|分析|综述|方案|建议|白皮书|简报|专报)/u,
  /(?:最新|近期)(?:进展|动态|情况).{0,24}(?:分析|梳理|汇总|整理|综述|报告|比较)/u,
  /\b(?:comprehensive|in[- ]depth|multi[- ]source|detailed)\s+(?:analysis|research|report|review|assessment|comparison)\b/i,
  /\b(?:research|investigate|analy[sz]e|survey|review)\b.{0,48}\b(?:latest|developments|progress|landscape|multiple sources|across sources|industry|market|technology|technologies)\b/i,
  /\b(?:write|produce|prepare|deliver|create)\b.{0,32}\b(?:report|analysis|review|brief|whitepaper|recommendations)\b/i,
]
const AUTO_DRAFT_CLAIM_ACTIONS = new Set([
  'update_task',
  'add_subtask',
  'edit_subtask',
  'remove_subtask',
  'toggle_subtask',
  'set_subtask_status',
  'check',
  'request_confirmation',
  'confirm',
  'set_status',
])

function autoDraftTitleFromText(text) {
  const raw = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n')
  const firstLine = raw.split('\n').map((line) => line.trim()).find((line) => line !== '') || ''
  const compact = firstLine
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (compact === '') return AUTO_DRAFT_FALLBACK_TITLE
  const chars = Array.from(compact)
  return chars.length > AUTO_DRAFT_TITLE_MAX_CHARS
    ? chars.slice(0, AUTO_DRAFT_TITLE_MAX_CHARS - 1).join('') + '…'
    : compact
}

function normalizeRequestText(text) {
  return String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n')
}

function isUnclaimedAutoDraft(task, sessionId = '') {
  return (
    task !== null &&
    task !== undefined &&
    task.autoDraft === true &&
    task.kind === 'manual' &&
    task.scheduleId === '' &&
    task.sessionId === (sessionId === '' ? task.sessionId : sessionId) &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length === 0 &&
    task.parked !== true &&
    task.confirmation === null &&
    task.requiresConfirmation !== true &&
    task.reviewRequired !== true &&
    task.archived !== true &&
    task.replyPending !== true &&
    task.replyQueued !== true &&
    task.triageOutcome === '' &&
    (task.status === 'in_progress' || task.status === 'pending')
  )
}

// A direct answer is a two-phase obligation: classify it, then actually emit a
// visible answer. Until that answer is delivered the draft must remain visible,
// keep priority over newer requests, and block task-control calls that would let
// the model wander off into another topic.
function isPendingReplyDraft(task) {
  return (
    task !== null &&
    task !== undefined &&
    task.autoDraft === true &&
    task.kind === 'manual' &&
    task.scheduleId === '' &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length === 0 &&
    task.archived !== true &&
    task.replyPending === true &&
    task.replyQueued !== true &&
    task.triageOutcome === 'answered' &&
    (task.status === 'in_progress' || task.status === 'pending')
  )
}

// A later simple Q&A can be classified promptly, but it may not be answered or
// completed before earlier unfinished manual work. `排队待答` is registered
// work awaiting its turn: it is neither an unclassified draft nor a delivery
// obligation yet. The queue position is enforced by the runtime, not just prose.
function isQueuedReplyDraft(task) {
  return (
    task !== null &&
    task !== undefined &&
    task.autoDraft === true &&
    task.kind === 'manual' &&
    task.scheduleId === '' &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length === 0 &&
    task.archived !== true &&
    task.replyQueued === true &&
    task.replyPending !== true &&
    task.triageOutcome === 'answered' &&
    (task.status === 'in_progress' || task.status === 'pending')
  )
}

function hasEarlierUnfinishedManualWork(draft) {
  const draftIndex = state.tasks.indexOf(draft)
  if (draftIndex < 0) return undefined
  for (let index = 0; index < draftIndex; index += 1) {
    const earlier = state.tasks[index]
    if (earlier.sessionId !== draft.sessionId || earlier.kind !== 'manual') continue
    if (earlier.archived === true || earlier.parked === true) continue
    if (earlier.status === 'completed' || earlier.status === 'cancelled') continue
    if (earlier.autoDraft === true) {
      if (
        isUnclaimedAutoDraft(earlier, earlier.sessionId || '') ||
        isPendingReplyDraft(earlier) ||
        isQueuedReplyDraft(earlier)
      ) return earlier
      continue
    }
    if (needsContinuation(earlier) || isPlanlessManualTask(earlier)) return earlier
  }
  return undefined
}

function activateQueuedReplyDraft(task) {
  if (!isQueuedReplyDraft(task)) return false
  if (hasEarlierUnfinishedManualWork(task) !== undefined) return false
  if (hasRunningStepInSession(task.sessionId, task.id)) return false
  task.replyQueued = false
  task.replyPending = true
  task.replyDeliveryArmed = false
  task.status = 'in_progress'
  task.updatedAt = nowMs()
  return true
}

// Returns an error reason when a draft may no longer take the direct-answer
// fast path. The same gate is used by triage_draft and by the guidance injected
// into the model's context, so prose and runtime enforcement cannot disagree.
function directAnswerGateReason(task) {
  if (task === null || task === undefined) return ''
  const used = Math.max(0, Math.floor(Number(task.intakeToolCalls) || 0))
  if (task.directAnswerRevoked === true) {
    return `the direct-answer classification was revoked after ${used} non-task tool call(s) because the draft kept using tools instead of delivering its answer`
  }
  if (used > DIRECT_ANSWER_MAX_INTAKE_TOOLS) {
    return `the draft already used ${used} non-task tool calls, exceeding the simple direct-answer budget of ${DIRECT_ANSWER_MAX_INTAKE_TOOLS}`
  }
  const request = typeof task.requestText === 'string' && task.requestText.trim() !== ''
    ? task.requestText
    : typeof task.title === 'string' ? task.title : ''
  if (FORMAL_WORK_PATTERNS.some((pattern) => pattern.test(request))) {
    return 'the original request explicitly asks for analysis, research, comparison, or a report deliverable, which is formal multi-step work rather than one simple atomic question'
  }
  return ''
}

function ensureAutoDraftTask(sessionId, text, sourceKind, messageId = '') {
  if (sessionId === '' || !AUTO_DRAFT_SOURCE_KINDS.has(sourceKind)) return null
  // Schedule framing is handled by ensureScheduledTasks. It must never also
  // leave a second, manual-looking draft beside the persistent scheduled task.
  if (parseScheduledReminders(text, sourceKind).length > 0) return null
  const requestText = normalizeRequestText(text)
  const plainText = requestText.trim()
  if (plainText === '' && sourceKind === 'retry') return null
  return withStateTransaction(() => {
    const now = nowMs()
    // Delivery-level idempotency: the same message may be replayed (including
    // after it was adopted or triaged), but it must never allocate a second
    // intake record. Archived records stay in state for exactly this lookup.
    if (messageId !== '') {
      const alreadySeen = state.tasks.find(
        (task) => task.sessionId === sessionId &&
          (task.requestMessageId === messageId ||
            (task.autoDraft === true && task.autoDraftMessageId === messageId)),
      )
      if (alreadySeen !== undefined) {
        alreadySeen.updatedAt = now
        touchTask(sessionId, alreadySeen)
        saveState()
        return alreadySeen
      }
    }
    // A redelivery without its original id (legacy retry shape) reuses only the
    // latest still-open draft. A normal new user message never overwrites an
    // earlier draft: concurrent messages become independent intake cards.
    if (sourceKind === 'retry') {
      const retryDraft = [...state.tasks].reverse().find(
        (task) => task.sessionId === sessionId && isUnclaimedAutoDraft(task, sessionId),
      )
      if (retryDraft !== undefined) {
        if (messageId !== '' && retryDraft.autoDraftMessageId !== messageId) retryDraft.autoDraftMessageId = messageId
        retryDraft.updatedAt = now
        touchTask(sessionId, retryDraft)
        saveState()
        return retryDraft
      }
    }
    // Respect the single-holder invariant: if another task still owns the
    // current step, the new request's card waits in the queue as pending and is
    // promoted by the normal queue reconciliation when the holder finishes.
    const queued = hasRunningStepInSession(sessionId, '')
    const created = {
      id: newId('task'),
      sessionId,
      kind: 'manual',
      scheduleId: '',
      occurrenceAt: '',
      runCount: 1,
      history: [],
      reviewRequired: false,
      title: autoDraftTitleFromText(plainText),
      notes: '',
      priority: 'medium',
      status: queued ? 'pending' : 'in_progress',
      parked: false,
      requiresConfirmation: false,
      confirmation: null,
      planRevision: 1,
      lastSelfCheckAt: null,
      nextAction: '',
      planChange: '',
      callsSinceCheck: 0,
      requestText,
      requestMessageId: messageId,
      requestSourceKind: sourceKind,
      triageOutcome: '',
      triageTargetId: '',
      triageNote: '',
      triageAt: null,
      archived: false,
      autoDraft: true,
      autoDraftMessageId: messageId,
      replyPending: false,
      replyQueued: false,
      replyDeliveryArmed: false,
      replyDeliveredAt: null,
      intakeToolCalls: 0,
      directAnswerRevoked: false,
      requestKeys: {},
      subtasks: [],
      createdAt: now,
      updatedAt: now,
    }
    state.tasks.push(created)
    touchTask(sessionId, created)
    saveState()
    return created
  })
}

function isVisibleFinalAssistantMessage(message) {
  if (message === null || typeof message !== 'object') return false
  if (typeof message.role === 'string' && message.role !== 'assistant') return false
  if (messageText(message).trim() === '') return false
  const content = message.content
  if (!Array.isArray(content)) return true
  // A progress preamble emitted alongside a tool call is not the answer. Wait
  // for an assistant message that actually contains visible text and no tool
  // invocation, then the direct-answer obligation is fulfilled.
  return !content.some(
    (part) =>
      part !== null &&
      typeof part === 'object' &&
      (part.type === 'tool-call' ||
        part.type === 'tool_call' ||
        part.type === 'tool_use' ||
        part.type === 'function_call'),
  )
}

function finalizeDeliveredReplies(sessionId, message) {
  if (!isVisibleFinalAssistantMessage(message)) return false
  return withStateTransaction(() => {
    const draft = state.tasks.find(
      (task) => task.sessionId === sessionId && isPendingReplyDraft(task) && task.replyDeliveryArmed === true,
    )
    if (draft === undefined) return false
    const at = nowMs()
    draft.replyPending = false
    draft.replyQueued = false
    draft.replyDeliveryArmed = false
    draft.replyDeliveredAt = at
    // Keep a delivered direct answer in the same list as a completed record.
    // Archiving it here was the bug that erased a first/only Q&A request the
    // moment it was answered. Hidden audit rows are still used for merged,
    // duplicate, and dismissed drafts below.
    draft.archived = false
    draft.autoDraft = false
    draft.autoDraftMessageId = ''
    draft.status = 'completed'
    draft.reviewRequired = false
    draft.nextAction = ''
    draft.updatedAt = at
    // Releasing this reply advances to the next item in displayed order: at
    // most one queued direct answer becomes 待答复, or an actual plan resumes.
    promoteQueuedTasks()
    saveState()
    return true
  })
}

function snapshot(sessionId = '', options = {}) {
  return withStateRead(() => snapshotLocked(sessionId, options))
}

function snapshotLocked(sessionId = '', options = {}) {
  const includeHistory = options.includeHistory !== false
  // Self-heal before reading: a stalled plan must not be reported as `pending`
  // to either the UI or the agent, or the agent reads "not started" and works
  // against a task the popup claims is idle. Repairing here keeps the tool, the
  // HTTP state and the row label consistent without a mutation of their own.
  if (repairStalledTasks()) {
    try {
      saveState()
    } catch (error) {
      console.error('[task-window-popup] stalled-task repair could not be saved:', error)
    }
  }
  // An absent session id must never expose every session's task titles to an
  // HTTP caller; the tool channel always supplies exec.agent.id.
  const tasks = sessionId === ''
    ? []
    : state.tasks.filter((task) => task.sessionId === sessionId && task.archived !== true)
  const withCurrent = tasks.map((task) => {
    const next = {
      ...task,
      currentSubtaskId: activeSubtask(task)?.id ?? null,
    }
    // The replay ledger is host-internal bookkeeping: it answers retries and must
    // never ride along in a polled payload. It can hold one record per key ever
    // used, so shipping it would grow the client poll without any UI use for it.
    delete next.requestKeys
    if (!includeHistory) delete next.history
    return next
  })
  return {
    ok: true,
    tasks: withCurrent,
    awaiting: withCurrent.filter(isAwaitingConfirmation).map((task) => task.id),
    updatedAt: state.updatedAt,
    loadError,
    recoveryNotice,
    settings: { noticeMode, noticeEvery, normalEvery },
    currentPreset: noticePreset,
    noticePresets: NOTICE_PRESETS.map((preset) => ({
      id: preset.id,
      every: presetInterval(preset),
      editable: preset.editable === true,
    })),
  }
}

function fail(message, sessionId = '') {
  return { ...snapshot(sessionId), ok: false, message }
}

function applyAction(action, raw, options = {}) {
  try {
    return withStateTransaction(() => applyActionLocked(action, raw, options))
  } catch (error) {
    // A lock/path failure happens before the transaction body can run, so no
    // mutation took place. Return the normal structured failure shape; fail()
    // takes a read-only snapshot which itself falls back safely when the lock
    // cannot be acquired.
    loadError = error instanceof Error ? error.message : String(error)
    return fail(`Task state is unavailable: ${loadError}`, raw && typeof raw.sessionId === 'string' ? raw.sessionId : '')
  }
}

function applyActionLocked(action, raw, options = {}) {
  const payload = raw !== null && typeof raw === 'object' ? raw : {}
  const source = options.source === 'tool' ? 'tool' : 'http'
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
  // Session isolation: every mutating action must name the session that owns the
  // data. An empty id would skip the ownership check below and let one caller
  // delete or rewrite another session's tasks, so refuse it up front.
  // `list` is read-only and already returns an empty list for an absent session,
  // so it stays callable; every mutating action must name its session.
  if (sessionId === '' && action !== 'list') {
    return fail('Task popup requires a non-empty sessionId for this action.', '')
  }
  if (loadError !== '' && recoveredFrom === '' && action !== 'list') {
    return fail(`Task data is unavailable; refusing to overwrite ${dataFile}. ${loadError}`, sessionId)
  }
  if (source === 'tool' && action !== 'list') {
    const pendingReply = state.tasks.find(
      (item) => item.sessionId === sessionId && isPendingReplyDraft(item),
    )
    if (pendingReply !== undefined) {
      return fail(
        `A direct answer for request "${clipText(pendingReply.requestText || pendingReply.title, 120)}" ` +
          `is still pending delivery (${pendingReply.id}). Deliver the complete answer now in a normal ` +
          'assistant text message before calling any other task_window action; only list is available meanwhile.',
        sessionId,
      )
    }
  }
  const snap = () => snapshot(sessionId)
  // Every action mutates `state` in place before saving, so a failed save must
  // restore the previous in-memory truth instead of leaving a phantom task.
  const before = JSON.parse(JSON.stringify(state))
  const touchedBefore = new Map(lastTouchedTask)
  const restore = () => {
    state = before
    lastTouchedTask.clear()
    for (const [session, id] of touchedBefore) lastTouchedTask.set(session, id)
  }
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : ''
  let task = taskId === '' ? undefined : findTask(taskId)
  if (task !== undefined && task.sessionId !== sessionId) task = undefined
  if (task === undefined && taskId === '') {
    const taskScoped = new Set([
      'update_task',
        'add_subtask',
        'edit_subtask',
        'remove_subtask',
      'toggle_subtask',
      'set_subtask_status',
      'check',
      'request_confirmation',
      'set_status',
      'triage_draft',
      'delete',
    ])
    if (taskScoped.has(action)) task = activeTaskForSession(sessionId)
  }
  if (task !== undefined) {
    if (source === 'tool' && action !== 'list' && isQueuedReplyDraft(task)) {
      return fail(
        `The direct answer for request "${clipText(task.requestText || task.title, 120)}" ` +
          `is queued as 排队待答 (${task.id}) behind earlier unfinished manual work. ` +
          'Do not modify, adopt, merge, complete, or answer it before its turn; continue the earlier holder in list order. ' +
          'Only list may inspect it until preceding manual work finishes.',
        sessionId,
      )
    }
    // Any explicit task-scoped mutation authors real content: it consumes the
    // provisional auto-draft marker so a later `create` cannot mistake this
    // already-authored task for an empty placeholder and overwrite it.
    if (AUTO_DRAFT_CLAIM_ACTIONS.has(action) && task.autoDraft === true) {
      const claimAt = nowMs()
      const draftMessageId = task.autoDraftMessageId || task.requestMessageId || ''
      if (!task.requestMessageId) task.requestMessageId = draftMessageId
      task.autoDraft = false
      task.autoDraftMessageId = ''
      task.replyPending = false
      task.replyQueued = false
      task.replyDeliveryArmed = false
      task.triageOutcome = 'claimed'
      task.triageTargetId = task.id
      task.triageAt = claimAt
      task.updatedAt = claimAt
    }
    touchTask(sessionId, task)
    resetSelfCheckCount(task)
  }
  const requireTask = () => {
    if (task === undefined) throw new Error(`Unknown task id: ${taskId}`)
    return task
  }

  try {
    switch (action) {
      case 'list': {
        if (sessionId === '') {
          return { ...snap(), message: 'Task popup requires a session id.' }
        }
        let acknowledged = false
        for (const item of state.tasks) {
          if (item.sessionId !== sessionId) continue
          if (item.confirmation !== null && item.confirmation.acknowledgedAt === null) {
            item.confirmation.acknowledgedAt = nowMs()
            item.confirmation.keepForOneTurn = true
            acknowledged = true
          }
        }
        if (acknowledged) saveState()
        const current = snap()
        const notice = current.loadError !== ''
          ? ` DATA WARNING: ${current.loadError}`
          : current.recoveryNotice !== ''
            ? ` INFO: ${current.recoveryNotice}`
            : ''
        return {
          ...current,
          message:
            `Task popup has ${current.tasks.length} task(s) in this session; ` +
            `${current.awaiting.length} awaiting confirmation.` +
            notice,
        }
      }

      case 'create': {
        const title = stripDerivedRootOrdinal(payload.title)
        if (title === '') throw new Error('A task title is required.')
        // A create whose response was lost must be replayable without creating a
        // second task. The key lives on the session (not on the task, which does
        // not exist yet), and records the accepted payload so a replay can be
        // checked field by field rather than trusted blindly.
        const createRequestId =
          typeof payload.requestId === 'string' ? payload.requestId.trim() : ''
        if (createRequestId !== '') {
          const replay = findCreateKey(sessionId, createRequestId)
          if (replay !== undefined) {
            const existing = findTask(replay.taskId)
            // A key must answer for the payload it accepted. If the same key now
            // arrives with different work, the caller reused a stale idempotency
            // key: report a failure instead of pretending it was created.
            // A migrated record has an empty title because the old ledger kept no
            // payload, so only an explicit mismatch counts there.
            const payloadKnown = replay.title !== ''
            // Compare the COMPLETE accepted payload. Both sides go through
            // canonicalCreatePayload, so a retry that differs only in what the
            // host itself normalises away — a padded title, a string instead of
            // an object subtask, an empty row, rows beyond the limit — is
            // recognised as the same request. Signing the raw request while
            // storing the normalised one made every such legal retry fail as a
            // conflict, even though the first call had accepted it.
            const requestedCanonical = canonicalCreatePayload(payload, title)
            const parsedSignature = parseCreateSignature(replay.signature)
            // A record written before signatures existed kept no payload. The
            // task it created is still on disk and IS what that create
            // produced, so rebuild the stored side from live state. That can
            // also flag a later edit; it only ever produces a refusal (never a
            // duplicate and never a silent drop), and a fresh request id
            // resolves it.
            const storedCanonical =
              parsedSignature !== null
                ? parsedSignature
                : existing !== undefined
                  ? {
                      ...canonicalCreatePayload(
                        {
                          notes: existing.notes,
                          priority: existing.priority,
                          requiresConfirmation: existing.requiresConfirmation,
                          subtasks: Array.isArray(existing.subtasks)
                            ? existing.subtasks.map((sub) => ({
                                title: sub !== null && typeof sub === 'object' ? sub.title : '',
                                doneWhen: sub !== null && typeof sub === 'object' ? sub.doneWhen : '',
                                status: sub !== null && typeof sub === 'object' ? sub.status : '',
                                evidence: sub !== null && typeof sub === 'object' ? sub.evidence : '',
                              }))
                            : [],
                        },
                        existing.title,
                      ),
                      // The task on disk is what the create PRODUCED, so the
                      // fields it carries (title, notes, subtasks, priority,
                      // confirmation) are read back exactly. The three request
                      // facts below were never stored on the task — they
                      // describe how the caller asked, not the result — so they
                      // are UNKNOWN, not empty. Filling in "" made a replay that
                      // legitimately named an anchor or an explicit status look
                      // like a changed request.
                      partial: true,
                      requestedStatus: null,
                      afterTaskId: null,
                      beforeTaskId: null,
                    }
                  : null
            const changed =
              payloadKnown &&
              (storedCanonical === null
                ? replay.title !== title ||
                  (replay.subtaskCount >= 0 &&
                    replay.subtaskCount !== requestedCanonical.subtasks.length)
                : createPayloadsDiffer(storedCanonical, requestedCanonical))
            if (changed) {
              // Name the real difference. A stored signature lets every changed
              // field be read out; a legacy record without one can only report the
              // fields it actually kept, and says so instead of guessing.
              const differences = describeCreateDifference(storedCanonical, requestedCanonical)
              if (differences.length === 0) {
                if (replay.title !== title) {
                  differences.push(`title (stored ${JSON.stringify(replay.title)}, requested ${JSON.stringify(title)})`)
                } else if (
                  replay.subtaskCount >= 0 &&
                  replay.subtaskCount !== requestedCanonical.subtasks.length
                ) {
                  differences.push(
                    `subtask count (stored ${replay.subtaskCount}, ` +
                      `requested ${requestedCanonical.subtasks.length})`,
                  )
                } else {
                  differences.push(
                    'payload (this older record stored only the title and subtask count, ' +
                      'so the changed field cannot be named)',
                  )
                }
              }
              return fail(
                `The request id ${createRequestId} was already used to create ` +
                  `"${replay.title}" (${replay.taskId}) with a different ${differences.join('; ')}; ` +
                  `the new task "${title}" was NOT created. Retry with a fresh requestId.`,
                sessionId,
              )
            }
            if (existing !== undefined) {
              return {
                ...snap(),
                // Identify the task this request owns. Without it the client can
                // only match by title, and two tasks may share a title.
                createdTaskId: existing.id,
                message: `Task "${existing.title}" was already created by this request; returning it instead of creating a duplicate.`,
              }
            }
            // The key is honoured even though its task is gone. Creating it again
            // would resurrect work the user deliberately deleted.
            return {
              ...snap(),
              createdTaskId: '',
              message:
                `Task "${replay.title || '(deleted)'}" was already created by request ` +
                `${createRequestId} and has since been deleted; the repeated request did not ` +
                `recreate it. Send a fresh requestId to create a new task.`,
            }
          }
        }
        const createdAt = nowMs()
        // Only an explicit taskId adopts a genuine user-message draft. The UI
        // "new task" form sends requestId but NO taskId: creating a user-authored
        // task must never guess that the only unclassified draft is its target.
        // Doing so rewrote real questions into unrelated manual tasks and hid
        // their pending answers. An omitted/unknown taskId always creates an
        // independent task; tasks of other sessions are never candidates.
        const requestedDraftId = typeof payload.taskId === 'string' ? payload.taskId.trim() : ''
        const adoptedDraft =
          requestedDraftId !== ''
            ? state.tasks.find(
                (candidate) =>
                  candidate.id === requestedDraftId &&
                  candidate.sessionId === sessionId &&
                  isUnclaimedAutoDraft(candidate, sessionId),
              ) || null
            : null
        const adoptedIndex = adoptedDraft === null ? -1 : state.tasks.indexOf(adoptedDraft)
        const adoptedId = adoptedDraft === null ? '' : adoptedDraft.id
        // The SAME canonical payload the replay check signs, so a retry of a
        // valid request can never look like a different one.
        const canonical = canonicalCreatePayload(payload, title)
        const subtasks = canonical.subtasks.map((sub) => ({
          id: newId('sub'),
          title: sub.title,
          doneWhen: sub.doneWhen,
          status: sub.status,
          done: sub.status === 'completed',
          evidence: sub.evidence,
          autoFinalized: false,
          updatedAt: createdAt,
        }))
        const next = {
          id: adoptedDraft === null ? newId('task') : adoptedDraft.id,
          sessionId: sessionId === '' ? null : sessionId,
          kind: 'manual',
          scheduleId: '',
          occurrenceAt: '',
          runCount: 1,
          history: [],
          reviewRequired: false,
          title,
          notes: canonical.notes,
          priority: canonical.priority,
          // An explicit `pending` is honoured: it is how a caller queues a plan
          // behind work that already holds this session's current step.
          // `promoteQueuedTasks` is what guarantees the queue never loses its
          // holder, so nothing can be stranded here.
          //
          // The default must respect the one-active-task rule. Creating a second
          // task while another one holds this session's current step used to start
          // it eagerly, so two tasks were `in_progress` at once and both could be
          // auto-finalized into `needs_review` at the turn end. A new plan with
          // work now queues as `pending` until the holder finishes.
          // A caller may ask for `in_progress`, but the one-holder rule is not
          // negotiable: an explicit status used to start a second task while
          // another one held this session's step, and both were then
          // auto-finalized into needs_review. The request is honoured as "start
          // as soon as the queue reaches you" instead of being rejected.
          status: (() => {
            const requested = canonical.requestedStatus
            const queued = sessionId !== '' && hasRunningStepInSession(sessionId, adoptedId)
            if (requested === 'in_progress' && queued) return 'pending'
            if (requested !== '') return requested
            return queued ? 'pending' : 'in_progress'
          })(),
          requiresConfirmation: canonical.requiresConfirmation,
          confirmation: null,
          planRevision: 1,
          lastSelfCheckAt: null,
          nextAction: '',
          planChange: '',
          requestText: adoptedDraft !== null ? adoptedDraft.requestText : '',
          requestMessageId: adoptedDraft !== null
            ? adoptedDraft.requestMessageId || adoptedDraft.autoDraftMessageId || ''
            : '',
          requestSourceKind: adoptedDraft !== null ? adoptedDraft.requestSourceKind : '',
          triageOutcome: adoptedDraft !== null ? 'created' : '',
          triageTargetId: adoptedDraft !== null ? adoptedDraft.id : '',
          triageNote: '',
          triageAt: adoptedDraft !== null ? createdAt : null,
          archived: false,
          autoDraft: false,
          autoDraftMessageId: '',
          // Keep the intake audit trail when a draft is promoted to a real
          // plan; these fields no longer gate anything once autoDraft is false.
          intakeToolCalls: adoptedDraft !== null ? Math.max(0, Number(adoptedDraft.intakeToolCalls) || 0) : 0,
          directAnswerRevoked: adoptedDraft !== null && adoptedDraft.directAnswerRevoked === true,
          callsSinceCheck: 0,
          subtasks,
          createdAt: adoptedDraft === null ? createdAt : adoptedDraft.createdAt,
          updatedAt: createdAt,
        }
        // A caller may hand in a whole plan at once, including several rows it
        // pre-marked as running. Only one can be the current step.
        enforceSingleActiveSubtask(next)
        applyDerivedStatus(next)
        ensureActiveSubtask(next)
        // A task-level insert can land before or after an existing task of the
        // same session; an unknown anchor falls back to appending.
        const anchorId =
          typeof payload.afterTaskId === 'string'
            ? payload.afterTaskId
            : typeof payload.beforeTaskId === 'string'
              ? payload.beforeTaskId
              : ''
        const anchorAt =
          anchorId === '' ? -1 : state.tasks.findIndex((task) => task.id === anchorId)
        if (adoptedIndex !== -1) {
          // Keep the card where the user already saw it; anchors describe a
          // brand-new task and must not leave the adopted draft behind.
          state.tasks.splice(adoptedIndex, 1, next)
        } else if (anchorAt === -1) {
          state.tasks.push(next)
        } else if (typeof payload.beforeTaskId === 'string' && payload.beforeTaskId === anchorId) {
          state.tasks.splice(anchorAt, 0, next)
        } else {
          state.tasks.splice(anchorAt + 1, 0, next)
        }
        touchTask(sessionId, next)
        if (createRequestId !== '') {
          recordCreateKey(sessionId, createRequestId, {
            title: next.title,
            subtaskCount: subtasks.length,
            // The full accepted payload, so a replay can be compared on everything
            // the caller actually asked for, not just the title and a count.
            signature: createPayloadSignature(canonical),
            taskId: next.id,
            outcome: 'created',
            at: nowMs(),
          })
        }
        const openDraftsLeft =
          adoptedDraft === null
            ? state.tasks.filter((candidate) => candidate.sessionId === sessionId && isUnclaimedAutoDraft(candidate, sessionId)).length
            : 0
        // saveState throws on failure; applyAction then rolls the push back.
        saveState()
        const missingDoneWhen = subtasks.filter((sub) => sub.doneWhen === '').length
        return {
          ...snap(),
          // The definitive identity of what this call created. The client must use
          // this instead of matching the response list by title: a session may
          // hold several tasks with the same title, and picking the first one
          // attached the new subtask form to an older task.
          createdTaskId: next.id,
          message:
            `Created task "${next.title}".` +
            (openDraftsLeft > 0
              ? ` This is an independent task; ${openDraftsLeft} unclassified message draft(s) were left untouched. Classify each separately, or adopt one explicitly with create(taskId).`
              : '') +
            (missingDoneWhen > 0
              ? ` ${missingDoneWhen} subtask(s) have no doneWhen; add acceptance criteria so completion is checkable.`
              : '') +
            checkpointText(next),
        }
      }

      case 'update_task': {
        const target = requireTask()
        let changed = false
        if (payload.title !== undefined) {
          const title = stripDerivedRootOrdinal(payload.title)
          if (title === '') throw new Error('A task title cannot be empty.')
          target.title = title
          changed = true
        }
        if (payload.notes !== undefined) {
          target.notes = typeof payload.notes === 'string' ? payload.notes : ''
          changed = true
        }
        if (payload.priority !== undefined) {
          if (!PRIORITIES.includes(payload.priority)) throw new Error('priority must be high, medium, or low.')
          target.priority = payload.priority
          changed = true
        }
        if (payload.requiresConfirmation !== undefined) {
          const next = payload.requiresConfirmation === true
          if (next !== target.requiresConfirmation) {
            target.requiresConfirmation = next
            target.confirmation = null
            changed = true
          }
        }
        if (payload.subtaskId !== undefined) {
          const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
          const sub = target.subtasks.find((item) => item.id === subId)
          if (sub === undefined) throw new Error(`Unknown subtask id: ${subId}`)
          if (payload.doneWhen !== undefined) {
            sub.doneWhen = typeof payload.doneWhen === 'string' ? payload.doneWhen.trim() : ''
            sub.updatedAt = nowMs()
            changed = true
          }
        }
        if (changed) {
          applyDerivedStatus(target)
          ensureActiveSubtask(target)
          target.updatedAt = nowMs()
          saveState()
        }
        return { ...snap(), message: `Updated task "${target.title}".` + checkpointText(target) }
      }

      case 'add_subtask': {
        const target = requireTask()
        const title = typeof payload.title === 'string' ? payload.title.trim() : ''
        if (title === '') throw new Error('A subtask title is required.')
        const doneWhen = typeof payload.doneWhen === 'string' ? payload.doneWhen.trim() : ''
        // Placement is part of the request: the same key with the same text but a
        // different insert position is a different request, not a replay.
        const position = typeof payload.position === 'string' ? payload.position.trim() : ''
        const afterId = typeof payload.afterSubtaskId === 'string' ? payload.afterSubtaskId.trim() : ''
        const beforeId = typeof payload.beforeSubtaskId === 'string' ? payload.beforeSubtaskId.trim() : ''
        if (position !== '' && position !== 'start' && position !== 'end') {
          throw new Error('position must be "start" or "end".')
        }
        if (afterId !== '' && beforeId !== '') {
          throw new Error('Pass only one of afterSubtaskId or beforeSubtaskId.')
        }
        const placementKey =
          afterId !== ''
            ? `after:${afterId}`
            : beforeId !== ''
              ? `before:${beforeId}`
              : position === 'start'
                ? 'start'
                : 'end'
        // A double click or a network retry must not append the same subtask twice.
        // The key is scoped to the task so two different tasks may reuse one client id.
        const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : ''
        if (requestId !== '') {
          // The ledger outlives the subtask, so a retry that arrives after the
          // user deleted the first result is answered from it instead of
          // inserting the removed item a second time.
          const logged = findRequestKey(target, requestId)
          const existing = target.subtasks.find((item) => item.requestId === requestId)
          const recorded = logged ?? (existing === undefined
            ? undefined
              : {
                title: existing.title,
                doneWhen: typeof existing.doneWhen === 'string' ? existing.doneWhen : '',
                placement:
                  typeof existing.requestPlacement === 'string' && existing.requestPlacement !== ''
                    ? existing.requestPlacement
                    : 'end',
                placementKnown:
                  typeof existing.requestPlacement === 'string' && existing.requestPlacement !== '',
                subtaskId: existing.id,
                outcome: 'inserted',
                at: existing.updatedAt,
              })
          if (recorded !== undefined) {
            // A retry must resend the SAME payload. If the key now arrives with a
            // different subtask, the caller reused a stale idempotency key: report a
            // failure instead of pretending the new payload was inserted.
            // Every field is compared symmetrically: an older non-empty doneWhen
            // retried as empty is a change, not a replay (skipping that comparison
            // used to return ok:true while the stored criterion stayed stale).
            const previousDoneWhen = recorded.doneWhen
            const previousPlacement = recorded.placement
            // A record written before placement tracking only proves the text it
            // accepted; treat the stored "end" as unknown and skip the position
            // comparison so a legitimate retry is not rejected.
            const placementComparable = recorded.placementKnown !== false
            const changed =
              recorded.title !== title ||
              previousDoneWhen !== doneWhen ||
              (placementComparable && previousPlacement !== placementKey)
            if (changed) {
              const differences = []
              if (recorded.title !== title) differences.push(`title "${recorded.title}"`)
              if (previousDoneWhen !== doneWhen) {
                differences.push(`doneWhen ${previousDoneWhen === '' ? '(empty)' : `"${previousDoneWhen}"`}`)
              }
              if (placementComparable && previousPlacement !== placementKey) {
                differences.push(`placement (stored ${previousPlacement}, requested ${placementKey})`)
              }
              return fail(
                `The request id ${requestId} was already used for subtask "${recorded.title}" ` +
                  `(${recorded.subtaskId}) with a different ${differences.join(', ')}; ` +
                  `the new subtask "${title}" was NOT inserted. ` +
                  'Retry with a fresh requestId.',
                sessionId,
              )
            }
            if (recorded.outcome === 'removed' || existing === undefined) {
              return {
                ...snap(),
                message:
                  `Subtask "${recorded.title}" was already created by request ${requestId} ` +
                  'and has since been removed; the repeated request did not recreate it. ' +
                  'Send a fresh requestId with a different payload to add it again.',
              }
            }
            return {
              ...snap(),
              message:
                `Subtask "${existing.title}" (${existing.id}) already exists; ` +
                `the repeated request ${requestId} was not inserted again.` +
                (placementComparable
                  ? ''
                  : ' This record predates placement tracking, so its position was not compared.'),
            }
          }
        }
        if (target.subtasks.length >= MAX_SUBTASKS) {
          throw new Error(`A task can hold at most ${MAX_SUBTASKS} subtasks; remove or merge some first.`)
        }
        const now = nowMs()
        const indexOf = (subtaskId) => target.subtasks.findIndex((item) => item.id === subtaskId)
        let insertAt = target.subtasks.length
        if (afterId !== '') {
          const anchor = indexOf(afterId)
          if (anchor === -1) throw new Error(`Unknown subtask id: ${afterId}`)
          insertAt = anchor + 1
        } else if (beforeId !== '') {
          const anchor = indexOf(beforeId)
          if (anchor === -1) throw new Error(`Unknown subtask id: ${beforeId}`)
          insertAt = anchor
        } else if (position === 'start') {
          insertAt = 0
        }
        const created = {
          id: newId('sub'),
          title,
          doneWhen,
          status: 'pending',
          done: false,
          evidence: '',
          autoFinalized: false,
          updatedAt: now,
        }
        // Only record a request id when the caller sent one; an undefined property
        // would make the tool result non-lossless JSON.
        if (requestId !== '') created.requestId = requestId
        if (requestId !== '') created.requestPlacement = placementKey
        target.subtasks.splice(insertAt, 0, created)
        if (requestId !== '') {
          recordRequestKey(target, requestId, {
            title,
            doneWhen,
            placement: placementKey,
            // A fresh record always observed the position it was applied at, so
            // later replays must compare placement strictly.
            placementKnown: true,
            subtaskId: created.id,
            outcome: 'inserted',
            at: now,
          })
        }
        consumeUserInstruction(target)
        target.confirmation = null
        // Adding work to a task must never pretend that work is already running.
        // While another task in this session holds the current step, anything
        // added here waits its turn as pending; the running task keeps the pointer
        // and keeps its status. Only a task that is not queued behind someone else
        // starts the new subtask immediately.
        const holder = sessionStepHolder(target.sessionId, target.id)
        const otherTaskRunning = holder !== undefined
        const queuedBehindOtherWork = otherTaskRunning && activeSubtask(target) === undefined
        if (
          !queuedBehindOtherWork &&
          (target.status === 'pending' || target.status === 'needs_review')
        ) {
          target.status = 'in_progress'
        }
        markSelfCheck(target, { planChange: 'subtask added' })
        applyDerivedStatus(target)
        // `ensureActiveSubtask` owns the holder decision, so the queue state is
        // decided in exactly one place: it starts the new step when this task may
        // hold it, and demotes the task back to pending when it may not.
        ensureActiveSubtask(target)
        if (queuedBehindOtherWork) {
          // A derived status treats "some subtasks are done" as "still running".
          // For a task queued behind the one that actually holds the current step
          // that is wrong: nothing of it is running, so it reads as not started.
          target.status = 'pending'
        }
        target.updatedAt = now
        saveState()
        const missingDoneWhen = doneWhen === ''
          ? ' This subtask has no doneWhen; add an acceptance criterion so completion is checkable.'
          : ''
        const planIncomplete = target.kind === 'scheduled' && target.subtasks.length < SCHEDULED_MIN_SUBTASKS
          ? ` PLAN INCOMPLETE: scheduled runs need at least ${SCHEDULED_MIN_SUBTASKS} subtasks with doneWhen (currently ${target.subtasks.length}).`
          : ''
        return {
          ...snap(),
          message:
            `Added subtask "${title}" to "${target.title}".` +
            (insertAt === 0
              ? ' Inserted at the top of the list.'
              : insertAt < target.subtasks.length - 1
                ? ` Inserted at position ${insertAt + 1} of ${target.subtasks.length}.`
                : '') +
            missingDoneWhen +
            planIncomplete +
            checkpointText(target),
        }
      }

      case 'edit_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const sub = target.subtasks.find((item) => item.id === subId)
        if (sub === undefined) throw new Error(`Unknown subtask id: ${subId}`)
        const nextTitle = payload.title === undefined ? undefined : String(payload.title).trim()
        if (nextTitle !== undefined && nextTitle === '') {
          throw new Error('A subtask title cannot be empty.')
        }
        const nextDoneWhen =
          payload.doneWhen === undefined ? undefined : String(payload.doneWhen).trim()
        const nextEvidence =
          payload.evidence === undefined ? undefined : String(payload.evidence)
        if (nextTitle === undefined && nextDoneWhen === undefined && nextEvidence === undefined) {
          throw new Error('edit_subtask needs at least one of title, doneWhen, or evidence.')
        }
        // Changing the acceptance criterion of finished work reopens it (see
        // below), so a refused reopen must be caught BEFORE any field changes.
        // Doing it afterwards left the new criterion attached to the old
        // completion and had already invalidated the stored user decision.
        const willReopen =
          nextDoneWhen !== undefined &&
          nextDoneWhen !== sub.doneWhen &&
          sub.status === 'completed'
        if (willReopen) {
          const conflict = activeSubtaskConflict(target, sub)
          if (conflict !== null) return fail(conflict, sessionId)
          const holderConflict = stepHolderConflict(target)
          if (holderConflict !== null) return fail(holderConflict, sessionId)
        }
        const changed = []
        if (nextTitle !== undefined && nextTitle !== sub.title) {
          sub.title = nextTitle
          changed.push('title')
        }
        if (nextDoneWhen !== undefined && nextDoneWhen !== sub.doneWhen) {
          sub.doneWhen = nextDoneWhen
          changed.push('doneWhen')
        }
        if (nextEvidence !== undefined && nextEvidence !== sub.evidence) {
          sub.evidence = nextEvidence
          changed.push('evidence')
        }
        if (changed.length === 0) {
          return {
            ...snap(),
            message: `Subtask "${sub.title}" already had those values; nothing changed.`,
          }
        }
        // An edited plan invalidates a stored user decision that referred to the old plan.
        consumeUserInstruction(target)
        target.confirmation = null
        // Changing the acceptance criterion of finished work reopens it: the old
        // evidence proved the old criterion, so leaving it `completed` would show a
        // green row the new criterion never satisfied. A title/evidence edit keeps
        // the completion.
        if (changed.includes('doneWhen') && sub.status === 'completed') {
          sub.status = 'in_progress'
          sub.done = false
          sub.autoFinalized = false
          sub.evidence = ''
        }
        // Recompute before saving: without this a finished task kept `completed`
        // with `confirmation === null`, i.e. awaiting a decision that active-task
        // lookup can no longer reach.
        refreshReviewRequired(target)
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
        markSelfCheck(target, { planChange: 'subtask edited' })
        sub.updatedAt = nowMs()
        target.updatedAt = nowMs()
        saveState()
        return {
          ...snap(),
          message:
            `Updated subtask "${sub.title}" (${changed.join(', ')}) on "${target.title}".` +
            (sub.doneWhen === ''
              ? ' This subtask has no doneWhen; add an acceptance criterion so completion is checkable.'
              : '') +
            checkpointText(target),
        }
      }

      case 'remove_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const index = target.subtasks.findIndex((sub) => sub.id === subId)
        if (index === -1) throw new Error(`Unknown subtask id: ${subId}`)
        const [removed] = target.subtasks.splice(index, 1)
        // Keep the key as a tombstone: a retried add with that id must answer from
        // the ledger instead of recreating the subtask the user just removed.
        if (typeof removed.requestId === 'string' && removed.requestId !== '') {
          if (!markRequestKeyRemoved(target, removed.requestId)) {
            recordRequestKey(target, removed.requestId, {
              title: removed.title,
              doneWhen: typeof removed.doneWhen === 'string' ? removed.doneWhen : '',
              placement:
                typeof removed.requestPlacement === 'string' && removed.requestPlacement !== ''
                  ? removed.requestPlacement
                  : 'end',
              placementKnown:
                typeof removed.requestPlacement === 'string' && removed.requestPlacement !== '',
              subtaskId: removed.id,
              outcome: 'removed',
              at: nowMs(),
            })
          }
        }
        target.confirmation = null
        markSelfCheck(target, { planChange: 'subtask removed' })
        refreshReviewRequired(target)
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return {
          ...snap(),
          message: `Removed subtask "${removed.title}" from "${target.title}".` + checkpointText(target),
        }
      }

      case 'toggle_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const sub = target.subtasks.find((item) => item.id === subId)
        if (sub === undefined) throw new Error(`Unknown subtask id: ${subId}`)
        const nextDone = payload.done === undefined ? sub.status !== 'completed' : payload.done === true
        const evidence = typeof payload.evidence === 'string' ? payload.evidence.trim() : ''
        if (nextDone && evidence === '') {
          throw new Error('Completing a subtask requires evidence; call check with status "completed" and evidence.')
        }
        if (nextDone && target.sessionId) {
          const holder = sessionStepHolder(target.sessionId, target.id)
          if (holder !== undefined) {
            throw new Error(
              `Cannot complete subtask "${sub.title}": "${holder.title}" still holds this session's current step. ` +
                'Keep this task queued and finish the current holder first.',
            )
          }
        }
        sub.status = nextDone ? 'completed' : 'pending'
        sub.done = nextDone
        sub.evidence = nextDone ? evidence : ''
        sub.autoFinalized = false
        sub.updatedAt = nowMs()
        target.confirmation = null
        markSelfCheck(target)
        refreshReviewRequired(target)
        applyDerivedStatus(target)
        const advanced = nextDone ? ensureActiveSubtask(target) : null
        target.updatedAt = nowMs()
        saveState()
        const awaiting = isAwaitingConfirmation(target)
        return {
          ...snap(),
          message:
            `${nextDone ? 'Completed' : 'Reopened'} subtask "${sub.title}" in "${target.title}".` +
            (advanced ? ` Started next subtask "${advanced.title}".` : '') +
            (awaiting ? ' The task now awaits user confirmation.' : '') +
            checkpointText(target),
        }
      }

      case 'set_subtask_status': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const sub = target.subtasks.find((item) => item.id === subId)
        if (sub === undefined) throw new Error(`Unknown subtask id: ${subId}`)
        const status = payload.status
        if (!SUBTASK_STATUSES.includes(status)) {
          throw new Error('subtask status must be pending, in_progress, or completed.')
        }
        const evidence = typeof payload.evidence === 'string' ? payload.evidence.trim() : ''
        if (status === 'completed' && evidence === '') {
          throw new Error('Completing a subtask requires evidence; call check with status "completed" and evidence.')
        }
        if (status === 'completed' && target.sessionId) {
          const holder = sessionStepHolder(target.sessionId, target.id)
          if (holder !== undefined) {
            return fail(
              `Cannot complete subtask "${sub.title}": "${holder.title}" still holds this session's current step. ` +
                'Keep this task queued and finish the current holder first.',
              sessionId,
            )
          }
        }
        // Starting a queued task by hand must obey the same single-holder rule as
        // every other start path. Setting the field directly let two tasks hold
        // this session's current step at once, and both were then auto-finalized
        // into needs_review at the turn end.
        if (
          status === 'in_progress' &&
          target.status === 'pending' &&
          target.sessionId !== null &&
          target.sessionId !== undefined &&
          target.sessionId !== '' &&
          hasRunningStepInSession(target.sessionId, target.id)
        ) {
          return fail(
            `Cannot start "${target.title}" yet: another task in this session holds the ` +
              'current step. Finish or cancel it first, or use check on that task.',
            sessionId,
          )
        }
        // The task-level guard above only covers a QUEUED task. Starting a
        // second row inside a task that already runs one leaves two steps
        // active; the turn-end reconciler then finalizes one and strands the
        // other. Reject and say which step is running.
        if (status === 'in_progress') {
          const conflict = activeSubtaskConflict(target, sub)
          if (conflict !== null) return fail(conflict, sessionId)
          // Also covers a COMPLETED task being restarted: the queue guard above
          // only looked at `pending`, so this path wrote `in_progress`, and
          // ensureActiveSubtask demoted the task again - the tool reported a
          // start that never happened and the completion was already gone.
          const holderConflict = stepHolderConflict(
            target,
            `The subtask "${sub.title}" was left unchanged.`,
          )
          if (holderConflict !== null) return fail(holderConflict, sessionId)
        }
        sub.status = status
        sub.done = status === 'completed'
        sub.evidence = status === 'completed' ? evidence : status === 'pending' ? '' : sub.evidence
        sub.autoFinalized = false
        sub.updatedAt = nowMs()
        target.confirmation = null
        // Starting a queued task makes it the active one, so it leaves the queue.
        if (status === 'in_progress' && target.status === 'pending') target.status = 'in_progress'
        markSelfCheck(target)
        refreshReviewRequired(target)
        applyDerivedStatus(target)
        const advanced = status === 'completed' || status === 'cancelled' ? ensureActiveSubtask(target) : null
        target.updatedAt = nowMs()
        saveState()
        return {
          ...snap(),
          message:
            `Set subtask "${sub.title}" to ${status}.` +
            (advanced ? ` Started next subtask "${advanced.title}".` : '') +
            checkpointText(target),
        }
      }

      case 'check': {
        const target = requireTask()
        const requestedSubId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const sub = requestedSubId === ''
          ? activeSubtask(target) ?? target.subtasks.find((item) => item.autoFinalized === true)
          : target.subtasks.find((item) => item.id === requestedSubId)
        if (sub === undefined) {
          throw new Error(
            requestedSubId === ''
              ? 'This task has no active subtask to check.'
              : `Unknown subtask id: ${requestedSubId}`,
          )
        }
        const current = activeSubtask(target)
        if (current !== undefined && current.id !== sub.id) {
          throw new Error(
            `Self-check must target the active subtask "${current.title}" (${current.id}); finish or check it before moving on.`,
          )
        }
        const status = payload.status
        if (status !== 'in_progress' && status !== 'completed') {
          throw new Error('check status must be in_progress or completed.')
        }
        const evidence = typeof payload.evidence === 'string' ? payload.evidence.trim() : ''
        if (status === 'completed' && evidence === '') {
          throw new Error('A completed self-check requires evidence describing what was achieved.')
        }
        if (status === 'completed' && target.sessionId) {
          const holder = sessionStepHolder(target.sessionId, target.id)
          if (holder !== undefined) {
            throw new Error(
              `Cannot check subtask "${sub.title}" as completed: "${holder.title}" still holds this session's current step. ` +
                'Keep this task queued and finish the current holder first.',
            )
          }
        }
        const nextAction = typeof payload.nextAction === 'string' ? payload.nextAction.trim() : ''
        const planChange = typeof payload.planChange === 'string' ? payload.planChange.trim() : ''
        const now = nowMs()
        if (status === 'completed') {
          sub.status = 'completed'
          sub.done = true
          sub.evidence = evidence
          sub.autoFinalized = false
          target.confirmation = null
          markSelfCheck(target, { nextAction, planChange })
          refreshReviewRequired(target)
          applyDerivedStatus(target)
          const advanced = ensureActiveSubtask(target)
          target.updatedAt = now
          sub.updatedAt = now
          saveState()
          return {
            ...snap(),
            message:
              `Self-check completed for "${sub.title}" with evidence.` +
              (advanced ? ` Started next subtask "${advanced.title}".` : '') +
              (isAwaitingConfirmation(target) ? ' The task now awaits user confirmation.' : '') +
              checkpointText(target),
          }
        }
        // A checkpoint belongs to the step that is actually running. Recording it
        // on a queued row moved the task into `in_progress` on paper while
        // `enforceSingleHolder` demoted it again on the next read, so the tool
        // answered "recorded" about a subtask that stayed pending. Both guards
        // run before any field changes for that reason.
        // A finished task is not "queued behind" anyone: reporting it that way sent
        // the caller looking for a queue position that does not exist. There is
        // also nothing running to record a checkpoint on, so say that instead of
        // silently reopening finished work through a status write.
        if (target.status === 'completed') {
          return fail(
            `"${target.title}" is already completed, so there is no running step to ` +
              'record a checkpoint on. To reopen it deliberately, use set_subtask_status ' +
              'with status "in_progress" (it rechecks the session\'s current step first), ' +
              'or create a new task for the follow-up work.',
            sessionId,
          )
        }
        // A QUEUED task is best described by its queue position: that is what the
        // caller needs to reason about, and it says plainly that nothing was
        // recorded. Every other status is a start/resume and is described by the
        // task that holds the step.
        const holder = sessionStepHolder(target.sessionId, target.id)
        if (holder !== undefined) {
          if (target.status === 'pending' && activeSubtask(target) === undefined) {
            return fail(
              `"${target.title}" is queued behind "${holder.title}" and has no active ` +
                'subtask, so this checkpoint was not recorded. Start this task first, or check ' +
                'the task that is actually running.',
              sessionId,
            )
          }
          const holderConflict = stepHolderConflict(
            target,
            `"${sub.title}" was not started and no checkpoint was recorded.`,
          )
          if (holderConflict !== null) return fail(holderConflict, sessionId)
        }
        const subConflict = activeSubtaskConflict(target, sub)
        if (subConflict !== null) return fail(subConflict, sessionId)
        sub.status = 'in_progress'
        sub.done = false
        if (evidence !== '') sub.evidence = evidence
        sub.autoFinalized = false
        sub.updatedAt = now
        target.status =
          target.status === 'pending' || target.status === 'needs_review'
            ? 'in_progress'
            : target.status
        markSelfCheck(target, { nextAction, planChange })
        applyDerivedStatus(target)
        target.updatedAt = now
        saveState()
        return {
          ...snap(),
          message: `Self-check recorded for "${sub.title}" (still in progress).` + checkpointText(target),
        }
      }

      case 'request_confirmation': {
        const target = requireTask()
        target.requiresConfirmation = true
        target.confirmation = null
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return {
          ...snap(),
          message: `Task "${target.title}" now requests user confirmation` +
            (isAwaitingConfirmation(target) ? ' and is waiting for the user.' : '; it will prompt when all subtasks are done.') +
            checkpointText(target),
        }
      }

      case 'confirm': {
        const target = requireTask()
        if (!isAwaitingConfirmation(target)) {
          throw new Error('This task is not awaiting user confirmation.')
        }
        const optionId = payload.optionId
        if (!OPTION_IDS.includes(optionId)) {
          throw new Error('optionId must be complete, continue, defer, cancel, or custom.')
        }
        const customText = typeof payload.customText === 'string' ? payload.customText.trim() : ''
        if (optionId === 'custom' && customText === '') {
          throw new Error('customText is required for the custom option.')
        }
        if (optionId === 'complete' && target.subtasks.length > 0 && !allSubtasksDone(target)) {
          throw new Error('All subtasks must be completed before confirming completion.')
        }
        if (optionId === 'complete' && target.reviewRequired) {
          throw new Error('Auto-finalized subtasks need a self-check with evidence before the task can be completed.')
        }
        const label =
          typeof payload.label === 'string' && payload.label.trim() !== '' ? payload.label.trim() : optionId
        target.confirmation = {
          optionId,
          label,
          customText,
          at: nowMs(),
          acknowledgedAt: null,
          keepForOneTurn: false,
        }
        target.status =
          optionId === 'complete'
            ? 'completed'
            : optionId === 'cancel'
              ? 'cancelled'
              : optionId === 'defer'
                ? 'pending'
                : 'in_progress'
        if (target.status === 'in_progress') ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return { ...snap(), message: `User confirmed task "${target.title}" with "${label}".` }
      }

      case 'set_status': {
        const target = requireTask()
        const status = payload.status
        if (!STATUSES.includes(status)) {
          throw new Error('status must be pending, in_progress, needs_review, completed, or cancelled.')
        }
        if (status === 'completed' && target.subtasks.length > 0 && !allSubtasksDone(target)) {
          throw new Error('All subtasks must be completed before marking the task completed.')
        }
        if (status === 'completed' && target.reviewRequired) {
          throw new Error('Auto-finalized subtasks need a self-check with evidence before the task can be completed.')
        }
        if (status === 'completed') {
          if (target.requiresConfirmation && target.confirmation === null) {
            target.confirmation = {
              optionId: 'complete',
              label: 'Manually completed',
              customText: '',
              at: nowMs(),
            }
          }
        } else {
          target.confirmation = null
        }
        // Starting a task by hand obeys the same one-holder rule as every other
        // start path. Before this check `set_status(B,"in_progress")` started a
        // second task while another one held this session's current step, and both
        // were auto-finalized into needs_review at the turn end.
        if (
          status === 'in_progress' &&
          target.status !== 'in_progress' &&
          target.sessionId !== null &&
          target.sessionId !== undefined &&
          target.sessionId !== '' &&
          sessionStepHolder(target.sessionId, target.id) !== undefined
        ) {
          const holder = sessionStepHolder(target.sessionId, target.id)
          return fail(
            `Cannot start "${target.title}" yet: "${holder.title}" holds this session's ` +
              'current step. Finish or cancel it first, or set this task to pending and ' +
              'let the queue start it.',
            sessionId,
          )
        }
        target.status = status
        // `pending` from set_status means "parked by the user", not "queued": the
        // queue repair would otherwise promote it straight back on the next read
        // and the user could never take a task out of the rotation. Any other
        // transition clears the mark, because starting or finishing a task is an
        // explicit request to take part again.
        target.parked = status === 'pending'
        if (status === 'in_progress') ensureActiveSubtask(target)
        // Parking a task as `pending` must also release the step: keeping its
        // subtask `in_progress` left `sessionStepHolder` pointing at a step nobody
        // was working on, so every queued task starved behind it.
        //
        // `needs_review` is deliberately NOT released. It is a review debt, not a
        // pause: auto-continue is expected to steer it onward, and a task without
        // an active subtask is not a continuation target - releasing there stopped
        // the turn on work the user still owed.
        if (status === 'pending') {
          const parked = activeSubtask(target)
          if (parked !== undefined) {
            parked.status = 'pending'
            parked.done = false
            parked.autoFinalized = false
            parked.updatedAt = nowMs()
          }
        }
        target.updatedAt = nowMs()
        saveState()
        return { ...snap(), message: `Set task "${target.title}" to ${status}.` + checkpointText(target) }
      }

      case 'delete': {
        const target = requireTask()
        if (source === 'tool' && target.autoDraft === true && target.archived !== true) {
          throw new Error(
            'An unclassified user request draft cannot be deleted with the task tool. ' +
              'Read its original text and classify it with triage_draft ' +
              '(merged, duplicate, answered, or dismissed), or adopt it with create(taskId).',
          )
        }
        state.tasks = state.tasks.filter((item) => item.id !== target.id)
        // Deleting a task must not forget what created it: a retried create with
        // the same key would otherwise build the task the user just removed.
        markCreateKeyRemoved(target.sessionId ?? '', target.id)
        lastNotice.delete(target.id)
        for (const [session, id] of lastTouchedTask) {
          if (id === target.id) lastTouchedTask.delete(session)
        }
        saveState()
        return { ...snap(), message: `Deleted task "${target.title}".` }
      }

      case 'triage_draft': {
        const draft = requireTask()
        if (draft.autoDraft !== true || draft.archived === true) {
          throw new Error('triage_draft only accepts an unclassified user request draft.')
        }
        const outcomes = ['merged', 'duplicate', 'answered', 'dismissed']
        const outcome = typeof payload.outcome === 'string' ? payload.outcome.trim() : ''
        if (!outcomes.includes(outcome)) {
          throw new Error('outcome must be one of: merged, duplicate, answered, dismissed.')
        }
        const targetTaskId = typeof payload.targetTaskId === 'string' ? payload.targetTaskId.trim() : ''
        let targetTask = null
        if (outcome === 'merged' || outcome === 'duplicate') {
          if (targetTaskId === '') {
            throw new Error(`triage_draft outcome "${outcome}" requires targetTaskId of an existing task in this session.`)
          }
          targetTask = findTask(targetTaskId)
          if (
            targetTask === undefined ||
            targetTask.sessionId !== sessionId ||
            targetTask.id === draft.id ||
            targetTask.archived === true ||
            targetTask.autoDraft === true
          ) {
            throw new Error('targetTaskId must name another existing, non-draft task in this session.')
          }
        } else if (targetTaskId !== '') {
          throw new Error(`triage_draft outcome "${outcome}" does not accept targetTaskId.`)
        }
        const at = nowMs()
        const note = typeof payload.note === 'string' ? payload.note.trim() : ''
        const originalRequest = draft.requestText || draft.title
        if (outcome === 'answered') {
          const gate = directAnswerGateReason(draft)
          if (gate !== '') {
            throw new Error(
              `Cannot triage_draft as "answered": ${gate}. ` +
                'A direct answer is only the fast path for one atomic, simple question that needs no more than ' +
                `${DIRECT_ANSWER_MAX_INTAKE_TOOLS} lightweight tool calls. Research, multi-source comparison, ` +
                'current-progress analyses, reports, and other multi-step work must be decomposed as a formal task: ' +
                `call task_window {"action":"create","taskId":"${draft.id}","title":"<request title>",` +
                '"subtasks":[<3–7 concrete subtasks with doneWhen>]} and execute them in order. Do not shortcut this ' +
                'request with a long direct answer.',
            )
          }
          // Register the reply without letting a later Q&A overtake older
          // unfinished manual work. Only the front item becomes `待答复` and
          // blocks other tools; later direct answers stay `排队待答` and are
          // armed for delivery only by the runtime's dedicated turn-stopping
          // handoff after preceding work (and its closing prose) has finished.
          const earlierWork = hasEarlierUnfinishedManualWork(draft)
          const queuedBehindEarlierWork =
            earlierWork !== undefined || hasRunningStepInSession(sessionId, draft.id)
          draft.replyPending = !queuedBehindEarlierWork
          draft.replyQueued = queuedBehindEarlierWork
          draft.replyDeliveryArmed = !queuedBehindEarlierWork
          draft.status = queuedBehindEarlierWork ? 'pending' : 'in_progress'
          draft.replyDeliveredAt = null
          draft.triageOutcome = 'answered'
          draft.triageTargetId = ''
          draft.triageNote = note
          draft.triageAt = at
          draft.updatedAt = at
          saveState()
          return {
            ...snap(),
            triage: {
              draftId: draft.id,
              outcome,
              targetTaskId: '',
              pending: true,
              queued: queuedBehindEarlierWork,
              appendedSubtaskId: '',
            },
            message: queuedBehindEarlierWork
              ? `Direct answer queued (排队待答) for request draft "${draft.title}". ` +
                `Earlier unfinished work ("${clipText((earlierWork || state.tasks.find((item) => item.sessionId === sessionId && item.id !== draft.id && taskHoldsStep(item)))?.title || 'current holder', 100)}") ` +
                'comes first. Do not answer this request now and do not modify its queued card; continue the earlier holder. ' +
                'The runtime hands this draft to a fresh AUTO-CONTINUE step as 待答复 and arms its delivery only after preceding work has fully finished; another task\'s completion text or attached tool prose never counts as this answer.'
              : `Direct answer registered for request draft "${draft.title}". The request is now 待答复 and still pending a user-visible reply. ` +
                'Deliver the complete answer NOW in a normal assistant message; do not run more non-task tools (using one revokes this direct-answer classification). Only list is allowed until that reply is delivered; ' +
                'delivery closes the draft into a visible completed answer record and advances to the next queued item.',
          }
        }
        let appendedSubtask = null
        if (outcome === 'merged') {
          if (targetTask.subtasks.length >= MAX_SUBTASKS) {
            throw new Error(`A task can hold at most ${MAX_SUBTASKS} subtasks; cannot merge another request into "${targetTask.title}".`)
          }
          const requestMessageId = draft.requestMessageId || draft.autoDraftMessageId || ''
          appendedSubtask = {
            id: newId('sub'),
            title: `补充请求：${clipText(originalRequest, 120)}`,
            doneWhen: `完成并交付合并请求：${clipText(originalRequest, 300)}`,
            status: 'pending',
            done: false,
            evidence: '',
            autoFinalized: false,
            updatedAt: at,
            sourceDraftId: draft.id,
          }
          if (requestMessageId !== '') appendedSubtask.sourceRequestMessageId = requestMessageId
          targetTask.subtasks.push(appendedSubtask)
          targetTask.confirmation = null
          markSelfCheck(targetTask, { planChange: 'merged user request' })
          const holder = sessionStepHolder(targetTask.sessionId, targetTask.id)
          const queuedBehindOtherWork = holder !== undefined && activeSubtask(targetTask) === undefined
          if (
            !queuedBehindOtherWork &&
            (targetTask.status === 'pending' ||
              targetTask.status === 'needs_review' ||
              targetTask.status === 'completed')
          ) {
            targetTask.status = 'in_progress'
          }
          applyDerivedStatus(targetTask)
          ensureActiveSubtask(targetTask)
          if (queuedBehindOtherWork) targetTask.status = 'pending'
          targetTask.updatedAt = at
        }
        draft.archived = true
        draft.autoDraft = false
        draft.autoDraftMessageId = ''
        draft.replyPending = false
        draft.replyQueued = false
        draft.replyDeliveryArmed = false
        draft.replyDeliveredAt = null
        draft.triageOutcome = outcome
        draft.triageTargetId = targetTask === null ? '' : targetTask.id
        draft.triageNote = note
        draft.triageAt = at
        draft.status = 'completed'
        draft.reviewRequired = false
        draft.nextAction = ''
        draft.updatedAt = at
        saveState()
        return {
          ...snap(),
          triage: {
            draftId: draft.id,
            outcome,
            targetTaskId: draft.triageTargetId,
            pending: false,
            queued: false,
            appendedSubtaskId: appendedSubtask === null ? '' : appendedSubtask.id,
          },
          message:
            (appendedSubtask === null
              ? `Archived request draft "${draft.title}" as ${outcome}. `
              : `Archived request draft "${draft.title}" as merged and appended "${appendedSubtask.title}" to "${targetTask.title}". `) +
            'Continue the current holder, or process the next pending request draft in list order.',
        }
      }

      case 'clear_all': {
        // The user asked for one control that empties the window. It is scoped to
        // the session the click came from, so clearing one conversation never
        // reaches into another one's plan.
        if (sessionId === '') return fail('clear_all needs a sessionId.', sessionId)
        if (source === 'tool') {
          const pendingDrafts = state.tasks.filter(
            (task) => task.sessionId === sessionId && task.autoDraft === true && task.archived !== true,
          )
          if (pendingDrafts.length > 0) {
            return fail(
              'Cannot clear tasks while unclassified user request drafts remain. ' +
                'Classify each draft with triage_draft (or adopt it with create) instead of deleting the requests.',
              sessionId,
            )
          }
        }
        const removed = state.tasks.filter((task) => task.sessionId === sessionId)
        if (removed.length === 0) {
          return { ...snap(), message: 'This session has no tasks to clear.' }
        }
        const removedIds = new Set(removed.map((task) => task.id))
        for (const task of removed) markCreateKeyRemoved(task.sessionId ?? '', task.id)
        state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
        for (const id of removedIds) lastNotice.delete(id)
        for (const [session, id] of lastTouchedTask) {
          if (removedIds.has(id)) lastTouchedTask.delete(session)
        }
        saveState()
        return {
          ...snap(),
          cleared: removed.length,
          message: `Cleared ${removed.length} task(s) from this session.`,
        }
      }

      case 'seed_demo': {
        const sessionTasks = state.tasks.filter((task) => task.sessionId === sessionId)
        if (sessionTasks.length > 0) {
          return { ...snap(), message: 'This session already has tasks; the demo set was not added.' }
        }
        state.tasks.push(...seedTasks(sessionId))
        saveState()
        return { ...snap(), message: 'Loaded the demo task set.' }
      }

      case 'set_notice_frequency': {
        const presetId = typeof payload.preset === 'string' ? payload.preset.trim().toLowerCase() : ''
        const explicitPreset = findNoticePreset(presetId)
        // A settings write must name an intent it actually supports. Without this
        // gate an empty body or a typo (preset "norml") was accepted and quietly
        // rewrote the running settings from the request's absent fields.
        if (presetId !== '' && explicitPreset === undefined) {
          return fail(
            `Unknown notice preset "${presetId}". ` +
              `Valid presets: ${NOTICE_PRESETS.map((item) => item.id).join(', ')}.`,
            sessionId,
          )
        }
        // Both spellings are validated, not just the one that happens to win:
        // previously only `normalEvery` was checked, so {normalEvery:4,
        // noticeEvery:3.9} persisted a fractional interval and {normalEvery:4,
        // noticeEvery:2} silently discarded one of the two requested values.
        const hasNormalEvery = payload.normalEvery !== undefined
        const hasNoticeEvery = payload.noticeEvery !== undefined
        const hasIntervalField = hasNormalEvery || hasNoticeEvery
        const rawInterval = hasNormalEvery ? payload.normalEvery : payload.noticeEvery
        const hasModeField = payload.noticeMode !== undefined
        if (presetId === '' && explicitPreset === undefined && !hasIntervalField && !hasModeField) {
          return fail(
            'set_notice_frequency needs a preset, noticeMode, noticeEvery or normalEvery; ' +
              'nothing was changed.',
            sessionId,
          )
        }
        // Strict: only a real integer is accepted. Number('3') and Number(true)
        // are finite, so coercing here would silently persist a value the tool
        // schema forbids and the user never typed.
        const invalidInterval = (value) =>
          typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50
        if (hasIntervalField) {
          for (const [field, value] of [
            ['normalEvery', hasNormalEvery ? payload.normalEvery : undefined],
            ['noticeEvery', hasNoticeEvery ? payload.noticeEvery : undefined],
          ]) {
            if (value === undefined) continue
            if (invalidInterval(value)) {
              // Reject the whole request: silently keeping the old interval while
              // reporting success would desync the button label from the timer.
              return fail(
                `Invalid ${field} ${JSON.stringify(value)}; ` +
                  'normalEvery/noticeEvery must be an integer from 1 to 50. Nothing was changed.',
                sessionId,
              )
            }
          }
          // Both fields name the same setting. Accepting two different values and
          // picking one is a silent overwrite, so report the conflict instead.
          if (hasNormalEvery && hasNoticeEvery && payload.normalEvery !== payload.noticeEvery) {
            return fail(
              `Conflicting intervals: normalEvery=${JSON.stringify(payload.normalEvery)} and ` +
                `noticeEvery=${JSON.stringify(payload.noticeEvery)} name the same setting. ` +
                'Send only one, or send the same value twice. Nothing was changed.',
              sessionId,
            )
          }
        }
        if (hasModeField) {
          const rawMode = typeof payload.noticeMode === 'string'
            ? payload.noticeMode.trim().toLowerCase()
            : ''
          if (rawMode !== 'throttled' && rawMode !== 'off' && rawMode !== 'always') {
            return fail(
              `Invalid noticeMode ${JSON.stringify(payload.noticeMode)}; ` +
                'use "throttled", "off" or "always". Nothing was changed.',
              sessionId,
            )
          }
        }

        // The default ("normal") tier is the one the user may retune. An explicit
        // interval arrives as `normalEvery`, or as `noticeEvery` on the internal
        // /action route, which omits the tier name.
        const requestedInterval = (() => {
          const direct = Number(payload.normalEvery)
          if (Number.isFinite(direct) && direct >= 1 && direct <= 50) return Math.floor(direct)
          const generic = Number(payload.noticeEvery)
          if (Number.isFinite(generic) && generic >= 1 && generic <= 50) return Math.floor(generic)
          return Number.NaN
        })()
        const requestedMode =
          typeof payload.noticeMode === 'string' ? payload.noticeMode.trim().toLowerCase() : ''
        // An interval without a tier means "retune the editable default tier", so the
        // request carries that tier too. Deriving the tier from prior state instead
        // let a request for 9 resolve back to the default 3 while the reply still
        // said "Applied: custom": the write and the label contradicted each other.
        const preset =
          explicitPreset !== undefined
            ? explicitPreset
            : Number.isFinite(requestedInterval) && (requestedMode === '' || requestedMode === 'throttled')
              ? findNoticePreset('normal')
              : undefined
        const previous = { noticeMode, noticeEvery, normalEvery, noticePreset }
        if (Number.isFinite(requestedInterval)) normalEvery = requestedInterval

        const next = preset === undefined
          ? normalizeSettings(
              { noticeMode: payload.noticeMode, noticeEvery: payload.noticeEvery, normalEvery },
              { noticeMode, noticeEvery, normalEvery, noticePreset },
            )
          : settingsForPreset(preset)
        noticeMode = next.noticeMode
        noticeEvery = next.noticeEvery
        // Take the normalized value back: without this a call that supplies only
        // `noticeEvery` keeps the old `normalEvery` in memory and on disk, so the
        // tier and its interval stay desynced and the next blur retunes the timer.
        normalEvery = next.normalEvery
        noticePreset = next.noticePreset
        state.settings = { noticeMode, noticeEvery, normalEvery, noticePreset }
        lastNotice.clear()
        try {
          saveState()
        } catch (error) {
          noticeMode = previous.noticeMode
          noticeEvery = previous.noticeEvery
          normalEvery = previous.normalEvery
          noticePreset = previous.noticePreset
          throw error
        }

        // Describe the tier that was actually stored, not the one the payload omitted.
        const appliedPreset = findNoticePreset(noticePreset)
        const tierLabel =
          appliedPreset === undefined
            ? `custom (every ${normalEvery})`
            : `${appliedPreset.id}${appliedPreset.editable === true ? ` (editable, every ${normalEvery})` : ''}`
        const hasCustomNormal = normalEvery !== SELF_STATE_RECHECK_CALLS
        return {
          ...snap(),
          message:
            `Self-state notice frequency is now ${noticeMode} (every ${noticeEvery} call(s)); ` +
            `default tier interval is ${normalEvery}${hasCustomNormal ? ' (custom)' : ''}.` +
            ` Presets in button order: ${NOTICE_PRESETS.map((item) => item.id).join(' → ')}.` +
            ` Applied: ${tierLabel}.`,
        }
      }

      default:
        return fail(
          `Unknown action "${String(action)}". Valid actions: ${TOOL_ACTION_NAMES.join(', ')}. ` +
            'Never invent action names; classify an unclassified draft with triage_draft or adopt it with create.',
          sessionId,
        )
    }
  } catch (error) {
    restore()
    return fail(error instanceof Error ? error.message : String(error), sessionId)
  }
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

function writeJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > 1024 * 1024) throw new Error('Request body is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function headerValue(headers, name) {
  if (headers === null || headers === undefined) return ''
  if (typeof headers.get === 'function') return String(headers.get(name) ?? '')
  const value = headers[name]
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

function isCrossSiteRequest(headers) {
  const site = headerValue(headers, 'sec-fetch-site')
  if (site === 'cross-site') return true
  const origin = headerValue(headers, 'origin')
  const host = headerValue(headers, 'host')
  if (origin === '' || origin === 'null' || host === '') return false
  try {
    return new URL(origin).host !== host
  } catch {
    return true
  }
}

async function handleStateResource(request) {
  if (isCrossSiteRequest(request.headers)) {
    return jsonResponse(403, { ok: false, message: 'Cross-site requests are refused.' })
  }
  const url = new URL(request.url, 'http://dsh.internal')
  return withStateTransaction(() => {
    const sessionId = url.searchParams.get('sessionId') ?? ''
    if (sessionId === '') {
      return jsonResponse(200, {
        ok: true,
        tasks: [],
        awaiting: [],
        updatedAt: state.updatedAt,
        loadError,
        recoveryNotice,
      })
    }
    const revision = url.searchParams.get('rev') ?? ''
    if (revision !== '' && Number(revision) === state.updatedAt) {
      return jsonResponse(200, {
        ok: true,
        unchanged: true,
        updatedAt: state.updatedAt,
        loadError,
        recoveryNotice,
      })
    }
    return jsonResponse(200, {
      ...snapshot(sessionId, { includeHistory: false }),
      message: 'Task popup state.',
    })
  })
}

async function handleActionRoute(req, res) {
  if (isCrossSiteRequest(req.headers)) {
    writeJson(res, 403, { ok: false, message: 'Cross-site requests are refused.' })
    return
  }
  if (req.method !== 'POST') {
    writeJson(res, 405, { ok: false, message: 'Method not allowed.' })
    return
  }
  const contentType = String(req.headers['content-type'] ?? '')
  if (!contentType.toLowerCase().includes('application/json')) {
    writeJson(res, 415, { ok: false, message: 'Content-Type must be application/json.' })
    return
  }
  try {
    const text = await readJsonBody(req)
    let body
    try {
      body = JSON.parse(text)
    } catch {
      writeJson(res, 400, { ok: false, message: 'Request body is not valid JSON.' })
      return
    }
    const result = applyAction(body?.action, body, { source: 'http' })
    writeJson(res, result.ok ? 200 : 400, result)
  } catch (error) {
    writeJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

// One sentence, two prompts: the tool description and the system prompt must not
// disagree about how often the self-state notice arrives.
const NOTICE_POLICY_SENTENCE =
  'The self-state notice is injected on demand, not after every result: when the observable state changed, when the self-check just became overdue, and periodically at the interval currently configured by the user (six tiers: low / medium / normal with an editable interval / high / off / always). A saved popup preference overrides the Config default, so do not assume a fixed cadence from this prompt; the notice itself reports the live interval.'

const TOOL_ACTION_NAMES = [
  'list',
  'create',
  'update_task',
  'add_subtask',
  'remove_subtask',
  'toggle_subtask',
  'set_subtask_status',
  'check',
  'edit_subtask',
  'request_confirmation',
  'set_status',
  'triage_draft',
  'delete',
  'clear_all',
  'seed_demo',
  'set_notice_frequency',
]

const TOOL_DESCRIPTION = [
  "Read and edit the task list shown above the composer. Manual tasks are session-owned and persist while unfinished, awaiting confirmation, or awaiting review; scheduled tasks persist until their next occurrence.",
  "ACTION ROUTING (runtime-enforced): every real request first becomes one unclassified intake draft. The \"answered\" direct-answer path is ONLY for ONE simple, atomic question/quick lookup, not for substantive analysis. If a request asks for latest developments or research, multi-source/cross-entity comparison, comprehensive analysis, a report or deliverable, actionable recommendations, or otherwise needs several steps or more than 2 non-task tool calls, it is formal work: call action \"create\" with taskId=draft.id and 3-7 concrete, separately checkable subtasks with real doneWhen BEFORE doing research or fetching sources. Then execute those subtasks in order and record evidence via check. The runtime counts top-level non-task tool calls made while the oldest active draft is unclassified: over 2 makes triage_draft outcome \"answered\" fail with guidance to create a plan. If a draft is already marked \"answered\", doing ANY other non-task tool call before delivering the answer revokes \"answered\", restores it as unclassified, and instructs you to create(taskId). A long report delivered as one answer does not satisfy a multi-step analysis request.",
  "Use action \"list\" first. Every genuine user message opens its OWN unclassified intake draft (autoDraft: true, zero subtasks, shown as 待整理/整理中). Read each ORIGINAL REQUEST in list order and compare it with existing tasks before acting. triage_draft outcome \"merged\" requires targetTaskId of an existing non-draft task and atomically appends the original request as a new pending subtask there (a real plan update, not a promise); \"duplicate\" requires the original task targetTaskId and adds no work; \"dismissed\" closes greetings/out-of-scope chatter immediately with a note. Outcome \"answered\" is always two-phase and NEVER jumps the queue: if this draft is the earliest unfinished manual item it becomes 待答复 and only task_window list is allowed until you deliver the complete answer in a normal assistant text message; if older manual tasks are unfinished it becomes 排队待答 and cannot be answered or modified until its turn. Finishing another task's tool check does not hand a queued reply over: only the runtime's dedicated AUTO-CONTINUE step arms a queued reply as 待答复 in list order, and only visible prose in that armed reply closes it into a completed answer record so the request stays in history. For a genuinely new independent request, adopt the draft with action \"create\", taskId=draft.id, 3-7 concrete subtasks with real doneWhen. A create WITHOUT taskId always creates a separate manual task and never adopts a draft: UI-created tasks omit taskId, so silently claiming the only draft would overwrite real user questions. Never delete an unclassified draft with delete or clear_all; never start a later draft or update another task while an earlier direct answer is pending.",
  "The self-state notice is injected on demand, not after every result: when the observable state changed, when the self-check just became overdue, and periodically at the interval currently configured by the user (six tiers: low / medium / normal with an editable interval / high / off / always). A saved popup preference overrides the Config default, so do not assume a fixed cadence from this prompt; the notice itself reports the live interval. Read it: it names the current subtask, doneWhen, evidence, last self-check, and whether the self-check is overdue.",
  "Work on one subtask at a time. When its doneWhen is met, call \"check\" with status \"completed\" and concrete evidence before starting the next subtask. \"set_subtask_status\" and \"toggle_subtask\" also require evidence for completion, and cannot complete a queued task while another task holds the current step.",
  "Use \"check\" with status \"in_progress\" to record a checkpoint while still working; nextAction and planChange are recorded, and planChange increments planRevision.",
  "Add, edit, or remove subtasks immediately when the plan changes; edit_subtask revises a title, doneWhen, or evidence in place. Never batch completions at the end of the turn or mark a subtask complete without evidence.",
  "Scheduled runs use a persistent task that stays visible after the turn for review; the next occurrence resets it, archives the previous run, and carries auto-finalized items into a review subtask. Manual tasks with a pending confirmation or review also survive until consumed.",
  "At normal turn end an unchecked active subtask is auto-finalized but the task becomes needs_review, not completed. Unclassified request drafts are never cancelled by turn end; auto-continue steers you to triage them. On error, abort, or interruption nothing is cancelled: the plan and its current step are kept for the next turn. Only an explicit cancel ends a task. Set status completed is refused while reviewRequired is true.",
  "If taskId is omitted, task-scoped actions target the runnable task of this session in list order (earliest created first), preferring the task that holds the current step; still pass taskId explicitly when available. A task can hold at most 100 subtasks.",
  "Call \"request_confirmation\" to ask the user to confirm a task; the answered task is retained across the next turn, so call \"list\" to read task.confirmation.",
  "Do not answer a confirmation yourself: that decision belongs to the user.",
].join(' ')

const TASK_PROMPT = [
  "## Task popup protocol",
  "The task list is your external self-state, not a final report. The user watches it while you work. Manual tasks are session-owned and persist while unfinished, awaiting confirmation, or awaiting review; scheduled tasks persist for review until their next occurrence.",
  "ACTION ROUTING — direct answer vs formal task (hard rule): an intake draft with autoDraft:true is not itself a plan or a completed answer. The answered fast path exists ONLY for ONE simple, atomic request/quick lookup that can be fully and reliably answered with at most 2 lightweight non-task tool calls (for example, one weather search plus one lookup) or zero tools for stable common knowledge. If the request asks for latest developments, current/latest progress, research, multi-source or cross-entity comparison, comprehensive analysis, a report, a structured review, actionable recommendations, or any multi-step deliverable, it is formal work and MUST be decomposed by action \"create\" with taskId=draft.id and 3–7 concrete, independently checkable subtasks/doneWhen BEFORE any research or fetching. Then work through them with check. Do not search multiple sources first and only then mark answered; do not package multi-step analysis into one long prose reply. The plugin counts non-task tool calls made under the unclassified draft: when more than 2 have already run, triage_draft outcome \"answered\" is refused and you must create(taskId) a formal plan. If you mark answered and then call ANY non-task tool before delivering the reply, the plugin immediately revokes the answered classification, returns the draft to 整理中, and tells you to create(taskId). At most one simple atomic reply may use the fast path; complex/synthesis requests always need visible subtasks and evidence.",
  "For every user request, start with task_window action \"list\". Every genuine user message opens its OWN intake draft in that same list, with autoDraft: true, zero subtasks and status 待整理/整理中. Read every open draft in list order together with its ORIGINAL REQUEST and the existing tasks. Triage each draft in order: (1) if it continues, corrects, adds detail to, or is already covered by an existing task, call task_window action \"triage_draft\", taskId=draft.id, outcome \"merged\" and targetTaskId=that existing task id plus a short note; merged atomically appends the ORIGINAL REQUEST as a new pending subtask to the target, so inspect and refine the resulting plan rather than merely claiming the target was updated. Outcome \"duplicate\" only links to the original task and adds no work. (2) A direct answer is always two phases and must never jump the queue: first triage_draft outcome \"answered\" with a note. If this is the earliest unfinished manual item, it becomes 待答复 and every task_window action except list is blocked until you deliver the complete user-visible answer in a normal assistant text message. If older manual tasks are unfinished, it becomes 排队待答 and is NOT yet allowed to be answered or modified; continue those earlier tasks. Only the runtime's dedicated AUTO-CONTINUE handoff activates this reply as 待答复 and arms delivery when its turn arrives; another task's final prose or tool-attached text is never that queued reply's answer. Only delivered visible text from the armed reply counts as completion, and it stays as a visible completed answer record, including when it is the first or only request in the session. Never output an answer for a queued draft early, and do not just mark answered and continue searching or answer another question in the same pending step. Dismiss greetings/out-of-scope chatter with outcome \"dismissed\" and a note. (3) For genuinely new independent work adopt the draft with action \"create\", taskId=draft.id, 3-7 concrete subtasks with real doneWhen. Never overwrite one request draft with another, never let later drafts jump ahead of an earlier one, never physically delete an open draft, and never call create/update/check for another task while an earlier direct answer is pending. Process each message's visible answer in order; a reply that only contains a tool call or reasoning is not delivered. After closing/handling one draft, continue the remaining drafts or original holder in order. Use only exact action names from the enum and never invent aliases such as remove_task or delete_task.",
  "Work on one subtask at a time. The self-state notice is injected on demand, not after every result: when the observable state changed, when the self-check just became overdue, and periodically at the interval currently configured by the user (six tiers: low / medium / normal with an editable interval / high / off / always). A saved popup preference overrides the Config default, so do not assume a fixed cadence from this prompt; the notice itself reports the live interval. When a notice arrives it shows the current subtask, its doneWhen, accumulated evidence, the last self-check, and whether the self-check is overdue; use it to know where you are.",
  "When the doneWhen is met, call task_window action \"check\" with status: \"completed\" and concrete evidence before starting the next subtask. Completion without evidence is refused. If the subtask is still in progress and the state is stale, call \"check\" with status: \"in_progress\", a short evidence note, and the next action; this resets the self-check counter.",
  "When the plan changes, add, edit, or remove subtasks immediately; edit_subtask changes a title, doneWhen, or evidence without losing progress, and planChange on check records the revision. Never batch completions at the end of the turn. At normal turn end an unchecked active subtask is auto-finalized but the task becomes needs_review, not completed. Open request drafts stay pending until triaged; an answered draft stays queued as 排队待答 behind older unfinished work, becomes 待答复 only when its turn reaches the front, and stays pending until its visible answer is actually delivered; then it remains visible as a completed answer record. On error, abort, or interruption nothing is cancelled: the plan and its current step are kept for the next turn. Only an explicit cancel ends a task.",
  "Scheduled/automation runs arrive as either [SCHEDULE REMINDER BATCH] or the single [SCHEDULE REMINDER] framing. They use a persistent task whose title starts with \"定时任务：\" and which stays visible after the turn for review; the next occurrence resets it, archives the previous run, and carries auto-finalized items into a review subtask. Call list, add 3-7 subtasks with doneWhen immediately, and keep statuses current. If the notice says PLAN INCOMPLETE, add the missing plan items before doing more work.",
  "If taskId is omitted, task-scoped actions target this session's runnable task in list order (earliest created first), preferring the one holding the current step; still pass taskId and subtaskId explicitly. A task with reviewRequired or status needs_review cannot be marked completed until each auto-finalized subtask is checked with evidence; check without a subtaskId reviews the first auto-finalized item.",
  "When a task needs a user decision or confirmation, call request_confirmation for that task so the client popup is used instead of a plain-text question; do not ask the same question again in text. The popup offers suggested options and a custom answer; after the user answers, call list and follow task.confirmation.",
  "Use task_window for task tracking even if todo_write is also available. Do not answer a confirmation yourself.",
  "If an AUTO-CONTINUE reminder identifies a draft awaiting a direct reply (待答复), deliver that visible answer immediately without any other task_window call; after delivery handle the next draft or holder in list order. A 排队待答 draft is not yet awaiting delivery: never answer or modify it early; finish the earlier holder first. Otherwise classify the oldest open draft with triage_draft or create(taskId). Never merge by only announcing an update: successful merged triage already appends a pending subtask to the target; verify its title/doneWhen and perform it before completing. If an AUTO-CONTINUE reminder arrives for a plan, continue the named current subtask, check it with evidence, and go on to the next one; do not let queued tasks skip ahead. The reminder stops after a few steps; if blocked, say exactly what blocks you.",
].join('\n')

// The popup numbers its rows from position (一、二、三… and 1.1, 1.2 …), so the
// text the agent reads must use the same numbers or the two disagree about which
// row "2.1" is. Derived here from the same position, never stored.
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
function chineseOrdinal(value) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 10) return CN_DIGITS[n]
  if (n < 20) return '十' + (n % 10 === 0 ? '' : CN_DIGITS[n % 10])
  if (n < 100) {
    const tens = Math.floor(n / 10)
    const ones = n % 10
    return CN_DIGITS[tens] + '十' + (ones === 0 ? '' : CN_DIGITS[ones])
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100)
    const rest = n % 100
    const head = CN_DIGITS[hundreds] + '百'
    if (rest === 0) return head
    if (rest < 10) return head + '零' + CN_DIGITS[rest]
    // 110 is 一百一十, not 一百十: only the bare teens (10-19) drop the leading
    // 一, and inside a hundreds number the 一 must be written out.
    if (rest < 20) return head + '一' + chineseOrdinal(rest)
    return head + chineseOrdinal(rest)
  }
  return String(n)
}

function renderToolValue(_args, value) {
  const result = value !== null && typeof value === 'object' ? value : {}
  const tasks = Array.isArray(result.tasks) ? result.tasks : []
  const awaiting = new Set(Array.isArray(result.awaiting) ? result.awaiting : [])
  const lines = [typeof result.message === 'string' ? result.message : 'Task popup updated.']
  if (typeof result.loadError === 'string' && result.loadError !== '') {
    lines.push(`DATA WARNING: ${result.loadError}`)
  }
  // A migration or backup recovery is informational: the data is healthy and
  // already rewritten, so it must never read as a fatal warning.
  if (typeof result.recoveryNotice === 'string' && result.recoveryNotice !== '') {
    lines.push(`INFO: ${result.recoveryNotice}`)
  }
  if (tasks.length > 0) {
    lines.push('', `Tasks (${tasks.length}; awaiting confirmation: ${awaiting.size}):`)
    tasks.slice(0, 25).forEach((task, taskIndex) => {
      const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
      const done = subtasks.filter((sub) => sub.status === 'completed').length
      const progress = subtasks.length > 0 ? ` (${done}/${subtasks.length})` : ''
      const triageLabel =
        task.autoDraft === true && (task.status === 'pending' || task.status === 'in_progress')
          ? task.replyPending === true
            ? '待答复'
            : task.replyQueued === true
              ? '排队待答'
              : task.status === 'pending'
                ? '待整理'
                : '整理中'
          : ''
      const mark =
        triageLabel !== ''
          ? triageLabel
          : task.reviewRequired === true
            ? 'needs_review'
            : awaiting.has(task.id)
              ? 'awaiting'
              : task.status
      const number = chineseOrdinal(taskIndex + 1)
      lines.push(
        `- [${mark}] ${number === '' ? '' : number + '、'}${task.title}${progress} id=${task.id}` +
          (task.reviewRequired === true ? ' reviewRequired' : '') +
          (task.autoDraft === true ? ' autoDraft' : ''),
      )
      if (task.autoDraft === true && typeof task.requestText === 'string' && task.requestText !== '') {
        const original = Array.from(task.requestText)
        const full = original.length > 4000 ? original.slice(0, 3999).join('') + '…' : task.requestText
        lines.push('  - ORIGINAL REQUEST: ' + full.replace(/\n/g, '\n    '))
      }
      if (
        task.autoDraft === true &&
        (task.archived !== true) &&
        (task.replyPending === true || task.replyQueued === true || (Number(task.intakeToolCalls) || 0) > 0 || task.directAnswerRevoked === true)
      ) {
        lines.push(
          `  - direct-answer scope: ${Number(task.intakeToolCalls) || 0}/${DIRECT_ANSWER_MAX_INTAKE_TOOLS} non-task tool call(s) used` +
            (directAnswerGateReason(task) === '' ? '' : ' · FAST PATH BLOCKED; adopt with create(taskId) and subtasks'),
        )
      }
      subtasks.slice(0, 20).forEach((sub, subIndex) => {
        const subStatus = sub.status || (sub.done === true ? 'completed' : 'pending')
        lines.push(
          `  - ${taskIndex + 1}.${subIndex + 1} [${subStatus}] ${sub.title} id=${sub.id}` +
            (sub.autoFinalized === true ? ' autoFinalized' : ''),
        )
      })
      if (task.confirmation !== null && task.confirmation !== undefined) {
        lines.push(
          `  - user confirmation: ${task.confirmation.label || task.confirmation.optionId}` +
            ` (optionId=${task.confirmation.optionId})`,
        )
      }
      if (subtasks.length > 20) lines.push(`  - ...and ${subtasks.length - 20} more subtasks`)
    })
    if (tasks.length > 25) lines.push(`- ...and ${tasks.length - 25} more`)
    const drafts = tasks.filter((task) => task.autoDraft === true)
    if (drafts.length > 0) {
      lines.push(
        '',
        `OPEN REQUEST DRAFTS (${drafts.length}): input records in the same task list, never a queue of new root tasks. Read each ORIGINAL REQUEST in list order against the existing tasks. Merge: triage_draft with outcome merged and targetTaskId of the existing non-draft task; it atomically appends the original request as a new pending subtask to that target. Duplicate: targetTaskId of the original task; dismissed: a note and no target. Direct answer is ONLY the fast path for one simple, atomic reply needing at most ${DIRECT_ANSWER_MAX_INTAKE_TOOLS} lightweight tool calls: triage_draft outcome answered with a note is only phase one — it becomes 待答复 only at the front of the visible list and then only list is allowed until you deliver a normal user-visible assistant answer; if older manual work is unfinished it instead waits as 排队待答, must not be answered or modified, and is promoted automatically in list order. Any other tool call after active 待答复 revokes the classification. Research, multi-source comparison, comprehensive analyses, current-progress reports, and other multi-step work are substantive tasks: call create with taskId=draft.id and 3–7 concrete subtasks BEFORE researching; an unclassified draft that already used more than ${DIRECT_ANSWER_MAX_INTAKE_TOOLS} non-task tool calls is refused by answered. Never delete an unclassified draft with delete or clear_all; process the oldest first and do not start a later draft while an earlier direct answer is still pending.`,
      )
    }
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

export function apply(ctx, config = {}) {
  initializeState(config)
  if (loadError === '') {
    // Materialize an empty state only when the existing source was healthy.
    try {
      withStateTransaction(() => {
        if (loadError === '') saveState()
      })
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error)
      console.error('[task-window-popup] initial save failed:', error)
    }
  } else if (recoveredFrom === '') {
    console.error('[task-window-popup] task data was not overwritten:', loadError)
  }

  ctx.effect(
    () =>
      ctx.on('session/event', (session, event) => {
        const type = event && event.type
        const sessionId = session && typeof session.id === 'string' ? session.id : ''
        if (sessionId === '') return
        if (type === 'user/message') {
          const data = event && event.data
          const message = data && data.message ? data.message : data
          const text = messageText(message)
          const sourceKind =
            (data && data.source && typeof data.source.kind === 'string' ? data.source.kind : '') ||
            (message && message.source && typeof message.source.kind === 'string' ? message.source.kind : '')
          try {
            ensureScheduledTasks(sessionId, text, ctx, sourceKind)
          } catch (error) {
            console.error('[task-window-popup] scheduled task reconciliation failed:', error)
          }
          try {
            const messageId =
              message && typeof message.id === 'string'
                ? message.id
                : data && typeof data.id === 'string'
                  ? data.id
                  : ''
            ensureAutoDraftTask(sessionId, text, sourceKind, messageId)
          } catch (error) {
            console.error('[task-window-popup] automatic task draft failed:', error)
          }
          return
        }
        if (type === 'assistant/message') {
          const data = event && event.data
          const message = data && data.message ? data.message : data
          try {
            finalizeDeliveredReplies(sessionId, message)
          } catch (error) {
            console.error('[task-window-popup] reply delivery reconciliation failed:', error)
          }
          return
        }
        if (type === 'turn/end') {
          lastTouchedTask.delete(sessionId)
          const reasonKind =
            event && event.data && event.data.reason && typeof event.data.reason.kind === 'string'
              ? event.data.reason.kind
              : undefined
          try {
            reconcileTurnEnd(sessionId, reasonKind)
          } catch (error) {
            console.error('[task-window-popup] turn-end reconciliation failed:', error)
          }
          return
        }
        if (type !== 'turn/start') return
        try {
          withStateTransaction(() => {
            lastTouchedTask.delete(sessionId)
            // The continuation budget is per turn: a new request deserves its own
            // eight steps, otherwise the second request in a session inherits an
            // exhausted counter and stops driving immediately.
            autoContinueCount.delete(sessionId)
            const before = state.tasks.length
            let keepChanged = false
            const dropped = []
            // The window is the record of the whole request. While any task of this
            // session still has unfinished work, its finished siblings stay visible:
            // dropping them mid-request made a fresh subtask look like a new task and
            // hid the context the user had just built up.
            const sessionHasUnfinished = state.tasks.some(
              (task) => task.sessionId === sessionId && hasUnfinishedWork(task),
            )
            state.tasks = state.tasks.filter(
              (task) => {
                if (task.sessionId !== sessionId) return true
                if (task.confirmation !== null && task.confirmation.keepForOneTurn === true) {
                  task.confirmation.keepForOneTurn = false
                  keepChanged = true
                  return true
                }
                const keep = retainAcrossTurns(task, sessionHasUnfinished)
                if (!keep) dropped.push(task.id)
                return keep
              },
            )
            // A retained task with pending subtasks but nothing running would leave
            // the agent with no current step, so hand it the next one explicitly.
            // The auto-continue cap is per turn: a task the window stopped driving on
            // an earlier turn must not keep claiming that stop on this one.
            for (const task of state.tasks) {
              if (task.sessionId !== sessionId) continue
              if (task.nextAction === AUTO_CONTINUE_LIMIT_TEXT) {
                task.nextAction = ''
                keepChanged = true
              }
            }
            for (const task of state.tasks) {
              if (task.sessionId !== sessionId) continue
              if (task.status !== 'in_progress') continue
              if (activeSubtask(task) !== undefined) continue
              if (ensureActiveSubtask(task) !== null) keepChanged = true
            }
            // Reclaimed tasks must not leave notice-throttle entries behind.
            for (const id of dropped) lastNotice.delete(id)
            // A new turn is the reset point for the whole session, so a queue whose
            // holder is gone resumes here even if nothing else changed this turn.
            if (promoteQueuedTasks()) keepChanged = true
            if (state.tasks.length !== before || keepChanged) saveState()
          })
        } catch (error) {
          console.error('[task-window-popup] turn-start reset failed:', error)
        }
      }),
    'task-window-popup: finalize at turn end and reset at turn start',
  )

  ctx.effect(
    () =>
      ctx.on('session/disposed', (payload) => {
        const session = payload && payload.session ? payload.session : payload
        const sessionId = session && typeof session.id === 'string' ? session.id : ''
        if (sessionId === '') return
        try {
          withStateTransaction(() => {
            lastTouchedTask.delete(sessionId)
            const before = state.tasks.length
            for (const task of state.tasks) {
              if (task.sessionId === sessionId) lastNotice.delete(task.id)
            }
            state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
            if (state.tasks.length !== before) {
              saveState()
            }
          })
        } catch (error) {
          console.error('[task-window-popup] session cleanup failed:', error)
        }
      }),
    'task-window-popup: drop tasks for a disposed session',
  )

  ctx.effect(
    () =>
      ctx.on('tools/post-execute', async (exec, result, next) => {
        const downstream = await next()
        try {
          if (!exec || !exec.agent || exec.parent !== undefined || exec.name === TOOL_NAME) {
            return downstream
          }
          const sessionId = typeof exec.agent.id === 'string' ? exec.agent.id : ''
          if (sessionId === '') return downstream
          const outcome = withStateTransaction(() => {
            let draftNotice = null
            const pendingReply = state.tasks.find(
              (item) => item.sessionId === sessionId && isPendingReplyDraft(item),
            )
            if (pendingReply !== undefined) {
              // Direct-answer classification is a two-phase obligation to stop
              // researching and answer. Starting more tool work after declaring
              // it answered is the loophole behind the long 6G report: revoke
              // the fast-path classification and make the model decompose the
              // work instead. The tool call itself already ran; this notice reaches
              // the model immediately after its result.
              pendingReply.intakeToolCalls = Math.min((Number(pendingReply.intakeToolCalls) || 0) + 1, 999)
              pendingReply.replyPending = false
              pendingReply.replyQueued = false
              pendingReply.replyDeliveryArmed = false
              pendingReply.replyDeliveredAt = null
              pendingReply.triageOutcome = ''
              pendingReply.triageTargetId = ''
              pendingReply.triageNote = ''
              pendingReply.triageAt = null
              pendingReply.directAnswerRevoked = true
              pendingReply.updatedAt = nowMs()
              lastTouchedTask.set(sessionId, pendingReply.id)
              saveState()
              draftNotice = {
                id: randomUUID(),
                role: 'user',
                content: [{
                  type: 'text',
                  text:
                    '<system-reminder>\n' +
                    `DIRECT_ANSWER_REVOKED: the draft "${pendingReply.title}" (${pendingReply.id}) was marked as a simple direct answer, but the assistant then called ${exec.name}. ` +
                    `Research tool calls now total ${pendingReply.intakeToolCalls}. The answered classification has been revoked and the request is again unclassified (整理中); it cannot be answered or dismissed. ` +
                    'This is multi-step research, not a simple atomic Q&A. Stop using research tools under the draft. ' +
                    `Call task_window {"action":"create","taskId":"${pendingReply.id}","title":"<request title>","subtasks":[<3–7 concrete subtasks with doneWhen>]} now, then work through those subtasks with check. ` +
                    'A direct answer is allowed only for one simple atomic reply needing no more than ' +
                    `${DIRECT_ANSWER_MAX_INTAKE_TOOLS} lightweight tool calls, and no other tool may run after answered.\n` +
                    '</system-reminder>',
                }],
                source: { kind: SELF_STATE_SOURCE_KIND, form: 'notice', summary: 'Direct-answer scope guard' },
              }
            } else {
              const focus = activeTaskForSession(sessionId)
              if (focus !== undefined && focus.autoDraft === true && isUnclaimedAutoDraft(focus, sessionId)) {
                focus.intakeToolCalls = Math.min((Number(focus.intakeToolCalls) || 0) + 1, 999)
                focus.updatedAt = nowMs()
                saveState()
                if (focus.intakeToolCalls > DIRECT_ANSWER_MAX_INTAKE_TOOLS) {
                  draftNotice = {
                    id: randomUUID(),
                    role: 'user',
                    content: [{
                      type: 'text',
                      text:
                        '<system-reminder>\n' +
                        `DIRECT_ANSWER_BLOCKED: request draft "${focus.title}" (${focus.id}) has now used ${focus.intakeToolCalls} non-task tool calls while still unclassified. ` +
                        `The simple direct-answer budget is ${DIRECT_ANSWER_MAX_INTAKE_TOOLS}; triage_draft outcome "answered" is now refused. ` +
                        'This is no longer one atomic simple question. Stop researching under the draft and turn the work into a formal plan now: ' +
                        `task_window {"action":"create","taskId":"${focus.id}","title":"<request title>","subtasks":[<3–7 concrete, separately checkable subtasks each with a real doneWhen>]}. ` +
                        'Then execute the subtasks in order and record evidence with check. Do not try to dismiss or duplicate away substantive work.\n' +
                        '</system-reminder>',
                    }],
                    source: { kind: SELF_STATE_SOURCE_KIND, form: 'notice', summary: 'Direct-answer scope guard' },
                  }
                }
              }
            }
            const task = activeTaskForSession(sessionId)
            if (task === undefined) return { draftNotice, notice: null }
            const active = activeSubtask(task)
            if (
              active === undefined &&
              !isPlanlessHolder(task) &&
              task.kind !== 'scheduled' &&
              task.reviewRequired !== true &&
              task.status !== 'needs_review'
            ) return { draftNotice, notice: null }
            task.callsSinceCheck = Math.min((Number(task.callsSinceCheck) || 0) + 1, 999)
            saveState()
            if (!shouldInjectNotice(task, active)) return { draftNotice, notice: null }
            return { draftNotice, notice: selfStateNotice(task, active) }
          })
          const notices = [outcome?.draftNotice, outcome?.notice].filter(
            (item) => item !== null && item !== undefined,
          )
          if (notices.length === 0) return downstream
          return {
            ...downstream,
            additionalContexts: [...notices, ...(downstream.additionalContexts ?? [])],
          }
        } catch (error) {
          console.error('[task-window-popup] self-state injection failed:', error)
          return downstream
        }
      }),
    'task-window-popup: injected self-state after each tool result',
  )

  // Keep the turn alive while the plan still has untouched subtasks. This is the
  // only supported hook that runs after the model owes nothing more and before the
  // turn boundary commits; steering here puts a message on the next-step inbox, so
  // the loop takes another step instead of closing with work left in the window.
  ctx.effect(
    () =>
      ctx.on('agent/turn-stopping', ({ agent }) => {
        try {
          const sessionId =
            agent !== null && agent !== undefined && typeof agent.id === 'string' ? agent.id : ''
          if (sessionId === '') return
          maybeContinueTurn(agent, sessionId)
        } catch (error) {
          // A failure here must never wedge the turn: the window simply stops
          // driving and the assistant's own stop stands.
          console.error('[task-window-popup] turn continuation failed:', error)
        }
      }),
    'task-window-popup: keep working while the plan is unfinished',
  )

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'task-popup-discipline',
        order: 5,
        text: TASK_PROMPT,
        interpolate: false,
      }),
    'task-window-popup: task discipline prompt',
  )

  ctx.effect(
    () => {
      const offState = ctx.webServer.register({
        kind: 'exact',
        path: `${API_PREFIX}/state`,
        resource: handleStateResource,
      })
      const offAction = ctx.webServer.register({
        kind: 'exact',
        path: `${API_PREFIX}/action`,
        handler: handleActionRoute,
      })
      return () => {
        offState()
        offAction()
      }
    },
    'task-window-popup: state and action routes',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: TOOL_NAME,
        description: TOOL_DESCRIPTION,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: [...TOOL_ACTION_NAMES],
              description:
                'Operation to perform. Use only one of: ' +
                TOOL_ACTION_NAMES.join(', ') +
                '. Never invent action names such as remove_task or delete_task.',
            },
            taskId: { type: 'string', description: 'Task id for task-scoped actions.' },
            requestId: {
              type: 'string',
              description:
                'Idempotency key for "create". Reuse the same value when retrying after a lost ' +
                'response so a retry returns the original task instead of creating a duplicate.',
            },
            title: {
              type: 'string',
              description: 'Task title (create/update) or subtask title (add_subtask).',
            },
            notes: { type: 'string', description: 'Optional task notes.' },
            priority: {
              type: 'string',
              enum: ['high', 'medium', 'low'],
              description: 'Task priority.',
            },
            requiresConfirmation: {
              type: 'boolean',
              description: 'Whether the task should ask the user to confirm completion.',
            },
            subtasks: {
              type: 'array',
              items: {
                anyOf: [
                  { type: 'string' },
                  {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      doneWhen: { type: 'string' },
                      status: {
                        type: 'string',
                        enum: ['pending', 'in_progress', 'completed', 'cancelled'],
                      },
                    },
                    required: ['title'],
                    additionalProperties: false,
                  },
                ],
              },
              description:
                'Initial subtasks for create. Prefer objects with title and a concrete doneWhen; 3-7 actionable steps for multi-step work.',
            },
            subtaskId: {
              type: 'string',
              description: 'Subtask id for toggle/remove/edit_subtask/set_subtask_status/check; omit check to target the active subtask.',
            },
            done: {
              type: 'boolean',
              description: 'New done state for toggle_subtask; completion requires evidence.',
            },
            status: {
              type: 'string',
              enum: ['pending', 'in_progress', 'completed', 'cancelled'],
              description:
                'Status for set_status, set_subtask_status, or check. check accepts only in_progress or completed.',
            },
            doneWhen: {
              type: 'string',
              description: 'Acceptance criterion for add_subtask or edit_subtask; create subtask objects use their own doneWhen.',
            },
            position: {
              type: 'string',
              enum: ['start', 'end'],
              description:
                'Insertion point for add_subtask: "start" puts it first, "end" (default) appends it. Ignored when afterSubtaskId or beforeSubtaskId is given.',
            },
            afterSubtaskId: {
              type: 'string',
              description: 'add_subtask inserts directly after this subtask id; use it to place a step mid-plan.',
            },
            beforeSubtaskId: {
              type: 'string',
              description: 'add_subtask inserts directly before this subtask id; mutually exclusive with afterSubtaskId.',
            },
            evidence: {
              type: 'string',
              description:
                'Concrete result/evidence; required for completion by check, set_subtask_status, or toggle_subtask. edit_subtask can revise it.',
            },
            nextAction: {
              type: 'string',
              description: 'Optional next action recorded with check.',
            },
            planChange: {
              type: 'string',
              description: 'Optional plan-change note; check increments planRevision when provided.',
            },
            outcome: {
              type: 'string',
              enum: ['merged', 'duplicate', 'answered', 'dismissed'],
              description:
                'Outcome for triage_draft. merged requires targetTaskId of another existing non-draft task and atomically appends the original request as a new pending subtask there; duplicate requires the original targetTaskId but adds no work. dismissed closes and hides the draft immediately. answered is ONLY a fast-path for one simple, atomic request needing at most 2 non-task tool calls; after more than 2 the call is refused (research, multi-source comparison, comprehensive analyses, progress reports and multi-step deliverables must use create(taskId) with 3-7 subtasks instead). answered never jumps the queue: if it is the earliest unfinished manual item it becomes 待答复 and blocks all task_window actions except list until a normal user-visible answer is delivered; if older manual tasks are unfinished it becomes 排队待答 (replyQueued:true, replyPending:false) and cannot be answered or modified until a dedicated turn-stopping AUTO-CONTINUE handoff arms it in visible list order; completion prose from another task never counts as its answer. Any other non-task tool call after active 待答复 revokes answered and returns the draft to unclassified. On delivery it becomes a visible completed answer record rather than being hidden.',
            },
            targetTaskId: {
              type: 'string',
              description:
                'Existing non-draft task in this session that a merged or duplicate request draft belongs to.',
            },
            note: {
              type: 'string',
              description: 'Short audit note for triage_draft explaining the classification or intended update. For merged, explain how the appended request fits the target.',
            },
            preset: {
              type: 'string',
              enum: ['low', 'medium', 'normal', 'high', 'off', 'always'],
              description:
                'Self-state notice frequency for set_notice_frequency: low (every 7 calls), medium (5), normal (3, the editable default), high (2), off (never), always (after every result).',
            },
            noticeMode: {
              type: 'string',
              enum: ['throttled', 'off', 'always'],
              description:
                'Explicit notice mode for set_notice_frequency; prefer `preset` unless you need a mode no preset expresses.',
            },
            noticeEvery: {
              type: 'integer',
              description:
                'Throttled interval in tool calls (1-50) for set_notice_frequency. With no preset this selects the normal tier at that interval.',
            },
            normalEvery: {
              type: 'integer',
              description:
                'Editable interval (1-50) of the normal tier; combine with preset:"normal" to retune the default without changing tier.',
            },
          },
          required: ['action'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              message: { type: 'string' },
              tasks: { type: 'array', items: { type: 'object' } },
              awaiting: { type: 'array', items: { type: 'string' } },
              updatedAt: { type: 'number' },
            },
            required: ['ok', 'message'],
            additionalProperties: true,
          },
          render: renderToolValue,
        },
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const input = {
            ...(args !== null && typeof args === 'object' ? args : {}),
            sessionId: exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : '',
          }
          if (input.action === 'confirm') {
            return fail(
              'Confirmation is user-only. The client records the user\'s choice; call "list" to read task.confirmation.',
              input.sessionId,
            )
          }
          return applyAction(input.action, input, { source: 'tool' })
        },
      }),
    'task-window-popup: task_window agent tool',
  )
}

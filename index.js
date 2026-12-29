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
const STATE_VERSION = 5
const SELF_STATE_SOURCE_KIND = 'task-window-popup'
const SELF_STATE_OVERDUE_CALLS = 8
const SELF_STATE_SUMMARY = 'Task self-state'
const SCHEDULED_NOTES_PREFIX = '[scheduled-run'
// DSH writes this exact origin line between the reminder marker and the payload
// (SCHEDULED_MESSAGE_FRAMING); framing detection requires it verbatim.
const SCHEDULED_MESSAGE_FRAMING = 'This is a scheduled message from the user'
const SCHEDULED_MIN_SUBTASKS = 3
const MAX_SUBTASKS = 100
// Replay tombstones kept per task. A request id must keep working after the
// subtask it created is deleted, otherwise a retried request resurrects a plan
// item the user deliberately removed. The ledger is bounded: only the most
// recent keys are retained, and an evicted key simply stops being idempotent.
const MAX_REQUEST_LOG = 50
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
let state = { version: STATE_VERSION, tasks: [], updatedAt: 0 }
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
  // Older records predate the tombstone ledger; their request ids live only on
  // the surviving subtasks, so seed the ledger from them for forward replays.
  const storedLog = normalizeRequestLog(raw.requestLog)
  const knownIds = new Set(storedLog.map((entry) => entry.requestId))
  for (const sub of subtasks) {
    if (typeof sub.requestId !== 'string' || sub.requestId === '' || knownIds.has(sub.requestId)) continue
    knownIds.add(sub.requestId)
    storedLog.push({
      requestId: sub.requestId,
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
    })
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
    title: raw.title.trim(),
    notes,
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
    status: rawStatus === 'completed' && reviewRequired ? 'needs_review' : rawStatus,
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
    callsSinceCheck: Number.isFinite(Number(raw.callsSinceCheck)) && Number(raw.callsSinceCheck) >= 0
      ? Math.floor(Number(raw.callsSinceCheck))
      : 0,
    requestLog: storedLog.slice(-MAX_REQUEST_LOG),
    subtasks,
    createdAt,
    updatedAt,
  }
}

function emptyState() {
  return { version: STATE_VERSION, tasks: [], updatedAt: nowMs(), settings: { noticeMode, noticeEvery } }
}

// A subtask's own requestId disappears with the subtask; the task-level ledger
// is the durable record that the key was already honoured. Each entry keeps the
// payload it was accepted with so a later replay can be compared field by field.
function normalizeRequestLog(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((entry) => {
      if (entry === null || typeof entry !== 'object') return null
      const requestId = typeof entry.requestId === 'string' ? entry.requestId.trim() : ''
      if (requestId === '') return null
      return {
        requestId,
        title: typeof entry.title === 'string' ? entry.title : '',
        doneWhen: typeof entry.doneWhen === 'string' ? entry.doneWhen : '',
        // Older ledgers predate placement tracking. "end" is only a rendering
        // default there, so the entry is marked legacy and a replay compares
        // title/doneWhen alone instead of rejecting a request that never
        // declared a position.
        placement:
          typeof entry.placement === 'string' && entry.placement !== '' ? entry.placement : 'end',
        placementKnown:
          entry.placementKnown === true ||
          (typeof entry.placement === 'string' && entry.placement !== ''),
        subtaskId: typeof entry.subtaskId === 'string' ? entry.subtaskId : '',
        outcome: entry.outcome === 'removed' ? 'removed' : 'inserted',
        at: Number.isFinite(Number(entry.at)) ? Number(entry.at) : nowMs(),
      }
    })
    .filter(Boolean)
    .slice(-MAX_REQUEST_LOG)
}

function findRequestLogEntry(task, requestId) {
  if (requestId === '' || !Array.isArray(task.requestLog)) return undefined
  return task.requestLog.find((entry) => entry.requestId === requestId)
}

function recordRequestLog(task, entry) {
  if (!Array.isArray(task.requestLog)) task.requestLog = []
  const at = task.requestLog.findIndex((item) => item.requestId === entry.requestId)
  if (at !== -1) task.requestLog.splice(at, 1)
  task.requestLog.push(entry)
  if (task.requestLog.length > MAX_REQUEST_LOG) {
    task.requestLog = task.requestLog.slice(-MAX_REQUEST_LOG)
  }
}

function markRequestLogRemoved(task, requestId) {
  const entry = findRequestLogEntry(task, requestId)
  if (entry === undefined) return false
  entry.outcome = 'removed'
  entry.at = nowMs()
  return true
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

function initializeState(config) {
  dataDir = resolveDataDir(config)
  dataFile = join(dataDir, 'tasks.json')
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
  if (repairStalledTasks() && loadError === '') {
    try {
      saveState()
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error)
    }
  }
}

function saveState() {
  const temporary = `${dataFile}.tmp-${process.pid}-${Date.now()}`
  try {
    mkdirSync(dataDir, { recursive: true })
    // Serialize with the candidate revision and only adopt it once the bytes
    // are actually on disk: a failed save must not invalidate the client's
    // revision short-circuit, and must not look like a change.
    const nextUpdatedAt = nowMs()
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

function ensureActiveSubtask(task) {
  if (task.status !== 'in_progress') return null
  if (task.subtasks.some((sub) => sub.status === 'in_progress')) return null
  const next = task.subtasks.find((sub) => sub.status === 'pending')
  if (next === undefined) return null
  next.status = 'in_progress'
  next.done = false
  next.autoFinalized = false
  next.updatedAt = nowMs()
  return next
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
  return state.tasks.some(
    (task) =>
      task.sessionId === sessionId &&
      task.id !== exceptTaskId &&
      task.status !== 'cancelled' &&
      task.status !== 'completed' &&
      activeSubtask(task) !== undefined,
  )
}

function promoteQueuedTask(task, { ignoreOtherRunning = false } = {}) {
  if (task === null || task === undefined) return false
  if (task.kind === 'scheduled') return false
  if (task.status !== 'pending') return false
  if (!Array.isArray(task.subtasks) || task.subtasks.length === 0) return false
  if (activeSubtask(task) !== undefined) return false
  if (!task.subtasks.some((sub) => sub.status === 'pending')) return false
  if (!ignoreOtherRunning && hasRunningStepInSession(task.sessionId, task.id)) return false
  task.status = 'in_progress'
  const started = ensureActiveSubtask(task)
  if (started === null) {
    task.status = 'pending'
    return false
  }
  task.updatedAt = nowMs()
  return true
}

// Called at every turn boundary and before every read, so a queue whose holder
// went away is resumed on the very next chance rather than never.
function promoteQueuedTasks() {
  let changed = false
  const sessions = new Set()
  for (const task of state.tasks) {
    if (task.sessionId !== null && task.sessionId !== undefined) sessions.add(task.sessionId)
  }
  for (const sessionId of sessions) {
    if (hasRunningStepInSession(sessionId, '')) continue
    const queued = state.tasks
      .filter(
        (task) =>
          task.sessionId === sessionId &&
          promoteQueuedCandidate(task),
      )
      .sort(
        (a, b) =>
          (a.createdAt || a.updatedAt || 0) - (b.createdAt || b.updatedAt || 0) ||
          (a.updatedAt || 0) - (b.updatedAt || 0),
      )
    const next = queued[0]
    if (next !== undefined && promoteQueuedTask(next, { ignoreOtherRunning: true })) {
      changed = true
    }
  }
  return changed
}

function promoteQueuedCandidate(task) {
  return (
    task.kind !== 'scheduled' &&
    task.status === 'pending' &&
    Array.isArray(task.subtasks) &&
    task.subtasks.length > 0 &&
    activeSubtask(task) === undefined &&
    task.subtasks.some((sub) => sub.status === 'pending')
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

function checkpointText(task) {
  if (task === null || task === undefined) return ''
  const active = activeSubtask(task)
  if (active === undefined) {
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
  if (active === null || active === undefined) {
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
  lines.push('If the current subtask is complete, call task_window check with status "completed" and evidence before starting anything else. If the plan changed, update subtasks immediately.')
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
  const runnable = state.tasks
    .filter(
      (task) =>
        task.sessionId === sessionId &&
        task.status !== 'completed' &&
        task.status !== 'cancelled' &&
        (activeSubtask(task) !== undefined ||
          task.reviewRequired === true ||
          task.status === 'needs_review' ||
          (task.kind === 'scheduled' && task.status === 'in_progress')),
    )
    // Work through the list in the order the user sees it. Picking the most
    // recently updated task let a newer task jump ahead of an earlier one that
    // was still waiting, so the earlier task was silently skipped.
    .sort(
      (a, b) =>
        (a.createdAt || a.updatedAt || 0) - (b.createdAt || b.updatedAt || 0) ||
        (a.updatedAt || 0) - (b.updatedAt || 0),
    )
  if (runnable.length === 0) return undefined
  const earliest = runnable[0]
  // A recently touched task is only a tiebreaker among tasks that start at the
  // same point; it must never promote a later task past an earlier waiting one.
  const touchedId = lastTouchedTask.get(sessionId)
  if (touchedId !== undefined && earliest.id !== touchedId) {
    const touched = runnable.find((task) => task.id === touchedId)
    if (touched !== undefined && (touched.createdAt || 0) <= (earliest.createdAt || 0)) {
      return touched
    }
  }
  return earliest
}

function reconcileTurnEnd(sessionId, reasonKind) {
  const normal = reasonKind === undefined || reasonKind === 'completed'
  let changed = false
  for (const task of state.tasks) {
    if (task.sessionId !== sessionId) continue
    const active = task.subtasks.find((sub) => sub.status === 'in_progress')
    if (task.status !== 'in_progress' && active === undefined) continue
    if (normal) {
      if (task.subtasks.length === 0) {
        if (task.kind === 'scheduled') {
          task.status = 'needs_review'
          task.reviewRequired = true
          task.nextAction = 'No subtasks were planned; add 3–7 subtasks with doneWhen on the next run.'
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
    if (title === '定时任务：' || task.title === title) return
    const current = findTask(task.id)
    if (current === undefined || current.occurrenceAt !== task.occurrenceAt) return
    current.title = title
    current.updatedAt = nowMs()
    saveState()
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

function snapshot(sessionId = '', options = {}) {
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
    : state.tasks.filter((task) => task.sessionId === sessionId)
  const withCurrent = tasks.map((task) => {
    const next = {
      ...task,
      currentSubtaskId: activeSubtask(task)?.id ?? null,
    }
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

function applyAction(action, raw) {
  const payload = raw !== null && typeof raw === 'object' ? raw : {}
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
      'delete',
    ])
    if (taskScoped.has(action)) task = activeTaskForSession(sessionId)
  }
  if (task !== undefined) {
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
        const title = typeof payload.title === 'string' ? payload.title.trim() : ''
        if (title === '') throw new Error('A task title is required.')
        const createdAt = nowMs()
        const subtasks = Array.isArray(payload.subtasks)
          ? payload.subtasks
              .slice(0, MAX_SUBTASKS)
              .map((sub) => {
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
                const subStatus =
                  sub !== null && typeof sub === 'object' && SUBTASK_STATUSES.includes(sub.status)
                    ? sub.status
                    : sub !== null && typeof sub === 'object' && sub.done === true
                      ? 'completed'
                      : 'pending'
                return {
                  id: newId('sub'),
                  title: text,
                  doneWhen,
                  status: subStatus,
                  done: subStatus === 'completed',
                  evidence:
                    sub !== null && typeof sub === 'object' && typeof sub.evidence === 'string'
                      ? sub.evidence.trim()
                      : '',
                  autoFinalized: false,
                  updatedAt: createdAt,
                }
              })
              .filter(Boolean)
          : []
        const next = {
          id: newId('task'),
          sessionId: sessionId === '' ? null : sessionId,
          kind: 'manual',
          scheduleId: '',
          occurrenceAt: '',
          runCount: 1,
          history: [],
          reviewRequired: false,
          title,
          notes: typeof payload.notes === 'string' ? payload.notes : '',
          priority: PRIORITIES.includes(payload.priority) ? payload.priority : 'medium',
          // An explicit `pending` is honoured: it is how a caller queues a plan
          // behind work that already holds this session's current step.
          // `promoteQueuedTasks` is what guarantees the queue never loses its
          // holder, so nothing can be stranded here.
          status: STATUSES.includes(payload.status)
            ? payload.status
            : subtasks.length > 0
              ? 'in_progress'
              : 'pending',
          requiresConfirmation: payload.requiresConfirmation === true,
          confirmation: null,
          planRevision: 1,
          lastSelfCheckAt: null,
          nextAction: '',
          planChange: '',
          callsSinceCheck: 0,
          subtasks,
          createdAt,
          updatedAt: createdAt,
        }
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
        if (anchorAt === -1) {
          state.tasks.push(next)
        } else if (typeof payload.beforeTaskId === 'string' && payload.beforeTaskId === anchorId) {
          state.tasks.splice(anchorAt, 0, next)
        } else {
          state.tasks.splice(anchorAt + 1, 0, next)
        }
        touchTask(sessionId, next)
        // saveState throws on failure; applyAction then rolls the push back.
        saveState()
        const missingDoneWhen = subtasks.filter((sub) => sub.doneWhen === '').length
        return {
          ...snap(),
          message:
            `Created task "${next.title}".` +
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
          const title = typeof payload.title === 'string' ? payload.title.trim() : ''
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
          const logged = findRequestLogEntry(target, requestId)
          const existing = target.subtasks.find((item) => item.requestId === requestId)
          const recorded = logged ?? (existing === undefined
            ? undefined
              : {
                requestId,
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
          recordRequestLog(target, {
            requestId,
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
        const otherTaskRunning = state.tasks.some(
          (item) =>
            item.sessionId === target.sessionId &&
            item.id !== target.id &&
            item.status !== 'cancelled' &&
            item.status !== 'completed' &&
            activeSubtask(item) !== undefined,
        )
        const queuedBehindOtherWork = otherTaskRunning && activeSubtask(target) === undefined
        if (
          !queuedBehindOtherWork &&
          (target.status === 'pending' || target.status === 'needs_review')
        ) {
          target.status = 'in_progress'
        }
        markSelfCheck(target, { planChange: 'subtask added' })
        applyDerivedStatus(target)
        if (queuedBehindOtherWork) {
          // A derived status treats "some subtasks are done" as "still running".
          // For a task queued behind the one that actually holds the current step
          // that is wrong: nothing of it is running, so it reads as not started.
          target.status = 'pending'
        } else {
          ensureActiveSubtask(target)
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
          if (!markRequestLogRemoved(target, removed.requestId)) {
            recordRequestLog(target, {
              requestId: removed.requestId,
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
        sub.status = status
        sub.done = status === 'completed'
        sub.evidence = status === 'completed' ? evidence : status === 'pending' ? '' : sub.evidence
        sub.autoFinalized = false
        sub.updatedAt = nowMs()
        target.confirmation = null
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
        target.status = status
        if (status === 'in_progress') ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return { ...snap(), message: `Set task "${target.title}" to ${status}.` + checkpointText(target) }
      }

      case 'delete': {
        const target = requireTask()
        state.tasks = state.tasks.filter((item) => item.id !== target.id)
        lastNotice.delete(target.id)
        for (const [session, id] of lastTouchedTask) {
          if (id === target.id) lastTouchedTask.delete(session)
        }
        saveState()
        return { ...snap(), message: `Deleted task "${target.title}".` }
      }

      case 'clear_all': {
        // The user asked for one control that empties the window. It is scoped to
        // the session the click came from, so clearing one conversation never
        // reaches into another one's plan.
        if (sessionId === '') return fail('clear_all needs a sessionId.', sessionId)
        const removed = state.tasks.filter((task) => task.sessionId === sessionId)
        if (removed.length === 0) {
          return { ...snap(), message: 'This session has no tasks to clear.' }
        }
        const removedIds = new Set(removed.map((task) => task.id))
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
        const rawInterval = payload.normalEvery !== undefined ? payload.normalEvery : payload.noticeEvery
        const hasIntervalField = rawInterval !== undefined
        const hasModeField = payload.noticeMode !== undefined
        if (presetId === '' && explicitPreset === undefined && !hasIntervalField && !hasModeField) {
          return fail(
            'set_notice_frequency needs a preset, noticeMode, noticeEvery or normalEvery; ' +
              'nothing was changed.',
            sessionId,
          )
        }
        if (hasIntervalField) {
          const numeric = Number(rawInterval)
          if (!Number.isFinite(numeric) || numeric < 1 || numeric > 50) {
            // Reject the whole request: silently keeping the old interval while
            // reporting success would desync the button label from the timer.
            return fail(
              `Invalid interval ${JSON.stringify(rawInterval)}; ` +
                'normalEvery/noticeEvery must be an integer from 1 to 50. Nothing was changed.',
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
        return fail(`Unknown action "${String(action)}".`, sessionId)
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
    const result = applyAction(body?.action, body)
    writeJson(res, result.ok ? 200 : 400, result)
  } catch (error) {
    writeJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

// One sentence, two prompts: the tool description and the system prompt must not
// disagree about how often the self-state notice arrives.
const NOTICE_POLICY_SENTENCE =
  'The self-state notice is injected on demand, not after every result: when the observable state changed, when the self-check just became overdue, and periodically at the interval currently configured by the user (six tiers: low / medium / normal with an editable interval / high / off / always). A saved popup preference overrides the Config default, so do not assume a fixed cadence from this prompt; the notice itself reports the live interval.'

const TOOL_DESCRIPTION = [
  'Read and edit the task list shown above the composer. Manual tasks are per-turn, but pending confirmation/review tasks persist until consumed; scheduled tasks persist until their next occurrence.',
  'Use action "list" first. Create tasks with "create"; each subtask should include a concrete doneWhen acceptance criterion. When subtasks exist, create starts the first one in_progress automatically.',
  NOTICE_POLICY_SENTENCE + ' Read it: it names the current subtask, doneWhen, evidence, last self-check, and whether the self-check is overdue.',
  'Work on one subtask at a time. When its doneWhen is met, call "check" with status "completed" and concrete evidence before starting the next subtask. "set_subtask_status" and "toggle_subtask" also require evidence for completion.',
  'Use "check" with status "in_progress" to record a checkpoint while still working; nextAction and planChange are recorded, and planChange increments planRevision.',
  'Add, edit, or remove subtasks immediately when the plan changes; edit_subtask revises a title, doneWhen, or evidence in place. Never batch completions at the end of the turn or mark a subtask complete without evidence.',
  'Scheduled runs use a persistent task that stays visible after the turn for review; the next occurrence resets it, archives the previous run, and carries auto-finalized items into a review subtask. Manual tasks with a pending confirmation or review also survive until consumed.',
  'At normal turn end an unchecked active subtask is auto-finalized but the task becomes needs_review, not completed; on error or abort it is cancelled. Set status completed is refused while reviewRequired is true.',
  'If taskId is omitted, task-scoped actions target the most recently touched active/review task; still pass taskId explicitly when available. A task can hold at most 100 subtasks.',
  'Call "request_confirmation" to ask the user to confirm a task; the answered task is retained across the next turn, so call "list" to read task.confirmation.',
  'Do not answer a confirmation yourself: that decision belongs to the user.',
].join(' ')

const TASK_PROMPT = [
  '## Task popup protocol',
  'The task list is your external self-state, not a final report. The user watches it while you work. Manual tasks are per-turn, but a pending confirmation or review task is retained until consumed; scheduled tasks persist for review until their next occurrence.',
  'For every user request, start with `task_window` action "list"; create this turn\'s task with 3–7 concrete subtasks. Give every subtask a real `doneWhen` acceptance criterion. When subtasks exist, `create` starts the first one in_progress automatically.',
  'Work on one subtask at a time. ' + NOTICE_POLICY_SENTENCE + ' When a notice arrives it shows the current subtask, its doneWhen, accumulated evidence, the last self-check, and whether the self-check is overdue; use it to know where you are.',
  'When the doneWhen is met, call `task_window` action "check" with `status: "completed"` and concrete `evidence` before starting the next subtask. Completion without evidence is refused. If the subtask is still in progress and the state is stale, call "check" with `status: "in_progress"`, a short evidence note, and the next action; this resets the self-check counter.',
  'When the plan changes, add, edit, or remove subtasks immediately; `edit_subtask` changes a title, doneWhen, or evidence without losing progress, and `planChange` on `check` records the revision. Never batch completions at the end of the turn. At normal turn end an unchecked active subtask is auto-finalized but the task becomes `needs_review`, not completed; on error or abort it is cancelled.',
  'Scheduled/automation runs arrive as either `[SCHEDULE REMINDER BATCH]` or the single `[SCHEDULE REMINDER]` framing. They use a persistent task whose title starts with "定时任务：" and which stays visible after the turn for review; the next occurrence resets it, archives the previous run, and carries auto-finalized items into a review subtask. Call `list`, add 3–7 subtasks with doneWhen immediately, and keep statuses current. If the notice says PLAN INCOMPLETE, add the missing plan items before doing more work.',
  'If `taskId` is omitted, task-scoped actions target the most recently touched active/review task; still pass `taskId` and `subtaskId` explicitly. A task with `reviewRequired` or status `needs_review` cannot be marked completed until each auto-finalized subtask is checked with evidence; `check` without a subtaskId reviews the first auto-finalized item.',
  'When a task needs a user decision or confirmation, call `request_confirmation` for that task so the client popup is used instead of a plain-text question; do not ask the same question again in text. The popup offers suggested options and a custom answer; after the user answers, call `list` and follow `task.confirmation`.',
  'Use `task_window` for task tracking even if `todo_write` is also available. Do not answer a confirmation yourself.',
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
      const mark = task.reviewRequired === true ? 'needs_review' : awaiting.has(task.id) ? 'awaiting' : task.status
      const number = chineseOrdinal(taskIndex + 1)
      lines.push(
        `- [${mark}] ${number === '' ? '' : number + '、'}${task.title}${progress} id=${task.id}` +
          (task.reviewRequired === true ? ' reviewRequired' : ''),
      )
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
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

export function apply(ctx, config = {}) {
  initializeState(config)
  if (loadError === '') {
    // Materialize an empty state only when the existing source was healthy.
    try {
      saveState()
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
        lastTouchedTask.delete(sessionId)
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
        if (state.tasks.length !== before || keepChanged) {
          try {
            saveState()
          } catch (error) {
            console.error('[task-window-popup] turn-start reset failed:', error)
          }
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
        lastTouchedTask.delete(sessionId)
        const before = state.tasks.length
        for (const task of state.tasks) {
          if (task.sessionId === sessionId) lastNotice.delete(task.id)
        }
        state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
        if (state.tasks.length !== before) {
          try {
            saveState()
          } catch (error) {
            console.error('[task-window-popup] session cleanup failed:', error)
          }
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
          const task = activeTaskForSession(sessionId)
          if (task === undefined) return downstream
          const active = activeSubtask(task)
          if (
            active === undefined &&
            task.kind !== 'scheduled' &&
            task.reviewRequired !== true &&
            task.status !== 'needs_review'
          ) return downstream
          task.callsSinceCheck = Math.min((Number(task.callsSinceCheck) || 0) + 1, 999)
          if (!shouldInjectNotice(task, active)) return downstream
          const notice = selfStateNotice(task, active)
          return {
            ...downstream,
            additionalContexts: [notice, ...(downstream.additionalContexts ?? [])],
          }
        } catch (error) {
          console.error('[task-window-popup] self-state injection failed:', error)
          return downstream
        }
      }),
    'task-window-popup: injected self-state after each tool result',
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
              enum: [
                'list',
                'create',
                'update_task',
                'add_subtask',
                'remove_subtask',
                'toggle_subtask',
                'set_subtask_status',
                'check',
                'request_confirmation',
                'set_status',
                'delete',
                'clear_all',
                'seed_demo',
                'set_notice_frequency',
              ],
              description: 'Operation to perform.',
            },
            taskId: { type: 'string', description: 'Task id for task-scoped actions.' },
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
            preset: {
              type: 'string',
              enum: ['low', 'medium', 'normal', 'high', 'off', 'always'],
              description:
                'Self-state notice frequency for set_notice_frequency: low (every 7 calls), medium (5), normal (3, the editable default), high (2), off (never), always (after every result).',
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
          return applyAction(input.action, input)
        },
      }),
    'task-window-popup: task_window agent tool',
  )
}

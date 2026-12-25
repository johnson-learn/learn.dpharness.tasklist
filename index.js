import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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
const STATE_VERSION = 3
const SELF_STATE_SOURCE_KIND = 'task-window-popup'
const SELF_STATE_OVERDUE_CALLS = 8
const SELF_STATE_SUMMARY = 'Task self-state'
const SCHEDULED_NOTES_PREFIX = '[scheduled-run'
const SCHEDULED_MIN_SUBTASKS = 3

function resolveDataDir() {
  if (process.env.DSH_PROFILE_DIR) {
    return join(process.env.DSH_PROFILE_DIR, 'plugin-data', 'task-window-popup')
  }
  if (process.env.DSH_HOME) {
    return join(process.env.DSH_HOME, 'plugin-data', 'task-window-popup')
  }
  return join(homedir(), '.dsh', 'task-window-popup')
}

const dataDir = resolveDataDir()
const dataFile = join(dataDir, 'tasks.json')
const legacyDataFile = join(homedir(), '.dsh', 'task-window-popup', 'tasks.json')

let state = loadState()
const lastTouchedTask = new Map()

function nowMs() {
  return Date.now()
}

function newId(prefix) {
  return `${prefix}_${randomUUID()}`
}

function seedTasks(sessionId = null) {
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
          return {
            id: typeof sub.id === 'string' && sub.id !== '' ? sub.id : newId('sub'),
            title: sub.title.trim(),
            doneWhen: typeof sub.doneWhen === 'string' ? sub.doneWhen.trim() : '',
            status: subStatus,
            done: subStatus === 'completed',
            evidence: typeof sub.evidence === 'string' ? sub.evidence.trim() : '',
            autoFinalized: sub.autoFinalized === true,
            updatedAt: Number.isFinite(Number(sub.updatedAt)) ? Number(sub.updatedAt) : updatedAt,
          }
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
        }
      : null
  const notes = typeof raw.notes === 'string' ? raw.notes : ''
  const scheduleId =
    typeof raw.scheduleId === 'string' && raw.scheduleId !== ''
      ? raw.scheduleId
      : scheduleIdFromNotes(notes)
  const kind = raw.kind === 'scheduled' || scheduleId !== '' ? 'scheduled' : 'manual'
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
    reviewRequired: raw.reviewRequired === true,
    title: raw.title.trim(),
    notes,
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
    status: STATUSES.includes(raw.status) ? raw.status : 'pending',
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
    subtasks,
    createdAt,
    updatedAt,
  }
}

function readStateFile(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const tasks = Array.isArray(parsed.tasks)
      ? parsed.tasks.map(normalizeTask).filter(Boolean)
      : []
    return {
      version: STATE_VERSION,
      tasks,
      updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : nowMs(),
    }
  } catch {
    return null
  }
}

function loadState() {
  const primary = readStateFile(dataFile)
  if (primary !== null) return primary
  if (dataFile !== legacyDataFile) {
    const legacy = readStateFile(legacyDataFile)
    if (legacy !== null) return legacy
  }
  return { version: STATE_VERSION, tasks: [], updatedAt: nowMs() }
}

function saveState() {
  state.updatedAt = nowMs()
  try {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(dataFile, JSON.stringify(state, null, 2), 'utf8')
    return true
  } catch (error) {
    console.error('[task-window-popup] failed to save tasks:', error)
    return false
  }
}

function allSubtasksDone(task) {
  return task.subtasks.length > 0 && task.subtasks.every((sub) => sub.status === 'completed')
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

function applyDerivedStatus(task) {
  if (task.status === 'cancelled') return task
  const total = task.subtasks.length
  if (total === 0) return task
  if (task.subtasks.some((sub) => sub.status === 'cancelled')) {
    task.status = 'cancelled'
    return task
  }
  const completed = task.subtasks.filter((sub) => sub.status === 'completed').length
  const active = task.subtasks.filter((sub) => sub.status === 'in_progress').length
  if (completed === total) {
    task.status = task.reviewRequired
      ? 'needs_review'
      : task.requiresConfirmation && task.confirmation === null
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
    lines.push('Current: no subtask planned')
    lines.push(`Plan: ${task.subtasks.length} subtask(s)${task.kind === 'scheduled' ? `; scheduled runs need at least ${SCHEDULED_MIN_SUBTASKS}` : ''}`)
  } else {
    const index = task.subtasks.indexOf(active) + 1
    lines.push(`Current: ${index}/${task.subtasks.length} "${clipText(active.title, 100)}"`)
    lines.push(`Done when: ${clipText(active.doneWhen || 'not specified', 160)}`)
    lines.push(`Evidence: ${clipText(active.evidence || 'none yet', 160)}`)
  }
  lines.push(
    `Last self-check: ${age} · ${task.callsSinceCheck} tool call(s) since check${overdue ? ' · SELF-CHECK OVERDUE' : ''}`,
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

function activeTaskForSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const touchedId = lastTouchedTask.get(sessionId)
  if (touchedId !== undefined) {
    const touched = findTask(touchedId)
    if (
      touched !== undefined &&
      touched.sessionId === sessionId &&
      touched.status !== 'completed' &&
      touched.status !== 'cancelled' &&
      (activeSubtask(touched) !== undefined ||
        (touched.kind === 'scheduled' && touched.status === 'in_progress'))
    ) return touched
  }
  return state.tasks
    .filter(
      (task) =>
        task.sessionId === sessionId &&
        task.status !== 'completed' &&
        task.status !== 'cancelled' &&
        (activeSubtask(task) !== undefined ||
          (task.kind === 'scheduled' && task.status === 'in_progress')),
    )
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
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
    } else {
      if (active !== undefined) {
        active.status = 'cancelled'
        active.done = false
        active.autoFinalized = false
        active.updatedAt = nowMs()
        changed = true
      }
      task.status = 'cancelled'
      task.reviewRequired = false
    }
    task.updatedAt = nowMs()
    changed = true
  }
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

function parseScheduledReminders(text) {
  if (!text.includes('[SCHEDULE REMINDER BATCH]')) return []
  const marker = 'reminders_json:'
  const at = text.indexOf(marker)
  if (at === -1) return []
  const jsonText = text.slice(at + marker.length).trim()
  for (let end = jsonText.lastIndexOf(']'); end >= 0; end = jsonText.lastIndexOf(']', end - 1)) {
    try {
      const parsed = JSON.parse(jsonText.slice(0, end + 1))
      if (Array.isArray(parsed)) return parsed
    } catch {
      // Try an earlier closing bracket.
    }
  }
  return []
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
  task.subtasks = []
  task.updatedAt = now
}

function ensureScheduledTasks(sessionId, text, ctx) {
  const reminders = parseScheduledReminders(text)
  if (reminders.length === 0) reminders.push(null)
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

function snapshot(sessionId = '') {
  const tasks = sessionId === ''
    ? state.tasks
    : state.tasks.filter((task) => task.sessionId === sessionId)
  const withCurrent = tasks.map((task) => ({
    ...task,
    currentSubtaskId: activeSubtask(task)?.id ?? null,
  }))
  return {
    ok: true,
    tasks: withCurrent,
    awaiting: withCurrent.filter(isAwaitingConfirmation).map((task) => task.id),
    updatedAt: state.updatedAt,
  }
}

function fail(message, sessionId = '') {
  return { ...snapshot(sessionId), ok: false, message }
}

function applyAction(action, raw) {
  const payload = raw !== null && typeof raw === 'object' ? raw : {}
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
  const snap = () => snapshot(sessionId)
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : ''
  let task = taskId === '' ? undefined : findTask(taskId)
  if (task !== undefined && sessionId !== '' && task.sessionId !== sessionId) task = undefined
  if (task === undefined && taskId === '') {
    const taskScoped = new Set([
      'update_task',
      'add_subtask',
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
        const current = snap()
        return {
          ...current,
          message: `Task popup has ${current.tasks.length} task(s) in this session; ${current.awaiting.length} awaiting confirmation.`,
        }
      }

      case 'create': {
        const title = typeof payload.title === 'string' ? payload.title.trim() : ''
        if (title === '') throw new Error('A task title is required.')
        const createdAt = nowMs()
        const subtasks = Array.isArray(payload.subtasks)
          ? payload.subtasks
              .slice(0, 100)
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
        state.tasks.push(next)
        touchTask(sessionId, next)
        if (!saveState()) throw new Error('The task was added in memory but could not be saved to disk.')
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
        const now = nowMs()
        target.subtasks.push({
          id: newId('sub'),
          title,
          doneWhen,
          status: 'pending',
          done: false,
          evidence: '',
          autoFinalized: false,
          updatedAt: now,
        })
        target.confirmation = null
        markSelfCheck(target, { planChange: 'subtask added' })
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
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
            missingDoneWhen +
            planIncomplete +
            checkpointText(target),
        }
      }

      case 'remove_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const index = target.subtasks.findIndex((sub) => sub.id === subId)
        if (index === -1) throw new Error(`Unknown subtask id: ${subId}`)
        const [removed] = target.subtasks.splice(index, 1)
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
        const advanced = status === 'completed' ? ensureActiveSubtask(target) : null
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
          ? activeSubtask(target)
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
        target.status = target.status === 'pending' ? 'in_progress' : target.status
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
        target.confirmation = { optionId, label, customText, at: nowMs() }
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
        for (const [session, id] of lastTouchedTask) {
          if (id === target.id) lastTouchedTask.delete(session)
        }
        saveState()
        return { ...snap(), message: `Deleted task "${target.title}".` }
      }

      case 'seed_demo': {
        const sessionTasks = sessionId === ''
          ? state.tasks
          : state.tasks.filter((task) => task.sessionId === sessionId)
        if (sessionTasks.length > 0) {
          return { ...snap(), message: 'This session already has tasks; the demo set was not added.' }
        }
        state.tasks.push(...seedTasks(sessionId === '' ? null : sessionId))
        saveState()
        return { ...snap(), message: 'Loaded the demo task set.' }
      }

      default:
        return fail(`Unknown action "${String(action)}".`, sessionId)
    }
  } catch (error) {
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
  return jsonResponse(200, { ...snapshot(sessionId), message: 'Task popup state.' })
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

const TOOL_DESCRIPTION = [
  'Read and edit the task list shown above the composer. Manual tasks are per-turn; scheduled tasks persist until their next occurrence.',
  'Use action "list" first. Create tasks with "create"; each subtask should include a concrete doneWhen acceptance criterion. When subtasks exist, create starts the first one in_progress automatically.',
  'The plugin injects a compact self-state notice after each tool result: read it; it names the current subtask, doneWhen, evidence, last self-check, and whether the self-check is overdue.',
  'Work on one subtask at a time. When its doneWhen is met, call "check" with status "completed" and concrete evidence before starting the next subtask. "set_subtask_status" and "toggle_subtask" also require evidence for completion.',
  'Use "check" with status "in_progress" to record a checkpoint while still working; nextAction and planChange are recorded, and planChange increments planRevision.',
  'Add or remove subtasks immediately when the plan changes; never batch completions at the end of the turn or mark a subtask complete without evidence.',
  'Scheduled runs use a persistent task that stays visible after the turn for review; the next occurrence resets it and archives the previous run. Manual tasks are replaced at the next request.',
  'At normal turn end an unchecked active subtask is auto-finalized but the task becomes needs_review, not completed; on error or abort it is cancelled. Set status completed is refused while reviewRequired is true.',
  'If taskId is omitted, task-scoped actions target the most recently touched active task; still pass taskId explicitly when available.',
  'Call "request_confirmation" to ask the user to confirm a task; after the user answers, call "list" to read task.confirmation.',
  'Do not answer a confirmation yourself: that decision belongs to the user.',
].join(' ')

const TASK_PROMPT = [
  '## Task popup protocol',
  'The task list is your external self-state, not a final report. The user watches it while you work. Manual tasks are per-turn and replaced at the next request; scheduled tasks persist for review until their next occurrence.',
  'For every user request, start with `task_window` action "list"; create this turn\'s task with 3–7 concrete subtasks. Give every subtask a real `doneWhen` acceptance criterion. When subtasks exist, `create` starts the first one in_progress automatically.',
  'Work on one subtask at a time. After each tool result the plugin injects a compact self-state notice: read it. It shows the current subtask, its doneWhen, accumulated evidence, the last self-check, and whether the self-check is overdue. Use it to know where you are.',
  'When the doneWhen is met, call `task_window` action "check" with `status: "completed"` and concrete `evidence` before starting the next subtask. Completion without evidence is refused. If the subtask is still in progress and the state is stale, call "check" with `status: "in_progress"`, a short evidence note, and the next action; this resets the self-check counter.',
  'When the plan changes, add or remove subtasks immediately; set `planChange` on `check` so the revision is recorded. Never batch completions at the end of the turn. At normal turn end an unchecked active subtask is auto-finalized but the task becomes `needs_review`, not completed; on error or abort it is cancelled.',
  'Scheduled/automation runs arrive as user messages containing `[SCHEDULE REMINDER BATCH]`. They use a persistent task whose title starts with "定时任务：" and which stays visible after the turn for review; the next occurrence resets it and archives the previous run. Call `list`, add 3–7 subtasks with doneWhen immediately, and keep statuses current. If the notice says PLAN INCOMPLETE, add the missing plan items before doing more work.',
  'If `taskId` is omitted, task-scoped actions target the most recently touched active task; still pass `taskId` and `subtaskId` explicitly. A task with `reviewRequired` or status `needs_review` cannot be marked completed until each auto-finalized subtask is checked with evidence.',
  'When a task needs a user decision or confirmation, call `request_confirmation` for that task so the client popup is used instead of a plain-text question; do not ask the same question again in text. The popup offers suggested options and a custom answer; after the user answers, call `list` and follow `task.confirmation`.',
  'Use `task_window` for task tracking even if `todo_write` is also available. Do not answer a confirmation yourself.',
].join('\n')

function renderToolValue(_args, value) {
  const result = value !== null && typeof value === 'object' ? value : {}
  const tasks = Array.isArray(result.tasks) ? result.tasks : []
  const awaiting = new Set(Array.isArray(result.awaiting) ? result.awaiting : [])
  const lines = [typeof result.message === 'string' ? result.message : 'Task popup updated.']
  if (tasks.length > 0) {
    lines.push('', `Tasks (${tasks.length}; awaiting confirmation: ${awaiting.size}):`)
    for (const task of tasks.slice(0, 25)) {
      const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
      const done = subtasks.filter((sub) => sub.status === 'completed').length
      const progress = subtasks.length > 0 ? ` (${done}/${subtasks.length})` : ''
      const mark = task.reviewRequired === true ? 'needs_review' : awaiting.has(task.id) ? 'awaiting' : task.status
      lines.push(
        `- [${mark}] ${task.title}${progress} id=${task.id}` +
          (task.reviewRequired === true ? ' reviewRequired' : ''),
      )
      for (const sub of subtasks.slice(0, 20)) {
        const subStatus = sub.status || (sub.done === true ? 'completed' : 'pending')
        lines.push(
          `  - [${subStatus}] ${sub.title} id=${sub.id}` +
            (sub.autoFinalized === true ? ' autoFinalized' : ''),
        )
      }
      if (subtasks.length > 20) lines.push(`  - ...and ${subtasks.length - 20} more subtasks`)
    }
    if (tasks.length > 25) lines.push(`- ...and ${tasks.length - 25} more`)
  }
  return [{ type: 'text', text: lines.join('\n') }]
}

export function apply(ctx) {
  // Materialize the loaded file on first activation. The list is replaced only
  // when a new turn starts, so the finished turn remains visible for review.
  saveState()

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
          if (text.includes('[SCHEDULE REMINDER BATCH]')) ensureScheduledTasks(sessionId, text, ctx)
          return
        }
        if (type === 'turn/end') {
          lastTouchedTask.delete(sessionId)
          const reasonKind =
            event && event.data && event.data.reason && typeof event.data.reason.kind === 'string'
              ? event.data.reason.kind
              : undefined
          reconcileTurnEnd(sessionId, reasonKind)
          return
        }
        if (type !== 'turn/start') return
        lastTouchedTask.delete(sessionId)
        const before = state.tasks.length
        state.tasks = state.tasks.filter(
          (task) => task.sessionId !== sessionId || task.kind === 'scheduled',
        )
        if (state.tasks.length !== before) saveState()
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
        state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
        if (state.tasks.length !== before) saveState()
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
          if (active === undefined && task.kind !== 'scheduled') return downstream
          task.callsSinceCheck = Math.min((Number(task.callsSinceCheck) || 0) + 1, 999)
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
                'seed_demo',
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
              description: 'Subtask id for toggle/remove/set_subtask_status/check; omit check to target the active subtask.',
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
              description: 'Acceptance criterion for add_subtask; create subtask objects use their own doneWhen.',
            },
            evidence: {
              type: 'string',
              description:
                'Concrete result/evidence; required for completion by check, set_subtask_status, or toggle_subtask.',
            },
            nextAction: {
              type: 'string',
              description: 'Optional next action recorded with check.',
            },
            planChange: {
              type: 'string',
              description: 'Optional plan-change note; check increments planRevision when provided.',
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

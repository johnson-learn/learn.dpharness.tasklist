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
const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled']
const SUBTASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled']
const PRIORITIES = ['high', 'medium', 'low']
const OPTION_IDS = ['complete', 'continue', 'defer', 'cancel', 'custom']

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
    title,
    notes,
    priority,
    status,
    requiresConfirmation,
    confirmation: null,
    subtasks: subtasks.map(([subtitle, done]) => ({ id: newId('sub'), title: subtitle, done })),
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
            status: subStatus,
            done: subStatus === 'completed',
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
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : newId('task'),
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId !== '' ? raw.sessionId : null,
    title: raw.title.trim(),
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'medium',
    status: STATUSES.includes(raw.status) ? raw.status : 'pending',
    requiresConfirmation: raw.requiresConfirmation === true,
    confirmation,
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
      version: 1,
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
  return { version: 1, tasks: [], updatedAt: nowMs() }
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
    task.status = task.requiresConfirmation && task.confirmation === null ? 'in_progress' : 'completed'
  } else if (active > 0 || completed > 0 || task.status === 'in_progress') {
    task.status = 'in_progress'
  } else {
    task.status = 'pending'
  }
  return task
}

function ensureActiveSubtask(task) {
  if (task.status !== 'in_progress') return null
  if (task.subtasks.some((sub) => sub.status === 'in_progress')) return null
  const next = task.subtasks.find((sub) => sub.status === 'pending')
  if (next === undefined) return null
  next.status = 'in_progress'
  next.done = false
  return next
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
        task.status = 'completed'
        task.updatedAt = nowMs()
        changed = true
        continue
      }
      if (active !== undefined) {
        active.status = 'completed'
        active.done = true
        changed = true
      }
      applyDerivedStatus(task)
    } else {
      if (active !== undefined) {
        active.status = 'cancelled'
        active.done = false
        changed = true
      }
      task.status = 'cancelled'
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
  const prompt = reminder && typeof reminder.reminder_prompt === 'string' ? reminder.reminder_prompt : ''
  const firstLine = prompt
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '')
  return firstLine === undefined
    ? '定时任务'
    : firstLine.length > 80
      ? firstLine.slice(0, 77) + '…'
      : firstLine
}

function ensureScheduledTasks(sessionId, text) {
  const reminders = parseScheduledReminders(text)
  if (reminders.length === 0) reminders.push(null)
  let changed = false
  for (const reminder of reminders) {
    const scheduleId =
      reminder && typeof reminder.schedule_id === 'string' ? reminder.schedule_id : ''
    const marker = scheduleId === '' ? '[scheduled-run]' : `[scheduled-run:${scheduleId}]`
    if (state.tasks.some((task) => task.sessionId === sessionId && task.notes === marker)) continue
    const now = nowMs()
    state.tasks.push({
      id: newId('task'),
      sessionId,
      title: '定时任务：' + scheduledTitle(reminder),
      notes: marker,
      priority: 'medium',
      status: 'in_progress',
      requiresConfirmation: false,
      confirmation: null,
      subtasks: [],
      createdAt: now,
      updatedAt: now,
    })
    changed = true
  }
  if (changed) saveState()
}

function snapshot(sessionId = '') {
  const tasks = sessionId === ''
    ? state.tasks
    : state.tasks.filter((task) => task.sessionId === sessionId)
  return {
    ok: true,
    tasks,
    awaiting: tasks.filter(isAwaitingConfirmation).map((task) => task.id),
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
  const task = taskId === '' ? undefined : findTask(taskId)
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
                const subStatus =
                  sub !== null && typeof sub === 'object' && SUBTASK_STATUSES.includes(sub.status)
                    ? sub.status
                    : sub !== null && typeof sub === 'object' && sub.done === true
                      ? 'completed'
                      : 'pending'
                return {
                  id: newId('sub'),
                  title: text,
                  status: subStatus,
                  done: subStatus === 'completed',
                }
              })
              .filter(Boolean)
          : []
        const next = {
          id: newId('task'),
          sessionId: sessionId === '' ? null : sessionId,
          title,
          notes: typeof payload.notes === 'string' ? payload.notes : '',
          priority: PRIORITIES.includes(payload.priority) ? payload.priority : 'medium',
          status: STATUSES.includes(payload.status) ? payload.status : 'pending',
          requiresConfirmation: payload.requiresConfirmation === true,
          confirmation: null,
          subtasks,
          createdAt: nowMs(),
          updatedAt: nowMs(),
        }
        applyDerivedStatus(next)
        ensureActiveSubtask(next)
        state.tasks.push(next)
        if (!saveState()) throw new Error('The task was added in memory but could not be saved to disk.')
        return { ...snap(), message: `Created task "${next.title}".` }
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
        if (changed) {
          applyDerivedStatus(target)
          ensureActiveSubtask(target)
          target.updatedAt = nowMs()
          saveState()
        }
        return { ...snap(), message: `Updated task "${target.title}".` }
      }

      case 'add_subtask': {
        const target = requireTask()
        const title = typeof payload.title === 'string' ? payload.title.trim() : ''
        if (title === '') throw new Error('A subtask title is required.')
        target.subtasks.push({ id: newId('sub'), title, status: 'pending', done: false })
        target.confirmation = null
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return { ...snap(), message: `Added subtask "${title}" to "${target.title}".` }
      }

      case 'remove_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const index = target.subtasks.findIndex((sub) => sub.id === subId)
        if (index === -1) throw new Error(`Unknown subtask id: ${subId}`)
        const [removed] = target.subtasks.splice(index, 1)
        target.confirmation = null
        applyDerivedStatus(target)
        ensureActiveSubtask(target)
        target.updatedAt = nowMs()
        saveState()
        return { ...snap(), message: `Removed subtask "${removed.title}" from "${target.title}".` }
      }

      case 'toggle_subtask': {
        const target = requireTask()
        const subId = typeof payload.subtaskId === 'string' ? payload.subtaskId : ''
        const sub = target.subtasks.find((item) => item.id === subId)
        if (sub === undefined) throw new Error(`Unknown subtask id: ${subId}`)
        const nextDone = payload.done === undefined ? sub.status !== 'completed' : payload.done === true
        sub.status = nextDone ? 'completed' : 'pending'
        sub.done = nextDone
        target.confirmation = null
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
            (awaiting ? ' The task now awaits user confirmation.' : ''),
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
        sub.status = status
        sub.done = status === 'completed'
        target.confirmation = null
        applyDerivedStatus(target)
        const advanced = status === 'completed' ? ensureActiveSubtask(target) : null
        target.updatedAt = nowMs()
        saveState()
        return {
          ...snap(),
          message:
            `Set subtask "${sub.title}" to ${status}.` +
            (advanced ? ` Started next subtask "${advanced.title}".` : ''),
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
            (isAwaitingConfirmation(target) ? ' and is waiting for the user.' : '; it will prompt when all subtasks are done.'),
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
          throw new Error('status must be pending, in_progress, completed, or cancelled.')
        }
        if (status === 'completed' && target.subtasks.length > 0 && !allSubtasksDone(target)) {
          throw new Error('All subtasks must be completed before marking the task completed.')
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
        return { ...snap(), message: `Set task "${target.title}" to ${status}.` }
      }

      case 'delete': {
        const target = requireTask()
        state.tasks = state.tasks.filter((item) => item.id !== target.id)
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
  'Read and edit the task list for the current turn, shown above the composer.',
  'The task list is per-turn. On normal turn end the active subtask is finalized; on error or abort it is marked cancelled; the finished turn remains visible for review and is replaced at the start of the next request.',
  'Use action "list" first. Create tasks with "create"; maintain subtasks with "add_subtask", "remove_subtask", "toggle_subtask", and "set_subtask_status".',
  'Decompose multi-step work into roughly 3–7 actionable subtasks that show the approach and are concrete steps; avoid one vague item and avoid micro-steps.',
  'At the start of a task, set the task status to in_progress; the first pending subtask starts automatically. When a subtask finishes, set it completed immediately; the next pending subtask starts automatically. Do not wait until the task or turn ends to update all subtasks at once.',
  'Add or remove subtasks as the plan changes, and toggle each subtask done as soon as it finishes; keep the parent task and list current.',
  'Completing subtasks advances the task status automatically; when all subtasks are done and requiresConfirmation is true, the task waits for the user.',
  'The client pops a confirmation dialog with suggested options plus a custom answer for a waiting task.',
  'Call "request_confirmation" to ask the user to confirm a task; after the user answers, call "list" to read task.confirmation.',
  'Do not answer a confirmation yourself: that decision belongs to the user.',
].join(' ')

const TASK_PROMPT = [
  '## Task popup discipline',
  'The Task popup is a standing feature of this profile. The user sees this turn\'s task list above the composer, with the total task count and each task status. Confirmations appear as a popup.',
  'Each user request (turn) has its own task list. For every user request (and every delegated task), start by calling `task_window` with `action: "list"`, create or update this turn\'s tasks with `create` / `update_task` / `add_subtask`, and mark the current item `in_progress`. The list remains visible after the turn ends for review and is replaced at the start of the next request, which starts a new list; at turn end the active subtask is finalized on normal completion and cancelled on error or abort, so the review shows the real final state. Do not carry old tasks forward.',
  'Scheduled/automation runs arrive as user messages containing `[SCHEDULE REMINDER BATCH]`. They are still user requests: call `task_window` with `action: "list"`, use the automatically created task whose title starts with "定时任务：", add 3–7 subtasks, and keep statuses current.',
  'Decompose multi-step work into roughly 3–7 actionable subtasks. Each subtask should read as a concrete step and together they should show the approach; avoid a single vague item and avoid micro-steps. Add or remove subtasks immediately when the plan changes, and toggle each subtask done as soon as it finishes so the list stays current.',
  'At the start of each task, call `set_status` with `status: "in_progress"`; the first pending subtask starts automatically. When a subtask finishes, set it `"completed"` immediately; the next pending subtask starts automatically and the parent task completes when all subtasks are completed. Do not wait until the task or turn ends to update all subtasks at once.',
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
      const mark = awaiting.has(task.id) ? 'awaiting' : task.status
      lines.push(`- [${mark}] ${task.title}${progress} id=${task.id}`)
      for (const sub of subtasks.slice(0, 20)) {
        const subStatus = sub.status || (sub.done === true ? 'completed' : 'pending')
        lines.push(`  - [${subStatus}] ${sub.title} id=${sub.id}`)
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
          if (text.includes('[SCHEDULE REMINDER BATCH]')) ensureScheduledTasks(sessionId, text)
          return
        }
        if (type === 'turn/end') {
          const reasonKind =
            event && event.data && event.data.reason && typeof event.data.reason.kind === 'string'
              ? event.data.reason.kind
              : undefined
          reconcileTurnEnd(sessionId, reasonKind)
          return
        }
        if (type !== 'turn/start') return
        const before = state.tasks.length
        state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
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
        const before = state.tasks.length
        state.tasks = state.tasks.filter((task) => task.sessionId !== sessionId)
        if (state.tasks.length !== before) saveState()
      }),
    'task-window-popup: drop tasks for a disposed session',
  )

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'task-popup-discipline',
        order: 20,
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
              items: { type: 'string' },
              description: 'Initial subtask titles for create; use roughly 3-7 concrete steps for multi-step work.',
            },
            subtaskId: { type: 'string', description: 'Subtask id for toggle/remove/set_subtask_status.' },
            done: {
              type: 'boolean',
              description: 'New done state for toggle_subtask; prefer set_subtask_status for start/end transitions.',
            },
            status: {
              type: 'string',
              enum: ['pending', 'in_progress', 'completed', 'cancelled'],
              description: 'Manual status for set_status (task) or set_subtask_status (subtask); use in_progress at start and completed at end.',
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

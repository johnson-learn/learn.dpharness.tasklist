window.__ModuleLoader__.load({
  id: 'dsh-task-window-popup',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    // Runtime namespace kept for existing locales, routes, preferences, and data compatibility.
    const NS = 'task-window-popup'
    const API = '/task-window-popup/api'
    const POLL_MS = 1000

    // Task rows default to expanded so finished/review work stays readable.
    // Remember only explicit user collapses, per session, so a full page reload
    // (which remounts this component and clears its in-memory refs) does not
    // undo the user's choice. New tasks with no stored preference still open.
    const COLLAPSED_TASKS_STORAGE_PREFIX = 'task-window-popup.collapsed-tasks.v1:'

    function readCollapsedTasks(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return new Set()
      try {
        const raw = window.localStorage.getItem(COLLAPSED_TASKS_STORAGE_PREFIX + sessionId)
        if (!raw) return new Set()
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return new Set()
        return new Set(parsed.filter((id) => typeof id === 'string' && id !== ''))
      } catch {
        return new Set()
      }
    }

    function writeCollapsedTasks(sessionId, ids) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      try {
        const key = COLLAPSED_TASKS_STORAGE_PREFIX + sessionId
        if (ids.size === 0) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, JSON.stringify([...ids]))
      } catch {
        // Storage may be unavailable (quota, privacy mode). The in-memory set
        // still protects collapsed rows for the life of this renderer.
      }
    }

    const zh = {
      dockCount: '任务列表（共 {count} 个任务）',
      dockEmpty: '暂无任务',
      toggleSubtasks: '展开/收起子任务',
      loading: '加载中…',
      loadError: '读取任务失败',
      retry: '重试',
      statusPending: '待开始',
      statusInProgress: '进行中',
      statusDraftPending: '待整理',
      statusDraftInProgress: '整理中',
      statusReplyPending: '待答复',
      statusReplyQueued: '排队待答',
      statusCompleted: '已完成',
      statusCancelled: '已取消',
      statusAwaiting: '待确认',
      statusNeedsReview: '待复核',
      reviewRequired: '未自检',
      scheduledTask: '自动',
      runCount: '第 {count} 次',
      userConfirmed: '用户确认',
      unresolvedAdd: '待核对',
      unresolvedAddHint: '该任务上一次新增的结果未知：请重新打开新增表单并核对，再决定是否提交。',
      taskNumber: '任务编号',
      subtaskNumber: '子任务编号',
      noticeFrequency: '自状态频率',
      noticeFreqOff: '关闭',
      noticeFreqLow: '低频',
      noticeFreqMedium: '中频',
      noticeFreqNormal: '默认',
      noticeFreqHigh: '高频',
      noticeFreqAlways: '每次',
      noticeEveryHint: '默认档每几次调用注入一次（1–50）',
      noticeEveryInvalid: '请输入 1–50 的整数',
      noticeEverySaveFailed: '保存失败，已恢复为当前生效值',
      clearAll: '清空全部任务',
      clearAllConfirm: '确定清空本会话的全部任务和子任务？此操作不可撤销。',
      clearAllFailed: '清空失败',
      editSubtask: '编辑',
      deleteSubtask: '删除',
      confirmDelete: '确认删除',
      cancelDelete: '保留',
      deleteFailed: '删除失败。',
      responseUnreadable: '服务端已响应，但内容无法解析；操作可能已生效。',
      addMaybeSaved: '上次新增可能已保存，正在核对…',
      addConfirmedSaved: '上次新增已保存。',
      addNotSaved: '上次新增未生效，可以重新提交。',
      deleteMaybeApplied: '上次删除可能已生效，正在核对…',
      recheckFailed: '核对失败，当前状态未知：',
      retrySafe: '可以重试。',
  recheckOnly: '请先点击“重新核对”，确认这次新增是否生效。',
  recheckAction: '重新核对',
      checkBeforeRetry: '请先确认列表，再决定是否重新提交。',
      deleteRunningHint: '这是当前进行中的子任务，删除后会自动开始下一项。',
      moreActions: '更多操作',
      saveEdit: '保存',
      cancelEdit: '取消',
      editTitle: '子任务标题',
      editDoneWhen: '完成标准',
      editEvidence: '证据',
      titleRequired: '子任务标题不能为空。',
      saveFailed: '保存失败。',
      addSubtask: '新增子任务',
      addSubtaskSave: '添加',
      insertAbove: '在此项之前插入子任务',
      insertBelow: '在此项之后插入子任务',
      insertAtTop: '在最前面插入子任务',
      addTask: '新增任务',
      addTaskAbove: '在此任务之前新增任务',
      addTaskBelow: '在此任务之后新增任务',
      moreTaskActions: '任务操作',
      addTaskTop: '在最前面新增任务',
      addTaskBottom: '在最后面新增任务',
      resizeHandle: '拖动调整任务列表高度（当前 {height}px，最大 {max}px）；方向键微调，双击恢复默认',
      editTask: '编辑任务',
      deleteTask: '删除任务',
      newTaskTitle: '新任务标题',
      newTaskNotes: '备注（可选）',
      newTaskTitleRequired: '任务标题不能为空。',
      taskSaveFailed: '任务保存失败。',
      taskDeleteFailed: '任务删除失败。',
      chooseInsertKind: '要新增什么？',
      chooseInsertTask: '新建任务',
      chooseInsertSubtask: '新建子任务',
      insertChooserHint: '选择新建任务或新建子任务',
      newSubtaskTitle: '新子任务标题',
      newSubtaskDoneWhen: '完成标准（可选）',
      confirmTask: '确认',
      subtaskProgress: '子任务',
      activeSubtask: '当前子任务',
      doneWhen: '完成标准',
      evidence: '证据',
      autoFinalized: '轮末自动完成',
      notSpecified: '未填写',
      errorGeneric: '操作失败，请重试。',
      confirmTitle: '任务确认',
      confirmSubtitle: '请选择一个建议选项，或自行填写处理意见。',
      optComplete: '确认完成',
      optCompleteDesc: '子任务已全部完成，确认关闭任务。',
      optContinue: '继续处理',
      optContinueDesc: '任务尚未结束，保持进行中。',
      optDefer: '暂缓处理',
      optDeferDesc: '先放一放，稍后再处理。',
      optCancel: '取消任务',
      optCancelDesc: '不再执行此任务。',
      optCustom: '自行填写',
      optCustomDesc: '写下你的处理意见，任务保持进行中。',
      optCustomShort: '自定义',
      customPlaceholder: '例如：先等待接口联调，明天再确认。',
      customRequired: '请填写自定义内容。',
    optionUnavailable: '该选项当前不可用，已切换到「继续处理」。',
    statusChanged: '任务状态已更新：{text}',
      later: '稍后',
      submitting: '提交中…',
      submitConfirm: '提交确认',
      allDone: '全部子任务已完成',
      someLeft: '还有子任务未完成',
    }

    const en = {
      dockCount: 'Task list ({count} tasks)',
      dockEmpty: 'No tasks',
      toggleSubtasks: 'Toggle subtasks',
      loading: 'Loading…',
      loadError: 'Could not load tasks',
      retry: 'Retry',
      statusPending: 'Pending',
      statusInProgress: 'In progress',
      statusDraftPending: 'To triage',
      statusDraftInProgress: 'Triaging',
      statusReplyPending: 'Replying',
      statusReplyQueued: 'Queued answer',
      statusCompleted: 'Completed',
      statusCancelled: 'Cancelled',
      statusAwaiting: 'Awaiting',
      statusNeedsReview: 'Needs review',
      reviewRequired: 'Not self-checked',
      scheduledTask: 'Auto',
      runCount: 'Run {count}',
      userConfirmed: 'User confirmed',
      unresolvedAdd: 'Unverified',
      unresolvedAddHint: 'The last add on this task has an unknown outcome. Reopen the add form and re-check before submitting again.',
      taskNumber: 'Task number',
      subtaskNumber: 'Subtask number',
      noticeFrequency: 'Self-state rate',
      noticeFreqOff: 'Off',
      noticeFreqLow: 'Low',
      noticeFreqMedium: 'Medium',
      noticeFreqNormal: 'Default',
      noticeFreqHigh: 'High',
      noticeFreqAlways: 'Every',
      noticeEveryHint: 'Calls between default-tier notices (1–50)',
      noticeEveryInvalid: 'Enter an integer from 1 to 50',
      noticeEverySaveFailed: 'Save failed; restored the current value',
      clearAll: 'Clear all tasks',
      clearAllConfirm: 'Clear every task and subtask in this session? This cannot be undone.',
      clearAllFailed: 'Clear failed',
      editSubtask: 'Edit',
      deleteSubtask: 'Delete',
      confirmDelete: 'Delete it',
      cancelDelete: 'Keep',
      deleteFailed: 'Could not delete.',
      responseUnreadable: 'The host answered, but the body could not be read; the change may have applied.',
      addMaybeSaved: 'The previous add may have been saved; checking…',
      addConfirmedSaved: 'The previous add was saved.',
      addNotSaved: 'The previous add did not apply; it is safe to submit again.',
      deleteMaybeApplied: 'The previous delete may have applied; checking…',
      recheckFailed: 'Check failed, so the current state is unknown:',
      retrySafe: 'It is safe to retry.',
  recheckOnly: 'Click "Re-check" first to confirm whether this add went through.',
  recheckAction: 'Re-check',
      checkBeforeRetry: 'Check the list before submitting again.',
      deleteRunningHint: 'This is the running subtask; the next one starts automatically.',
      moreActions: 'More actions',
      saveEdit: 'Save',
      cancelEdit: 'Cancel',
      editTitle: 'Subtask title',
      editDoneWhen: 'Done when',
      editEvidence: 'Evidence',
      titleRequired: 'A subtask title cannot be empty.',
      saveFailed: 'Could not save.',
      addSubtask: 'Add subtask',
      addSubtaskSave: 'Add',
      insertAbove: 'Insert a subtask before this one',
      insertBelow: 'Insert a subtask after this one',
      insertAtTop: 'Insert a subtask at the top',
      addTask: 'Add task',
      addTaskAbove: 'Add a task before this one',
      addTaskBelow: 'Add a task after this one',
      moreTaskActions: 'Task actions',
      addTaskTop: 'Add a task at the top',
      addTaskBottom: 'Add a task at the end',
      resizeHandle:
        'Drag to resize the task list (now {height}px, up to {max}px); arrow keys adjust, double click resets',
      editTask: 'Edit task',
      deleteTask: 'Delete task',
      newTaskTitle: 'New task title',
      newTaskNotes: 'Notes (optional)',
      newTaskTitleRequired: 'A task title is required.',
      taskSaveFailed: 'Could not save the task.',
      taskDeleteFailed: 'Could not delete the task.',
      chooseInsertKind: 'What should be added?',
      chooseInsertTask: 'New task',
      chooseInsertSubtask: 'New subtask',
      insertChooserHint: 'Choose new task or new subtask',
      newSubtaskTitle: 'New subtask title',
      newSubtaskDoneWhen: 'Done when (optional)',
      confirmTask: 'Confirm',
      subtaskProgress: 'Subtasks',
      activeSubtask: 'Active subtask',
      doneWhen: 'Done when',
      evidence: 'Evidence',
      autoFinalized: 'Auto-finalized',
      notSpecified: 'Not specified',
      errorGeneric: 'Something went wrong. Please try again.',
      confirmTitle: 'Confirm task',
      confirmSubtitle: 'Choose a suggested option, or write your own answer.',
      optComplete: 'Confirm completion',
      optCompleteDesc: 'All subtasks are done; close the task.',
      optContinue: 'Continue working',
      optContinueDesc: 'Keep the task in progress.',
      optDefer: 'Postpone',
      optDeferDesc: 'Put it aside for now.',
      optCancel: 'Cancel task',
      optCancelDesc: 'Stop working on this task.',
      optCustom: 'Write my own answer',
      optCustomDesc: 'Write your own instruction; the task stays in progress.',
      optCustomShort: 'Custom',
      customPlaceholder: 'For example: wait for the API, then confirm tomorrow.',
      customRequired: 'Write your custom answer first.',
    optionUnavailable: 'That option is not available right now; switched to "keep working".',
    statusChanged: 'Task list updated: {text}',
      later: 'Later',
      submitting: 'Submitting…',
      submitConfirm: 'Submit',
      allDone: 'All subtasks are done',
      someLeft: 'Some subtasks are still open',
    }

    const CSS = `
.twp-root {
  box-sizing: border-box;
  height: 100%;
  min-height: 100%;
  overflow-y: auto;
  padding: calc(22px + var(--dsh-frame-top-clearance, 0px)) 26px 48px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.55;
}
.twp-root *, .twp-root *::before, .twp-root *::after { box-sizing: border-box; }
.twp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.twp-title { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: -0.01em; }
.twp-sub { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); max-width: 720px; font-size: 12px; }
.twp-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.twp-btn {
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  border-radius: 8px;
  padding: 6px 12px;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}
.twp-btn:hover { border-color: var(--dsw-alias-brand-primary); }
.twp-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.twp-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: #ffffff; }
.twp-btn-primary:hover { filter: brightness(1.05); }
.twp-btn-ghost { background: transparent; border-color: transparent; color: var(--dsw-alias-label-secondary); }
.twp-btn-ghost:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l1); }
.twp-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); background: transparent; }
.twp-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 14px 0; }
.twp-stat { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); border-radius: 10px; padding: 9px 12px; }
.twp-stat b { display: block; font-size: 20px; line-height: 1.15; }
.twp-stat span { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.twp-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border: 1px solid var(--dsw-alias-state-warn-primary);
  border-radius: 10px; background: var(--dsw-alias-bg-layer-1); margin-bottom: 12px;
}
.twp-banner-copy { display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
.twp-banner-copy b { font-size: 13px; }
.twp-filters { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 12px; }
.twp-filter {
  border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary);
  border-radius: 999px; padding: 4px 10px; font-family: inherit; font-size: 12px; cursor: pointer;
}
.twp-filter:hover { color: var(--dsw-alias-label-primary); }
.twp-filter-active { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); color: var(--dsw-alias-label-primary); }
.twp-list { display: flex; flex-direction: column; gap: 10px; }
.twp-task { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); border-radius: 12px; padding: 14px 16px; }
.twp-task-awaiting { border-color: var(--dsw-alias-state-warn-primary); }
.twp-task-head { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 8px; }
.twp-task-title { margin: 0; font-size: 14px; font-weight: 600; flex: 1; min-width: 180px; overflow-wrap: anywhere; }
.twp-pill {
  font-size: 11px; line-height: 1.6; border-radius: 999px; padding: 1px 8px;
  border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary);
  white-space: nowrap; background: var(--dsw-alias-bg-layer-2);
}
.twp-pill-awaiting { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.twp-pill-completed { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.twp-pill-progress { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.twp-note { margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.twp-progress { height: 4px; background: var(--dsw-alias-bg-layer-2); border-radius: 999px; overflow: hidden; margin: 12px 0 0; }
.twp-progress > i { display: block; height: 100%; background: var(--dsw-alias-brand-primary); border-radius: inherit; }
.twp-progress-label { margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.twp-subs { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
.twp-sub { display: flex; align-items: center; gap: 6px; }
.twp-sub-check { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; cursor: pointer; }
.twp-sub-check input { width: 14px; height: 14px; accent-color: var(--dsw-alias-brand-primary); }
.twp-sub-check span { overflow-wrap: anywhere; }
.twp-sub-done { color: var(--dsw-alias-label-secondary); text-decoration: line-through; }
.twp-sub-remove { padding: 0 6px; font-size: 14px; line-height: 1; opacity: 0.55; }
.twp-sub-remove:hover { opacity: 1; }
.twp-add-sub { display: flex; gap: 6px; margin-top: 8px; }
.twp-add-sub .twp-input { flex: 1; min-width: 120px; }
.twp-input, .twp-textarea, .twp-select {
  width: 100%; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 7px 9px;
  font-family: inherit; font-size: 13px; line-height: 1.4;
}
.twp-textarea { min-height: 60px; resize: vertical; }
.twp-select { cursor: pointer; }
.twp-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 10px; }
.twp-field > span { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.twp-check { display: flex; align-items: center; gap: 8px; font-size: 13px; margin: 10px 0 4px; cursor: pointer; }
.twp-check input { width: 14px; height: 14px; accent-color: var(--dsw-alias-brand-primary); }
.twp-hint { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.twp-confirmed {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin-top: 10px; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px;
}
.twp-confirmed-text { color: var(--dsw-alias-label-secondary); font-style: italic; overflow-wrap: anywhere; }
.twp-task-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 12px; }
.twp-dock {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 6px; padding: 6px 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font-size: 12px;
}
.twp-dock-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.twp-dock-title { font-weight: 600; white-space: nowrap; }
.twp-dock-count { color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; }
.twp-dock-list { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; flex-wrap: wrap; }
.twp-dock-chip {
  display: inline-flex; align-items: center; gap: 5px; max-width: 220px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary); border-radius: 999px; padding: 2px 8px;
  font-family: inherit; font-size: 11px; cursor: pointer; min-width: 0;
}
.twp-dock-chip:hover { border-color: var(--dsw-alias-brand-primary); }
.twp-dock-chip-awaiting { border-color: var(--dsw-alias-state-warn-primary); }
.twp-dock-chip-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.twp-dock-chip-meta { color: var(--dsw-alias-label-secondary); font-size: 10px; }
.twp-dock-chip-badge { color: var(--dsw-alias-state-warn-primary); font-size: 10px; white-space: nowrap; }
.twp-dock-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); flex: none; }
.twp-dock-dot-progress { background: var(--dsw-alias-brand-primary); }
.twp-dock-dot-awaiting { background: var(--dsw-alias-state-warn-primary); }
.twp-dock-more { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.twp-dock-actions { display: flex; align-items: center; gap: 6px; margin-left: auto; }
.twp-dock-btn { padding: 3px 8px; font-size: 11px; border-radius: 7px; }
@media (max-width: 720px) {
  .twp-dock { align-items: flex-start; }
  .twp-dock-list { order: 3; width: 100%; }
  .twp-dock-actions { margin-left: 0; }
}
.twp-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 16px; text-align: center; color: var(--dsw-alias-label-secondary); }
.twp-empty b { color: var(--dsw-alias-label-primary); font-size: 15px; }
.twp-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.twp-error-block {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 8px 10px; border: 1px solid var(--dsw-alias-state-error-primary);
  border-radius: 8px; margin: 8px 0; font-size: 12px;
}
.twp-inline {
  box-sizing: border-box;
  position: relative;
  flex: none;
  overflow: hidden;
  margin: 0 auto;
  width: calc(
    100% - var(--dsh-composer-side-clearance, 16px) * 2 - var(--dsh-composer-dock-inset, 8px) * 4
  );
  max-width: calc(
    var(--dsh-composer-card-max-width, 952px) - var(--dsh-composer-dock-inset, 8px) * 4
  );
  border: 0;
  border-radius: var(--dsw-radius-lg);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  box-shadow: var(--dsw-elevation-panel);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
/* The extra top padding is the band the pull handle sits in, so the centred pill
   never overlaps the header text underneath it. */
.twp-inline-body { display: flex; flex-direction: column; gap: 8px; padding: 13px 12px 6px; }
.twp-inline-header {
  display: flex; align-items: center; gap: 10px; width: 100%; padding: 0 44px 0 0;
  border: none; background: transparent; text-align: left; cursor: pointer;
}
.twp-inline-header:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 6px;
}
.twp-inline-lead { display: grid; flex: none; place-items: center; color: var(--dsw-alias-label-tertiary); }
.twp-inline-title {
  flex: none; font-size: 13px; line-height: 24px; font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.twp-inline-summary {
  flex: 1 1 auto; min-width: 0; overflow: hidden; font-size: 12px; line-height: 20px;
  font-weight: 400; color: var(--dsw-alias-label-tertiary);
  text-overflow: ellipsis; white-space: nowrap;
}
.twp-inline-active {
  display: flex; align-items: center; gap: 4px; min-width: 0;
  padding: 0 0 2px 26px; font-size: 11px; line-height: 16px;
  color: var(--dsw-alias-label-secondary);
}
.twp-inline-active b {
  flex: none; font-weight: 600; color: var(--dsw-alias-label-tertiary);
}
.twp-inline-active span {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.twp-inline-active-meta { flex: none; color: var(--dsw-alias-label-tertiary); }
.twp-inline-chevron { display: grid; flex: none; place-items: center; color: var(--dsw-alias-label-tertiary); }
.twp-inline-list {
  display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0;
  list-style: none; overflow-y: auto; max-height: none;
  /* flex: none keeps a dragged height exact inside the column body; without it
     the flex algorithm is free to shrink the list back under the set height. */
  flex: none;
}
/* The list keeps its own height, set inline from the drag handle. Growing past
   the viewport would push the composer off screen, so the browser window is the
   hard stop and listMaxPx() only sets a softer one. */
.twp-inline-row {
  display: flex; align-items: center; gap: 10px; min-width: 0;
  font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary);
}
.twp-inline-row-awaiting { background: transparent; }
/* Task and subtask numbers are derived from row position, so they must not
   steal width from the title: they are fixed-size and never wrap. */
.twp-inline-num {
  flex: none; font-variant-numeric: tabular-nums; white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}
.twp-inline-sub-num {
  margin-right: 5px; font-variant-numeric: tabular-nums; white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}
.twp-inline-expand {
  display: grid; flex: none; place-items: center; width: 16px; height: 16px;
  padding: 0; border: none; background: transparent; color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.twp-inline-expand:hover { color: var(--dsw-alias-label-primary); }
.twp-inline-expand:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-radius: 4px;
}
.twp-inline-subs { display: flex; flex-direction: column; gap: 4px; padding: 2px 0 2px 26px; }
.twp-inline-sub {
  /* Grid, not flex: only the TITLE shares line 1 with the status label and the
     action cluster, so only the title ever has to shrink. The doneWhen/evidence
     lines span the remaining columns, so they keep the full width instead of
     being squeezed into a narrow text column beside the buttons. */
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) auto auto;
  column-gap: 6px; row-gap: 1px;
  align-items: start; min-width: 0;
  font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary);
}
.twp-inline-sub-completed { color: var(--dsw-alias-label-tertiary); }
.twp-inline-sub-body {
  /* The body's children become grid items of .twp-inline-sub so the title can
     sit beside the status label and the buttons, while doneWhen/evidence get
     their own full-width rows instead of a narrow column. */
  display: contents;
}
/* Line 1: mark | title | status | actions. Only the title (the 1fr track) ever
   shrinks; the status label keeps its natural width and is never clipped, the
   action cluster keeps its fixed width. Later rows span every column after the
   mark, so they use the full row width. */
.twp-inline-sub-mark { grid-column: 1; grid-row: 1; }
.twp-inline-sub-title { grid-column: 2; grid-row: 1; }
.twp-inline-sub-status { grid-column: 3; grid-row: 1; }
.twp-inline-sub-more,
.twp-inline-sub-actions { grid-column: 4; grid-row: 1; }
.twp-inline-sub-meta,
.twp-inline-sub-auto { grid-column: 2 / -1; }
.twp-inline-sub-completed { color: var(--dsw-alias-label-tertiary); }
.twp-inline-sub-completed .twp-inline-sub-title { text-decoration: line-through; }
.twp-inline-sub-mark {
  display: grid; flex: none; place-items: center; width: 12px;
  color: var(--dsw-alias-label-tertiary); font-size: 11px;
}
.twp-inline-sub-completed .twp-inline-sub-mark { color: var(--dsw-alias-state-success-primary); }
.twp-inline-sub-cancelled .twp-inline-sub-mark { color: var(--dsw-alias-state-error-primary); }
.twp-inline-sub-in_progress .twp-inline-sub-mark { color: var(--dsw-alias-brand-primary); }
.twp-inline-sub-status {
  flex: none; font-size: 10px; line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.twp-inline-sub-in_progress .twp-inline-sub-status { color: var(--dsw-alias-brand-primary); }
.twp-inline-sub-completed .twp-inline-sub-status { color: var(--dsw-alias-state-success-primary); }
.twp-inline-sub-cancelled .twp-inline-sub-status { color: var(--dsw-alias-state-error-primary); }
.twp-inline-sub-title {
  flex: 0 1 auto; min-width: 0; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap;
}
.twp-inline-sub-meta {
  min-width: 0; overflow: hidden; font-size: 10px; line-height: 14px;
  color: var(--dsw-alias-label-tertiary); text-overflow: ellipsis; white-space: nowrap;
}
.twp-inline-sub-auto {
  flex: none; font-size: 10px; line-height: 14px;
  color: var(--dsw-alias-state-warn-primary);
}
.twp-inline-sub-more {
  flex: none; width: 18px; height: 16px; padding: 0; cursor: pointer;
  font-size: 12px; line-height: 14px; text-align: center;
  border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--dsw-alias-label-tertiary);
  /* Dim rather than hidden: touch screens never hover, and the row would otherwise
     have no reachable action entry. */
  opacity: 0.5; transition: opacity 120ms ease;
}
.twp-inline-sub:hover .twp-inline-sub-more,
.twp-inline-sub-more:focus-visible,
.twp-inline-sub-more-open { opacity: 1; }
.twp-inline-sub-more:hover,
.twp-inline-sub-more-open {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l1);
}
/* The open state adds icon buttons inline. The grid keeps the status label at
   its natural width (it is never clipped) and gives the whole shrink burden to
   the title track, so nothing is pushed onto a second line. */
.twp-inline-sub-actions { display: flex; flex: none; align-items: center; gap: 2px; }
.twp-inline-sub-act {
  flex: none; width: 18px; height: 16px; padding: 0; cursor: pointer;
  font-size: 11px; line-height: 14px; text-align: center;
  border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--dsw-alias-label-tertiary);
}
.twp-inline-sub-act:hover,
.twp-inline-sub-act:focus-visible {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l1);
}
.twp-inline-sub-act:disabled { cursor: default; opacity: 0.4; }
/* Task-level cluster: same visual language as the subtask one, one size up. */
.twp-inline-row-more {
  flex: none; width: 20px; height: 18px; padding: 0; cursor: pointer;
  font-size: 13px; line-height: 16px; text-align: center;
  border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--dsw-alias-label-tertiary);
  opacity: 0.5; transition: opacity 120ms ease;
}
.twp-inline-row:hover .twp-inline-row-more,
.twp-inline-row-more:focus-visible,
.twp-inline-row-more-open { opacity: 1; }
.twp-inline-row-more:hover,
.twp-inline-row-more-open {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l1);
}
.twp-inline-row-actions { display: flex; flex: none; align-items: center; gap: 2px; }
.twp-inline-row-act {
  flex: none; width: 20px; height: 18px; padding: 0; cursor: pointer;
  font-size: 12px; line-height: 16px; text-align: center;
  border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--dsw-alias-label-tertiary);
}
.twp-inline-row-act:hover,
.twp-inline-row-act:focus-visible {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l1);
}
.twp-inline-row-act:disabled { cursor: default; opacity: 0.4; }
.twp-inline-row-del:hover,
.twp-inline-row-del:focus-visible,
.twp-inline-row-del-armed {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.twp-inline-row-addsub { color: var(--dsw-alias-brand-primary); }
/* The task form is a list-level block, not a row child, so it keeps full width. */
.twp-task-form {
  display: flex; flex-direction: column; gap: 5px; width: 100%; min-width: 0;
  padding: 8px 10px; box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
  background: var(--dsw-alias-bg-l2);
}
.twp-inline-add-tail {
  align-self: flex-start; margin-top: 2px; padding: 2px 6px; cursor: pointer;
  font-size: 11px; line-height: 16px; border-radius: 6px;
  border: 1px dashed var(--dsw-alias-border-l1);
  background: transparent; color: var(--dsw-alias-label-tertiary);
}
.twp-inline-add-tail:hover {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-brand-primary);
}
/* Resize handle: a small grabber centred on the panel's own top border, the way
   sheets and side panels expose a pull handle. The panel's bottom is pinned above
   the composer, so dragging the top edge up makes the panel - and the list inside
   it - taller. It is one short rounded pill: no texture strips, no visible text. */
.twp-inline-grip {
  position: absolute; top: 0; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; justify-content: center;
  width: 72px; height: 13px; padding: 0; margin: 0;
  border: none; border-radius: 0 0 9px 9px; background: transparent;
  /* label-tertiary, not border-l1: a border alias sits almost at the panel
     background, which made the resting pill effectively invisible. */
  color: var(--dsw-alias-label-tertiary); cursor: ns-resize; z-index: 2;
  touch-action: none; -webkit-user-select: none; user-select: none;
}
.twp-inline-grip-pill {
  width: 26px; height: 3px; border-radius: 999px; background: currentColor;
  opacity: 0.72; transition: opacity 120ms ease, color 120ms ease;
}
/* Hover and drag change brightness only, never length: the handle keeps one
   predictable size, and the change in contrast is what signals "grabbable". */
.twp-inline-grip:hover { color: var(--dsw-alias-label-primary); }
.twp-inline-grip:hover .twp-inline-grip-pill,
.twp-inline-grip:focus-visible .twp-inline-grip-pill { opacity: 1; }
.twp-inline-grip:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px;
}
.twp-inline.twp-resizing { -webkit-user-select: none; user-select: none; }
.twp-inline.twp-resizing .twp-inline-grip { color: var(--dsw-alias-brand-primary); }
.twp-inline.twp-resizing .twp-inline-grip-pill { opacity: 1; }
.twp-inline-sub-del:hover,
.twp-inline-sub-del:focus-visible,
.twp-inline-sub-del-armed {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.twp-edit-row { align-items: stretch; }
/* The editor is its own full-width row. It must not inherit the subtask row's
   four-column grid: without this it landed in the 12px marker column and every
   character in the inputs wrapped onto its own line. */
.twp-inline-sub.twp-edit-row {
  display: block; grid-template-columns: none; grid-template-rows: none;
  column-gap: 0; row-gap: 0;
}
.twp-inline-sub.twp-edit-row > * { grid-column: auto; grid-row: auto; }
.twp-edit-form { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; width: 100%; }
.twp-edit-field { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.twp-edit-label { font-size: 10px; line-height: 14px; color: var(--dsw-alias-label-tertiary); }
.twp-edit-input {
  box-sizing: border-box; width: 100%; padding: 3px 6px; font: inherit; font-size: 12px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px;
}
.twp-edit-input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px;
}
.twp-edit-textarea { resize: vertical; min-height: 38px; font-family: inherit; }
.twp-edit-error { font-size: 10px; line-height: 14px; color: var(--dsw-alias-state-error-primary); }
/* A task-level failure sits between the row and its sub list, indented like the
   sub rows so it reads as belonging to that task in both states. */
.twp-inline-task-error { padding: 2px 0 2px 26px; }
.twp-sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  appearance: none;
}
.twp-edit-actions { display: flex; gap: 6px; }
.twp-edit-row-new { padding-top: 2px; }
.twp-inline-add {
  align-self: flex-start; margin-top: 2px; padding: 0; cursor: pointer;
  border: 0; background: transparent; font-size: 11px; line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.twp-inline-add:hover { color: var(--dsw-alias-brand-primary); }
.twp-inline-dot { display: grid; flex: none; place-items: center; width: 16px; height: 16px; }
.twp-inline-dot::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.twp-inline-dot-progress::before { background: var(--dsw-alias-brand-primary); }
.twp-inline-dot-awaiting::before { background: var(--dsw-alias-state-warn-primary); }
.twp-inline-dot-review::before { background: var(--dsw-alias-state-warn-primary); }
.twp-inline-dot-done::before { background: var(--dsw-alias-state-success-primary); }
.twp-inline-dot-cancelled::before { background: var(--dsw-alias-state-error-primary); }
.twp-inline-error {
  display: flex; align-items: center; gap: 8px; padding: 6px 0 4px;
  font-size: 12px; color: var(--dsw-alias-state-error-primary);
}
.twp-inline-error .twp-btn { flex: none; }
.twp-inline-task { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.twp-inline-kind {
  flex: none; font-size: 9px; line-height: 14px; padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px;
  color: var(--dsw-alias-label-secondary);
}
.twp-inline-progress { flex: none; font-size: 10px; line-height: 16px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.twp-inline-status {
  flex: none; font-size: 10px; line-height: 16px; white-space: nowrap;
  border-radius: 999px; padding: 0 7px; border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
}
.twp-inline-status-awaiting { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.twp-inline-status-needs_review { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.twp-inline-status-in_progress { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.twp-inline-status-completed { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.twp-inline-status-cancelled { color: var(--dsw-alias-label-secondary); }
.twp-inline-status-pending { color: var(--dsw-alias-label-secondary); }
.twp-inline-review {
  flex: none; font-size: 9px; line-height: 14px; padding: 0 5px;
  border-radius: 999px; color: var(--dsw-alias-state-warn-primary);
  border: 1px solid var(--dsw-alias-state-warn-primary);
}
.twp-inline-confirm {
  flex: none; max-width: 220px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-size: 9px; line-height: 14px; padding: 0 5px;
  border-radius: 999px; color: var(--dsw-alias-state-success-primary);
  border: 1px solid var(--dsw-alias-state-success-primary);
}
.twp-inline-load-error { color: var(--dsw-alias-state-error-primary); }
.twp-inline-unresolved {
  flex: none; font-size: 9px; line-height: 14px; padding: 0 5px;
  border-radius: 999px; color: var(--dsw-alias-state-warn-primary);
  border: 1px dashed var(--dsw-alias-state-warn-primary);
}
.twp-inline-freqbar {
  position: absolute; top: 6px; right: 12px; z-index: 2;
  display: flex; align-items: center; gap: 4px;
}
.twp-inline-freq {
  font-size: 9px; line-height: 14px; padding: 0 6px; cursor: pointer;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1);
  background: transparent; color: var(--dsw-alias-label-tertiary); white-space: nowrap;
}
.twp-inline-freq:hover { color: var(--dsw-alias-label-primary); }
.twp-inline-clear {
  display: inline-flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; padding: 0; cursor: pointer;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1);
  background: transparent; color: var(--dsw-alias-label-tertiary);
}
.twp-inline-clear:hover:not(:disabled) {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.twp-inline-clear:disabled { cursor: default; opacity: 0.45; }
.twp-inline-freq-off {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.twp-inline-freq-high { color: var(--dsw-alias-state-success-primary); }
.twp-inline-freq-always { color: var(--dsw-alias-state-success-primary); font-weight: 600; }
.twp-inline-freq-medium { color: var(--dsw-alias-label-secondary); }
.twp-inline-every {
  width: 40px;
  font-size: 10px; line-height: 14px; padding: 0 4px; text-align: center;
  border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base, transparent); color: var(--dsw-alias-label-secondary);
}
.twp-inline-every-invalid { border-color: var(--dsw-alias-state-error-primary); }
.twp-inline-every-error {
  position: absolute; top: 24px; right: 12px; z-index: 2;
  font-size: 9px; color: var(--dsw-alias-state-error-primary); white-space: nowrap;
}
.twp-inline-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 2px 0; }
.twp-overlay {
  position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center;
  justify-content: center; padding: 24px; background: rgba(0, 0, 0, 0.45);
  pointer-events: auto;
}
.twp-modal {
  width: min(520px, 100%); max-height: calc(100vh - 48px); overflow-y: auto;
  background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.35); padding: 20px 20px 16px;
}
.twp-modal h2 { margin: 0; font-size: 16px; }
.twp-modal-sub { margin: 6px 0 14px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.twp-confirm-task { margin-bottom: 12px; display: flex; flex-direction: column; gap: 4px; }
.twp-confirm-task b { overflow-wrap: anywhere; }
.twp-option {
  display: flex; align-items: flex-start; gap: 10px; border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; padding: 9px 11px; margin-bottom: 8px; cursor: pointer;
}
.twp-option:hover { border-color: var(--dsw-alias-border-l2); }
.twp-option-active { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.twp-option-disabled { opacity: 0.55; cursor: not-allowed; }
.twp-option input { margin-top: 3px; accent-color: var(--dsw-alias-brand-primary); }
.twp-option > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.twp-option b { font-size: 13px; font-weight: 600; }
.twp-option span span { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.twp-modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.twp-btn:focus-visible, .twp-textarea:focus-visible, .twp-option:focus-within {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
}
`

    function createStore() {
      const store = {
        state: {
          tasks: [],
          awaiting: [],
          activeConfirmId: null,
          loading: true,
          error: null,
          loadError: '',
          updatedAt: 0,
          settings: { noticeMode: 'throttled', noticeEvery: 3 },
          currentPreset: 'normal',
          noticePresets: [
            { id: 'low', every: 7, editable: false },
            { id: 'medium', every: 5, editable: false },
            { id: 'normal', every: 3, editable: true },
            { id: 'high', every: 2, editable: false },
            { id: 'off', every: 3, editable: false },
            { id: 'always', every: 3, editable: false },
          ],
        },
        listeners: new Set(),
        dismissed: new Map(),
        seenAwaiting: new Set(),
        initialized: false,
        fetching: false,
        refreshQueued: false,
        timer: null,
        sessionId: '',
        generation: 0,

        subscribe(listener) {
          store.listeners.add(listener)
          return () => store.listeners.delete(listener)
        },

        getSnapshot() {
          return store.state
        },

        stateUrl() {
          const revision = Number(store.state.updatedAt) || 0
          const suffix = revision > 0 ? `&rev=${revision}` : ''
          return store.sessionId
            ? `${API}/state?sessionId=${encodeURIComponent(store.sessionId)}${suffix}`
            : `${API}/state${revision > 0 ? `?rev=${revision}` : ''}`
        },

        setSession(sessionId) {
          const next = typeof sessionId === 'string' ? sessionId : ''
          if (store.sessionId === next) return
          store.sessionId = next
          store.generation += 1
          store.initialized = false
          store.seenAwaiting = new Set()
          store.state = {
            ...store.state,
            tasks: [],
            awaiting: [],
            activeConfirmId: null,
            loading: true,
            error: null,
            loadError: '',
            updatedAt: 0,
            currentPreset: 'normal',
          }
          store.notify()
          if (next !== '') void store.refresh()
        },

        notify() {
          for (const listener of [...store.listeners]) listener()
        },

        emit(patch) {
          store.state = { ...store.state, ...patch }
          store.notify()
        },

        // Awaitable, non-coalesced re-read for the "did my ambiguous write land?"
        // paths. `refresh()` is a poll helper: it drops or coalesces requests, so a
        // caller that must observe the post-write host state needs this one.
        async reload() {
          store.refreshQueued = false
          while (store.fetching) {
            await new Promise((resolve) => {
              setTimeout(resolve, 20)
            })
          }
          store.fetching = true
          const generation = store.generation
          try {
            const response = await fetch(store.stateUrl(), { cache: 'no-store' })
            const body = await response.json().catch(() => null)
            if (!response.ok || body === null || body.ok !== true) {
              throw new Error((body && body.message) || `HTTP ${response.status}`)
            }
            if (generation !== store.generation) return false
            if (body.unchanged === true) {
              store.emit({ loading: false, error: null, loadError: body.loadError || '' })
              return true
            }
            // A body at the displayed revision is not a failed re-read: it means
            // the local copy is already the post-write state, which is what the
            // caller asked for. `apply` drops it and keeps the newer local rows.
            store.apply(body)
            return true
          } finally {
            store.fetching = false
          }
        },

        async refresh() {
          // A refresh requested while one is already in flight is not dropped;
          // it is remembered and replayed by the `finally` below. Dropping it made
          // the "re-read the host after an ambiguous write" path a silent no-op,
          // because the 1s poll was almost always in flight at that moment.
          if (store.fetching) {
            store.refreshQueued = true
            return
          }
          store.fetching = true
          const generation = store.generation
          try {
            const response = await fetch(store.stateUrl(), { cache: 'no-store' })
            const body = await response.json().catch(() => null)
            if (!response.ok || body === null || body.ok !== true) {
              throw new Error((body && body.message) || `HTTP ${response.status}`)
            }
            if (generation !== store.generation) return
            if (body.unchanged === true) {
              store.emit({ loading: false, error: null, loadError: body.loadError || '' })
              return
            }
            store.apply(body)
          } catch (error) {
            if (generation === store.generation) {
              store.emit({
                loading: false,
                error: error instanceof Error ? error.message : String(error),
              })
            }
          } finally {
            store.fetching = false
            if (generation !== store.generation) {
              store.refreshQueued = false
              void store.refresh()
            } else if (store.refreshQueued) {
              store.refreshQueued = false
              void store.refresh()
            }
          }
        },

        apply(body, options) {
          // Revision guard. A poll in flight when a mutation is committed can
          // deliver a snapshot older than the one the mutation already applied
          // (`clear_all` resurrected deleted tasks this way). The host stamps a
          // monotonic `updatedAt` on every write, so a body that does not advance
          // the revision carries nothing this client is missing.
          //
          // Equal revisions are only accepted for a mutation response, which is
          // the host state right after this client's own write. A poll at the
          // displayed revision is dropped: accepting it re-applied a snapshot
          // taken just before a delete or `clear_all` and put the rows back.
          const allowEqualRevision =
            options !== null &&
            typeof options === 'object' &&
            options.allowEqualRevision === true
          const incomingRev = Number(body && body.updatedAt) || 0
          const currentRev = Number(store.state.updatedAt) || 0
          if (incomingRev > 0 && currentRev > 0) {
            const stale = allowEqualRevision
              ? incomingRev < currentRev
              : incomingRev <= currentRev
            if (stale) {
              store.emit({ loading: false, error: null })
              return false
            }
          }
          const tasks = Array.isArray(body.tasks) ? body.tasks : []
          const awaiting = Array.isArray(body.awaiting) ? body.awaiting : []
          const previous = store.state
          let activeConfirmId = previous.activeConfirmId
          if (activeConfirmId !== null && !awaiting.includes(activeConfirmId)) activeConfirmId = null

          const fresh = awaiting.filter((id) => {
            if (!store.seenAwaiting.has(id)) return true
            const task = tasks.find((item) => item.id === id)
            const dismissedAt = store.dismissed.get(id) || 0
            return dismissedAt > 0 && task !== undefined && task.updatedAt > dismissedAt
          })

          if (activeConfirmId === null && store.initialized && fresh.length > 0) {
            activeConfirmId = fresh[0]
          }

          for (const id of [...store.dismissed.keys()]) {
            if (!awaiting.includes(id)) store.dismissed.delete(id)
          }
          store.seenAwaiting = new Set(awaiting)
          store.initialized = true
          store.state = {
            ...store.state,
            tasks,
            awaiting,
            activeConfirmId,
            loading: false,
            error: null,
            loadError: typeof body.loadError === 'string' ? body.loadError : '',
            updatedAt: Number(body.updatedAt) || Date.now(),
            settings:
              body.settings !== null && typeof body.settings === 'object'
                ? body.settings
                : store.state.settings,
            currentPreset:
              typeof body.currentPreset === 'string' && body.currentPreset !== ''
                ? body.currentPreset
                : store.state.currentPreset,
            noticePresets: Array.isArray(body.noticePresets)
              ? body.noticePresets
              : store.state.noticePresets,
          }
          store.notify()
          return true
        },

        async action(action, payload) {
          const generation = store.generation
          try {
            const response = await fetch(`${API}/action`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                ...payload,
                sessionId: store.sessionId || undefined,
                action,
              }),
            })
            const body = await response.json().catch(() => null)
            if (body === null) {
              // The host answered, but the body could not be read: the write may
              // well have been applied, so this is not a plain failure.
              return {
                ok: false,
                ambiguous: true,
                message: t('responseUnreadable'),
              }
            }
            if (body !== null && body.ok === true) {
              // The host stamps the revision of this very write, so an equal
              // revision here is the post-mutation state, not a stale poll.
              if (generation === store.generation) {
                store.apply(body, { allowEqualRevision: true })
              }
              return body
            }
            return {
              ok: false,
              message: (body && body.message) || `HTTP ${response.status}`,
            }
          } catch (error) {
            // A thrown fetch means the request never produced a readable answer:
            // a timeout, a reset, or a dropped connection. The host may still have
            // committed it, so callers must not retry blindly.
            return {
              ok: false,
              ambiguous: true,
              message: error instanceof Error ? error.message : String(error),
            }
          }
        },

        openConfirm(taskId) {
          if (typeof taskId !== 'string' || taskId === '') return
          store.dismissed.delete(taskId)
          store.emit({ activeConfirmId: taskId })
        },

        async setNoticeFrequency(preset, extra) {
          const payload =
            extra !== null && typeof extra === 'object' ? { preset, ...extra } : { preset }
          const body = await store.action('set_notice_frequency', payload)
          if (body.ok !== true) return body
          return body
        },

        closeConfirm(taskId) {
          if (store.state.activeConfirmId === taskId) store.emit({ activeConfirmId: null })
        },

        dismissConfirm() {
          const id = store.state.activeConfirmId
          if (id !== null) {
            const task = store.state.tasks.find((item) => item.id === id)
            store.dismissed.set(id, task ? task.updatedAt : Date.now())
          }
          store.emit({ activeConfirmId: null })
        },

        start() {
          if (store.timer !== null) return () => {}
          store.refresh()
          store.timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return
            store.refresh()
          }, POLL_MS)
          const onVisibility = () => {
            if (document.visibilityState === 'visible') store.refresh()
          }
          document.addEventListener('visibilitychange', onVisibility)
          return () => {
            if (store.timer !== null) {
              window.clearInterval(store.timer)
              store.timer = null
            }
            document.removeEventListener('visibilitychange', onVisibility)
          }
        },
      }
      return store
    }

    const stores = new Map()

    function storeFor(sessionId) {
      const key = typeof sessionId === 'string' ? sessionId : ''
      let store = stores.get(key)
      if (store === undefined) {
        store = createStore()
        stores.set(key, store)
      }
      return store
    }

    function useStore(store) {
      return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    }

    const confirmBus = {
      current: null,
      listeners: new Set(),
      subscribe(listener) {
        confirmBus.listeners.add(listener)
        return () => confirmBus.listeners.delete(listener)
      },
      getSnapshot() {
        return confirmBus.current
      },
      notify() {
        for (const listener of [...confirmBus.listeners]) listener()
      },
      request(store, task) {
        if (!store || !task) return
        if (confirmBus.current !== null && confirmBus.current.store !== store) return
        confirmBus.current = { store, task }
        confirmBus.notify()
      },
      dismiss(store) {
        if (confirmBus.current === null) return
        if (store !== undefined && confirmBus.current.store !== store) return
        confirmBus.current = null
        confirmBus.notify()
      },
    }

    function taskDisplayStatus(task, awaiting) {
      if (task.status === 'cancelled') return 'cancelled'
      if (task.status === 'needs_review' || task.reviewRequired === true) return 'needs_review'
      if (awaiting) return 'awaiting'
      if (task.status === 'completed') return 'completed'
      // An autoDraft is a temporary inbox placeholder, not a confirmed plan
      // item. Showing "待开始/进行中" here made an unclassified user message
      // look like a committed task. Keep its triage phase distinct from work.
      if (task.autoDraft === true) {
        if (task.replyPending === true) return 'reply_pending'
        if (task.replyQueued === true) return 'reply_queued'
        return task.status === 'in_progress' ? 'draft_in_progress' : 'draft_pending'
      }
      if (task.status === 'in_progress') return 'in_progress'
      return 'pending'
    }

    function statusLabel(t, status) {
      switch (status) {
        case 'awaiting':
          return t('statusAwaiting')
        case 'needs_review':
          return t('statusNeedsReview')
        case 'in_progress':
          return t('statusInProgress')
        case 'draft_in_progress':
          return t('statusDraftInProgress')
        case 'draft_pending':
          return t('statusDraftPending')
        case 'reply_pending':
          return t('statusReplyPending')
        case 'reply_queued':
          return t('statusReplyQueued')
        case 'completed':
          return t('statusCompleted')
        case 'cancelled':
          return t('statusCancelled')
        default:
          return t('statusPending')
      }
    }

    // The dock renders tasks in the order the host stores them (creation /
    // insertion order). It used to sort by status, which made every "insert
    // above/below this task" and "append at the end" land somewhere else once a
    // completed task had been pushed down: the arrows compute a host array
    // index, so the visible neighbour has to be the array neighbour.
    function sortTasks(tasks) {
      return tasks.slice()
    }

    // Task numbers and subtask numbers are DERIVED from position, never stored.
    // That is the whole point: inserting above, appending, or deleting a row
    // renumbers everything downstream for free, with no migration and no way for
    // the stored numbers to drift out of sync with what is on screen.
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
        // 一百零五, not 一百五. Values from 10 up read naturally on their own.
        if (rest < 10) return head + '零' + CN_DIGITS[rest]
        // 110 is 一百一十, not 一百十: only a bare teen drops its leading 一.
        if (rest < 20) return head + '一' + chineseOrdinal(rest)
        return head + chineseOrdinal(rest)
      }
      // Far past any realistic plan size; arabic is honest rather than wrong.
      return String(n)
    }

    function taskNumberText(index) {
      const label = chineseOrdinal(index + 1)
      return label === '' ? '' : label + '、'
    }

    function subtaskNumberText(taskIndex, subIndex) {
      return String(taskIndex + 1) + '.' + String(subIndex + 1)
    }

    function Icon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block' },
        },
        h('rect', { x: 4.5, y: 3.5, width: 18, height: 24, rx: 3.5, fill: '#2f6fed' }),
        h('path', {
          d: 'M9 11.5h9M9 16h9M9 20.5h5.5',
          stroke: '#ffffff',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M19.5 19.5h7.8a4.7 4.7 0 0 1 4.7 4.7v1.6a4.7 4.7 0 0 1-4.7 4.7h-1.1l-3 3v-3h-3.7a4.7 4.7 0 0 1-4.7-4.7v-1.6a4.7 4.7 0 0 1 4.7-4.7Z',
          fill: '#ffd166',
        }),
        h('path', {
          d: 'm22.5 25.3 2 2 4-4.6',
          fill: 'none',
          stroke: '#1f3f7a',
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function ModalShell({ title, subtitle, onClose, children }) {
      const dialogRef = React.useRef(null)
      const closeRef = React.useRef(onClose)
      closeRef.current = onClose
      React.useEffect(() => {
        const focusables = () => {
          const root = dialogRef.current
          if (root === null || root === undefined) return []
          // No layout-based visibility filter: the selectors already exclude
          // disabled controls, and offsetParent is null both where layout is absent
          // and for focusable elements inside a scroll container.
          const nodes = root.querySelectorAll(
            'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
          )
          return Array.prototype.slice.call(nodes).filter(
            (node) => node.getAttribute('aria-hidden') !== 'true',
          )
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            closeRef.current()
            return
          }
          // Escape alone left the rest of the page reachable by Tab, so focus could
          // leave a modal that still claimed aria-modal. Cycle inside it instead.
          if (event.key !== 'Tab') return
          const nodes = focusables()
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !dialogRef.current || !dialogRef.current.contains(active)) {
              event.preventDefault()
              if (typeof last.focus === 'function') last.focus()
            }
            return
          }
          if (active === last || !dialogRef.current || !dialogRef.current.contains(active)) {
            event.preventDefault()
            if (typeof first.focus === 'function') first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown)
        const timer = window.setTimeout(() => {
          const target =
            dialogRef.current &&
            dialogRef.current.querySelector(
              'input:not(:disabled), textarea:not(:disabled), button:not(:disabled)',
            )
          if (target && typeof target.focus === 'function') target.focus()
        }, 0)
        return () => {
          document.removeEventListener('keydown', onKeyDown)
          window.clearTimeout(timer)
        }
      }, [])

      return ReactDOM.createPortal(
        h(
          'div',
          {
            className: 'twp-overlay',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) closeRef.current()
            },
          },
          h(
            'div',
            {
              className: 'twp-modal',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': title,
              ref: dialogRef,
            },
            h('h2', null, title),
            subtitle ? h('p', { className: 'twp-modal-sub' }, subtitle) : null,
            children,
          ),
        ),
        document.body,
      )
    }

    function Chevron({ collapsed }) {
      return h(
        'svg',
        {
          width: 12,
          height: 12,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: collapsed ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6' }),
      )
    }

    // A bin, drawn as an outline so it reads as an action rather than a warning.
    function TrashIcon() {
      return h(
        'svg',
        {
          width: 11,
          height: 11,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', { d: 'M3 6h18' }),
        h('path', { d: 'M8 6V4h8v2' }),
        h('path', { d: 'M19 6l-1 14H6L5 6' }),
        h('path', { d: 'M10 11v6M14 11v6' }),
      )
    }

    // The dock used to cap its list at a fixed 180px. The list height is now a
    // user-owned value, dragged from a visible handle and remembered per browser
    // profile, so a long plan can be read without scrolling in a tiny window.
    const LIST_MIN_PX = 96
    const LIST_FALLBACK_PX = 180
    // A list holding one or two rows is shorter than the user-facing floor, so
    // the floor has to give way to the real content: clamping up to 96px would
    // GROW the panel when the user drags DOWN.
    const LIST_FLOOR_PX = 48
    const LIST_STORAGE_KEY = 'dsh.task-window-popup.listHeight'
    const LIST_SIZED_KEY = 'dsh.task-window-popup.listHeight.sized'

    function listMaxPx() {
      // Never let the list grow past most of the viewport: the composer below it
      // still has to stay reachable.
      try {
        const viewport = Number(globalThis.window?.innerHeight) || 800
        return Math.max(LIST_MIN_PX * 2, Math.round(viewport * 0.62))
      } catch {
        return 520
      }
    }

    // Until the user drags, the list is "unsized": it fits its content and the
    // stored value is only a CAP. That is the bug this file used to have - a
    // bare max-height cannot grow a two-row list, so pulling the handle did
    // nothing at all for short plans. Once the user drags, the list is "sized"
    // and the stored value becomes a real height that both grows and shrinks.
    function readStoredSized() {
      try {
        return globalThis.window?.localStorage?.getItem(LIST_SIZED_KEY) === '1'
      } catch {
        return false
      }
    }

    function readStoredListHeight() {
      try {
        const raw = globalThis.window?.localStorage?.getItem(LIST_STORAGE_KEY)
        const value = Number(raw)
        if (!Number.isFinite(value) || value < LIST_MIN_PX) return LIST_FALLBACK_PX
        return Math.min(Math.round(value), listMaxPx())
      } catch {
        return LIST_FALLBACK_PX
      }
    }

    function storeListHeight(px) {
      try {
        globalThis.window?.localStorage?.setItem(LIST_STORAGE_KEY, String(Math.round(px)))
      } catch {
        // A blocked or full localStorage must not break the drag.
      }
    }

    function storeListSized(next) {
      try {
        if (next === true) globalThis.window?.localStorage?.setItem(LIST_SIZED_KEY, '1')
        else globalThis.window?.localStorage?.removeItem(LIST_SIZED_KEY)
      } catch {
        // A blocked or full localStorage must not break the drag.
      }
    }

    // A measured, laid-out height, or null when the node has no layout (jsdom,
    // a collapsed panel). Used only to seed a drag so the grab point stays put.
    function measureListPx(node) {
      if (node === null || node === undefined) return null
      try {
        const rect = node.getBoundingClientRect?.()
        const value = rect === undefined || rect === null ? 0 : Number(rect.height)
        if (!Number.isFinite(value) || value <= 0) return null
        return Math.round(value)
      } catch {
        return null
      }
    }

    // The list may carry an inline height, an inline max-height, or neither
    // depending on the mode it was last drawn in. Clear both before writing the
    // new mode, otherwise a stale inline height wins over the max-height.
    function wipeInlineSize(node) {
      node.style.height = ''
      node.style.maxHeight = ''
    }

    function TaskDock({ t, sessionId, running }) {
      const store = storeFor(sessionId)
      const snapshot = useStore(store)
      const [collapsed, setCollapsed] = React.useState(false)
      const [expandedTasks, setExpandedTasks] = React.useState(() => new Set())
      const collapsedTasksRef = React.useRef(readCollapsedTasks(sessionId))
      const [listHeight, setListHeight] = React.useState(readStoredListHeight)
      const [sized, setSized] = React.useState(readStoredSized)
      const [resizing, setResizing] = React.useState(false)
      const dragRef = React.useRef(null)
      const listRef = React.useRef(null)
      const tasks = (snapshot.tasks || []).filter((task) => task.sessionId === sessionId)
      const awaitingIds = new Set(snapshot.awaiting || [])
      const awaiting = new Set(
        tasks.filter((task) => awaitingIds.has(task.id)).map((task) => task.id),
      )
      const sorted = sortTasks(tasks)
      const hasTasks = tasks.length > 0
      const clearAll = async () => {
        // `store.action` already discards its own response after a session
        // switch, but the local clear below runs outside it and would blank the
        // rows of whatever session this panel now shows.
        const generation = store.generation
        const body = await store.action('clear_all', {})
        if (body === null || body.ok !== true) {
          if (generation !== store.generation) return
          setClearError((body && body.message) || t('clearAllFailed'))
          return
        }
        if (generation !== store.generation) return
        setClearError('')
        // The server already re-rendered the window; drop the local copy so a
        // failed poll cannot briefly resurrect the cleared rows.
        store.emit({ tasks: [], awaiting: [], activeConfirmId: null })
      }
      const countText = t('dockCount').replace('{count}', String(tasks.length))
      const doneCount = tasks.filter((task) => task.status === 'completed').length
      const activeCount = tasks.filter(
        (task) => task.status === 'in_progress' && !awaiting.has(task.id),
      ).length
      const pendingCount = tasks.filter(
        (task) => task.status === 'pending' && !awaiting.has(task.id),
      ).length
      const reviewCount = tasks.filter(
        (task) => taskDisplayStatus(task, awaiting.has(task.id)) === 'needs_review',
      ).length
      const summaryParts = []
      if (reviewCount > 0) summaryParts.push(t('statusNeedsReview') + ' ' + reviewCount)
      if (doneCount > 0) summaryParts.push(t('statusCompleted') + ' ' + doneCount)
      if (activeCount > 0) summaryParts.push(t('statusInProgress') + ' ' + activeCount)
      if (pendingCount > 0) summaryParts.push(t('statusPending') + ' ' + pendingCount)
      if (awaiting.size > 0) summaryParts.push(t('statusAwaiting') + ' ' + awaiting.size)
      const activeTask = sorted.find((task) => {
        const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
        return (
          !awaiting.has(task.id) &&
          task.status === 'in_progress' &&
          subtasks.some((sub) => sub.status === 'in_progress')
        )
      })
      const activeSub = activeTask
        ? activeTask.subtasks.find((sub) => sub.status === 'in_progress')
        : null

      // Which of the six presets matches the persisted setting.
      const settings = snapshot.settings || {}
      const normalEvery = Number(settings.normalEvery) || 3
      const presetTiers = Array.isArray(snapshot.noticePresets) && snapshot.noticePresets.length > 0
        ? snapshot.noticePresets
        : [
            { id: 'low', every: 7, editable: false },
            { id: 'medium', every: 5, editable: false },
            { id: 'normal', every: normalEvery, editable: true },
            { id: 'high', every: 2, editable: false },
            { id: 'off', every: 3, editable: false },
            { id: 'always', every: 3, editable: false },
          ]
      const currentPreset =
        // The selected tier comes from the server. Deriving it from the interval
        // breaks as soon as the editable default is retuned to a value another tier
        // already uses (5 collides with "medium"), which showed the wrong tier and
        // made the cycle button appear stuck between two labels.
        typeof snapshot.currentPreset === 'string' && snapshot.currentPreset !== ''
          ? snapshot.currentPreset
          : settings.noticeMode === 'off'
            ? 'off'
            : settings.noticeMode === 'always'
              ? 'always'
              : (presetTiers.find(
                  (tier) =>
                    tier.id !== 'off' &&
                    tier.id !== 'always' &&
                    tier.every === Number(settings.noticeEvery),
                ) || { id: 'normal' }).id
      const presetLabels = {
        low: t('noticeFreqLow'),
        medium: t('noticeFreqMedium'),
        normal: t('noticeFreqNormal'),
        high: t('noticeFreqHigh'),
        off: t('noticeFreqOff'),
        always: t('noticeFreqAlways'),
      }
      const [everyDraft, setEveryDraft] = React.useState(String(normalEvery))
      const [everyError, setEveryError] = React.useState('')
      const [clearError, setClearError] = React.useState('')
      React.useEffect(() => {
        setEveryDraft(String(normalEvery))
        setEveryError('')
      }, [normalEvery])
      const cyclePreset = async () => {
        const order = ['low', 'medium', 'normal', 'high', 'off', 'always']
        const next = order[(order.indexOf(currentPreset) + 1) % order.length]
        // The frequency bar is one shared widget across sessions: a refusal that
        // arrives after a switch would be printed next to the tier the new
        // session is running.
        const generation = store.generation
        setEveryError('')
        const body = await store.setNoticeFrequency(next)
        if (generation !== store.generation) return
        if (body === null || body.ok !== true) {
          // A refused tier change must not look applied: the button keeps showing the
          // tier that is still running and the reason appears next to the editor.
          setEveryError((body && body.message) || t('noticeEverySaveFailed'))
        }
      }
      const saveNormalEvery = async () => {
        const value = Number(everyDraft)
        if (!Number.isInteger(value) || value < 1 || value > 50) {
          setEveryError(t('noticeEveryInvalid'))
          return
        }
        // Only a real change is a write: saving an untouched field would let a stale
        // draft retune the interval the user never edited.
        if (value === Number(normalEvery)) {
          setEveryError('')
          setEveryDraft(String(normalEvery))
          return
        }
        const generation = store.generation
        setEveryError('')
        const body = await store.setNoticeFrequency('normal', { normalEvery: value })
        // Same reasoning as the tier: a late refusal must not rewrite the
        // interval field of the session now on screen.
        if (generation !== store.generation) return
        if (body === null || body.ok !== true) {
          // The host refused the write: say so and put the field back to the value
          // that is actually running, instead of showing a number that never applied.
          setEveryDraft(String(normalEvery))
          setEveryError((body && body.message) || t('noticeEverySaveFailed'))
        }
      }

      // Inline subtask editing: one row at a time, so the panel stays compact.
      const [editing, setEditing] = React.useState(null)
      const [draft, setDraft] = React.useState({ title: '', doneWhen: '', evidence: '' })
      const [saving, setSaving] = React.useState(false)      // A ref lock, not the `saving` state: React state commits asynchronously, so two
      // clicks in the same tick would both pass a state-only guard and send two writes.
      // A save in flight belongs to ONE session and ONE snapshot generation. A
      // bare boolean never released after a session switch, so the new session's
      // dock refused to save at all, and a late response from the previous
      // session wrote its error into the new one.
      const savingRef = React.useRef(null)
      // The session/generation currently on screen. `saveIdle` and `endSave` must
      // compare against THIS, not against the `store` captured by the click
      // handler: each session owns its own store object, so a handler started in
      // session A keeps A's store forever (its sessionId and generation never
      // change). Comparing against the closure made every late response look
      // "mine", so an A failure was written into B's form.
      const viewRef = React.useRef({ sessionId: '', generation: -1 })
      viewRef.current = { sessionId: store.sessionId, generation: store.generation }
      // Which authoring form is on screen. Session and generation identify the
      // conversation; they do NOT change when the user cancels an editor and
      // opens another one in the same conversation, so an old attempt's late
      // answer looked "mine" and closed the new form under the user's cursor.
      // `formSeqRef` is monotonic on purpose: deriving the number from the
      // previous `editing` object would restart at 1 after a cancel (editing is
      // null by then) and collide with the attempt it was supposed to outrun.
      const formAttemptRef = React.useRef(null)
      formAttemptRef.current = editing
      const formSeqRef = React.useRef(0)
      const nextFormAttempt = () => {
        formSeqRef.current += 1
        return formSeqRef.current
      }
      const saveIdle = () =>
        savingRef.current === null ||
        savingRef.current.sessionId !== viewRef.current.sessionId ||
        savingRef.current.generation !== viewRef.current.generation
      // `bindForm` is opt-in and only the two ADD writers pass it. Reading the
      // open form's number for EVERY write was wrong: while any add editor is
      // open, a delete started before the user cancelled and reopened that
      // editor would capture the old number, then fail its own late check and
      // skip the code that settles the delete. The delete was left showing
      // "checking…" forever even though its re-read had succeeded.
      //
      // Only an add's own late answer needs to be discarded when the editor it
      // belonged to is gone; nothing else is tied to an editor's lifetime.
      const beginSave = ({ bindForm = false } = {}) => {
        if (!saveIdle()) return false
        savingRef.current = {
          sessionId: store.sessionId,
          generation: store.generation,
          attempt:
            bindForm &&
            formAttemptRef.current !== null &&
            typeof formAttemptRef.current.attempt === 'number'
              ? formAttemptRef.current.attempt
              : undefined,
        }
        setSaving(true)
        return savingRef.current
      }
      // Releases the lock and reports whether this result still belongs to the
      // view the user is looking at. A false answer means the session or the
      // generation moved on, so the caller must not touch any local state.
      //
      // The lock is released by IDENTITY, not by "clear whatever is there": if a
      // save in session A is still in flight when the user switches to B, B's
      // own save can take the lock, and A's late `finally` must not release it.
      // Whether a token still belongs to the view on screen. Every handler keeps
      // its token and re-asks this after EACH await: releasing the lock in a
      // `finally` only protects the code before the next await, so a re-read
      // that resolved after the user switched sessions used to fall through into
      // the new session's form state and close it.
      const stillMine = (token) =>
        token !== null &&
        token !== false &&
        token.sessionId === viewRef.current.sessionId &&
        token.generation === viewRef.current.generation &&
        // Same session, same generation, but a DIFFERENT form: the user closed
        // the editor this write belongs to and opened a new one. Cancelling and
        // reopening does not change session or generation, so without this the
        // late answer was treated as belonging to the form on screen and closed
        // it — silently discarding the draft the user had just typed.
        (token.attempt === undefined ||
          (formAttemptRef.current !== null && token.attempt === formAttemptRef.current.attempt))
      const endSave = (token) => {
        if (savingRef.current === token) {
          savingRef.current = null
          setSaving(false)
        }
        return stillMine(token)
      }
      // `store.reload()` rejects on a dropped connection. Every caller uses the
      // re-read to decide whether an ambiguous write landed, so an unhandled
      // rejection left the row stuck in "checking…" instead of telling the user
      // the state is unknown.
      const reloadChecked = async () => {
        try {
          await store.reload()
          return { ok: true, message: '' }
        } catch (error) {
          return {
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          }
        }
      }
      const addRequestId = React.useRef('')
      // Idempotency key for the whole task-create form. It survives a lost
      // response so the retry replays instead of duplicating, and rotates only
      // after a confirmed success or when the form is reopened.
      const taskCreateRequestId = React.useRef('')
      // What the current create key was last sent with. Without this the key
      // outlived the payload it described: a create whose response was lost,
      // then retried with a new title, replayed the OLD key, the host answered
      // with the task it had already made under the old title, and the client
      // closed the form as if the new title had been saved.
      const lastTaskCreateSent = React.useRef(null)
      const newTaskCreateRequestId = () =>
        'task_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
      // The task ids present before a create was sent. Used only as a fallback
      // identity for a host that does not report `createdTaskId`: the new task is
      // the one whose id was absent, not the one whose title matches.
      const createBaselineIds = React.useRef(null)
      const resetTaskCreateRequest = () => {
        taskCreateRequestId.current = ''
        lastTaskCreateSent.current = null
      }
      // What the current key was last sent with. A retry that changes any of these
      // is a different request, not a replay, and must carry a fresh key.
      const lastAddSent = React.useRef(null)
      const newAddRequestId = () =>
        'add_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
      const resetAddRequest = () => {
        addRequestId.current = ''
        lastAddSent.current = null
      }
      const [editError, setEditError] = React.useState('')
      // After an ambiguous add whose re-read ALSO failed, the host state is
      // unknown: the write may or may not have committed. Editing the draft or
      // submitting again is a NEW request that would either duplicate the
      // subtask or be silently deduped against a key the user can no longer see,
      // so the form is frozen to exactly one action: re-check.
      //
      // This is recorded per TASK ID, not as one boolean for "the form". An
      // unknown write is a fact about that task: it does not stop being true
      // because the form was closed, another row was opened, or the user came
      // back later. Keeping it per task is also what keeps the idempotency key
      // it was sent with, so a replay after a failed re-read is deduped by the
      // host instead of inserting a second subtask.
      //
      // Keyed by session, then by task. Keying by task alone was a cross-session
      // leak: the dock keeps this state while the session on screen changes, so
      // session B opened with A's frozen form and A's idempotency key. Surviving
      // a switch is still wanted for the session it belongs to, which is why the
      // outer map is not cleared on switch: returning to A must restore A's
      // pending question instead of silently forgetting an unknown write.
      const [unresolvedAdds, setUnresolvedAdds] = React.useState({})
      const sessionUnresolvedAdds =
        unresolvedAdds[typeof sessionId === 'string' ? sessionId : ''] || {}
      const unresolvedAddFor = (taskId) =>
        typeof taskId === 'string' && taskId !== ''
          ? sessionUnresolvedAdds[taskId]
          : undefined
      const markAddUnresolved = (taskId, record) => {
        if (typeof taskId !== 'string' || taskId === '') return
        const key = typeof sessionId === 'string' ? sessionId : ''
        setUnresolvedAdds((current) => ({
          ...current,
          [key]: { ...(current[key] || {}), [taskId]: record },
        }))
      }
      const clearAddUnresolved = (taskId) => {
        if (typeof taskId !== 'string' || taskId === '') return
        const key = typeof sessionId === 'string' ? sessionId : ''
        setUnresolvedAdds((current) => {
          const own = current[key]
          if (own === undefined || own[taskId] === undefined) return current
          const nextOwn = { ...own }
          delete nextOwn[taskId]
          return { ...current, [key]: nextOwn }
        })
      }
      // The unknown add belonging to the form currently open, if any.
      const formUnresolved =
        editing !== null && editing.subtaskId === 'new'
          ? unresolvedAddFor(editing.taskId)
          : undefined
      const recheckRequired = formUnresolved !== undefined
      // Inputs accept typing only while the request state is known. A frozen form
      // still shows the draft so the user can see what was submitted.
      const formLocked = saving || recheckRequired
      // `disabled` alone is not the guarantee: a programmatic event or an
      // assistive tool can still reach onChange. The handler itself must refuse,
      // otherwise the draft silently diverges from what was actually sent.
      const editDraft = (patch) => {
        if (formLocked) return
        setDraft((current) => ({ ...current, ...patch }))
      }
      // Deleting a subtask is destructive, so it takes a second click on the same
      // row. The value is the subtask id awaiting confirmation, or null.
      const [pendingDelete, setPendingDelete] = React.useState(null)
      // Which task the subtask-delete error belongs to, so a failure on one row
      // is not shown under every expanded task.
      const [deleteError, setDeleteError] = React.useState('')
      const [deleteErrorFor, setDeleteErrorFor] = React.useState('')
      const failDelete = (taskId, message) => {
        setDeleteErrorFor(typeof taskId === 'string' ? taskId : '')
        setDeleteError(message)
      }
      const clearDeleteError = () => {
        setDeleteErrorFor('')
        setDeleteError('')
      }
      // One row-level action menu at a time; replaces the four inline buttons so the
      // subtask title keeps the horizontal space.
      const [menuFor, setMenuFor] = React.useState(null)
      // Escape closes an open row menu; otherwise the only way out was a mouse.
      React.useEffect(() => {
        if (menuFor === null) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          setMenuFor(null)
          setPendingDelete(null)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [menuFor])
      // Task-level actions mirror the subtask cluster: one open cluster per row,
      // plus a task editor/form state that is separate from the subtask one so a
      // task insert never collides with a subtask insert.
      const [taskMenuFor, setTaskMenuFor] = React.useState(null)
      const [taskEditing, setTaskEditing] = React.useState(null)
      const [taskDraft, setTaskDraft] = React.useState({ title: '', notes: '' })
      const [taskPendingDelete, setTaskPendingDelete] = React.useState(null)
      // The subtask cluster closes on Escape; the task cluster had no such
      // handler, so a keyboard user who opened it could only get out with a
      // mouse. Escape also disarms a pending task delete, matching the subtask
      // menu's behaviour.
      React.useEffect(() => {
        if (taskMenuFor === null) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          setTaskMenuFor(null)
          setTaskPendingDelete(null)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [taskMenuFor])
      const [taskError, setTaskError] = React.useState('')
      // Which task the current error belongs to. A single global error made a
      // failed delete on a collapsed task invisible, then showed it under an
      // unrelated task the user expanded next.
      const [taskErrorFor, setTaskErrorFor] = React.useState('')
      const failTask = (taskId, message) => {
        setTaskErrorFor(typeof taskId === 'string' ? taskId : '')
        setTaskError(message)
      }
      const clearTaskError = () => {
        setTaskErrorFor('')
        setTaskError('')
      }
      const beginTaskInsert = (anchor, position) => {
        setTaskMenuFor(null)
        // Authoring one task or subtask at a time. Leaving the previous form
        // mounted put the "新任务标题" box directly above the new subtask form,
        // so clicking "新增子任务" looked like it had opened "新建任务".
        cancelEdit()
        setMenuFor(null)
        setPendingDelete(null)
        setTaskEditing({ anchorId: anchor ? anchor.id : '', position })
        setTaskDraft({ title: '', notes: '' })
        setTaskError('')
        // A fresh create form gets a fresh idempotency key. If the response is
        // lost, the retry reuses this key so the server returns the task it
        // already made instead of creating a second copy.
        resetTaskCreateRequest()
      }
      const beginTaskEdit = (task) => {
        setTaskMenuFor(null)
        cancelEdit()
        setMenuFor(null)
        setPendingDelete(null)
        setTaskEditing({ taskId: task.id })
        setTaskDraft({ title: task.title || '', notes: task.notes || '' })
        setTaskError('')
      }
      const cancelTaskEdit = () => {
        setTaskEditing(null)
        setTaskError('')
        resetTaskCreateRequest()
      }
      const saveTask = async () => {
        if (!saveIdle()) return
        const title = taskDraft.title.trim()
        if (title === '') {
          setTaskError(t('newTaskTitleRequired'))
          return
        }
        const token = beginSave()
        if (!token) return
        setTaskError('')
        let body = null
        let mine = true
        try {
          if (taskEditing !== null && taskEditing.taskId) {
            body = await store.action('update_task', {
              taskId: taskEditing.taskId,
              title,
              notes: taskDraft.notes,
            })
          } else {
            const anchor = taskEditing !== null ? taskEditing.anchorId : ''
            const position = taskEditing !== null ? taskEditing.position : 'end'
            const placement =
              anchor === ''
                ? {}
                : position === 'before'
                  ? { beforeTaskId: anchor }
                  : { afterTaskId: anchor }
            const payloadSignature = JSON.stringify({
              title,
              notes: taskDraft.notes,
              placement,
            })
            // Same reasoning as the subtask add: an unchanged payload keeps the
            // key so a real replay is deduped, but a changed payload is a
            // DIFFERENT create and must carry a fresh key, or the host answers
            // with the task the old title already created.
            const previousCreate = lastTaskCreateSent.current
            if (
              previousCreate !== null &&
              previousCreate.requestId === taskCreateRequestId.current &&
              previousCreate.signature !== payloadSignature
            ) {
              taskCreateRequestId.current = ''
            }
            if (taskCreateRequestId.current === '') {
              taskCreateRequestId.current = newTaskCreateRequestId()
            }
            const createRequestId = taskCreateRequestId.current
            lastTaskCreateSent.current = {
              requestId: createRequestId,
              signature: payloadSignature,
            }
            // Snapshot the ids present BEFORE the write, for the fallback identity
            // used when a host does not report `createdTaskId`.
            createBaselineIds.current = new Set(
              (store.state.tasks || [])
                .map((item) => (item !== null && typeof item === 'object' ? item.id : ''))
                .filter((id) => typeof id === 'string' && id !== ''),
            )
            body = await store.action('create', {
              title,
              notes: taskDraft.notes,
              requestId: createRequestId,
              ...placement,
            })
          }
        } finally {
          mine = endSave(token)
        }
        if (!mine) return
        if (body === null || body.ok !== true) {
          const editId = taskEditing !== null && taskEditing.taskId ? taskEditing.taskId : ''
          failTask(editId, (body && body.message) || t('taskSaveFailed'))
          return
        }
        const created = taskEditing !== null && !taskEditing.taskId
        if (created) {
          // Confirmed success: the key did its job, so the next create starts
          // with a new one and cannot be mistaken for a replay of this one.
          resetTaskCreateRequest()
          // A brand-new task has no plan yet, so land the user where the next
          // action is: expand it and open the subtask form right away. Reuse the
          // existing add flow instead of duplicating it here.
          //
          // Identify the task by the id the host reports for THIS create, never by
          // title: a session may hold several tasks with the same title, and
          // matching on title attached the form to whichever came first, so the
          // subtask was added to an older task.
          const createdTaskId =
            typeof body.createdTaskId === 'string' ? body.createdTaskId : ''
          // Prefer the id the host reports. Older hosts do not report it, so fall
          // back to a structural identity: the task present now whose id was not
          // present before the call. That is still derived from data, never from
          // the title, so duplicate titles cannot collide.
          const beforeIds = createBaselineIds.current
          createBaselineIds.current = null
          const tasksAfter = Array.isArray(body.tasks) ? body.tasks : []
          let resolvedId = createdTaskId
          if (resolvedId === '' && beforeIds !== null) {
            const fresh = tasksAfter.filter(
              (item) => typeof item.id === 'string' && !beforeIds.has(item.id),
            )
            // Exactly one new task means the identity is unambiguous. More than
            // one means another session or actor also created work, so guessing
            // would be worse than opening nothing.
            if (fresh.length === 1) resolvedId = fresh[0].id
          }
          const made = resolvedId === ''
            ? undefined
            : tasksAfter.find((item) => item.id === resolvedId)
          setTaskEditing(null)
          if (made !== undefined) {
            if (collapsedTasksRef.current.delete(made.id)) {
              writeCollapsedTasks(sessionId, collapsedTasksRef.current)
            }
            setExpandedTasks((current) => {
              const next = new Set(current)
              next.add(made.id)
              return next
            })
            // Reuse the subtask add flow so the new task gets a valid request id
            // and the same position defaults as every other add.
            beginAdd(made)
          }
          return
        }
        setTaskEditing(null)
      }
      const renderTaskForm = () =>
        h(
          'div',
          { className: 'twp-task-form' },
          h(
            'label',
            { className: 'twp-edit-field' },
            h(
              'span',
              { className: 'twp-edit-label' },
              taskEditing !== null && taskEditing.taskId ? t('editTask') : t('newTaskTitle'),
            ),
            h('input', {
              className: 'twp-edit-input',
              type: 'text',
              value: taskDraft.title,
              placeholder: t('newTaskTitle'),
              disabled: saving,
              autoFocus: true,
              onChange: (event) =>
                setTaskDraft((current) => ({ ...current, title: event.target.value })),
            }),
          ),
          h(
            'label',
            { className: 'twp-edit-field' },
            h('span', { className: 'twp-edit-label' }, t('newTaskNotes')),
            h('textarea', {
              className: 'twp-edit-input twp-edit-textarea',
              value: taskDraft.notes,
              rows: 2,
              placeholder: t('newTaskNotes'),
              disabled: saving,
              onChange: (event) =>
                setTaskDraft((current) => ({ ...current, notes: event.target.value })),
            }),
          ),
          taskError !== '' ? h('div', { className: 'twp-edit-error' }, taskError) : null,
          h(
            'div',
            { className: 'twp-edit-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'twp-btn twp-dock-btn',
                disabled: saving,
                onClick: () => void saveTask(),
              },
              saving
                ? t('loading')
                : taskEditing !== null && taskEditing.taskId
                  ? t('saveEdit')
                  : t('addSubtaskSave'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'twp-btn twp-dock-btn',
                disabled: saving,
                onClick: cancelTaskEdit,
              },
              t('cancelEdit'),
            ),
          ),
        )
      const removeTask = async (task) => {
        if (!saveIdle()) return
        const token = beginSave()
        if (!token) return
        setTaskError('')
        let body = null
        let mine = true
        try {
          body = await store.action('delete', { taskId: task.id })
        } finally {
          mine = endSave(token)
        }
        if (!mine) return
        if (body === null || body.ok !== true) {
          const ambiguous = body !== null && body.ambiguous === true
          if (ambiguous) {
            // A timeout may still have removed the task. Re-read before telling
            // the user to retry a delete that already ran; a blind retry on a
            // task that is gone reports a confusing "unknown task id".
            failTask(task.id, t('deleteMaybeApplied'))
            const reread = await reloadChecked()
            // Same cross-session guard as the form paths: the re-read can
            // resolve after the user switched, and a late answer must not clear
            // the confirmation dialog that belongs to the session now on screen.
            if (!stillMine(token)) return
            if (reread.ok) {
              const stillThere = (store.state.tasks || []).some((item) => item.id === task.id)
              if (!stillThere) {
                clearTaskError()
                setTaskPendingDelete(null)
                setTaskMenuFor(null)
                return
              }
            }
            failTask(
              task.id,
              ((body && body.message) || t('taskDeleteFailed')) + ' ' + t('retrySafe'),
            )
            setTaskPendingDelete(null)
            setTaskMenuFor(null)
            return
          }
          failTask(
            task.id,
            ((body && body.message) || t('taskDeleteFailed')) + ' ' + t('checkBeforeRetry'),
          )
        } else {
          clearTaskError()
        }
        setTaskPendingDelete(null)
        setTaskMenuFor(null)
      }
      const beginEdit = (task, sub) => {
        cancelTaskEdit()
        setTaskMenuFor(null)
        setTaskPendingDelete(null)
        setEditing({ taskId: task.id, subtaskId: sub.id })
        setDraft({
          title: sub.title || '',
          doneWhen: sub.doneWhen || '',
          evidence: sub.evidence || '',
        })
        setEditError('')
      }
      const beginAdd = (task) => {
        // Each new form gets a fresh idempotency key, so a double-submit of the same
        // form collapses to one subtask while a later, separate add still inserts.
        //
        // EXCEPT when this task already has an unresolved add: that key must be
        // kept, so the retry is deduped by the host instead of inserting a
        // duplicate. Rotating it here is exactly how "close and retry" produced
        // two identical subtasks.
        cancelTaskEdit()
        setTaskMenuFor(null)
        setTaskPendingDelete(null)
        const pending = unresolvedAddFor(task.id)
        resetAddRequest()
        addRequestId.current = pending !== undefined ? pending.requestId : newAddRequestId()
        setEditing({
          taskId: task.id,
          subtaskId: 'new',
          attempt: nextFormAttempt(),
        })
        // Show what was actually sent: the user cannot judge an unknown write
        // against a blank draft.
        setDraft(
          pending !== undefined
            ? { title: pending.title, doneWhen: pending.doneWhen, evidence: '' }
            : { title: '', doneWhen: '', evidence: '' },
        )
        setEditError('')
      }
      // 'end' appends, 'start' goes first, or anchor relative to a subtask.
      const beginInsert = (task, position, anchorId) => {
        // A new form means a new request: without this the key left over from a
        // FAILED add would be reused, and the host would dedupe a different subtask
        // against the earlier attempt while reporting success.
        //
        // That rotation is wrong while this task's add is still unresolved: the
        // earlier attempt may have committed, so the key must survive to dedupe it.
        cancelTaskEdit()
        setTaskMenuFor(null)
        setTaskPendingDelete(null)
        const pending = unresolvedAddFor(task.id)
        resetAddRequest()
        addRequestId.current = pending !== undefined ? pending.requestId : newAddRequestId()
        setEditing({
          taskId: task.id,
          subtaskId: 'new',
          // A replay must target the row it was first sent for, not the one just
          // clicked.
          position: pending !== undefined && pending.placement !== null
            ? pending.placement.position
            : position,
          anchorId: pending !== undefined && pending.placement !== null
            ? pending.placement.anchorId
            : anchorId || '',
          attempt: nextFormAttempt(),
        })
        setDraft(
          pending !== undefined
            ? { title: pending.title, doneWhen: pending.doneWhen, evidence: '' }
            : { title: '', doneWhen: '', evidence: '' },
        )
        setEditError('')
      }
      // Closing a form never clears an unresolved add: the doubt is recorded on
      // the task and survives its form. Refusing to close would trap the user
      // whenever the host is unreachable and every re-check keeps failing, so the
      // close only hides the form: the row keeps a warning badge, and reopening
      // comes back frozen with the same key.
      const closeForm = (taskId) => {
        if (unresolvedAddFor(taskId) !== undefined) setEditError('')
        setEditing(null)
        setEditError('')
      }
      const cancelEdit = () => {
        setEditing(null)
        setEditError('')
      }
      // A second click on the armed button removes the subtask. The host keeps the
      // plan consistent: removing the running item starts the next one.
      const removeSubtask = async (task, sub) => {
        if (!saveIdle()) return
        const token = beginSave()
        if (!token) return
        clearDeleteError()
        let body = null
        let mine = true
        try {
          body = await store.action('remove_subtask', { taskId: task.id, subtaskId: sub.id })
        } finally {
          mine = endSave(token)
        }
        if (!mine) return
        if (body === null || body.ok !== true) {
          // A timeout can still have removed the row. Re-read before reporting a
          // failure, so the user is not told to retry a delete that already ran.
          if (body !== null && body.ambiguous === true) {
            failDelete(task.id, t('deleteMaybeApplied'))
            const reread = await reloadChecked()
            // A late re-read belongs to the session that started it; applying it
            // here would close the delete confirmation of whichever session is
            // on screen now.
            if (!stillMine(token)) return
            if (!reread.ok) {
              failDelete(task.id, t('recheckFailed') + ' ' + reread.message)
              setPendingDelete(null)
              return
            }
            const stillThere = store.state.tasks
              .find((item) => item.id === task.id)?.subtasks
              ?.some((item) => item.id === sub.id)
            setPendingDelete(null)
            if (stillThere !== true) {
              clearDeleteError()
              setEditing((current) =>
                current !== null && current.taskId === task.id && current.subtaskId === sub.id
                  ? null
                  : current,
              )
              return
            }
            failDelete(
              task.id,
              ((body && body.message) || t('deleteFailed')) + ' ' + t('retrySafe'),
            )
            return
          }
          failDelete(
            task.id,
            ((body && body.message) || t('deleteFailed')) + ' ' + t('checkBeforeRetry'),
          )
          setPendingDelete(null)
          return
        }
        setPendingDelete(null)
        setEditing((current) =>
          current !== null && current.taskId === task.id && current.subtaskId === sub.id
            ? null
            : current,
        )
      }
      const saveEdit = async (task, sub) => {
        if (!saveIdle()) return
        const patch = {}
        if (draft.title.trim() !== (sub.title || '')) patch.title = draft.title.trim()
        if (draft.doneWhen.trim() !== (sub.doneWhen || '')) patch.doneWhen = draft.doneWhen.trim()
        if (draft.evidence !== (sub.evidence || '')) patch.evidence = draft.evidence
        if (Object.keys(patch).length === 0) {
          cancelEdit()
          return
        }
        if (patch.title !== undefined && patch.title === '') {
          setEditError(t('titleRequired'))
          return
        }
        const token = beginSave()
        if (!token) return
        let body = null
        let mine = true
        try {
          body = await store.action('edit_subtask', {
            taskId: task.id,
            subtaskId: sub.id,
            ...patch,
          })
        } finally {
          mine = endSave(token)
        }
        if (!mine) return
        if (body === null || body.ok !== true) {
          setEditError((body && body.message) || t('saveFailed'))
          return
        }
        cancelEdit()
      }
      // Re-read only. Used by the frozen form's single button and by callers that
      // already know a write is in doubt; it never sends a mutation.
      const recheckAdd = async (task) => {
        if (!saveIdle()) return
        const pending = unresolvedAddFor(task.id)
        if (pending === undefined) {
          setEditError('')
          return
        }
        const token = beginSave({ bindForm: true })
        if (!token) return
        try {
          const reread = await reloadChecked()
          // The re-read can resolve after the user switched sessions. Everything
          // below writes to the ONE shared form, so without this check a late
          // answer from the previous session closed or cleared the form the user
          // is now typing in.
          if (!stillMine(token)) return
          if (!reread.ok) {
            setEditError(t('recheckFailed') + ' ' + reread.message + ' ' + t('recheckOnly'))
            return
          }
          const landed =
            store.state.tasks
              .find((item) => item.id === task.id)
              ?.subtasks?.find((item) => item.requestId === pending.requestId)
          if (landed !== undefined) {
            setEditError('')
            clearAddUnresolved(task.id)
            resetAddRequest()
            setDraft({ title: '', doneWhen: '', evidence: '' })
            cancelEdit()
            return
          }
          // The re-read succeeded and the row is absent: the write is proven not
          // to have landed, so the task is no longer in doubt. Dropping the key
          // makes the next submit a genuinely new request.
          clearAddUnresolved(task.id)
          resetAddRequest()
          setEditError(t('addNotSaved') + ' ' + t('retrySafe'))
        } finally {
          endSave(token)
        }
      }
      const saveAdd = async (task) => {
        if (!saveIdle()) return
        // Frozen form: the only permitted action is the re-check below, so a
        // stray click or Enter cannot turn an unknown state into a second write.
        if (recheckRequired) {
          await recheckAdd(task)
          return
        }
        const title = draft.title.trim()
        if (title === '') {
          setEditError(t('titleRequired'))
          return
        }
        const token = beginSave({ bindForm: true })
        if (!token) return
        const placement =
          editing !== null && editing.subtaskId === 'new'
            ? editing.position === 'after' && editing.anchorId
              ? { afterSubtaskId: editing.anchorId }
              : editing.position === 'before' && editing.anchorId
                ? { beforeSubtaskId: editing.anchorId }
                : editing.position === 'start'
                  ? { position: 'start' }
                  : {}
            : {}
        let body = null
        let mine = true
        const doneWhen = draft.doneWhen.trim()
        // Key lifecycle for an ambiguous failure (the request may have reached the
        // host before the response was lost):
        //  - an unchanged payload keeps the key, so a real replay is deduped instead
        //    of inserting a duplicate;
        //  - a changed title or doneWhen is a DIFFERENT request and gets a new key,
        //    otherwise the host would reject it forever as a stale key.
        const previous = lastAddSent.current
        if (
          previous !== null &&
          previous.requestId === addRequestId.current &&
          (previous.title !== title || previous.doneWhen !== doneWhen)
        ) {
          addRequestId.current = ''
        }
        if (addRequestId.current === '') addRequestId.current = newAddRequestId()
        const requestId = addRequestId.current
        lastAddSent.current = { requestId, title, doneWhen, placement: JSON.stringify(placement) }
        // What a replay must repeat; kept with the unresolved record so reopening
        // restores the original target row.
        const placementRecord =
          editing !== null && editing.subtaskId === 'new'
            ? {
                position: typeof editing.position === 'string' ? editing.position : '',
                anchorId: typeof editing.anchorId === 'string' ? editing.anchorId : '',
              }
            : null
        try {
          body = await store.action('add_subtask', {
            taskId: task.id,
            title,
            doneWhen,
            requestId,
            ...placement,
          })
        } finally {
          mine = endSave(token)
        }
        if (!mine) return
        if (body === null || body.ok !== true) {
          // An ambiguous failure (timeout, reset, unreadable body) may still have
          // committed. Re-read the plan and report what actually happened instead
          // of inviting a blind retry that would look like a second add.
          const ambiguous = body !== null && body.ambiguous === true
          if (ambiguous) {
            setEditError(t('addMaybeSaved'))
            const reread = await reloadChecked()
            // The write may have landed in the previous session; the re-read
            // itself can also finish after the user moved on. Either way this
            // answer describes a form that is no longer on screen, so it must
            // not close, clear, or report into the current one.
            if (!stillMine(token)) return
            if (!reread.ok) {
              // The host state is still unknown, so nothing the user types here
              // can be judged safe. Freeze the form and offer only re-check, and
              // record the doubt ON THE TASK with its key so closing the form or
              // reopening it later cannot rotate the key and duplicate the row.
              markAddUnresolved(task.id, {
                requestId,
                title,
                doneWhen,
                placement: placementRecord,
                at: Date.now(),
              })
              setEditError(t('recheckFailed') + ' ' + reread.message + ' ' + t('recheckOnly'))
              return
            }
            const landed = store.state.tasks
              .find((item) => item.id === task.id)?.subtasks
              ?.find((item) => item.requestId === requestId)
            if (landed !== undefined) {
              // The write never needs repeating: retire the key and close the form.
              setEditError('')
              clearAddUnresolved(task.id)
              resetAddRequest()
              cancelEdit()
              return
            }
            // The re-read proved the row is absent, so the task is no longer in
            // doubt and the key is retired for the next genuine submit.
            clearAddUnresolved(task.id)
            setEditError(
              t('addNotSaved') + ' ' + ((body && body.message) || '') + ' ' + t('retrySafe'),
              )
            return
          }
          setEditError(
            ((body && body.message) || t('saveFailed')) + ' ' + t('checkBeforeRetry'),
          )
          void store.refresh()
          return
        }
        // Retire the key after a successful insert: reusing it for the NEXT genuine add
        // would make the host dedupe a new subtask against the one just created.
        clearAddUnresolved(task.id)
        resetAddRequest()
        cancelEdit()
      }

      const toggleTask = (taskId) => {
        setExpandedTasks((current) => {
          const next = new Set(current)
          if (next.has(taskId)) {
            next.delete(taskId)
            collapsedTasksRef.current.add(taskId)
          } else {
            next.add(taskId)
            collapsedTasksRef.current.delete(taskId)
          }
          writeCollapsedTasks(sessionId, collapsedTasksRef.current)
          return next
        })
      }

      React.useEffect(() => {
        store.setSession(sessionId)
        return store.start()
      }, [store, sessionId])


      const autoExpandedTasks = React.useRef(new Set())

      // Switching sessions must not carry an in-progress editor into the next
      // conversation. The dock component stays mounted while `sessionId` changes,
      // so every piece of local authoring state is reset here; otherwise a draft
      // typed in session A was saved into session B, and a pending delete in A
      // pointed at a task id B does not have.
      React.useEffect(() => {
        setEditing(null)
        setDraft({ title: '', doneWhen: '', evidence: '' })
        setEditError('')
        setPendingDelete(null)
        clearDeleteError()
        addRequestId.current = ''
        // Unresolved adds are keyed by session inside the map, so nothing from the
        // previous session is visible here and nothing has to be thrown away:
        // clearing the whole map here would also erase the session we are leaving,
        // and returning to it would silently forget an unknown write. The map is
        // therefore left intact; only the per-session slice is read.
        // The in-flight lock is dropped with the session: the previous session's
        // save may never answer, and holding the lock would block every write in
        // the session now on screen. Its late response is ignored by `endSave`.
        savingRef.current = null
        setSaving(false)
        setMenuFor(null)
        setTaskMenuFor(null)
        setTaskEditing(null)
        setTaskDraft({ title: '', notes: '' })
        setTaskPendingDelete(null)
        setTaskError('')
        collapsedTasksRef.current = readCollapsedTasks(sessionId)
        setExpandedTasks(new Set())
        autoExpandedTasks.current = new Set()
      }, [sessionId])

      React.useEffect(() => {
        const toExpand = []
        for (const task of tasks) {
          // Every task starts expanded, including completed and needs_review
          // tasks whose subtasks are all finished. The auto-expanded set is
          // still recorded once so a manual collapse is never overridden by a
          // later poll or re-render. A genuinely new task has a new id and
          // therefore still opens automatically.
          if (!autoExpandedTasks.current.has(task.id)) {
            autoExpandedTasks.current.add(task.id)
            if (collapsedTasksRef.current.has(task.id)) continue
            toExpand.push(task.id)
          }
        }
        if (toExpand.length > 0) {
          setExpandedTasks((current) => {
            const merged = new Set(current)
            for (const id of toExpand) merged.add(id)
            return merged
          })
        }
      }, [tasks])

      const previousRunning = React.useRef(running)
      React.useEffect(() => {
        if (previousRunning.current === running) return
        previousRunning.current = running
        void store.refresh()
      }, [running, store])

      React.useEffect(() => {
        const id = snapshot.activeConfirmId
        if (id === null) {
          confirmBus.dismiss(store)
          return
        }
        const task = tasks.find((item) => item.id === id)
        if (task !== undefined) confirmBus.request(store, task)
      }, [snapshot.activeConfirmId, tasks, store])

      React.useEffect(() => () => { confirmBus.dismiss(store) }, [store])

      // Safety net for the mid-drag re-render: the one-second state poll (or a
      // task update) re-renders the dock, and React would re-apply the last
      // COMMITTED height over the live drag height, visibly snapping the panel
      // back while the pointer is still moving. Re-assert the live value after
      // every render. During a drag this is a no-op write of the same value.
      React.useEffect(() => {
        const drag = dragRef.current
        if (drag !== null) applyListBox(drag.last, true)
        else applyListBox(listHeight, sized === true)
      })

      // A height chosen in a tall window can exceed the cap in a short one. Left
      // alone it pushes the panel's top - and the pull handle - above the
      // viewport, so the handle becomes unreachable and the panel cannot be
      // shrunk back with the mouse at all. Re-clamp on resize.
      React.useEffect(() => {
        const onResize = () => {
          setListHeight((current) => {
            const capped = Math.min(current, listMaxPx())
            if (capped === current) return current
            storeListHeight(capped)
            applyListBox(capped, true)
            return capped
          })
        }
        globalThis.window?.addEventListener?.('resize', onResize)
        return () => globalThis.window?.removeEventListener?.('resize', onResize)
      }, [])

      // The grip owns the panel's top border; the panel's bottom stays put above
      // the composer. Dragging up therefore grows the list by exactly the
      // distance the pointer travelled, so the height is a delta from the start
      // rather than an absolute measurement, which keeps the grab point steady.
      // The floor is the real content height, so dragging DOWN can actually make
      // the panel shorter. Clamping to LIST_MIN_PX here would make a 48px
      // two-row list jump to 96px the moment the user dragged down.
      const clampListHeight = (px) =>
        Math.min(Math.max(Math.round(px), LIST_FLOOR_PX), listMaxPx())

      // The DOM is the source of truth DURING a drag. Committing every pointermove
      // to React state re-rendered the whole dock (every row, every badge) on each
      // frame, and the one-second state poll could push the height back to the
      // last committed value mid-drag. Writing the style directly keeps the drag
      // smooth and makes the poll physically unable to fight it; state is
      // committed once, on release.
      const applyListBox = (px, sized) => {
        const node = listRef.current
        if (node === null || node === undefined) return
        if (sized === true) {
          wipeInlineSize(node)
          node.style.height = Math.round(px) + 'px'
          node.style.maxHeight = Math.round(px) + 'px'
          node.setAttribute('data-twp-list-sized', '1')
        } else {
          wipeInlineSize(node)
          node.style.maxHeight = Math.round(px) + 'px'
          node.setAttribute('data-twp-list-sized', '0')
        }
        node.setAttribute('data-twp-list-height', String(Math.round(px)))
      }

      const onHandlePointerDown = (event) => {
        if (event === null || typeof event !== 'object') return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        const startY = Number(event.clientY)
        if (!Number.isFinite(startY)) return
        // The first pull pins the list to a real height: from here on the value
        // is a height, not a cap, so a short list can finally grow.
        const startHeight = sized === true
          ? listHeight
          : Math.max(LIST_FLOOR_PX, measureListPx(listRef.current) ?? listHeight)
        dragRef.current = {
          pointerId: event.pointerId,
          startY,
          startHeight,
          sized: sized === true,
          moved: false,
          last: startHeight,
        }
        setResizing(true)
        setSized(true)
        // Seed the state with the measured height in the same commit, so the
        // panel does not jump when the mode flips from cap to height.
        setListHeight(startHeight)
        applyListBox(startHeight, true)
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId)
        } catch {
          // Pointer capture is a nicety; the window listeners still track the drag.
        }
      }

      const onHandlePointerMove = (event) => {
        const drag = dragRef.current
        if (drag === null || event === null || typeof event !== 'object') return
        if (drag.pointerId !== undefined && event.pointerId !== undefined && drag.pointerId !== event.pointerId) return
        const clientY = Number(event.clientY)
        if (!Number.isFinite(clientY)) return
        // Upward movement is negative, and it is what grows the list.
        const next = clampListHeight(drag.startHeight + (drag.startY - clientY))
        if (next === drag.last) return
        drag.last = next
        drag.moved = true
        // Direct DOM write: no React render during the drag.
        applyListBox(next, true)
      }

      const endHandleDrag = (event) => {
        const drag = dragRef.current
        if (drag === null) return
        dragRef.current = null
        setResizing(false)
        try {
          if (event !== null && typeof event === 'object') {
            event.currentTarget?.releasePointerCapture?.(drag.pointerId)
          }
        } catch {
          // Capture may already be gone.
        }
        // Commit exactly once, which is what the poll and reload will read back.
        const committed = drag.last
        setListHeight(committed)
        storeListHeight(committed)
        storeListSized(true)
        applyListBox(committed, true)
      }

      const onHandleKeyDown = (event) => {
        if (event === null || typeof event !== 'object') return
        const step = event.shiftKey === true ? 48 : 16
        let next = null
        // The handle is the list's top edge, so Up grows the list and Down
        // shrinks it, matching the drag direction.
        if (event.key === 'ArrowUp') next = listHeight + step
        else if (event.key === 'ArrowDown') next = listHeight - step
        else if (event.key === 'Home') next = LIST_FLOOR_PX
        else if (event.key === 'End') next = listMaxPx()
        if (next === null) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        const value = clampListHeight(next)
        setSized(true)
        setListHeight(value)
        storeListHeight(value)
        // The keyboard is a resize path too: without the explicit `true` the
        // height was saved but the "locked size" flag was not, so a remount fell
        // back to fitting the rows and silently discarded the chosen height.
        storeListSized(true)
        applyListBox(value, true)
      }

      const resetListHeight = () => {
        // Back to "fit the content": dropping the sized flag makes the list hug
        // its rows again instead of reserving 180px of empty space.
        setSized(false)
        setListHeight(LIST_FALLBACK_PX)
        storeListHeight(LIST_FALLBACK_PX)
        storeListSized(false)
        applyListBox(LIST_FALLBACK_PX, false)
      }

      const listHeightLabel = t('resizeHandle')
        .replace('{height}', String(Math.round(listHeight)))
        .replace('{max}', String(listMaxPx()))

      return h(
        'section',
        {
          className: 'twp-inline' + (resizing ? ' twp-resizing' : ''),
          'aria-label': countText,
        },
        // The pull handle lives on the panel's own top border, centred. Its
        // bottom is pinned above the composer, so dragging the top edge up makes
        // the whole panel - and the list inside it - taller.
        collapsed
          ? null
          : h(
              'button',
              {
                type: 'button',
                className: 'twp-inline-grip',
                'aria-label': listHeightLabel,
                title: listHeightLabel,
                // A drag handle that only responds to the keyboard needs to say what
                // it controls and where the value sits, or a keyboard user has no
                // way to know the effect of ArrowUp.
                role: 'slider',
                'aria-orientation': 'vertical',
                'aria-valuenow': Math.round(listHeight),
                'aria-valuemin': LIST_MIN_PX,
                'aria-valuemax': Math.round(listMaxPx()),
                'aria-valuetext': listHeightLabel,
                'data-twp-grip': '1',
                onPointerDown: onHandlePointerDown,
                onPointerMove: onHandlePointerMove,
                onPointerUp: endHandleDrag,
                onPointerCancel: endHandleDrag,
                onLostPointerCapture: endHandleDrag,
                onKeyDown: onHandleKeyDown,
                onDoubleClick: resetListHeight,
                onClick: (event) => {
                  if (event && typeof event.stopPropagation === 'function') {
                    event.stopPropagation()
                  }
                },
              },
              h('span', { className: 'twp-inline-grip-pill', 'aria-hidden': 'true' }),
            ),
        h(
          'div',
          { className: 'twp-inline-body' + (collapsed ? ' twp-collapsed' : '') },
          h(
            'button',
            {
              type: 'button',
              className: 'twp-inline-header',
              'aria-expanded': !collapsed,
              onClick: () => setCollapsed((value) => !value),
            },
            h('span', { className: 'twp-inline-lead' }, h(Icon, { size: 14 })),
            h('span', { className: 'twp-inline-title' }, countText),
            summaryParts.length > 0
              ? h(
                  'span',
                  { className: 'twp-inline-summary' },
                  summaryParts.join('\u2002·\u2002'),
                )
              : null,
            h('span', { className: 'twp-inline-chevron' }, h(Chevron, { collapsed })),
          ),
          // Polite, visual-only announcement of the same information the summary
          // shows. It is not inside the header button so it never joins the button
          // name, and it is not aria-hidden so screen readers do announce it.
          h(
            'span',
            {
              className: 'twp-sr-only',
              role: 'status',
              'aria-live': 'polite',
              'aria-atomic': 'true',
              'data-twp-live': '1',
            },
            countText + (summaryParts.length > 0 ? '；' + summaryParts.join('；') : ''),
          ),
          h(
            'div',
            { className: 'twp-inline-freqbar' },
            // One-click clear, placed before the frequency control as requested.
            // It asks once through the browser's own confirm so a stray click
            // cannot delete a plan the user is still working through.
            h(
              'button',
              {
                type: 'button',
                className: 'twp-inline-clear',
                title: t('clearAll'),
                'aria-label': t('clearAll'),
                disabled: !hasTasks,
                onClick: (event) => {
                  if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                  if (!hasTasks) return
                  const ask =
                    typeof globalThis.window?.confirm === 'function'
                      ? () => globalThis.window.confirm(t('clearAllConfirm'))
                      : () => true
                  if (ask() === false) return
                  void clearAll()
                },
              },
              h(TrashIcon),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'twp-inline-freq twp-inline-freq-' + currentPreset,
                title:
                  t('noticeFrequency') +
                  '：' +
                  presetLabels[currentPreset] +
                  (currentPreset === 'off' || currentPreset === 'always'
                    ? ''
                    : '（每 ' + (settings.noticeEvery ?? '') + ' 次调用）'),
                'aria-label': t('noticeFrequency') + '：' + presetLabels[currentPreset],
                onClick: (event) => {
                  if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                  void cyclePreset()
                },
              },
              presetLabels[currentPreset],
            ),
            currentPreset === 'normal'
              ? h('input', {
                  type: 'number',
                  className:
                    'twp-inline-every' + (everyError !== '' ? ' twp-inline-every-invalid' : ''),
                  min: 1,
                  max: 50,
                  step: 1,
                  value: everyDraft,
                  title: t('noticeEveryHint'),
                  'aria-label': t('noticeEveryHint'),
                  onClick: (event) => {
                    if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                  },
                  onChange: (event) => {
                    setEveryDraft(event.target.value)
                    setEveryError('')
                  },
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      if (typeof event.preventDefault === 'function') event.preventDefault()
                      void saveNormalEvery()
                    }
                  },
                  onBlur: () => void saveNormalEvery(),
                })
              : null,
          ),
          everyError !== ''
            ? h('span', { className: 'twp-inline-every-error' }, everyError)
            : null,
          clearError !== ''
            ? h('span', { className: 'twp-inline-every-error' }, clearError)
            : null,
          activeSub
            ? h(
                'div',
                { className: 'twp-inline-active' },
                h('b', null, t('activeSubtask') + '：'),
                h('span', { title: activeSub.title }, activeSub.title),
                activeSub.doneWhen
                  ? h(
                      'span',
                      { className: 'twp-inline-active-meta', title: activeSub.doneWhen },
                      ' · ' + t('doneWhen') + '：' + activeSub.doneWhen,
                    )
                  : h(
                      'span',
                      { className: 'twp-inline-active-meta' },
                      ' · ' + t('doneWhen') + '：' + t('notSpecified'),
                    ),
              )
            : null,
          !collapsed
            ? h(
                React.Fragment,
                null,
                snapshot.error
                  ? h(
                      'div',
                      { className: 'twp-inline-error' },
                      h('span', null, t('loadError') + '：' + snapshot.error),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'twp-btn twp-dock-btn',
                          onClick: () => store.refresh(),
                        },
                        t('retry'),
                      ),
                    )
                  : null,
                snapshot.loadError
                  ? h(
                      'div',
                      { className: 'twp-inline-error twp-inline-load-error' },
                      h('span', null, t('loadError') + '：' + snapshot.loadError),
                    )
                  : null,
                snapshot.loading && sorted.length === 0 && !snapshot.error
                  ? h('div', { className: 'twp-inline-empty' }, t('loading'))
                  : null,
                // Drag handle sits above the list and moves its top edge: pull up
                // to grow the list, push down to shrink it. It is a button so the
                // height is also reachable by keyboard, and a double click
                // restores the default.
                sorted.length > 0 || (!snapshot.loading && !snapshot.error)
                  ? h(
                  'div',
                  {
                    className: 'twp-inline-list',
                    ref: listRef,
                    // Two modes. Before the first drag this is a CAP, so a short
                    // plan keeps the panel snug. After the user drags it becomes a
                    // real height, which is the only thing that lets a one-row
                    // list grow - a cap alone left the handle inert.
                    style: sized === true
                      ? { height: Math.round(listHeight) + 'px', maxHeight: Math.round(listHeight) + 'px' }
                      : { maxHeight: Math.round(listHeight) + 'px' },
                    'data-twp-list-height': Math.round(listHeight),
                    'data-twp-list-sized': sized === true ? '1' : '0',
                  },
                  sorted.map((task, taskIndex) => {
                    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
                    const total = subtasks.length
                    const done = subtasks.filter(
                      (sub) => sub.status === 'completed' || sub.done === true,
                    ).length
                    const isAwaiting = awaiting.has(task.id)
                    const status = taskDisplayStatus(task, isAwaiting)
                    const dotClass =
                      status === 'needs_review'
                        ? ' twp-inline-dot-review'
                        : status === 'awaiting'
                        ? ' twp-inline-dot-awaiting'
                        : status === 'in_progress'
                          ? ' twp-inline-dot-progress'
                          : status === 'completed'
                            ? ' twp-inline-dot-done'
                            : status === 'cancelled'
                              ? ' twp-inline-dot-cancelled'
                              : ''
                    const expanded = expandedTasks.has(task.id)
                    const taskMenuOpen = taskMenuFor === task.id
                    const taskEditingHere =
                      taskEditing !== null &&
                      ((typeof taskEditing.taskId === 'string' && taskEditing.taskId === task.id) ||
                        (taskEditing.taskId === undefined &&
                          taskEditing.anchorId === task.id))
                    // One form component, used for both "new task" and "edit task"
                    // and for the list tail, so there is a single implementation.
                    // It renders as a sibling of the task row, so it never inherits
                    // the row's flex layout and its inputs stay full width.
                    const taskForm = taskEditingHere ? renderTaskForm() : null
                    // Where a new subtask lands: top, after/before an anchor, or the end.
                    const addingHere =
                      editing !== null && editing.taskId === task.id && editing.subtaskId === 'new'
                    const anchorIndex =
                      addingHere && editing.anchorId
                        ? subtasks.findIndex((sub) => sub.id === editing.anchorId)
                        : -1
                    const insertIndex = !addingHere
                      ? -1
                      : editing.position === 'start'
                        ? 0
                        : editing.position === 'before' && anchorIndex !== -1
                          ? anchorIndex
                          : editing.position === 'after' && anchorIndex !== -1
                            ? anchorIndex + 1
                            : subtasks.length
                    const newRow = addingHere
                      ? h(
                          'div',
                          {
                            key: 'new-subtask',
                            className: 'twp-inline-sub twp-edit-row twp-edit-row-new',
                          },
                          h(
                            'div',
                            { className: 'twp-edit-form' },
                            h(
                              'label',
                              { className: 'twp-edit-field' },
                              h('span', { className: 'twp-edit-label' }, t('newSubtaskTitle')),
                              h('input', {
                                className: 'twp-edit-input',
                                type: 'text',
                                value: draft.title,
                                placeholder: t('newSubtaskTitle'),
                                disabled: formLocked,
                                autoFocus: true,
                                onChange: (event) => editDraft({ title: event.target.value }),
                              }),
                            ),
                            h(
                              'label',
                              { className: 'twp-edit-field' },
                              h('span', { className: 'twp-edit-label' }, t('newSubtaskDoneWhen')),
                              h('textarea', {
                                className: 'twp-edit-input twp-edit-textarea',
                                value: draft.doneWhen,
                                rows: 2,
                                placeholder: t('newSubtaskDoneWhen'),
                                disabled: formLocked,
                                onChange: (event) => editDraft({ doneWhen: event.target.value }),
                              }),
                            ),
                            editError ? h('div', { className: 'twp-edit-error' }, editError) : null,
                            h(
                              'div',
                              { className: 'twp-edit-actions' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-btn twp-dock-btn',
                                  disabled: saving,
                                  onClick: () => void saveAdd(task),
                                },
                                saving
                                  ? t('loading')
                                  : recheckRequired
                                    ? t('recheckAction')
                                    : t('addSubtaskSave'),
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-btn twp-dock-btn',
                                  disabled: saving,
                                  onClick: () => closeForm(task.id),
                                },
                                t('cancelEdit'),
                              ),
                            ),
                          ),
                        )
                      : null
                    // The new-row form is rendered by exactly one owner: the item at
                    // `insertIndex` renders it above itself, and insertIndex === length
                    // (append) renders it once after the list. Emitting it "after" a row
                    // as well would duplicate it for every index except 0.
                    const withInsert = (subIndex, node) => {
                      if (newRow === null || insertIndex !== subIndex) return node
                      return h(React.Fragment, { key: node.key }, newRow, node)
                    }
                    return h(
                      React.Fragment,
                      { key: task.id },
                      taskEditingHere && taskEditing.position === 'before'
                        ? taskForm
                        : null,
                      h(
                        'div',
                        {
                          className: 'twp-inline-row' + (isAwaiting ? ' twp-inline-row-awaiting' : ''),
                        },
                        h('span', { className: 'twp-inline-dot' + dotClass }),
                        h(
                          'span',
                          {
                            className: 'twp-inline-num',
                            'aria-hidden': 'true',
                            title: t('taskNumber') + '：' + String(taskIndex + 1),
                          },
                          taskNumberText(taskIndex),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'twp-inline-expand',
                            'aria-expanded': expanded,
                            'aria-label': t('toggleSubtasks'),
                            onClick: () => toggleTask(task.id),
                          },
                          h(Chevron, { collapsed: !expanded }),
                        ),
                        task.kind === 'scheduled'
                          ? h(
                              'span',
                              {
                                className: 'twp-inline-kind',
                                title: t('runCount').replace('{count}', String(task.runCount || 1)),
                              },
                              t('scheduledTask'),
                            )
                          : null,
                        h('span', { className: 'twp-inline-task', title: task.title }, task.title),
                        total > 0
                          ? h('span', { className: 'twp-inline-progress' }, `${done}/${total}`)
                          : null,
                        h(
                          'span',
                          { className: 'twp-inline-status twp-inline-status-' + status },
                          statusLabel(t, status),
                        ),
                        task.reviewRequired || status === 'needs_review'
                          ? h('span', { className: 'twp-inline-review' }, t('reviewRequired'))
                          : null,
                        task.confirmation
                          ? h(
                              'span',
                              { className: 'twp-inline-confirm' },
                              t('userConfirmed') + '：' + (task.confirmation.label || task.confirmation.optionId),
                            )
                          : null,
                        unresolvedAddFor(task.id) !== undefined
                          ? h(
                              'span',
                              {
                                className: 'twp-inline-unresolved',
                                title: t('unresolvedAddHint'),
                              },
                              t('unresolvedAdd'),
                            )
                          : null,
                        isAwaiting
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'twp-btn twp-btn-primary twp-dock-btn',
                                onClick: () => store.openConfirm(task.id),
                              },
                              t('confirmTask'),
                            )
                          : null,
                        // Task-level "⋯" mirrors the subtask cluster: closed shows one
                        // dot button, open shows the icon actions inline. The confirm
                        // badge is dropped while open so the cluster never pushes the
                        // status label out of the row.
                        taskMenuOpen
                          ? null
                          : h(
                              'button',
                              {
                                type: 'button',
                                className: 'twp-inline-row-more',
                                title: t('moreActions'),
                                'aria-label': t('moreTaskActions'),
                                'aria-expanded': false,
                                disabled: saving,
                                onClick: (event) => {
                                  if (event && typeof event.stopPropagation === 'function') {
                                    event.stopPropagation()
                                  }
                                  setTaskMenuFor(task.id)
                                  setTaskPendingDelete(null)
                                  setTaskError('')
                                  setMenuFor(null)
                                },
                              },
                              '⋯',
                            ),
                        taskMenuOpen
                          ? h(
                              'span',
                              {
                                className: 'twp-inline-row-actions',
                                role: 'group',
                                'aria-label': t('moreTaskActions'),
                                ref: (node) => {
                                  // Mirror the subtask menu: the trigger reveals this
                                  // cluster, so focus its first enabled action instead
                                  // of leaving a keyboard user to Tab from the top. The
                                  // dataset flag keeps a re-render from yanking focus
                                  // back while the user moves through the buttons.
                                  if (node === null || node === undefined) return
                                  if (node.dataset.twpTaskFocused === '1') return
                                  node.dataset.twpTaskFocused = '1'
                                  const first = node.querySelector('button:not(:disabled)')
                                  if (first !== null && first !== undefined &&
                                      typeof first.focus === 'function') {
                                    first.focus()
                                  }
                                },
                              },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-inline-row-act',
                                  title: t('addTaskAbove'),
                                  'aria-label': t('addTaskAbove'),
                                  disabled: saving,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    beginTaskInsert(task, 'before')
                                  },
                                },
                                '↑',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-inline-row-act',
                                  title: t('addTaskBelow'),
                                  'aria-label': t('addTaskBelow'),
                                  disabled: saving,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    beginTaskInsert(task, 'after')
                                  },
                                },
                                '↓',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-inline-row-act twp-inline-row-addsub',
                                  title: t('addSubtask'),
                                  'aria-label': t('addSubtask'),
                                  disabled: saving,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    setTaskMenuFor(null)
                                    if (collapsedTasksRef.current.delete(task.id)) {
                                      writeCollapsedTasks(sessionId, collapsedTasksRef.current)
                                    }
                                    setExpandedTasks((current) => {
                                      if (current.has(task.id)) return current
                                      const next = new Set(current)
                                      next.add(task.id)
                                      return next
                                    })
                                    beginAdd(task)
                                  },
                                },
                                '＋',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-inline-row-act',
                                  title: t('editTask'),
                                  'aria-label': t('editTask'),
                                  disabled: saving,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    beginTaskEdit(task)
                                  },
                                },
                                '✎',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className:
                                    'twp-inline-row-act twp-inline-row-del' +
                                    (taskPendingDelete === task.id ? ' twp-inline-row-del-armed' : ''),
                                  title:
                                    taskPendingDelete === task.id
                                      ? t('confirmDelete')
                                      : t('deleteTask'),
                                  'aria-label':
                                    taskPendingDelete === task.id
                                      ? t('confirmDelete')
                                      : t('deleteTask'),
                                  disabled: saving,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    if (taskPendingDelete === task.id) {
                                      void removeTask(task)
                                      return
                                    }
                                    setTaskError('')
                                    setTaskPendingDelete(task.id)
                                  },
                                },
                                '🗑',
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'twp-inline-row-more twp-inline-row-more-open',
                                  title: t('moreActions'),
                                  'aria-label': t('moreTaskActions'),
                                  'aria-expanded': true,
                                  onClick: (event) => {
                                    if (event && typeof event.stopPropagation === 'function') {
                                      event.stopPropagation()
                                    }
                                    setTaskMenuFor(null)
                                    setTaskPendingDelete(null)
                                    setTaskError('')
                                  },
                                },
                                '⋯',
                              ),
                            )
                          : null,
                      ),
                      // A failed write belongs to this task, so it must stay visible
                      // while the task is collapsed: rendering it inside the sub list
                      // hid the error exactly when the delete came from the row menu.
                      taskError !== '' && (taskErrorFor === '' || taskErrorFor === task.id)
                        ? h(
                            'div',
                            { className: 'twp-inline-task-error twp-edit-error', 'data-twp-task-error': task.id },
                            taskError,
                          )
                        : null,
                      expanded
                        ? h(
                            'div',
                            { className: 'twp-inline-subs' },
                            deleteError !== '' &&
                            (deleteErrorFor === '' || deleteErrorFor === task.id)
                              ? h(
                                  'div',
                                  { className: 'twp-edit-error', 'data-twp-delete-error': task.id },
                                  deleteError,
                                )
                              : null,
                            subtasks.map((sub, subIndex) => {
                              const subStatus = sub.status || (sub.done ? 'completed' : 'pending')
                              const isEditing =
                                editing !== null &&
                                editing.taskId === task.id &&
                                editing.subtaskId === sub.id
                              if (isEditing) {
                                const isAdd = editing.subtaskId === 'new'
                                const field = (label, key, placeholder, multiline) =>
                                  h(
                                    'label',
                                    { className: 'twp-edit-field' },
                                    h('span', { className: 'twp-edit-label' }, label),
                                    multiline
                                      ? h('textarea', {
                                          className: 'twp-edit-input twp-edit-textarea',
                                          value: draft[key],
                                          rows: 2,
                                          placeholder,
                                          disabled: saving,
                                          onChange: (event) =>
                                            setDraft((current) => ({
                                              ...current,
                                              [key]: event.target.value,
                                            })),
                                        })
                                      : h('input', {
                                          className: 'twp-edit-input',
                                          type: 'text',
                                          value: draft[key],
                                          placeholder,
                                          disabled: saving,
                                          onChange: (event) =>
                                            setDraft((current) => ({
                                              ...current,
                                              [key]: event.target.value,
                                            })),
                                        }),
                                  )
                                return h(
                                  'div',
                                  {
                                    key: sub.id,
                                    className: 'twp-inline-sub twp-edit-row',
                                  },
                                  h(
                                    'div',
                                    { className: 'twp-edit-form' },
                                    field(t('editTitle'), 'title', t('editTitle'), false),
                                    field(t('editDoneWhen'), 'doneWhen', t('editDoneWhen'), true),
                                    isAdd
                                      ? null
                                      : field(t('editEvidence'), 'evidence', t('editEvidence'), true),
                                    editError
                                      ? h('div', { className: 'twp-edit-error' }, editError)
                                      : null,
                                    h(
                                      'div',
                                      { className: 'twp-edit-actions' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-btn twp-dock-btn',
                                          disabled: saving,
                                          onClick: () =>
                                            void (isAdd ? saveAdd(task) : saveEdit(task, sub)),
                                        },
                                        saving ? t('loading') : t('saveEdit'),
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-btn twp-dock-btn',
                                          disabled: saving,
                                          onClick: cancelEdit,
                                        },
                                        t('cancelEdit'),
                                      ),
                                    ),
                                  ),
                                )
                              }
                              const menuOpen = menuFor === sub.id
                              const armedHere = pendingDelete === sub.id
                              return withInsert(subIndex, h(
                                React.Fragment,
                                { key: sub.id },
                                h(
                                  'div',
                                  {
                                    className:
                                      'twp-inline-sub twp-inline-sub-' + subStatus +
                                      (menuOpen ? ' twp-inline-sub-menu-open' : ''),
                                  },
                                h(
                                  'span',
                                  { className: 'twp-inline-sub-mark', 'aria-hidden': 'true' },
                                  subStatus === 'completed'
                                    ? '✓'
                                    : subStatus === 'in_progress'
                                      ? '◐'
                                      : subStatus === 'cancelled'
                                        ? '×'
                                        : '○',
                                ),
                                h(
                                  'div',
                                  { className: 'twp-inline-sub-body' },
                                  h(
                                    'span',
                                    { className: 'twp-inline-sub-title', title: sub.title },
                                    h(
                                      'span',
                                      {
                                        className: 'twp-inline-sub-num',
                                        'aria-hidden': 'true',
                                      },
                                      subtaskNumberText(taskIndex, subIndex),
                                    ),
                                    sub.title,
                                  ),
                                  sub.doneWhen
                                    ? h(
                                        'span',
                                        { className: 'twp-inline-sub-meta', title: sub.doneWhen },
                                        t('doneWhen') + '：' + sub.doneWhen,
                                      )
                                    : null,
                                  sub.evidence
                                    ? h(
                                        'span',
                                        {
                                          className: 'twp-inline-sub-meta twp-inline-sub-evidence',
                                          title: sub.evidence,
                                        },
                                        t('evidence') + '：' + sub.evidence,
                                      )
                                    : null,
                                  sub.autoFinalized
                                    ? h(
                                        'span',
                                        { className: 'twp-inline-sub-auto' },
                                        t('autoFinalized'),
                                      )
                                    : null,
                                ),
                                h(
                                  'span',
                                  { className: 'twp-inline-sub-status' },
                                  // Arming a delete must not relabel the row: the
                                  // status stays whatever the subtask really is.
                                  // The armed state shows on the button itself.
                                  statusLabel(t, subStatus),
                                ),
                                // Closed: one "⋯" at the row end. Open: the original icon
                                // buttons appear inline and the same "⋯" moves after them,
                                // so the title shrinks by itself instead of wrapping.
                                menuOpen
                                  ? null
                                  : h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'twp-inline-sub-more',
                                        title: t('moreActions'),
                                        'aria-label': t('moreActions'),
                                        'aria-expanded': false,
                                        disabled: saving,
                                        onClick: (event) => {
                                          if (event && typeof event.stopPropagation === 'function') {
                                            event.stopPropagation()
                                          }
                                          setMenuFor(sub.id)
                                          setPendingDelete(null)
                                          clearDeleteError()
                                        },
                                      },
                                      '⋯',
                                    ),
                                // Icon actions, shown inline only while this row is open.
                                menuOpen
                                  ? h(
                                      'span',
                                      {
                                        className: 'twp-inline-sub-actions',
                                        role: 'group',
                                        'aria-label': t('moreActions'),
                                        ref: (node) => {
                                          // Focus the actions the trigger just revealed,
                                          // so a keyboard user does not have to Tab from
                                          // the top of the page to reach them. Guarded by a
                                          // dataset flag so a re-render cannot yank focus
                                          // back while the user is moving through them.
                                          if (node === null || node === undefined) return
                                          if (node.dataset.twpFocused === '1') return
                                          node.dataset.twpFocused = '1'
                                          const first = node.querySelector('button:not(:disabled)')
                                          if (first !== null && first !== undefined &&
                                              typeof first.focus === 'function') {
                                            first.focus()
                                          }
                                        },
                                      },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-inline-sub-act twp-inline-sub-ins',
                                          title: t('insertAbove'),
                                          'aria-label': t('insertAbove'),
                                          disabled: saving,
                                          onClick: (event) => {
                                            if (event && typeof event.stopPropagation === 'function') {
                                              event.stopPropagation()
                                            }
                                            setMenuFor(null)
                                            beginInsert(task, 'before', sub.id)
                                          },
                                        },
                                        '↑',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-inline-sub-act twp-inline-sub-ins',
                                          title: t('insertBelow'),
                                          'aria-label': t('insertBelow'),
                                          disabled: saving,
                                          onClick: (event) => {
                                            if (event && typeof event.stopPropagation === 'function') {
                                              event.stopPropagation()
                                            }
                                            setMenuFor(null)
                                            beginInsert(task, 'after', sub.id)
                                          },
                                        },
                                        '↓',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-inline-sub-act twp-inline-sub-edit',
                                          title: t('editSubtask'),
                                          'aria-label': t('editSubtask'),
                                          disabled: saving,
                                          onClick: (event) => {
                                            if (event && typeof event.stopPropagation === 'function') {
                                              event.stopPropagation()
                                            }
                                            setMenuFor(null)
                                            beginEdit(task, sub)
                                          },
                                        },
                                        '✎',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className:
                                            'twp-inline-sub-act twp-inline-sub-del' +
                                            (armedHere ? ' twp-inline-sub-del-armed' : ''),
                                          title: armedHere
                                            ? t('confirmDelete')
                                            : subStatus === 'in_progress'
                                              ? t('deleteRunningHint')
                                              : t('deleteSubtask'),
                                          'aria-label':
                                            armedHere ? t('confirmDelete') : t('deleteSubtask'),
                                          disabled: saving,
                                          onClick: (event) => {
                                            if (event && typeof event.stopPropagation === 'function') {
                                              event.stopPropagation()
                                            }
                                            if (armedHere) {
                                              setMenuFor(null)
                                              void removeSubtask(task, sub)
                                              return
                                            }
                                            clearDeleteError()
                                            setPendingDelete(sub.id)
                                          },
                                        },
                                        '🗑',
                                      ),
                                      // Close target stays last, mirroring where "⋯" sits.
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className:
                                            'twp-inline-sub-act twp-inline-sub-more twp-inline-sub-more-open',
                                          title: t('moreActions'),
                                          'aria-label': t('moreActions'),
                                          'aria-expanded': true,
                                          onClick: (event) => {
                                            if (event && typeof event.stopPropagation === 'function') {
                                              event.stopPropagation()
                                            }
                                            setMenuFor(null)
                                            setPendingDelete(null)
                                            clearDeleteError()
                                          },
                                        },
                                        '⋯',
                                      ),
                                    )
                                  : null,
                              ),
                            ))
                            }),
                            addingHere && insertIndex === subtasks.length
                              ? h(
                                  'div',
                                  { className: 'twp-inline-sub twp-edit-row twp-edit-row-new' },
                                  h(
                                    'div',
                                    { className: 'twp-edit-form' },
                                    h(
                                      'label',
                                      { className: 'twp-edit-field' },
                                      h('span', { className: 'twp-edit-label' }, t('newSubtaskTitle')),
                                      h('input', {
                                        className: 'twp-edit-input',
                                        type: 'text',
                                        value: draft.title,
                                        placeholder: t('newSubtaskTitle'),
                                        disabled: formLocked,
                                        autoFocus: true,
                                        onChange: (event) => editDraft({ title: event.target.value }),
                                      }),
                                    ),
                                    h(
                                      'label',
                                      { className: 'twp-edit-field' },
                                      h('span', { className: 'twp-edit-label' }, t('newSubtaskDoneWhen')),
                                      h('textarea', {
                                        className: 'twp-edit-input twp-edit-textarea',
                                        value: draft.doneWhen,
                                        rows: 2,
                                        placeholder: t('newSubtaskDoneWhen'),
                                        disabled: formLocked,
                                        onChange: (event) => editDraft({ doneWhen: event.target.value }),
                                      }),
                                    ),
                                    editError
                                      ? h('div', { className: 'twp-edit-error' }, editError)
                                      : null,
                                    h(
                                      'div',
                                      { className: 'twp-edit-actions' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-btn twp-dock-btn',
                                          disabled: saving,
                                          onClick: () => void saveAdd(task),
                                        },
                                        saving
                                          ? t('loading')
                                          : recheckRequired
                                            ? t('recheckAction')
                                            : t('addSubtaskSave'),
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'twp-btn twp-dock-btn',
                                          disabled: saving,
                                          onClick: () => closeForm(task.id),
                                        },
                                        t('cancelEdit'),
                                      ),
                                    ),
                                  ),
                                )
                              : null,
                          )
                        : null,
                      taskEditingHere && taskEditing.position !== 'before' ? taskForm : null,
                    )
                  }),
                  sorted.length === 0
                    ? h('div', { className: 'twp-inline-empty' }, t('dockEmpty'))
                    : null,
                  // A task can always be added after the last row, even when the
                  // list is empty: without this the only entries would be row menus.
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'twp-inline-add-tail',
                      disabled: saving,
                      onClick: () => beginTaskInsert(null, 'end'),
                    },
                    '＋ ' + t('addTaskBottom'),
                  ),
                  taskEditing !== null &&
                  taskEditing.taskId === undefined &&
                  taskEditing.anchorId === ''
                    ? renderTaskForm()
                    : null,
                )
              : snapshot.error || (snapshot.loading && sorted.length === 0)
                ? null
                : h('div', { className: 'twp-inline-empty' }, t('dockEmpty')),
            )
            : null,
        ),
      )
    }

    function ConfirmOverlay({ t }) {
      const current = React.useSyncExternalStore(
        confirmBus.subscribe,
        confirmBus.getSnapshot,
        confirmBus.getSnapshot,
      )
      const task = current ? current.task : null
      const store = current ? current.store : null
      const taskId = task ? task.id : null
      const [optionId, setOptionId] = React.useState('complete')
      const [customText, setCustomText] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)

      React.useEffect(() => {
        if (taskId === null || store === null) return
        const live = store.state.tasks.find((item) => item.id === taskId)
        const subtasks = live && Array.isArray(live.subtasks) ? live.subtasks : []
        const allDone =
          subtasks.length === 0 ||
          subtasks.every((sub) => sub.status === 'completed' || sub.done === true)
        // The default must be an option the dialog actually allows: starting on a
        // disabled radio left Submit sending a choice the user could never change,
        // because a radio group has no "unselected" state.
        const blocked = live !== undefined && live !== null && live.reviewRequired === true
        setOptionId(allDone && !blocked ? 'complete' : 'continue')
        setCustomText('')
        setError(null)
        setBusy(false)
      }, [taskId, store])

      if (task === null || store === null) return null

      const liveTask = store.state.tasks.find((item) => item.id === task.id) || task
      const subtasks = Array.isArray(liveTask.subtasks) ? liveTask.subtasks : []
      const total = subtasks.length
      const done = subtasks.filter(
        (sub) => sub.status === 'completed' || sub.done === true,
      ).length
      const allDone = total === 0 || done === total
      const canComplete = allDone && liveTask.reviewRequired !== true
      const options = [
        {
          id: 'complete',
          label: t('optComplete'),
          desc: t('optCompleteDesc'),
          disabled: !canComplete,
        },
        { id: 'continue', label: t('optContinue'), desc: t('optContinueDesc'), disabled: false },
        { id: 'defer', label: t('optDefer'), desc: t('optDeferDesc'), disabled: false },
        { id: 'cancel', label: t('optCancel'), desc: t('optCancelDesc'), disabled: false },
      ]

      const close = () => {
        store.dismissConfirm()
        confirmBus.dismiss(store)
      }

      const submit = async () => {
        if (busy) return
        if (optionId === 'custom' && customText.trim() === '') {
          setError(t('customRequired'))
          return
        }
        // Defence for a stale selection: the task can change under an open dialog
        // (another writer finishes a subtask), which re-disables an option that was
        // valid when it was chosen. Say so instead of submitting a refusal.
        const chosen = options.find((option) => option.id === optionId)
        if (chosen !== undefined && chosen.disabled) {
          setError(t('optionUnavailable'))
          setOptionId('continue')
          return
        }
        setBusy(true)
        setError(null)
        const selected = options.find((option) => option.id === optionId)
        const result = await store.action('confirm', {
          taskId: liveTask.id,
          optionId,
          label: optionId === 'custom' ? t('optCustomShort') : selected ? selected.label : optionId,
          customText: optionId === 'custom' ? customText.trim() : '',
        })
        // This component instance outlives a session switch: it renders null
        // between dialogs, so React keeps its state. A confirm sent from the
        // previous session can therefore resolve after the new session's dialog
        // opened, and its answer must not close that dialog or print its error
        // into it. The bus names the store the visible dialog belongs to.
        const shown = confirmBus.getSnapshot()
        if (shown === null || shown.store !== store || shown.task.id !== liveTask.id) return
        setBusy(false)
        if (result && result.ok === true) {
          store.closeConfirm(liveTask.id)
          confirmBus.dismiss(store)
        } else {
          setError((result && result.message) || t('errorGeneric'))
        }
      }

      return h(
        ModalShell,
        {
          title: t('confirmTitle'),
          subtitle: t('confirmSubtitle'),
          onClose: close,
        },
        h(
          'div',
          { className: 'twp-confirm-task' },
          h('b', null, liveTask.title),
          h(
            'div',
            { className: 'twp-hint' },
            t('subtaskProgress') +
              ' · ' +
              done +
              '/' +
              total +
              ' · ' +
              (allDone ? t('allDone') : t('someLeft')),
          ),
        ),
        options.map((option) =>
          h(
            'label',
            {
              key: option.id,
              className:
                'twp-option' +
                (optionId === option.id ? ' twp-option-active' : '') +
                (option.disabled ? ' twp-option-disabled' : ''),
            },
            h('input', {
              type: 'radio',
              name: 'twp-confirm-option',
              checked: optionId === option.id,
              disabled: busy || option.disabled,
              onChange: () => {
                setOptionId(option.id)
                setError(null)
              },
            }),
            h('span', null, h('b', null, option.label), h('span', null, option.desc)),
          ),
        ),
        h(
          'label',
          { className: 'twp-option' + (optionId === 'custom' ? ' twp-option-active' : '') },
          h('input', {
            type: 'radio',
            name: 'twp-confirm-option',
            checked: optionId === 'custom',
            disabled: busy,
            onChange: () => {
              setOptionId('custom')
              setError(null)
            },
          }),
          h(
            'span',
            null,
            h('b', null, t('optCustom')),
            h('span', null, t('optCustomDesc')),
          ),
        ),
        optionId === 'custom'
          ? h('textarea', {
              className: 'twp-textarea',
              rows: 3,
              value: customText,
              placeholder: t('customPlaceholder'),
              disabled: busy,
              onChange: (event) => setCustomText(event.target.value),
            })
          : null,
        error ? h('div', { className: 'twp-error' }, error) : null,
        h(
          'div',
          { className: 'twp-modal-actions' },
          h(
            'button',
            { type: 'button', className: 'twp-btn', onClick: close, disabled: busy },
            t('later'),
          ),
          h(
            'button',
            { type: 'button', className: 'twp-btn twp-btn-primary', onClick: submit, disabled: busy },
            busy ? t('submitting') : t('submitConfirm'),
          ),
        ),
      )
    }

    function apply(ctx) {
      ctx.effect(
        () => {
          const style = document.createElement('style')
          style.setAttribute('data-dsh-task-window-popup', '')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        },
        'task-window-popup: styles',
      )

      ctx.effect(
        () => ctx.locale.register(NS, { zh, en }),
        'task-window-popup: dictionaries',
      )

      const t = ctx.locale.bind(NS)

      ctx.slots.inject('conversation.input.dock', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.dock',
            id: 'task-window-popup-inline',
            order: 5,
            locale: NS,
          },
          (owner = {}) =>
            h(TaskDock, {
              t,
              sessionId:
                owner.sessionId ||
                (owner.session && (owner.session.sessionId || owner.session.id)),
              running:
                owner.session && typeof owner.session.running === 'boolean'
                  ? owner.session.running
                  : undefined,
            }),
        ),
      )

      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: 'task-window-popup-confirm',
            locale: NS,
          },
          () => h(ConfirmOverlay, { t }),
        ),
      )
    }

    return {
      name: 'dsh-task-window-popup',
      inject: ['slots', 'locale'],
      apply,
    }
  },
})

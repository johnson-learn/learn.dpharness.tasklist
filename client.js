window.__ModuleLoader__.load({
  id: 'dsh-task-window-popup',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    const NS = 'task-window-popup'
    const API = '/task-window-popup/api'
    const POLL_MS = 1000

    const zh = {
      dockCount: '任务列表（共 {count} 个任务）',
      dockEmpty: '暂无任务',
      toggleSubtasks: '展开/收起子任务',
      loading: '加载中…',
      loadError: '读取任务失败',
      retry: '重试',
      statusPending: '待开始',
      statusInProgress: '进行中',
      statusCompleted: '已完成',
      statusCancelled: '已取消',
      statusAwaiting: '待确认',
      statusNeedsReview: '待复核',
      reviewRequired: '未自检',
      scheduledTask: '自动',
      runCount: '第 {count} 次',
      userConfirmed: '用户确认',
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
      retrySafe: '可以重试。',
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
      statusCompleted: 'Completed',
      statusCancelled: 'Cancelled',
      statusAwaiting: 'Awaiting',
      statusNeedsReview: 'Needs review',
      reviewRequired: 'Not self-checked',
      scheduledTask: 'Auto',
      runCount: 'Run {count}',
      userConfirmed: 'User confirmed',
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
      retrySafe: 'It is safe to retry.',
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
.twp-inline-body { display: flex; flex-direction: column; gap: 8px; padding: 6px 12px; }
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
  list-style: none; max-height: 180px; overflow-y: auto;
}
.twp-inline-row {
  display: flex; align-items: center; gap: 10px; min-width: 0;
  font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary);
}
.twp-inline-row-awaiting { background: transparent; }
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
  display: flex; align-items: flex-start; gap: 6px; min-width: 0;
  font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary);
}
.twp-inline-sub-body {
  display: flex; flex: 1 1 auto; flex-direction: column; gap: 1px;
  min-width: 0;
}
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
/* The open state adds icon buttons inline, so the row text keeps the remaining
   width and shrinks by itself; nothing is pushed onto a second line. */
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
.twp-inline-sub-del:hover,
.twp-inline-sub-del:focus-visible,
.twp-inline-sub-del-armed {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}
.twp-edit-row { align-items: stretch; }
.twp-edit-form { display: flex; flex: 1 1 auto; flex-direction: column; gap: 4px; min-width: 0; }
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

        async refresh() {
          if (store.fetching) return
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
            if (generation !== store.generation) void store.refresh()
          }
        },

        apply(body) {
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
              if (generation === store.generation) store.apply(body)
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
        case 'completed':
          return t('statusCompleted')
        case 'cancelled':
          return t('statusCancelled')
        default:
          return t('statusPending')
      }
    }

    function sortTasks(tasks, awaiting) {
      const rank = (task) => {
        const status = taskDisplayStatus(task, awaiting.has(task.id))
        if (status === 'needs_review') return 0
        if (status === 'awaiting') return 1
        if (status === 'in_progress') return 2
        if (status === 'pending') return 3
        if (status === 'completed') return 4
        return 5
      }
      return tasks.slice().sort((a, b) => {
        const byRank = rank(a) - rank(b)
        if (byRank !== 0) return byRank
        return (a.createdAt || 0) - (b.createdAt || 0)
      })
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
        const onKeyDown = (event) => {
          if (event.key === 'Escape') closeRef.current()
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

    function TaskDock({ t, sessionId, running }) {
      const store = storeFor(sessionId)
      const snapshot = useStore(store)
      const [collapsed, setCollapsed] = React.useState(false)
      const [expandedTasks, setExpandedTasks] = React.useState(() => new Set())
      const tasks = (snapshot.tasks || []).filter((task) => task.sessionId === sessionId)
      const awaitingIds = new Set(snapshot.awaiting || [])
      const awaiting = new Set(
        tasks.filter((task) => awaitingIds.has(task.id)).map((task) => task.id),
      )
      const sorted = sortTasks(tasks, awaiting)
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
      React.useEffect(() => {
        setEveryDraft(String(normalEvery))
        setEveryError('')
      }, [normalEvery])
      const cyclePreset = async () => {
        const order = ['low', 'medium', 'normal', 'high', 'off', 'always']
        const next = order[(order.indexOf(currentPreset) + 1) % order.length]
        setEveryError('')
        const body = await store.setNoticeFrequency(next)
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
        setEveryError('')
        const body = await store.setNoticeFrequency('normal', { normalEvery: value })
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
      const [saving, setSaving] = React.useState(false)
      // A ref lock, not the `saving` state: React state commits asynchronously, so two
      // clicks in the same tick would both pass a state-only guard and send two writes.
      const savingRef = React.useRef(false)
      const addRequestId = React.useRef('')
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
      // Deleting a subtask is destructive, so it takes a second click on the same
      // row. The value is the subtask id awaiting confirmation, or null.
      const [pendingDelete, setPendingDelete] = React.useState(null)
      const [deleteError, setDeleteError] = React.useState('')
      // One row-level action menu at a time; replaces the four inline buttons so the
      // subtask title keeps the horizontal space.
      const [menuFor, setMenuFor] = React.useState(null)
      const beginEdit = (task, sub) => {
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
        resetAddRequest()
        addRequestId.current = newAddRequestId()
        setEditing({
          taskId: task.id,
          subtaskId: 'new',
          attempt: (editing && editing.attempt ? editing.attempt : 0) + 1,
        })
        setDraft({ title: '', doneWhen: '', evidence: '' })
        setEditError('')
      }
      // 'end' appends, 'start' goes first, or anchor relative to a subtask.
      const beginInsert = (task, position, anchorId) => {
        // A new form means a new request: without this the key left over from a
        // FAILED add would be reused, and the host would dedupe a different subtask
        // against the earlier attempt while reporting success.
        resetAddRequest()
        addRequestId.current = newAddRequestId()
        setEditing({
          taskId: task.id,
          subtaskId: 'new',
          position,
          anchorId: anchorId || '',
          attempt: (editing && editing.attempt ? editing.attempt : 0) + 1,
        })
        setDraft({ title: '', doneWhen: '', evidence: '' })
        setEditError('')
      }
      const cancelEdit = () => {
        setEditing(null)
        setEditError('')
        resetAddRequest()
      }
      // A second click on the armed button removes the subtask. The host keeps the
      // plan consistent: removing the running item starts the next one.
      const removeSubtask = async (task, sub) => {
        if (savingRef.current) return
        savingRef.current = true
        setSaving(true)
        setDeleteError('')
        let body = null
        try {
          body = await store.action('remove_subtask', { taskId: task.id, subtaskId: sub.id })
        } finally {
          savingRef.current = false
          setSaving(false)
        }
        if (body === null || body.ok !== true) {
          // A timeout can still have removed the row. Re-read before reporting a
          // failure, so the user is not told to retry a delete that already ran.
          if (body !== null && body.ambiguous === true) {
            setDeleteError(t('deleteMaybeApplied'))
            await store.refresh()
            const stillThere = store.state.tasks
              .find((item) => item.id === task.id)?.subtasks
              ?.some((item) => item.id === sub.id)
            setPendingDelete(null)
            if (stillThere !== true) {
              setDeleteError('')
              setEditing((current) =>
                current !== null && current.taskId === task.id && current.subtaskId === sub.id
                  ? null
                  : current,
              )
              return
            }
            setDeleteError(
              ((body && body.message) || t('deleteFailed')) + ' ' + t('retrySafe'),
            )
            return
          }
          setDeleteError(((body && body.message) || t('deleteFailed')) + ' ' + t('checkBeforeRetry'))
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
        if (savingRef.current) return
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
        savingRef.current = true
        setSaving(true)
        let body = null
        try {
          body = await store.action('edit_subtask', {
            taskId: task.id,
            subtaskId: sub.id,
            ...patch,
          })
        } finally {
          savingRef.current = false
          setSaving(false)
        }
        if (body === null || body.ok !== true) {
          setEditError((body && body.message) || t('saveFailed'))
          return
        }
        cancelEdit()
      }
      const saveAdd = async (task) => {
        if (savingRef.current) return
        const title = draft.title.trim()
        if (title === '') {
          setEditError(t('titleRequired'))
          return
        }
        savingRef.current = true
        setSaving(true)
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
        try {
          body = await store.action('add_subtask', {
            taskId: task.id,
            title,
            doneWhen,
            requestId,
            ...placement,
          })
        } finally {
          savingRef.current = false
          setSaving(false)
        }
        if (body === null || body.ok !== true) {
          // An ambiguous failure (timeout, reset, unreadable body) may still have
          // committed. Re-read the plan and report what actually happened instead
          // of inviting a blind retry that would look like a second add.
          const ambiguous = body !== null && body.ambiguous === true
          if (ambiguous) {
            setEditError(t('addMaybeSaved'))
            await store.refresh()
            const landed = store.state.tasks
              .find((item) => item.id === task.id)?.subtasks
              ?.find((item) => item.requestId === requestId)
            if (landed !== undefined) {
              // The write never needs repeating: retire the key and close the form.
              setEditError('')
              resetAddRequest()
              cancelEdit()
              return
            }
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
        resetAddRequest()
        cancelEdit()
      }

      const toggleTask = (taskId) => {
        setExpandedTasks((current) => {
          const next = new Set(current)
          if (next.has(taskId)) next.delete(taskId)
          else next.add(taskId)
          return next
        })
      }

      React.useEffect(() => {
        store.setSession(sessionId)
        return store.start()
      }, [store, sessionId])

      const autoExpandedTasks = React.useRef(new Set())
      React.useEffect(() => {
        const toExpand = []
        for (const task of tasks) {
          const subtasks = Array.isArray(task.subtasks) ? task.subtasks : []
          if (
            !autoExpandedTasks.current.has(task.id) &&
            subtasks.some((sub) => sub.status === 'in_progress')
          ) {
            autoExpandedTasks.current.add(task.id)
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

      return h(
        'section',
        { className: 'twp-inline', 'aria-label': countText },
        h(
          'div',
          { className: 'twp-inline-body' },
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
          h(
            'div',
            { className: 'twp-inline-freqbar' },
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
                sorted.length > 0
                  ? h(
                  'div',
                  { className: 'twp-inline-list' },
                  sorted.map((task) => {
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
                                disabled: saving,
                                autoFocus: true,
                                onChange: (event) =>
                                  setDraft((current) => ({ ...current, title: event.target.value })),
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
                                disabled: saving,
                                onChange: (event) =>
                                  setDraft((current) => ({ ...current, doneWhen: event.target.value })),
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
                                saving ? t('loading') : t('addSubtaskSave'),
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
                      h(
                        'div',
                        {
                          className: 'twp-inline-row' + (isAwaiting ? ' twp-inline-row-awaiting' : ''),
                        },
                        h('span', { className: 'twp-inline-dot' + dotClass }),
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
                      ),
                      expanded
                        ? h(
                            'div',
                            { className: 'twp-inline-subs' },
                            deleteError !== ''
                              ? h('div', { className: 'twp-edit-error' }, deleteError)
                              : null,
                            !addingHere && subtasks.length > 0
                              ? h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'twp-inline-add twp-inline-add-top',
                                    onClick: () => beginInsert(task, 'start', ''),
                                  },
                                  '＋ ' + t('insertAtTop'),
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
                                  armedHere ? t('confirmDelete') : statusLabel(t, subStatus),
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
                                        'aria-haspopup': 'menu',
                                        disabled: saving,
                                        onClick: (event) => {
                                          if (event && typeof event.stopPropagation === 'function') {
                                            event.stopPropagation()
                                          }
                                          setMenuFor(sub.id)
                                          setPendingDelete(null)
                                          setDeleteError('')
                                        },
                                      },
                                      '⋯',
                                    ),
                              ),
                                // Icon actions, shown inline only while this row is open.
                                menuOpen
                                  ? h(
                                      'span',
                                      { className: 'twp-inline-sub-actions' },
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
                                            setDeleteError('')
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
                                            setDeleteError('')
                                          },
                                        },
                                        '⋯',
                                      ),
                                    )
                                  : null,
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
                                        disabled: saving,
                                        autoFocus: true,
                                        onChange: (event) =>
                                          setDraft((current) => ({
                                            ...current,
                                            title: event.target.value,
                                          })),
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
                                        disabled: saving,
                                        onChange: (event) =>
                                          setDraft((current) => ({
                                            ...current,
                                            doneWhen: event.target.value,
                                          })),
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
                                        saving ? t('loading') : t('addSubtaskSave'),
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
                              : h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'twp-inline-add',
                                    onClick: () => beginAdd(task),
                                  },
                                  '+ ' + t('addSubtask'),
                                ),
                          )
                        : null,
                    )
                  }),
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
        setOptionId(allDone ? 'complete' : 'continue')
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
        setBusy(true)
        setError(null)
        const selected = options.find((option) => option.id === optionId)
        const result = await store.action('confirm', {
          taskId: liveTask.id,
          optionId,
          label: optionId === 'custom' ? t('optCustomShort') : selected ? selected.label : optionId,
          customText: optionId === 'custom' ? customText.trim() : '',
        })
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
      name: NS,
      inject: ['slots', 'locale'],
      apply,
    }
  },
})

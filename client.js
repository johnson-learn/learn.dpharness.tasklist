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
      loadError: '读取任务失败：',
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
      loadError: 'Could not load tasks: ',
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
  display: flex; align-items: center; gap: 10px; width: 100%; padding: 0;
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
.twp-inline-expand-spacer { width: 16px; height: 16px; flex: none; }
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
          updatedAt: 0,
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
          return store.sessionId
            ? `${API}/state?sessionId=${encodeURIComponent(store.sessionId)}`
            : `${API}/state`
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
            updatedAt: Number(body.updatedAt) || Date.now(),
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
            if (body !== null && body.ok === true) {
              if (generation === store.generation) store.apply(body)
              return body
            }
            return {
              ok: false,
              message: (body && body.message) || `HTTP ${response.status}`,
            }
          } catch (error) {
            return {
              ok: false,
              message: error instanceof Error ? error.message : String(error),
            }
          }
        },

        openConfirm(taskId) {
          if (typeof taskId !== 'string' || taskId === '') return
          store.dismissed.delete(taskId)
          store.emit({ activeConfirmId: taskId })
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
                    return h(
                      React.Fragment,
                      { key: task.id },
                      h(
                        'div',
                        {
                          className: 'twp-inline-row' + (isAwaiting ? ' twp-inline-row-awaiting' : ''),
                        },
                        h('span', { className: 'twp-inline-dot' + dotClass }),
                        total > 0
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'twp-inline-expand',
                                'aria-expanded': expanded,
                                'aria-label': t('toggleSubtasks'),
                                onClick: () => toggleTask(task.id),
                              },
                              h(Chevron, { collapsed: !expanded }),
                            )
                          : h('span', { className: 'twp-inline-expand-spacer', 'aria-hidden': 'true' }),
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
                      total > 0 && expanded
                        ? h(
                            'div',
                            { className: 'twp-inline-subs' },
                            subtasks.map((sub) => {
                              const subStatus = sub.status || (sub.done ? 'completed' : 'pending')
                              return h(
                                'div',
                                {
                                  key: sub.id,
                                  className: 'twp-inline-sub twp-inline-sub-' + subStatus,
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
                                  statusLabel(t, subStatus),
                                ),
                              )
                            }),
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

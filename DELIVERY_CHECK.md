# 任务弹窗插件交付验收报告

- 插件：`dsh-task-window-popup`
- 版本：`0.2.3`
- 目标环境：DSH `0.2.2-rc.5` / Desktop profile
- 验收日期：2026-12-24
- 交付包：`task-window-popup.zip`
- 外部校验和：`task-window-popup.zip.sha256`
- 结论：**PASS（Host / 状态 / 自检 / 可移植性）**；任务条视觉刷新待确认，不阻塞功能交付。

## 1. 本次变更

- 子任务新增 `doneWhen`（完成标准）、`evidence`（证据）、`autoFinalized`（轮末自动完成标记）、`updatedAt`。
- 任务新增 `planRevision`（计划版本）、`lastSelfCheckAt`（上次自检）、`nextAction`（下一步）、`planChange`（计划变更）、`callsSinceCheck`（自检后工具调用数）。
- 新增 `task_window` 动作 `check`：
  - `status: "completed"` 必须带 `evidence`，完成后自动接续下一个 pending 子任务；
  - `status: "in_progress"` 记录 `evidence` / `nextAction` / `planChange`，重置自检计数；
  - `planChange` 非空时递增 `planRevision`。
- 完成子任务统一要求证据：`check`、`set_subtask_status`、`toggle_subtask` 的完成路径都会拒绝空证据。
- `create` 在有子任务时默认 `in_progress` 并自动开始第一个；对象子任务支持 `{ title, doneWhen }`，字符串子任务仍兼容。
- `update_task` 配合 `subtaskId` / `doneWhen` 可给已有子任务补完成标准。
- 每次非 `task_window` 工具结果后，Host 通过 `tools/post-execute` 的 `additionalContexts` 注入 `form: "notice"` 的自状态提示：当前子任务、doneWhen、evidence、上次自检、自检后工具调用数、逾期标记、下一步。该提示不会作为用户输入进入输入队列。
- 任务条新增“当前子任务”行；展开子任务显示完成标准、证据、轮末自动完成标记；中英文文案已补齐。
- 正常轮末收尾当前子任务时设置 `autoFinalized=true` 与说明性 evidence，避免静默标记。

## 2. 实测结果

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| `node --check index.js` / `client.js` | PASS | 无语法错误 |
| Host 热重载 | PASS | `plugin_manager set_plugin` 返回 applied，新的系统提示与工具定义生效 |
| 每次工具结果后的自状态注入 | PASS | 多次在非 `task_window` 工具结果后收到 `<system-reminder>`；包含 current/doneWhen/evidence/last check |
| 多任务选择 | PASS | 临时任务与实现任务同时 in_progress 时，提示指向最近操作的临时任务；删除临时任务后回退到实现任务 |
| `create` 默认启动 | PASS | 带 2 个对象子任务创建后，第一个自动 in_progress |
| 对象 `doneWhen` | PASS | 临时任务显示“完成标准：临时步骤完成” |
| `update_task` 补 doneWhen | PASS | 给已有子任务补标准成功 |
| `check(completed)` + evidence | PASS | 完成并自动接续下一子任务，结果含 SELF-STATE |
| `check(completed)` 无 evidence | PASS（拒绝） | 返回“A completed self-check requires evidence…” |
| `check` 目标非活跃子任务 | PASS（拒绝） | 返回必须针对当前活跃子任务 |
| `check(in_progress)` + planChange | PASS | 记录 evidence/nextAction，planRevision 从 1 变 2 |
| 删除临时任务 | PASS | 任务列表清理，lastTouched 回退 |
| 旧数据兼容 | PASS | 旧任务加载时补默认字段；`lastSelfCheckAt: 0` 归一为 null |
| 轮末 `autoFinalized` | 代码核对 | 正常 turn/end 路径会设置标记；未通过结束当前会话来实测 |
| Client UI / 双语文案 | 代码与语法 PASS；视觉待确认 | 页面需刷新一次；本次 CUA 窗口选择被取消，未做视觉截图 |
| 可移植性 | PASS | 无 npm 依赖、无构建、无硬编码盘符；仅 Node 内置模块与 React 基线 |

## 3. 可移植性

- Host 仅导入 `node:crypto`、`node:fs`、`node:os`、`node:path`。
- Client 仅使用 DSH 提供的 `react` / `react-dom`；无新增第三方依赖。
- 代码中没有 `C:\` / `E:\` 等硬编码盘符。
- 数据路径按 profile 解析：`DSH_PROFILE_DIR/plugin-data/task-window-popup/` → `DSH_HOME/plugin-data/task-window-popup/` → `~/.dsh/task-window-popup/`；旧路径可读，首次保存迁移。
- 安装到其他电脑：
  1. 解压 zip 到稳定目录；
  2. DSH → 插件 → 添加插件 → 选择目录；
  3. 或 `plugin_manager install_bundle`，target 填绝对路径；
  4. 不需要 `pnpm install` / `node_modules` / 构建；
  5. 刷新一次 Web 页面。
- 本地安装是链接到目录；安装后不要移动或删除该目录。

## 4. 已知限制

1. **不能保证“自我意识”或真实完成**：自状态提示是外部镜像，证据由模型提供；模型仍可忽略或给出弱证据。需要外部保证时，关键任务应加用户/独立验证器确认。
2. **自状态提示有 token 成本**：每个非任务工具结果一条 notice；长任务累计明显。当前未提供按调用次数降频的 Config。
3. **确认结果仍不能跨轮保留**：`turn/start` 清空任务，`confirm` 只写任务字段；关键决策建议 `ask_user_question`，或单独修确认 handoff。
4. **`autoFinalized` 仍可能让最终状态看起来完成**：现在有标记和说明性 evidence，但不会阻止模型在轮末漏更新。
5. **UI 视觉待确认**：代码与双语文案已更新，页面刷新后应显示当前子任务、完成标准、证据、自动完成标记；本次未做截图验收。
6. **数据路径**：当前 Desktop Host 未向插件暴露 profile 环境变量时仍回退 legacy 路径；多 profile 隔离依赖 Host 提供变量。

## 5. 交付清单

- `task-window-popup/`：可安装源目录
- `task-window-popup.zip`：移植包
- `task-window-popup.zip.sha256`：外部校验和
- `README.md`：使用、安装、数据路径、兼容性
- `DELIVERY_CHECK.md`：本报告

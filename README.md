# 任务弹窗 / Task popup

输入框上方常驻的任务列表：普通请求按轮次显示，定时任务则**跨轮保留**，直到下一次触发才重置。每个子任务带完成标准（doneWhen）和证据（evidence）；未自检的轮末收尾会进入 **待复核（needs_review）**，不会伪装成“已完成”。

任务不是最终报告，而是**智能体的外部自我状态**：每次工具结果后会注入一条自状态提示（当前子任务、完成标准、已有证据、上次自检、是否逾期）。完成子任务必须调用 `check` 并给出证据，不能只翻状态。

需要用户确认时，才弹出确认框，给出若干建议选项，并支持用户自行填写处理意见。

## 使用

1. 打开一个会话并发送请求，输入框上方会显示任务列表：
   - 标题：`任务列表（共 N 个任务）`，右侧显示各状态数量
   - 每个任务一行：任务名 + 子任务进度 + 状态（待开始 / 进行中 / 待复核 / 待确认 / 已完成 / 已取消）
   - 点击标题栏可折叠/展开；面板宽度与输入卡片对齐
   - 任务行左侧的展开按钮可查看子任务步骤；建议 3–7 个，既体现工作思路，也是可执行步骤
   - 已完成任务若含未自检子任务，折叠状态下也会显示橙色“待复核 / 未自检”，不会只显示绿色“已完成”
   - 完成一个子任务时，下一个待开始子任务自动变为进行中
   - 任务条会显示“当前子任务：标题 · 完成标准：…”；展开子任务可看到完成标准、证据、以及“轮末自动完成”标记
   - 智能体每完成一步应调用 `check`，带 `status: "completed"` 和 `evidence`；没有证据的完成会被拒绝
   - 新增/删除子任务或勾选完成，会在约 1 秒内同步到任务列表；接口失败时显示错误和重试
2. 普通任务在正常轮末收尾当前子任务时，若未自检则任务变为“待复核”；报错/中断时标为已取消。普通任务列表在下一次请求开始时替换。
3. 任务由智能体通过 `task_window` 工具维护；你可以在对话中直接让智能体创建、更新或完成任务。
4. 当任务处于“待确认”时，任务行右侧会出现“确认”按钮；点击后弹出确认框，可选择：确认完成 / 继续处理 / 暂缓处理 / 取消任务 / 自行填写。待复核任务不能直接“确认完成”。

## 所有会话的常驻行为

- **系统提示注入**：Host 半注册 `systemPrompt.section`，所有 Agent 会话都会收到「任务弹窗协议」：每个新要求先 `task_window list`，创建 3–7 个带 `doneWhen` 的子任务；每次工具结果后读取注入的自状态提示；完成子任务必须用 `check` 带 `evidence`，不最后批量补；计划变更立即增删子任务。普通任务按轮次替换；定时任务跨轮保留到下一次 occurrence。
- **输入框上方任务列表**：`conversation.input.dock` 中显示完整任务列表、任务总数和每个任务的状态；当前子任务、完成标准、证据、轮末自动完成标记会显示在任务条/子任务行；待确认任务带“确认”按钮；每个 composer 使用独立 store，不会被其他会话覆盖。
- **自我状态注入**：每次非 `task_window` 工具结果后，Host 通过 `tools/post-execute` 的 `additionalContexts` 注入一条 `form: "notice"` 的自状态提示；它不会作为用户输入进入输入队列。`task_window` 操作会重置“自检后工具调用次数”。定时任务在子任务不足 3 个时会显示 `PLAN INCOMPLETE`；逾期 8 次显示 `SELF-CHECK OVERDUE`。这不是硬门禁，仍由模型决定是否更新；但最终状态会如实标为“待复核”。
- **交互弹窗**：需要用户决策时，智能体调用 `request_confirmation`；确认弹窗给出建议选项 + 自填；用户确认后智能体用 `list` 读取 `task.confirmation`。
- **任务数据**：普通任务本轮结束后保留供查看，下一次新请求开始时清理；定时任务保留到下一次 occurrence，并保留最近 10 轮归档；不同会话窗口彼此独立；删除会话时清理对应任务。

## 智能体工具

Host 半注册了 `task_window` 工具，智能体可以：

- `list`：读取当前任务列表
- `create`：创建普通任务（可带子任务；对象子任务支持 `title`/`doneWhen`；有子任务时默认 `in_progress` 并自动开始第一个）
- `update_task`：修改标题、备注、优先级、是否需要确认；配合 `subtaskId` / `doneWhen` 给已有子任务补完成标准
- `add_subtask` / `remove_subtask` / `toggle_subtask` / `set_subtask_status`：维护子任务并自动推进状态；完成必须带 `evidence`
- `check`：结构化自检。`status: "completed"` 必须带 `evidence`，完成后自动接续下一个子任务；`status: "in_progress"` 记录 `evidence`、`nextAction` 和 `planChange`，并重置自检计数
- `request_confirmation`：把任务标记为需要用户确认（全部子任务完成后会弹出确认框）
- 用户在弹窗中完成确认；智能体用 `list` 读取 `task.confirmation`，不要自行调用确认
- `set_status`：手动设置状态；存在未自检子任务时拒绝直接完成
- `delete`：删除任务
- `seed_demo`：在当前任务列表为空时加载示例任务

省略 `taskId` 时，任务级操作会回退到当前会话最近触碰的活跃任务；仍建议显式传 `taskId` / `subtaskId`。

确认操作本身面向用户：确认弹窗由插件提供，智能体应使用 `request_confirmation` 发起请求，再通过 `list` 读取用户的确认结果。普通任务的确认结果仍不能跨轮保留（`turn/start` 会清理普通任务）；关键决策建议使用 `ask_user_question`。定时任务因为跨轮保留，确认结果可在下一次 occurrence 前读取。

## 数据与限制

- 状态文件版本为 3；旧版任务加载时自动补 `kind` / `reviewRequired` / `history` 等字段。旧任务中已存在 `autoFinalized` 的子任务会触发“待复核”，不会被当成已验证完成。
- 定时任务按 `scheduleId + occurrenceAt` 复用：同一 occurrence 重复投递不会重置；新 occurrence 会把上一轮子任务归档到 `history`（最多 10 轮），清空子任务并开始新一轮。
- 数据目录按 profile 隔离：优先 `DSH_PROFILE_DIR/plugin-data/task-window-popup/`，其次 `DSH_HOME/plugin-data/task-window-popup/`，最后回退 `~/.dsh/task-window-popup/`；旧路径的数据会自动读取并在首次保存时迁移。数据不发送到任何远端。
- 确认弹窗使用 DSH 的 `shell.overlay` 全局悬浮层；即使用户不在输入框附近，新的待确认任务也会弹出。
- 状态/操作接口拒绝跨站请求（`Sec-Fetch-Site: cross-site` 或 Origin 与 Host 不一致）；DSH WebView 不发送 Sec-Fetch 头时仍允许正常同源读取；确认仍由用户操作。
- 本插件借鉴了 `task_tracking_skill` 的“完成一项、更新一项”的任务跟踪纪律，但**没有修改**该 skill 或任何现有 skill。
- 插件不能保证模型“有自我意识”或如实完成；它保证状态可见、完成必须有证据、遗漏会进入待复核且可审计。关键任务仍建议用户或独立验证器确认。
- 关闭插件后，任务数据仍保留在本机；重新启用即可继续使用。

## 显示方式

- 插件名：**任务弹窗**
- 任务列表：**每个会话输入框上方**，显示任务、总数和每个任务状态；普通任务按轮次替换，定时任务跨轮保留；可折叠，宽度与输入卡片对齐
- 确认交互：任务行的“确认”按钮 / 全局确认弹窗
- 没有左侧栏入口，也没有全局主面板页面

## 移植到其他电脑

1. 将整个 `task-window-popup` 目录复制/解压到目标电脑的**稳定路径**（例如 `D:\dsh-plugins\task-window-popup`），不要放在临时目录。
2. 在目标 DSH 打开 **插件（Plugins）→ 添加插件（Add plugin）**，选择该目录；或者在目标会话中让智能体使用 `plugin_manager` 的 `install_bundle`，`target` 填该目录的绝对路径。
3. 安装后在插件列表确认「任务弹窗」已启用；刷新一次 Web 界面，会话输入框上方应出现任务列表。
4. 不需要运行 `pnpm install`、不需要 `node_modules`、不需要构建；但本地安装是**链接到该目录**，安装后不要移动或删除这个目录。
5. 任务数据保存在目标机器的 DSH profile 数据目录（优先 `DSH_PROFILE_DIR/plugin-data/task-window-popup/`，回退 `~/.dsh/task-window-popup/`），不会跨机同步。
6. 本插件在 DSH 0.2.2-rc.5 的桌面 profile 验证；`package.json` 声明 `dshCompatibility: 0.2.2-rc.5` 和 Node `>=20`。目标机器需要支持 `systemPrompt`、`webServer`、`tools`、`tools/post-execute`、`session/event`、`session/disposed` 以及 `conversation.input.dock` 插槽。`schedule` 服务是可选增强：没有它时标题回退为从 prompt 推导的“更新 <文件名>”。
7. 这是独立 bundle，不需要复制 `task_tracking_skill`，也没有修改该 skill。

## 交付验收

- 版本：v0.2.4
- 详细验收结果、PASS/FAIL 与残余风险见 [DELIVERY_CHECK.md](./DELIVERY_CHECK.md)
- 交付包：`task-window-popup.zip`；外部校验和：`task-window-popup.zip.sha256`

## 自动化/定时任务

- 定时任务批次以 `[SCHEDULE REMINDER BATCH]` 用户消息到达时，Host 自动创建或复用「定时任务：…」顶层任务。
- 标题优先通过可选的 Host `schedule` 服务按 `schedule_id` 读取；服务不可用时从 prompt 推导，例如“更新 3GPP_6G_资料位置与时间表”。
- 智能体应 `list` 后立即补 3–7 个带 `doneWhen` 的子任务；不足 3 个会收到 `PLAN INCOMPLETE` 提示，轮末进入待复核。
- 轮末未自检的活跃子任务会标记 `autoFinalized`，任务进入 **待复核**，不会显示为绿色“已完成”；下一次 occurrence 重置并归档上一轮。
- 同一 occurrence 重复投递不会重复建任务；新 occurrence 会 `runCount + 1`，并把上一轮子任务写入 `history`（最多 10 轮）。

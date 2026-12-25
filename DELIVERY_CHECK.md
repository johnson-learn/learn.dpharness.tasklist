# 任务弹窗插件交付验收报告

- 插件：`dsh-task-window-popup`
- 版本：`0.2.4`
- 目标环境：DSH `0.2.2-rc.5` / Desktop profile
- 验收日期：2026-12-24
- 交付包：`task-window-popup.zip`
- 外部校验和：`task-window-popup.zip.sha256`
- 结论：**PASS（Host / 调度任务持久化 / 待复核门禁 / 可移植性）**；任务条视觉刷新仍建议人工确认。

## 1. 本次变更（相对 0.2.3）

针对“每日更新3GPP 6G资料位置与时间表文档”2026-12-24 05:30 运行暴露的问题：

1. **调度任务不再每轮被清空**：`turn/start` 只清理普通任务，保留 `kind: "scheduled"` 的定时任务；下一次 occurrence 才重置。
2. **调度任务复用与归档**：按 `scheduleId + occurrenceAt` 识别；同一 occurrence 重投不重复建任务；新 occurrence 把上一轮子任务写入 `history`（最多 10 轮），`runCount + 1`，再开始新一轮。
3. **调度标题**：优先通过可选 `schedule` 服务 `view(id)` 读取真实标题；不可用时从 prompt 推导为“更新 <文件名>”，不再把整段 prompt 当标题。
4. **未自检不再伪装完成**：轮末收尾未检查的活跃子任务时标记 `autoFinalized`，并令任务进入 `needs_review`；`reviewRequired` 门禁拒绝 `set_status completed` 与“确认完成”。UI 折叠状态也显示橙色“待复核 / 未自检”。
5. **计划不足提示**：定时任务不足 3 个子任务时，自状态提示和工具结果出现 `PLAN INCOMPLETE`；轮末仍不足则进入待复核。
6. **taskId 回退**：省略 `taskId` 时，任务级动作回退到当前会话最近触碰的活跃任务，修复 0.2.3 中“Unknown task id: ”连续失败。
7. **数据模型升级到版本 3**：新增 `kind`、`scheduleId`、`occurrenceAt`、`runCount`、`history`、`reviewRequired`；旧任务自动补默认值。已有 `autoFinalized` 子任务的旧任务会显示待复核。
8. **提示词/工具说明更新**：明确“普通任务按轮替换、定时任务跨轮保留”“未自检任务不得完成”。

## 2. 实测结果

### 2.1 离线/集成模拟

脚本：`E:\deepseek_harness\temp\twp-investigate\test-scheduled.mjs`（直接加载真实 `index.js`，mock `ctx` 与 `schedule.view`）。12 项全部通过：

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 调度任务创建与真实标题 | PASS | 标题为“定时任务：每日更新3GPP 6G资料位置与时间表文档”，`kind=scheduled`、`runCount=1`、0 子任务 |
| 无 taskId `add_subtask` | PASS | 成功落到活跃调度任务 |
| 3 子任务计划 | PASS | 3 个子任务，第一个自动 in_progress |
| 无 taskId `check(completed)` | PASS | 带证据完成并自动接续下一子任务 |
| 轮末未自检 | PASS | 活跃子任务 `autoFinalized=true`，任务 `needs_review`、`reviewRequired=true` |
| `turn/start` 保留调度任务 | PASS | 新轮 `list` 仍有该任务，状态待复核 |
| 未自检拒绝完成 | PASS | `set_status completed` 返回失败；全自动完成场景返回“Auto-finalized subtasks need a self-check with evidence…” |
| 下一 occurrence 重置 | PASS | `runCount=2`、子任务清零、`history` 1 条且含上一轮 3 个子任务 |
| 同 occurrence 重投 | PASS | 不重复重置，`runCount`/`history` 不变 |
| 0 子任务轮末 | PASS | 任务 `needs_review`，`nextAction` 提示补 3–7 个子任务 |
| PLAN INCOMPLETE 自状态 | PASS | 0 子任务时注入的 notice 含 “PLAN INCOMPLETE” 与 “no subtask planned” |
| 05:30 场景重放 | PASS | 使用真实调度 id 与完整 prompt，只建 1 个子任务后轮末：任务标题为真实调度标题，状态 `needs_review`、`reviewRequired=true`、子任务 `autoFinalized=true` |

### 2.2 静态检查

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| `node --check index.js` | PASS | 无语法错误 |
| `node --check client.js` | PASS | 无语法错误 |
| package.json / locale JSON | PASS（本次未改 locale JSON） | 版本 0.2.4 可解析 |
| 无硬编码盘符 | PASS | Host 无 `C:\` / `E:\` 字面量；仅 Node 内置模块 |
| 无 npm 依赖 / 无 node_modules | PASS | `package.json` 无 dependencies/devDependencies |

### 2.3 未覆盖/待确认

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| Live Host 重载 | 待确认 | 源目录为 link 安装；本次未重启 DSH，不能仅凭文件修改断言运行中的 Host 已加载 0.2.4 |
| Client UI 视觉 | 待确认 | 需刷新 Web 页面；本次未做 CUA 截图验收 |
| 真实定时触发 | 待观察 | 下一次 05:30 触发后，任务应跨轮保留并显示待复核/已完成 |

## 3. 对既有数据的影响

- 数据文件版本从 2 升到 3；读取时 `normalizeTask` 为旧任务补 `kind: "manual"`、`reviewRequired: false`、`runCount: 1`、`history: []` 等。
- 旧任务中已有 `autoFinalized` 子任务的，`reviewRequired` 会被置为 true；UI 显示“待复核”，不会当成已验证完成。
- 旧定时任务（`notes` 为 `[scheduled-run:<id>]`）会解析出 `scheduleId`；因为旧任务没有 `occurrenceAt`，下一次同名 occurrence 到达时会归档旧子任务并重置，不会丢数据。
- 不删除既有任务；仅 `turn/start` 对普通任务执行原有清理逻辑。

## 4. 可移植性

- Host 仅导入 `node:crypto`、`node:fs`、`node:os`、`node:path`。
- Client 仅使用 DSH 提供的 `react` / `react-dom`；无新增第三方依赖。
- 代码中没有 `C:\` / `E:\` 等硬编码盘符。
- 数据路径按 profile 解析：`DSH_PROFILE_DIR/plugin-data/task-window-popup/` → `DSH_HOME/plugin-data/task-window-popup/` → `~/.dsh/task-window-popup/`；旧路径可读，首次保存迁移。
- `schedule` 服务是可选依赖：用 `ctx.get('schedule')` 读取标题，服务不存在时回退到 prompt 推导，不影响安装。
- 安装到其他电脑：
  1. 解压 zip 到稳定目录；
  2. DSH → 插件 → 添加插件 → 选择目录；
  3. 或 `plugin_manager install_bundle`，target 填绝对路径；
  4. 不需要 `pnpm install` / `node_modules` / 构建；
  5. 刷新一次 Web 页面。
- 本地安装是链接到目录；安装后不要移动或删除该目录。

## 5. 已知限制

1. **不能保证实时自检**：0.2.4 增加了 `PLAN INCOMPLETE` 提示与“待复核”最终状态，但没有硬门禁阻止模型连续 5 分钟不调用 `check`；它仍可能在轮末才更新。需要更强保证时，应增加可选的硬门禁/外部验证器。
2. **证据质量仍由模型提供**：插件只校验 evidence 非空，不能验证其真实性；关键任务需要用户或独立验证器。
3. **确认跨轮**：普通任务仍会在下一轮被清理，确认结果不能跨轮保留；定时任务因持久化可保留到下一 occurrence。关键决策建议 `ask_user_question`。
4. **自状态 token 成本**：每个非任务工具结果一条 notice；长任务累计明显，当前无降频 Config。
5. **UI 视觉**：新增待复核橙色状态、自动任务徽标、未自检徽标；需刷新页面确认实际样式。
6. **数据路径**：Desktop Host 未暴露 profile 环境变量时仍回退 legacy 路径；多 profile 隔离依赖 Host 提供变量。

## 6. 交付清单

- `task-window-popup/`：可安装源目录
- `task-window-popup.zip`：移植包
- `task-window-popup.zip.sha256`：外部校验和
- `README.md`：使用、安装、数据路径、兼容性
- `DELIVERY_CHECK.md`：本报告

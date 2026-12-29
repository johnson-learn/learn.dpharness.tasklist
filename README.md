# 任务弹窗 / Task popup 0.3.4

输入框上方常驻的任务列表，既是用户的进度面板，也是智能体的外部自我状态。0.3.0 按“独立插件 + 跨 DSH 版本适配层”重做；0.3.1 修复三轮复核发现的 B1–B4、6 项遗留问题、R1–R5 与"默认间隔改成 5 后显示中频且按钮点不动"；0.3.2 修复第四次复核的 K1/K3/K4/K2；0.3.3 修复第五次复核的 M1/M2/M2-b/B1；0.3.4 修复第六次复核的 R1–R4：

- 普通任务按轮次管理，但**待确认、已确认未消费、待复核**任务会跨轮保留，直到被读取/复核。
- 定时任务跨轮保留；下一次 occurrence 会把上一轮未自检项**携带成新一轮的复核子任务**。
- 同时支持 DSH 的 `[SCHEDULE REMINDER BATCH]` 与 `[SCHEDULE REMINDER]` 单条提醒；不依赖固定的提醒文本。
- 数据目录优先使用真实 profile；原子写入、`.bak` 备份、损坏隔离与恢复，不再“损坏即清空”。
- HTTP state 支持 revision 短路，默认不返回 history；客户端每秒轮询保持轻量。
- 自状态 notice 频率六档：低频 7 次 / 中频 5 次 / 默认 3 次（间隔可编辑）/ 高频 2 次 / 关闭 / 每次；任务条上有按钮循环切换。档位本身持久化（不靠间隔反查），所以把默认档改成 5 仍显示"默认"而不是"中频"，按钮也不会卡住。
- 频率写入失败（例如 `tasks.json` 只读）时界面会**回报原因并把输入框回滚到真正生效的值**；未改动的输入框失焦不再触发写入。档位名、按钮间隔、编辑器三值始终一致；0.3.0 遗留的低频 6 次会迁移成低频 7 次而不是"默认"。
- 子任务可在任务条上**中途编辑**标题、完成标准、证据，也可直接**新增**子任务。
- 子任务新增的幂等键在每次打开表单时重生成，**失败重试时按内容决定是否换键**：内容没变就复用旧键（真正的重放会被去重，不会插两条），改了标题或完成标准就换新键（不会卡在"旧键已用过"的死循环里）；编辑失败也不会再误清新增键。
- 宿主幂等比对覆盖**标题、完成标准、插入位置**三项，且是对称比较；旧的完成标准非空、这次清空也算"不同请求"，会**明确报错**而不是回 `ok:true` 却保留旧值。位置指纹随子任务持久化（`requestPlacement`），旧数据缺该字段时按"末尾追加"处理。
- 只带间隔（`normalEvery`，或内部 `/action` 的 `noticeEvery`）而不带档位时，一律视为**切到"默认"档并采用该间隔**，回复里的 `Applied:` 按**落盘后的实际档位**生成，不再出现"档位写 low 却提示 custom"这种自相矛盾。
- 子任务可在任务条上**插入**（某项之前/之后）、**编辑**、**删除**；四个操作收进一个「⋯ 更多」按钮，点击后该行文字自适应收缩、四个按钮横向展开，再次点击恢复。
- 新增/删除的幂等键有**有界账本**（每任务保留最近 50 条，含墓碑）；墓碑期内重放不会复活已删除的子任务，键被逐出后降级为全新请求而不是报错。
- 写入结果**不确定时不会假装成功**：网络中断或响应体不可读会被判为「可能已保存」，客户端先刷新核对再决定——已落库则提示「上次已保存」并关闭表单，未落库才提示「未保存，可安全重试」；明确拒绝则保留服务端原始原因并提示先核对再接续。
- 设置写入（`set_notice_frequency`）校验入口：档位必须在白名单内、至少给出一个已识别字段、间隔必须是 1–50 的整数、模式只能是 `throttled`/`off`/`always`；任何一项不合法都整请求拒绝、不改动已存设置，并说明原因。
- Host 只使用 Node 内置模块，`schedule` 等 DSH 服务均为可选；无 npm 依赖、无构建步骤。

## 1. 使用

会话输入框上方显示任务列表：

- 标题显示任务总数与状态汇总；任务行显示任务名、子任务进度和状态。
- 状态：待开始 / 进行中 / 待复核 / 待确认 / 已完成 / 已取消。
- 折叠状态下，待复核任务仍会显示橙色“待复核 / 未自检”；用户确认过的任务显示“用户确认”。
- 展开任务可看当前子任务、完成标准、证据、自动完成标记和子任务状态。
- 点击标题栏折叠/展开；任务行左侧按钮展开子任务；面板宽度与输入卡片对齐。
- 待确认任务右侧出现“确认”按钮，弹窗提供：确认完成 / 继续处理 / 暂缓处理 / 取消任务 / 自行填写。

### 在任务条上直接修改计划

展开任务后：

- 每个子任务行右侧有“编辑”（鼠标悬停或聚焦时出现），点开后可在原地改**标题、完成标准、证据**，保存或取消；保存中按钮禁用，失败原因就地显示。
- 每个子任务行还有 **＋↑ / ＋↓**：在它前面或后面插入新子任务；列表顶部有“在最前面插入子任务”，底部“+ 新增子任务”追加到末尾。新增表单会直接出现在将来落位的那个位置，便于确认插入点。
- 没有子任务的任务也能展开，展开后可直接添加第一项；新子任务会自动成为当前进行项。
- 编辑与新增都走同一套校验：标题不能为空，最多 100 个子任务。
- 修改一个已答复确认的任务计划，会让它重新回到“待确认”，避免旧决定套用到新计划上。

### 自状态 notice 频率

任务条标题右侧有一个频率按钮，点击在六档间循环：**低频 → 中频 → 默认 → 高频 → 关闭 → 每次**。处在“默认”档时，按钮右侧出现一个数字输入框，可改默认档的间隔次数（1–50，回车或失焦保存）。

| 按钮档位 | 行为 | 状态不变时实测（12 次调用） | Config / 工具表示 |
|---|---|---|---|
| 低频 | 状态变化、自检刚超时、每 7 次工具调用一次 | 3/12 条，命中第 1,7,8 次 | `preset: "low"`；`{noticeMode:"throttled", noticeEvery:7}` |
| 中频 | 同上，每 5 次调用一次 | 4/12 条，命中第 1,5,8,10 次 | `preset: "medium"`；`noticeEvery:5` |
| 默认 | 同上，每 3 次调用一次（**间隔可编辑**） | 6/12 条，命中第 1,3,6,8,9,12 次 | `preset: "normal"`；`noticeEvery:3`，自定义值存 `normalEvery` |
| 高频 | 同上，每 2 次调用一次 | 7/12 条，命中第 1,2,4,6,8,10,12 次 | `preset: "high"`；`noticeEvery:2` |
| 关闭 | 完全不注入 | 0/12 条 | `preset: "off"`；`noticeMode:"off"` |
| 每次 | 每个非任务工具结果都注入 | 12/12 条，每次都有 | `preset: "always"`；`noticeMode:"always"` |

自定义默认档间隔的实测（状态不变时）：间隔 2 → 命中 1,2,4,6,8,10,12；间隔 4 → 1,4,8,12；间隔 10 → 1,8,10。越界值（0、51）不会静默截断，而是回落到 3。

两点容易误读，需要说明：

- 第 8 次多出来的那一条不是周期命中，而是 `SELF_STATE_OVERDUE_CALLS = 8` 触发的“自检超时”，**只报一次**，不会之后每次刷。
- 上表是“状态不变”的基线。只要状态指纹变化（子任务、证据、状态、计划修订号任一变化），当次立刻注入并重置周期。实测每轮都改 evidence 时，低频/中频/默认/高频/每次五档都是 6/6 条全中；关闭档仍然 0/6。

选择会写进 `tasks.json` 的 `settings`，重启后仍然生效；Config 里的值只作为首次默认，之后以用户的持久化选择为准。

### 普通任务

1. 智能体 `task_window list`，然后 `create` 一个任务和 3–7 个带 `doneWhen` 的子任务。
2. 每完成一项调用 `check(completed)` 并填写 `evidence`；下一项自动开始。
3. 计划变化时立即增删改子任务；`check(in_progress)` 可记录 `nextAction` / `planChange`。
4. 轮末仍未自检的活跃子任务会标记 `autoFinalized`，任务进入 **待复核**，不会显示绿色“已完成”。
5. 下一次请求开始时，待复核/待确认/已确认未消费的任务保留；`list` 读取确认后保留一个额外轮次再回收。

### 定时任务

- 收到 DSH 的单条或批量提醒时，Host 自动创建/复用一个 `定时任务：…` 顶层任务。
- 标题优先通过可选 `schedule` 服务读取真实标题；无服务时从 prompt 推导“更新 <文件名>”。
- 智能体应立即补 3–7 个带 `doneWhen` 的子任务；`PLAN INCOMPLETE` 会提示。
- 轮末未自检进入待复核；下一 occurrence 重置并归档上一轮，同时把 `autoFinalized` 项复制成“复核上一轮：…”子任务，避免直接丢失复核机会。
- 同一 occurrence 重复投递不重复重置；`runCount + 1`，`history` 最多保留 10 轮。

## 2. 数据与可靠性

### 数据目录

按以下顺序解析：

1. 插件 Config `dataDir`（如果 DSH 传入）；
2. `DSH_TASK_WINDOW_DATA_DIR`；
3. 存在且有效的 `DSH_PROFILE_DIR/plugin-data/task-window-popup`；
4. Host 进程参数里的真实 DSH profile 目录（`path.isAbsolute()` 判定，Windows/macOS/Linux 通用；再检查其 `package.json` 的 `dsh.profile`）；
5. `DSH_HOME/plugin-data/task-window-popup`；
6. 旧路径 `~/.dsh/task-window-popup`。

因此 Desktop Host 不导出 `DSH_PROFILE_DIR` 时，仍能按 profile 隔离；旧路径数据会在首次加载时复制到 profile 路径，旧文件保留。

写探针或脚本时请显式设置 `DSH_TASK_WINDOW_DATA_DIR`，并同时隔离 `HOME`/`USERPROFILE` 与 `DSH_HOME`，否则第 3、5、6 级回退可能读到真实数据。

### 原子写与损坏恢复

- 写入使用 `tasks.json.tmp-*` + rename；写入前保留 `tasks.json.bak`。
- 主文件损坏时：先改名为 `tasks.json.corrupt-<timestamp>`，优先从 `.bak` 恢复；无备份则**不覆盖**，通过 UI/工具结果暴露 `DATA WARNING`，并拒绝写操作直到数据恢复。
- 迁移或备份恢复成功属于信息性提示，通过 `INFO` 与 `recoveryNotice` 单独暴露，不会永久占用错误横幅。
- `loadState` 区分“文件不存在”和“解析/读取失败”，不会把损坏文件当空状态静默接管。
- 数据版本 5；旧 v2/v3/v4 任务自动补字段，已有 `autoFinalized` 的任务会变成 `needs_review`。
- 写盘失败会**回滚内存状态**（含 `updatedAt` 与最近触碰指针）再返回失败，不会出现“磁盘没写、界面却有”的分叉。

### 会话隔离

- 读取：`/api/state` 与 `list` 在没有 `sessionId` 时返回空列表，不泄露其他会话任务。
- 写入：`/api/action` 的所有变更动作都要求非空 `sessionId`，并校验目标任务确实属于该会话；跨会话 id 一律按“未知任务”拒绝。
- `seed_demo` 只写入当前会话。

## 3. 跨版本适配

- **提醒格式**：同时解析单条 `[SCHEDULE REMINDER]` 和批量 `[SCHEDULE REMINDER BATCH]`。优先信任消息 `source.kind === 'schedule'`；当来源缺失时，要求同时满足“首行是提醒标记 + 存在 DSH 的固定说明行 + 存在载荷行”，用户在正文里引用这些标记不会误建卡，解析失败也不会再建占位卡。
- **数据目录**：不依赖 Host 是否导出某个环境变量，优先从 Host 进程参数识别 profile。
- **schedule 服务**：可选；服务缺失或契约变化时回退从 reminder 推导标题，不影响建卡。
- **客户端插槽**：使用 DSH 的 `conversation.input.dock`；插槽不存在时 Host 工具与数据仍可工作，只是没有可视化任务条。
- `package.json` 声明 `dshCompatibility: ">=0.2.2-rc.5 <0.5.0"`，当前运行 `0.4.0-rc.1` 已验证加载。

## 4. 性能

- `/task-window-popup/api/state?sessionId=…&rev=…` 在数据未变化时返回 `{unchanged:true}`，不返回任务数组。
- 状态响应默认不包含 `history`；客户端仍保留 1 秒轮询，实测首包约 900 字节、无变化包约 89 字节。
- 任务历史最多 10 轮；每个任务的子任务上限 100（`create` 与 `add_subtask` 都受限）。
- 数据写盘为同步原子操作，适合本地插件；不引入后台数据库。

## 5. 智能体工具

- `list`：读取当前会话任务；会标记用户确认已读。
- `create`：创建任务；有子任务时自动开始第一个；无子任务时保持 pending，后续 `add_subtask` 会自动启动。
- `update_task`：修改标题/备注/优先级/确认需求；补 `doneWhen`。
- `add_subtask`：追加子任务；pending 与 needs_review 任务会自动进入进行中。
- `add_subtask` 的位置参数：`position`（`start` 插到最前、`end` 追加，默认 `end`）、`afterSubtaskId`、`beforeSubtaskId`（二者互斥，与 `position` 同时给时以锚点为准）。非法 `position`、未知锚点、同时给两个锚点都会报错且不改动数据。
- `edit_subtask`：原地修改子任务的 `title` / `doneWhen` / `evidence`，至少给一个字段；改标题或标准不会丢失进行状态与已记录证据；无实际变化时返回 “nothing changed” 且不写盘。
- `remove_subtask` / `toggle_subtask` / `set_subtask_status`：维护子任务；完成必须带 `evidence`。
- `check`：`completed` 必须带证据；无 `subtaskId` 时优先当前活跃项，待复核时自动选中第一个 `autoFinalized` 项；`in_progress` 记录检查点。
- `request_confirmation`：标记待确认；用户确认后任务跨轮保留，`list` 读取 `task.confirmation`。
- `set_notice_frequency`：设置自状态 notice 频率，接受 `preset`（`low`/`medium`/`normal`/`high`/`off`/`always`）或显式的 `noticeMode`/`noticeEvery`；改默认档间隔用 `preset:"normal"` + `normalEvery`（1–50）。
- `set_status` / `delete` / `seed_demo`：状态维护、删除、示例。
- 省略 `taskId` 时回退到最近触碰的活跃/待复核任务；建议显式传 id。

## 6. 安装与移植

1. 将 `task-window-popup` 解压到稳定目录，不要放临时目录。
2. DSH → 插件 → 添加插件 → 选择目录；或 `plugin_manager install_bundle` 指定绝对路径。
3. 不需要 `pnpm install`、`node_modules`、构建；安装目录是链接，安装后不要移动/删除。
4. 刷新一次 Web 页面；Host 工具/数据无需刷新即可用。
5. 目标 DSH 需要 `systemPrompt`、`webServer`、`tools`、`tools/post-execute`、`session/event`、`session/disposed` 与 `conversation.input.dock`；`schedule` 服务可选。

## 7. 验证与限制

- 回归（对当前源码快照运行，全部通过）：
  - `test-data-layer.mjs` 6 项：profile 路径、损坏恢复、无备份不覆盖、原子写、legacy 迁移、旧 autoFinalized 迁移。
  - `test-lifecycle.mjs` 9 项：确认跨轮、confirm 校验、待复核复核、定时复核携带、单条/批量提醒、误报防护、pending 启动、review notice、取消单个子任务、写失败。
  - `test-state.mjs`：revision 短路与空会话隔离。
  - `test-031-fixes.mjs` 12 项：六项遗留问题与次要项（回滚、迁移提示、写失败、needs_review 启动、会话隔离、提醒来源、子任务上限、notice 节流）。
  - `probe-edit-subtask.mjs` 7 项：编辑标题/标准/证据、不丢进行状态、check 使用新标准、完成后改证据、无变化、三类拒绝且磁盘不变、确认重开。
  - `probe-client-edit-ui.mjs` 8 项、`probe-client-add.mjs` 4 项：客户端编辑/新增入口的静态接线。
  - `probe-b1.mjs`：24 组空/跨会话写操作全部拒绝且磁盘不变。
  - `probe-notice-rate.mjs`：六档各跑 12 次非任务调用，实测注入 3 / 4 / 6 / 7 / 0 / 12 条；另验证状态每轮变化时五档全中、关闭仍为 0，默认档自定义间隔（2/4/10）生效，越界值回落，旧四档 settings 可升级到六档。
  - `probe-m2-fingerprint.mjs`：幂等指纹覆盖三项——清空/反向修改完成标准被拒且存储不变、位置变化（before 锚点 / start）被拒、显式 `position:"end"` 与默认同义可去重、旧记录缺 `requestPlacement` 按末尾处理。
  - 第五次复核的三条探针（`probe-r5-m1-e2e`、`probe-r5-host`、`probe-r5-client`）已由「确认缺陷」转为「否认」：端到端改标题重试不再卡死、宿主不再误回 `ok:true`、无档位间隔更新按请求值落盘且文案自洽。
- 已知限制：
  - 仍是“证据非空”校验，不能验证证据真实性；关键任务需用户/独立验证器。
  - 待确认/待复核任务跨轮保留，极端情况下会累积；可在 UI/工具中 `delete`，后续可加自动归档策略。
  - 客户端插槽名是 DSH 契约；若未来 DSH 重命名插槽，需适配层而不是改数据层。
  - 多个 Host 同时写同一 profile 仍可能后写覆盖（无跨进程锁）。
  - 客户端 UI 目前只做了语法与接线级验证，尚未做真实鼠标点击的视觉验收。

## 8. 交付

- 版本：`0.3.3`
- 交付包：`task-window-popup.zip`；校验和 `task-window-popup.zip.sha256`
- 验收详情：[DELIVERY_CHECK.md](./DELIVERY_CHECK.md)

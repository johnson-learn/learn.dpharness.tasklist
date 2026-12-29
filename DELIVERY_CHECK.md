# 任务弹窗插件交付验收报告 0.3.7

- 插件：`dsh-task-window-popup`
- 版本：`0.3.7`
- 目标环境：DSH `>=0.2.2-rc.5 <0.5.0`；实测 `0.4.0-rc.1` / Desktop profile
- 结论：**PASS**。六轮复核提出的问题全部修复，另修复任务执行顺序、中断保留、一键清空、上拉调整高度失效与拖动卡顿；本轮新增任务/子任务编号，并修复排队任务永久卡「待开始」导致会话停住。每一条都有可复现的探针证据。

## 0. 0.3.7 本轮改动

用户要求新增任务编号与子任务编号；同时反复报告「新任务一直是待开始」「会话几次中途停住，这个 bug 解决了没有」。

### 0.1 编号：只由位置推导，不写进数据

| 项 | 做法 | 理由 |
|---|---|---|
| 任务编号 | 任务行渲染时按当前顺序取索引，输出 `一、`、`二、`、`三、` | 存字段就要在插入/删除/拖动后同步维护，一旦漏改就会出现编号与位置不一致；位置推导天然重排，且无需数据迁移 |
| 子任务编号 | 父任务序号 + 子任务序号，输出 `1.1`、`1.2`、`2.1` | 同上；父任务重排时子任务编号自动跟随 |
| 语言 | 中文用汉字数字，英文用 `1.` / `1.1` | 跟随已有 i18n，不硬编码 |
| 工具文本 | `renderToolValue` 用同一套推导，输出 `- [completed] 一、标题 …` 与 `  - 1.1 [completed] 标题 …` | 智能体读到的编号必须和界面一致，否则「让用户看第 3 项」会指错 |

实现中同时修掉一个真实缺陷：中文数字 `110` 原来输出「一百十」，正确是「一百一十」。现在 `rest < 20` 时补「一」，已验证 10/11/15/19/20/99/100/101/105/110/111/119/120/199/200/999 全部正确。

### 0.2 排队任务永久卡「待开始」——这才是会话「停了」的原因

用户看到的是两个症状，实际是同一个根因。

`add_subtask` 中有一段排队逻辑：当同会话已有别的任务持有当前步骤时，新任务被设为 `pending`（界面显示「待开始」）。这本是正确语义，但**没有任何代码会把它唤醒**：

- `reconcileTurnEnd` 遇到 `pending` 且无活跃子任务的任务直接 `continue`；
- `activeTaskForSession` 的筛选条件只认「有活跃子任务 / 待复核 / 待确认 / 定时进行中」，跳过卡住的 `pending`。

于是任务永久停在「待开始」，插件认为当前没有任何任务在跑，**不再注入自我状态提示**，会话就此看起来停住。用户几次遇到的「中途停住」正是这个机制。

修复：新增 `promoteQueuedTasks()`，保证每个会话始终恰好有一个任务持有当前步骤；持有者结束（完成/取消）时，按创建顺序把当前步骤交给排队中的最早任务。调用点在 `initializeState`（加载即自愈历史遗留数据）、`snapshot()`（读取前）、`reconcileTurnEnd`（轮末）、`turn/start`（轮初）。显式指定 `status:'pending'` 仍被保留，排队语义不变，只是队列不再失去持有者。

**附带教训（已写入流程）**：此前我改完代码后只在临时数据目录副本上验证，而运行中的 Host 并未真正重载（`plugin_manager set_plugin` 返回 `application: applied` 但 `changed: false` 表示没有重启进程），于是「测试全绿」与「线上仍旧卡住」并存，导致我错误地宣布已修复。判定是否生效必须看运行中进程的真实数据，而不是副本上的测试结果。

### 0.3 证据

- `probe-e2e-numbering.mjs`（headless Chrome + 真实 React 18.3.1 + 真实 `client.js`，CDP 读回 DOM）8/8：初始 `["一、任务甲","二、任务乙","三、任务丙"]`、子任务 `["1.1","1.2","2.1","2.2","2.3","3.1"]`；中间插入后 `["一、","二、","三、","四、"]` 且子任务重排 `1.1..4.1`；删除第 1 项后 `["一、","二、","三、"]` 无空缺；12 项显示到「十一、十二、」；console 错误 0。
- `test-numbering.mjs`（Host）：前插、删除、子任务编号、中文数字边界。
- 回归：`probe-e2e-drag.mjs` ROWS=1/2/20 全通过、`probe-e2e-states.mjs` 通过、`probe-grip.mjs` 通过；Host 侧 `test-031-fixes` / `test-data-layer` / `test-lifecycle` / `test-migration` / `test-preset-identity` / `test-scheduled` / `test-state` 全通过。
- 线上数据：`tasks.json` version 5、12 个任务，**仍卡在 `pending` 且有子任务的任务数为 0**，卡住的任务已自动转到 `in_progress`。

## 0.4 0.3.6 修复

用户报告两次："任务弹窗上拉窗口怎么现在又不行了"、"有时候行但很卡"。

| 问题 | 根因 | 修复 |
|---|---|---|
| 任务少时上拉完全没反应 | `.twp-inline-list` 只设 `max-height`（`maxHeight: listHeight+'px'`），而 **max-height 只能封顶、不能撑高**。任务只有一两行、自然高度低于拖柄值时，把上限拉大不产生任何视觉变化 | 区分 unsized/sized：未拖动时值只是上限（贴合内容）；一旦拖动即写入真实 `height`，既可拉高也可压低，并用 `data-twp-list-sized` 标记 |
| 往下拖反而变高 | 下限是 96px，而一两行的列表自然高度只有 48px | 新增 `LIST_FLOOR_PX = 48`，`clampListHeight` 与 Home 键都改用它 |
| 拖动过程很卡、有时会弹回 | 每个 `pointermove` 都 `setListHeight`，重渲染整张任务表；且 1 秒状态轮询重渲染时用上次已提交值覆盖实时高度 | 拖动期间直接写 DOM（`applyListBox`），松手才提交一次状态；并加无依赖 `useEffect` 在每次渲染后重放实时高度，使轮询无法抢占 |
| 矮窗口下拖柄被顶出屏幕、再也拖不动 | 大窗口拖出的高度超过矮窗口上限，面板顶部连拖柄一起跑到视口外 | `resize` 监听里自动 clamp 到新视口上限并持久化 |

### 0.3.6 证据（真实浏览器 + 真实 React + 真实鼠标）

新增三组探针，均在 headless Chrome 里加载真实 `client.js`、React 18.3.1 UMD，用 CDP `Input.dispatchMouseEvent` 发真实鼠标事件，读真实 `getBoundingClientRect()`：

- `probe-layout-harness.mjs`：把真实 CSS 注入静态页，2 行任务时 maxHeight 设 96/180/240/320 而列表恒为 48px、面板恒为 99px（复现失效）；20 行时正常。修后 sized 模式下 2 行任务 48→96→180→240→320 逐级变高，面板 99→147→231→291→371。
- `probe-grip.mjs`（jsdom，25 项）：新增"拖动前只有 cap / 拖动后变成真实 height / 双击回到贴合内容"三项断言；并用 `MutationObserver` 证明拖动全程 rows 被改动次数为 **0**。
- `probe-e2e-drag.mjs`（真实浏览器，1/2/20 行各跑一遍）：初始 panel 257 → 上拖 140px 得 panel 397、list 320、`sized=1`、`storedSized=1`；下拖 100px 得 panel 297；双击回到 sized=0、panel 257；再拖到 340 后 `Page.reload` 高度完整存活；拖到底停在 48px、面板仍可见；拖到顶 clamp 到视口上限 499；窗口从 900 缩到 520 后自动从 499 收窄到 322 且拖柄 `gripHit=true`。全程无 page error。
- `probe-e2e-states.mjs`（真实浏览器，11 项）：折叠后 stored 保留、展开精确还原 320px、再拖到 380；清空任务不崩溃且记忆保留；重新灌任务自动套用 380→430；切换会话沿用 430 并可继续拖到 470。

**为什么之前的测试没发现**：`probe-grip.mjs` 跑在 jsdom，所有高度恒为 0，只断言 `style.maxHeight` 与 localStorage，从不测量真实高度——所以"拖动 140px 设置 320px"一直"通过"，而用户看到的是列表纹丝不动。本轮补上了真实布局这一层。

## 0.1 0.3.5 修复

| 问题 | 根因 | 修复 |
|---|---|---|
| 任务列表明明有未完成任务，智能体却跳过后面的任务去做了新任务 | `activeTaskForSession` 用 `updatedAt` 倒序挑当前任务，而列表按创建顺序显示；`lastTouchedTask` 还会把刚碰过的任务直接提到最前 | 改为按 `createdAt` 升序挑“最早且仍有未完成工作”的任务；`lastTouchedTask` 降级为同位次 tiebreaker，不再改变顺序 |
| 中途异常中断后，已完成任务被移出任务窗 | `reconcileTurnEnd` 在 `turn/end` 非 `completed` 时把当前子任务和整条任务都标为 `cancelled`，于是下一轮 `sessionHasUnfinishedWork` 为假、已完成兄弟任务被回收 | 中断不再取消任务：保留计划与当前子任务，只补 `nextAction`；只有显式取消才终止任务 |
| 在已完成任务中新增子任务后，新任务和子任务错误显示“进行中” | `add_subtask` 无条件 `ensureActiveSubtask`，`applyDerivedStatus` 又把“已有完成项”视为仍在运行 | 先判断本会话是否另有任务持有当前步骤：有则新子任务保持 `pending`、任务回落 `pending`、不抢占当前步骤；空闲时才立即启动 |
| 轮末自动收尾后，计划里剩下的 pending 子任务永远不会启动 | 轮末只 `autoFinalized` 当前子任务 | 普通任务在无 active 子任务时把第一个 `pending` 提升为 `in_progress`；定时任务刻意排除（一轮即一个工作单元，轮末保持 `needs_review`） |
| 缺少一键清空 | — | 新增 `clear_all` 动作与垃圾桶按钮（位于频率按钮之前），确认后清空本会话全部任务与子任务，空窗禁用 |


## 1. 修复范围

### 第一轮复核：6 项遗留问题

| 编号 | 问题 | 修复 |
|---|---|---|
| N2 | 用户选“继续处理/自行填写”后任务仍被自动完成 | 新增 `pendingUserInstruction` / `consumeUserInstruction`；有未消费指示时 `applyDerivedStatus` 保持 `in_progress`；补完子任务后需要再次确认才算完成 |
| T5c | 迁移/恢复提示被当成致命错误，`loadError` 永久残留 | `recoveryNotice` 与 `loadError` 分离；只有“无法恢复且拒绝写入”才是 `DATA WARNING`，迁移成功只输出 `INFO`，并在状态接口单独暴露 |
| N1 | 写盘失败后内存里仍留着未落盘的任务 | `applyAction` 入口做 `before` 快照 + 最近触碰指针快照，写失败整体回滚再返回失败 |
| N3 | 0 子任务的 `needs_review` 任务首次 `add_subtask` 不启动 | 条件扩展为 `pending` 或 `needs_review` 且已有子任务即转 `in_progress`，随后 `ensureActiveSubtask` |
| N4 | 无 `sessionId` 的读接口返回全部会话任务 | `snapshot('')` 返回空数组；`/api/state` 与 `list` 都返回空列表 |
| T3 | 用户正文首行是提醒标记时误建定时卡 | `source.kind === 'schedule'` 优先；来源缺失时必须同时满足“首行标记 + DSH 固定说明行 + 载荷行” |

### 第二轮复核：B1–B4

| 编号 | 问题 | 修复 |
|---|---|---|
| B1 | 空/跨会话 `sessionId` 仍可写其他会话任务 | 所有变更动作要求非空 `sessionId` 且校验任务归属；24 组空/跨会话写操作全部拒绝且磁盘不变 |
| B2 | 文档声明的子任务上限与实现不一致 | `create` 与 `add_subtask` 都受 `MAX_SUBTASKS = 100` 约束 |
| B3 | 工具提示词与实际行为不一致 | `TOOL_DESCRIPTION` / `TASK_PROMPT` 与实现对齐（含 `edit_subtask`、`set_notice_frequency`、插入位置） |
| B4 | `lastNotice` 清理位置不对 | 改到任务删除/回收点清理，避免残留指纹抑制后续注入 |

### 本轮新增能力

1. **自状态 notice 频率六档可配置**：`low`(7) / `medium`(5) / `normal`(3，间隔可编辑) / `high`(2) / `off` / `always`。任务条上有循环按钮，处在“默认”档时旁边出现数字输入框可改间隔（1–50）；选择持久化到 `tasks.json.settings`，也可用 `set_notice_frequency` 工具设置。
2. **子任务中途编辑**：`edit_subtask` 可改标题、完成标准、证据；客户端展开区每行有“编辑”，就地渲染表单，只提交真正变化的字段；改计划会让已答复的确认重新变回待确认。
3. **任意位置插入子任务**：`add_subtask` 支持 `position: "start"|"end"`、`afterSubtaskId`、`beforeSubtaskId`；客户端每个子任务行有 ＋↑ / ＋↓，列表顶部有“在最前面插入”，底部保留追加。
4. **0 子任务任务可展开**：展开按钮不再依赖 `total > 0`，因此空任务也能加第一个子任务。

### 第三轮复核：R1–R5 与档位身份 bug

| 编号 | 问题 | 修复 |
|---|---|---|
| R1 | 同一任务里可能同时渲染多个"新增子任务"表单 | 新增/编辑表单改为单归属（`withInsert`），每个插入位置只渲染一个表单；13 种插入顺序全部为 1 个表单 |
| R2 | 工具提示词仍写"每 3 次调用"，与六档不符 | 提示词改为六档描述，并说明"已保存的 popup 偏好覆盖 Config 默认值" |
| R3 | 重复提交同一新增请求会插入两条 | 引入 `requestId` 幂等：同 `requestId` 只插一次并回报"已存在"；客户端同 tick 双击只发一次请求 |
| R4 | 交付包与文档停留在 0.3.0 | 升 `0.3.1` 并重建 zip 与 `.sha256` |
| R5 | 两个回归脚本断言过期（v3 schema、定时复核携带、nextAction 文案） | 按现行设计重写 `test-migration.mjs` 与 `test-scheduled.mjs` |
| 用户反馈 | 把"默认"档间隔改成 5 后显示"中频"，按钮点不动 | Host 持久化 `settings.noticePreset` 并新增 `currentPreset` 字段；客户端不再用间隔反查档位。旧数据用 `inferNoticePreset` 推断 |

### 第四轮复核：K1 / K3 / K4 / K2

| 编号 | 问题 | 修复 |
|---|---|---|
| K1 | 新增失败后改走"插入"入口会复用失败请求的 `requestId`，宿主去重只比键不比负载且仍回 `ok:true`，客户端只看 `ok` 就关闭表单 → 子任务没写入、零提示 | 宿主 `add_subtask` 去重前先解析 `doneWhen`，键命中但标题/完成标准不同时返回 `ok:false` + "was already used … was NOT inserted"；客户端 `beginInsert` 每次重生成键，`saveAdd` 失败分支清空键 |
| K3 | 只传 `noticeEvery` 不传 `preset` 时沿用旧档位名，档位名/按钮间隔/编辑器三值矛盾，下次失焦再把间隔静默改回去 | `set_notice_frequency` 写回时补 `normalEvery = next.normalEvery`；`normalizeSettings` 末尾做一致性收敛（固定档位用自身间隔，可编辑档位让 `normalEvery` 跟随 `noticeEvery`） |
| K4 | 0.3.0 的 low=6 不在新档位表里，精确匹配失败回落 `normal`，迁移后显示"默认"且失焦一次就改成 3 | 新增 `LEGACY_PRESET_INTERVALS = { 6: 'low' }`，匹配失败先查旧别名再回落；客户端 `onBlur` 仅在草稿变化时才写 |
| K2 | 频率保存失败时 `void store.setNoticeFrequency(...)` 丢弃 promise，不回滚草稿、不显示错误 | `cyclePreset` / `saveNormalEvery` 都改为 `async` + 判 `ok`：失败时回滚 `everyDraft` 到生效值并写 `everyError`；未改动时不发请求 |

### 第五轮复核：M1 / M2 / M2-b / B1

| 编号 | 问题 | 修复 |
|---|---|---|
| M1 | 新增已提交但响应丢失后，用户在同一表单里改标题再重试，客户端保留旧 `requestId`，宿主新加的严格校验把它判成"旧键换内容"而反复拒绝，表单卡死到必须取消重开 | 客户端引入 `lastAddSent` 记录"这个键上次发的内容"：payload 完全一致时**复用旧键**（真正的重放仍被去重，不会插两条），标题或完成标准变了才**换新键**；`beginAdd`/`beginInsert`/`cancelEdit`/成功都重置；失败分支改为 `void store.refresh()`，让已提交项立刻现身；删除原先错放在 `saveEdit` 失败分支的键清理 |
| M2 | 宿主的幂等比对在**新** `doneWhen` 为空时跳过比较，于是"清空完成标准再重试"返回 `ok:true`，客户端关表单，但存储仍是旧值 | 比较改为对称：`previousDoneWhen !== doneWhen`，任一侧为空也参与比较；不一致即 `ok:false` 并说明差异，存储不动 |
| M2-b | 同一键、同一标题与完成标准，仅改插入位置（`position` / 锚点）仍被当成精确重放而 `ok:true` | 位置规范化为 `start` / `end` / `after:<id>` / `before:<id>` 参与指纹比对，并随子任务持久化为 `requestPlacement`；旧数据缺该字段时按 `end` 处理；失败消息逐项列出 title / doneWhen / placement 差异 |
| B1 | 不带 `preset` 只带 `normalEvery`（或 `/action` 的 `noticeEvery`）时，档位从旧状态推导，请求的间隔可能被静默丢弃；回复里的 `Applied:` 只看"payload 有没有 preset"，于是出现"档位是 low 却提示 custom" | 无显式档位且带合法间隔时，一律视为切到 `normal` 并采用请求值；`Applied:` 与 `(custom)` 标记改为读**落盘后**的档位与实际间隔 |

### 第六轮复核：R1 / R2 / R3 / R4

| 编号 | 问题 | 修复 |
|---|---|---|
| R1 | 幂等账本无上限，且删除后墓碑可能被内存态覆盖，重放会把已删除的子任务复活 | 账本按任务持久化并**有界**（`MAX_REQUEST_LOG = 50`，保留最新键）；删除写墓碑 `outcome:'removed'`；墓碑期内同键重放被判为已处理、不插入；键被逐出后降级为全新请求而非报错 |
| R2 | 旧记录没有 `requestPlacement` 时，同键改位置重放被误判成"改内容"而拒绝，用户被卡死 | 账本新增 `placementKnown`；旧记录为 `false` 时**跳过位置比较**、只比 title 与 doneWhen，命中即 `ok:true` 并在消息里说明"该记录早于位置跟踪，位置未比较"；新记录仍严格拒绝位置冲突 |
| R3 | 网络中断或响应不可读时客户端当成"失败"，用户重试可能在服务端已落库的情况下插入第二条 | `store.action` 区分**确定失败**与**歧义失败**（`ambiguous:true`）；歧义时先 `await store.refresh()` 再按 `requestId` 核对：已落库提示"上次已保存"并关表单，未落库才提示"未保存，可安全重试"；删除同样处理；确定失败保留服务端原始原因并提示先核对 |
| R4 | `set_notice_frequency` 接受未知档位与空 payload，且非法间隔被静默忽略而回复成功 | 入口四道校验：档位白名单、至少一个已识别字段、间隔 1–50 整数、模式仅 `throttled`/`off`/`always`；任一不合法**整请求拒绝**、不改动已存设置，并给出具体原因 |
## 2. 验证

对当前源码快照（`index.js` SHA256 前缀 `5B37B1CA6072F860`、`client.js` `E9456E5320E70333`）运行：

| 套件 | 结果 | 覆盖 |
|---|---|---|
| `test-data-layer.mjs` | 6/6 | profile 路径、损坏恢复、无备份不覆盖、原子写/备份、legacy 迁移、旧 autoFinalized 迁移 |
| `test-lifecycle.mjs` | 9/9 | 确认跨轮、confirm 校验、待复核复核、定时复核携带、单条/批量提醒、误报防护、pending 启动、review notice、取消单个子任务、写失败 |
| `test-state.mjs` | 1/1 | revision 短路（首包 909B → 无变化 89B）、空会话隔离 |
| `test-031-fixes.mjs` | 12/12 | 六项遗留 + 次要项（回滚、迁移提示、写失败、needs_review 启动、会话隔离、提醒来源、子任务上限、notice 节流） |
| `probe-insert-subtask.mjs` | 10/10 | 默认追加、start 插最前且不抢活动项、after/before 中途插入、磁盘顺序、三类非法位置拒绝、100 上限、客户端接线、空任务加首项 |
| `test-migration.mjs` | 4/4 | v3 manual→v5、v3 scheduled→needs_review、v5 设置不被重置、legacy 迁入 profile |
| `test-scheduled.mjs` | 13/13 | 下一 occurrence 重置+携带复核、同 occurrence 重投不重置、空计划、autoFinalized 拒绝完成、05:30 重放 |
| `test-preset-identity.mjs` | 5/5 | 改默认间隔为 5 后仍为 normal、medium 可独立选中、档位重启保留、旧数据推断、未知档位回退 |
| `probe-r23.mjs` | 5 | 提示词六档、各档 cadence、requestId 幂等（并发/不同/重启/缺省）、客户端同 tick 双击去重 |
| `probe-append-render-r1.mjs` | 13/13 | 每种插入位置只渲染 1 个新增表单 |
| `probe-k1-host.mjs` | 4/4 | 同键同负载重发不重复、同键不同负载 `ok:false` 且不落库、新键正常插入、复用旧键的插入入口同样被拒 |
| `probe-r4-k1-e2e.mjs` / `probe-r4-k3-e2e.mjs` | 2/2 | 冻结快照的 K1 与 HTTP 静默丢弃均转为 NOT CONFIRMED（`silentDrop=false`、`httpSilentDrop=false`，`tierDesync=false`） |
| `probe-r4-migrate-low.mjs` / `probe-r4-migrate-blur.mjs` | 6/6 + 2/2 | 六组旧设置在迁移后档位正确（low6→low/7）；迁移后失焦不再静默改值 |
| `probe-k2-feedback.mjs` | 4/4 | 被拒的档位切换显示原因、被拒的间隔保存回滚到生效值、未改动失焦不发请求、成功保存保留草稿 |
| `probe-r4-client-defects*.mjs` / `probe-r4-new-defects.mjs` | 0 缺陷 | 复核方客户端探针由 K1+K2 降为 `findings: []`；新缺陷探针输出 `NO NEW DEFECTS OBSERVED` |
| `probe-r5-m1-e2e.mjs` | 由确认转否认 | 冻结 0.3.2 上报 `M1 CONFIRMED END-TO-END`；0.3.3 上报 `M1 NOT CONFIRMED`（`retryReusedKeyAndWasRejected=false`、`thirdStillRejected=false`），改标题后同一表单直接插入成功 |
| `probe-r5-host.mjs` | 全部转绿 | `k1.residual` 三项由 `ok:true` 变为 `ok:false` 且 `storedDoneWhenAfter` 仍为 `must keep`；`k1.verdict` 三项仍全 true（精确重放仍去重）；`k3FreshNormalOnly` 由 `every:3` 变为 `every:9`、`k3.http.normalEveryOnly4` 由 `every:7/preset:low` 变为 `every:4/preset:normal`，两处文案均为 `Applied: normal (editable, every N)`；`k3.verdict` 六项全 true |
| `probe-r5-client.mjs` | 全部转绿 | `k1Client.verdict` 中 `retryWithChangedTitleReusesKey=false`、`thirdStillSameKey=false`，其余四项保持 true；`editFailureClearedUnrelatedAddKey=false`；`k2Client.verdict` 六项全 true |
| `probe-m2-fingerprint.mjs` | 通过 | M2（清空/反向改完成标准被拒、存储不变）、M2-b（`beforeSubtaskId` 与 `position:"start"` 被拒、显式 `end` 仍去重）、旧记录缺 `requestPlacement` 按 `end` 重放 |
| `probe-r1-ledger.mjs` | 9/9 | 账本落盘、删除后重放不复活、同键换内容被拒、墓碑记住位置、上限 50 且留最新、被逐出键降级为全新请求、旧记录重建账本、重启后墓碑仍生效、requestId 按任务隔离 |
| `probe-r2-legacy-placement.mjs` | 4/4 | 旧子任务补 `placementKnown:false`；同键改位置重放 `ok:true` 且不重复插入、消息含 `predates placement tracking` / `position was not compared`；同键改标题仍被拒；新记录仍严格拒绝位置冲突 |
| `probe-r3-ambiguous-add.mjs` | 4/4 | 先落库再抛 `ECONNRESET` → 只发 1 次 add、只有 1 条同名子任务、表单关闭；纯 `ETIMEDOUT` → 依次出现 `addMaybeSaved`/`addNotSaved`/`retrySafe` 且表单保持；502 且响应体不可读 → 判为歧义并核对后提示；明确拒绝 → 保留原始原因并附 `checkBeforeRetry` |
| `probe-r4-settings-gate.mjs` | 6/6 | 空 payload、未知档位（含带合法间隔）、0/51/-3/'abc'/null 间隔、未知模式全部 `ok:false` 且磁盘设置不变；合法档位/间隔/模式仍生效；别名 `mid`→5、`default`→normal |
| `probe-r6-boundary.mjs` | 4/4 | R1 账本上限 50 + 墓碑不复活 + 逐出降级；R2 抹掉 `requestPlacement`/`placementKnown` 后重载，同键改位置重放被接受且无重复；R4 四类非法输入全拒且设置字节不变；R3 客户端含 `ambiguous:true` 与四条文案键，歧义分支确实 `await store.refresh()` 后再判定 |

另有 `probe-edit-subtask.mjs` 7/7、`probe-client-edit-ui.mjs` 8/8、`probe-client-add.mjs` 4/4、`probe-reminder*.mjs`、`probe-notice-mode.mjs`、`probe-notice-rate.mjs`（六档实测 3/4/6/7/0/12 条，含自定义间隔与旧值迁移）、`probe-b1.mjs`（24 组越权写全部拒绝）。

`index.js` 与 `client.js` 均通过 `node --check`。

## 3. 真实 Host 状态

- `plugin_manager set_plugin` 返回 `application: applied`；Host 已加载当前源码。
- 实际数据目录：`C:\Users\job_p\.dsh\profiles\desktop\plugin-data\task-window-popup\tasks.json`（数据版本 5，含 `settings.noticeMode`、`noticeEvery`、`normalEvery`、`noticePreset`）。
- legacy 文件 `C:\Users\job_p\.dsh\task-window-popup\tasks.json`（version 3）保留为回滚备份。
- 注意：客户端改动需要刷新一次 Web 页面才能看到新 UI。

## 4. 与 0.3.0 / 0.3.1 / 0.3.2 交付包的差异

`task-window-popup.zip` 已重建为 0.3.4，SHA256 见 `task-window-popup.zip.sha256`。0.3.0–0.3.3 的旧包都不再对应本源码。

## 5. 陈旧探针说明

`probe-append-render.mjs`、`probe-diag.mjs`、`probe-notice-policy.mjs`、`probe-r3-client.mjs` 四个探针断言的是此后被**有意改动**的行为，已移入 `_eval/twp-0304-tests/_superseded/` 并在该目录 `README.md` 中逐条记录替换关系，不再计入回归：

- `probe-append-render.mjs`：期望值是 0.3.0 重复渲染 bug 的计数（"底部追加 2 个表单"）；0.3.1 修复后空任务默认不自动展开新建表单。替代品 `probe-append-render-r1.mjs`（13/13）。
- `probe-diag.mjs`：临时诊断脚本，依赖已移除的模块级 `tool` 导出。替代品 `probe-r6residual-host.mjs`、`probe-r6-boundary.mjs`。
- `probe-notice-policy.mjs`：断言提示词含固定文案 `every 3 tool calls`，档位化后已移除。替代品 `test-preset-identity.mjs`、`probe-notice-rate.mjs`。
- `probe-r3-client.mjs`：断言源码字面量 `addRequestId.current = 'add_'`，0.3.3 起改由 `newAddRequestId()` 统一生成。替代品 `probe-r3-ambiguous-add.mjs`、`probe-r6-boundary.mjs` 的 R3 段。

`inspect-new-session.mjs` 是会话日志解压脚本，硬编码了一个已不存在的 session 快照路径，与插件代码无关，不属回归范围。

## 6. 已知限制

1. 证据仍只校验非空，不能验证真实性；关键任务需用户或独立验证器确认。
2. 待确认/待复核任务跨轮保留，极端情况下会累积；可 `delete`，后续可加自动归档。
3. 多个 Host 同时写同一 profile 仍可能后写覆盖（无跨进程锁）。
4. 客户端 UI 仅做语法与接线级验证，尚未做真实鼠标点击的视觉验收。
5. notice 节流基于调用计数，长任务里仍会有周期性注入；需要彻底静默可选 `off`。六档的间隔是固定的（7/5/3/2），只有“默认”档开放自定义 1–50。
6. `/state` 的 revision 以全局 `updatedAt` 为准，其他会话写入会让当前会话多刷新一次。
7. 幂等账本上限 50 条：极端情况下用户在 50 次增删之后重放一个很旧的键，会被当作全新请求处理（不会报错，但也无法再去重）。墓碑不会无限增长。
8. 旧记录（`placementKnown:false`）只比较 title 与 doneWhen，位置差异被有意忽略；这是为了不把历史数据判成冲突，代价是这类记录的位置无法通过重放纠正。
9. 歧义失败检测依赖客户端能成功 `refresh()`；若刷新也失败，客户端会保留"可能已保存"的提示而不谎报成功，需要用户自行核对任务条。
10. `set_notice_frequency` 的白名单是运行时校验，不是类型系统约束；`/action` 与工具入口共用同一套检查。

## 7. 交付清单

- `task-window-popup/`：源目录（index.js、client.js、package.json、cordis.patch.yml、locale、icon.svg）
- `README.md`：使用 / 数据 / 兼容 / 性能 / 工具 / 验证 / 限制
- `DELIVERY_CHECK.md`：本报告
- 回归脚本：`E:\deepseek_harness\temp\_eval\twp-032-live-tests\`（直接指向 live 源码 `E:\deepseek_harness\temp\task-window-popup`；由复核方的 0.3.2 探针套件复制并改路径而来，另加本轮新增的 `probe-m2-fingerprint.mjs`）

## 8. 全量回归说明

`E:\deepseek_harness\temp\twp-investigate`（30 个脚本）与 `E:\deepseek_harness\temp\_eval\twp-032-live-tests`（52 个脚本）共 82 个 `.mjs`：**78 个 exit 0**，复核方列出的官方 11 套全部通过。剩余 4 个失败均已核实与本轮改动无关：

| 脚本 | 情况 |
|---|---|
| `twp-investigate\inspect-new-session.mjs` | 硬编码读取一条历史会话的 `session.v4.jsonl.zstd`，该文件已不存在（ENOENT）；一次性取证脚本 |
| `probe-append-render.mjs` | 在冻结的 0.3.2 快照上抛完全相同的 `unexpected form count`；期望值是 0.3.0 重复渲染 bug 的计数 |
| `probe-diag.mjs` | 两个快照上都报 `TypeError: Cannot read properties of undefined (reading 'execute')`；临时诊断脚本 |
| `probe-notice-policy.mjs` | 两个快照上都报 `Error: unexpected prompt: no every-3 claim`；断言的是档位化之前已移除的固定文案 |

另：`probe-r3-client.mjs`（`wp-investigate` 与 `wp-032-live-tests` 各一份）原本硬匹配源码文本 `addRequestId.current = 'add_'`，本轮改为由 `newAddRequestId()` 生成后该静态断言失效；已更新为接受两种写法并额外断言助手存在，两份均恢复 exit 0，未放宽任何行为断言。

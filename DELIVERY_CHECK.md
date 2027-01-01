# 任务弹窗插件交付验收报告 0.5.14

> **当前版本增量（0.5.14，2027-01-01）**：按用户授权的路线 A 加固路由准入与 DSH 版本契约。`/task-window-popup/api/state` 与 `/task-window-popup/api/action` 均显式声明 `auth: "required"`，继续由 DSH WebServer 认证准入并保留原有同源/输入校验；`package.json`/锁文件显式声明 `engines.dsh: "^0.3.0-rc.1 || ^0.4.0-rc.2"`，匹配 DSH 实际 `includePrerelease: true` 语义，覆盖已验证的 0.3.0-rc.4、0.4.0-rc.2 等 0.3/0.4 系列，未验证的 0.5 系列暂不宣称兼容。新增 `tests/dsh-engine-contract.test.mjs`，扩充 `tests/http-boundary-security.test.mjs` 显式准入断言，`quality-gates` 增为 141 项；不改变任务状态机、客户端 UI 或内部 API 路径。Windows/WSL 全部 30 个测试文件通过；本版为安全与兼容性加固，将发布补丁版本并请市场复核移除告警。
>
> **0.5.13 历史增量（2026-12-31）**：统一插件市场展示名与检索关键词。市场条目 `name` 改为 `dsh-task-window-popup`（裸显示名不绑定 GitHub 仓库路径；仓库 URL、Release 资产 URL、npm 包名和运行时数据目录保持兼容不变），中英文市场介绍与插件 locale 描述同步加入“关键字：任务列表，工作流程，任务窗口，任务编辑”，npm 元数据补充 `task-window`、`workflow`、`task-editing` 关键词及英文检索描述。本版不修改 Host 任务状态机或客户端 UI 行为；全量回归、537 场景矩阵、包元数据与市场条目校验通过后发布补丁版本。
>
> **0.5.12 历史增量（2026-12-31）**：修复探针矩阵发现的 `needs_review` 队列接续缺陷，并完成回归资产正式入库。`needs_review` 是仍需继续处理/复核的欠账，不是暂停或完成；旧 `promoteQueuedTask` 和 `promoteQueuedCandidate` 只允许 `pending`，因此当前持有者被删除或完成后，较早的 `needs_review` 手工任务（仍有待开始子任务）不会被恢复，后面的普通 `pending` 任务反而会越过它。现在 `promoteQueuedTask` 接受非 parked、非 scheduled 且仍有待办的手工 `needs_review`，并在 `ensureActiveSubtask` 失败时恢复原状态；`promoteQueuedCandidate` 在不放宽 parked/scheduled 排除的前提下接纳这类复核任务。新增 `tests/needs-review-queue.test.mjs` 三个回归场景（holder 删除后接续、holder 完成后较早复核任务优先、scheduled review 不自动唤醒）。
>
> **回归矩阵入库（0.5.12，2026-12-31）**：537 场黑盒状态机矩阵已正式迁入 `tests/state-machine-matrix.test.mjs`，默认通过 `new URL('../index.js', import.meta.url)` 加载同仓库 Host，使用隔离临时目录，强制场景总数 537 且标签唯一，无临时路径或外部绝对路径依赖。覆盖 192 组创建来源/间隔交叉、168 组基础删除矩阵、168 组扩展删除与后置状态矩阵、3 组待复核队列和 6 组排队直接问答（原本地探针全部场景）。`tests/client-harness.mjs` 默认解析仓库锁定的 devDependencies（jsdom 24.1.3、react/react-dom 18.3.1），仍支持 `TWP_*` 覆盖。新增 `package.json` 的 `npm test` / `npm run test:matrix`、`tests/run-regression.mjs`、`package-lock.json`、`.gitignore` 与 `.github/workflows/test.yml`（仅 main push / PR / 手动触发测试，不触发发布）。README 新增“开发与回归测试”强制规则：行为改动必须补回归并全量通过 `npm test`，缺矩阵或场景数变更立即失败。Windows `npm test` 23/23（矩阵537/537）通过；WSL 同步后通过；市场包校验通过；真机重载可用且未修改真实历史任务。此变更仅入库源码，不发布 npm 包或 GitHub Release。

> **0.5.11 历史增量（2026-12-31）**：修复“界面新增任务误接管消息草稿，导致消息任务消失、列表与执行顺序错乱”。复现于 session-f65752be：界面 `create` 只发送 `requestId` 不带 `taskId`，旧代码在仅有一个未分类草稿时将其隐式 `adoptedDraft`，于是“开发LLM的公司有哪些”草稿被新任务“被子的历史”原地改名接管，随后“钢笔的优势”草稿被“茶杯的用途”接管；两条真实请求从列表消失，模型对旧草稿 id `triage_draft` 被拒后又在任务流程之外合并作答。现在 `create` 仅在显式 `taskId` 命中本会话未分类草稿时原地认领，无 `taskId`/未知 `taskId` 永远独立新建，不继承草稿 id、createdAt、原文或 triage 字段；存在未分类草稿时工具消息会告知仍保留的草稿数。任务列表顺序、单持有者、FIFO 队列/交付锁保持原语义。提示词、工具说明与 README 同步；新增 `tests/manual-create-isolation.test.mjs`（真实两消息两新增任务交错的全流程，含证明`排队待答`不能提前交接），更新 `auto-draft-and-claim.test.mjs` 的旧隐式认领断言。Windows 全量 21 组通过；尚未同步 WSL 或重载实机，未提交、未发布，真实历史任务与原始消息未被改写。

> **0.5.10 历史增量（2026-12-31）**：修复“排队中的直接问答未输出却被别的消息标为完成”。旧流程在 A 正式任务 `check` 完成时调用 `promoteQueuedTasks` 立刻激活后面的「钢笔的优势」，而 `finalizeDeliveredReplies` 不区分交付归属：A 的收尾文本、工具伴随文本或下一次 AUTO-CONTINUE 的任意最终文本都会完成待答复草稿，随后自动续跑又可能把「茶杯的历史」一起结算。现在 `triage_draft(answered)` 仅在确属队首无前置阻塞时置 `replyDeliveryArmed: true`，排队项固定 `replyQueued: true, replyDeliveryArmed: false`；`promoteQueuedTasks` 不再激活排队直接答复。只有专用 `agent/turn-stopping` AUTO-CONTINUE 会按序激活并 arm 队列头，steer 失败则完整回滚且保持未 arm；`finalizeDeliveredReplies` 只接收已 arm 的待答复草稿。其它任务的正文、带工具调用的收尾、历史队列和合并/认领/撤销路径均不能冒领完成。提示词、工具描述与文档同步；新增 `tests/delayed-reply-delivery.test.mjs`（真实证据顺序、正文/工具文本不可冒领、STEER 失败回滚），更新 `queued-reply-order` 与 `intake-reply-and-merge` 回归。Windows/WSL 各 20 组测试全部通过；仅本地代码/文档，未提交、未发布、未改写真实任务数据。

> **0.5.9 历史增量（2026-12-31）**：修复后到的简单问答越过较早未完成工作的问题。真实会话在旧任务仍执行、后面已有排队任务时，将更晚的「鼠标的作用」登记为 `answered`；运行时现在在分类时同时检查该草稿之前是否有未完成手工工作（当前持有者、排队任务、更早未分类/待答复/排队待答草稿），有则持久化为 `replyQueued: true, replyPending: false, status: "pending"` 的「排队待答」。工具层禁止对它 create/triage/update/delete 或提前输出答复视为已交付；较早工作完成后由 `promoteQueuedTasks` 按当前 `state.tasks` 顺序逐个激活为「待答复」，交付后自动推进下一项。同时修复 `reviveStalledSession` 会直接将更晚的 pending 草稿设为 `in_progress` 的旁路：它现在只修复已经处于 `in_progress` 的停滞任务，pending 统一走有序提升。中英文 UI、提示词、schema、自状态、README 与校验脚本同步。新增 `tests/queued-reply-order.test.mjs`（真实事故顺序、两条排队答复 FIFO、更早未分类草稿不可越过），更新 `tests/intake-reply-and-merge.test.mjs` 与 `tests/auto-draft-status-labels.test.mjs`；Windows/WSL 全部 19 组测试通过。仅修本地代码/文档，不提交、不发布、不改写用户历史消息。
>
> **0.5.8 历史增量（2026-12-31）**：修复综合分析请求绕过任务拆解的规则缺陷。`answered` 只保留给单个简单、原子问答/快速查询：草稿持久化 `intakeToolCalls`，在分类前超过 2 次顶层非任务工具调用后，`triage_draft(answered)` 被运行时拒绝并返回 `create(taskId)` + 3–7 个带 doneWhen 子任务的指引；分析中每次工具结果注入已用预算与 `DIRECT_ANSWER_BLOCKED` 强提醒。若草稿已登记 `answered` 但模型仍调用任何非任务工具，立即撤销快速答复（回整理中、清空待答复与 triage 字段、不归档、`directAnswerRevoked=true`），注入 `DIRECT_ANSWER_REVOKED`，之后 answered 再被拒，只能 create(taskId) 正式拆解或合法重新分流。对显式“综合/全面/深入分析、横向比较、多来源调研、趋势/研究报告”等措辞使用保守门禁，零工具也不能将明确报告交付请求标成 answered。`task_window` 自身与嵌套子调用不计研究预算；天气查询/常识等零至两次轻量调用的原子问答快路径保持。提示词、工具描述、schema、状态提醒、工具可读输出同步。新增 `tests/direct-answer-scope.test.mjs`（13 次检索实际事故模拟、提前 answered 后被工具撤销、零工具简单问答保留、两次查询天气保留、零工具显式研究报告拒绝），Windows/WSL 各 18 组测试全过；0.5.8 当时未提交、未发布、市场未更新。

> **当前版本增量（0.5.8，2026-12-31）**：修复综合分析请求绕过任务拆解的规则缺陷。`answered` 只保留给单个简单、原子问答/快速查询：草稿持久化 `intakeToolCalls`，在分类前超过 2 次顶层非任务工具调用后，`triage_draft(answered)` 被运行时拒绝并返回 `create(taskId)` + 3–7 个带 doneWhen 子任务的指引；分析中每次工具结果注入已用预算与 `DIRECT_ANSWER_BLOCKED` 强提醒。若草稿已登记 `answered` 但模型仍调用任何非任务工具，立即撤销快速答复（回整理中、清空待答复与 triage 字段、不归档、`directAnswerRevoked=true`），注入 `DIRECT_ANSWER_REVOKED`，之后 answered 再被拒，只能 create(taskId) 正式拆解或合法重新分流。对显式“综合/全面/深入分析、横向比较、多来源调研、趋势/研究报告”等措辞使用保守门禁，零工具也不能将明确报告交付请求标成 answered。`task_window` 自身与嵌套子调用不计研究预算；天气查询/常识等零至两次轻量调用的原子问答快路径保持。提示词、工具描述、schema、状态提醒、工具可读输出同步。新增 `tests/direct-answer-scope.test.mjs`（13 次检索实际事故模拟、提前 answered 后被工具撤销、零工具简单问答保留、两次查询天气保留、零工具显式研究报告拒绝），Windows/WSL 各 18 组测试全过；未提交、未发布、市场未更新。
>
> **0.5.7 历史增量（2026-12-31）**：修复“首个/唯一直接问答交付后列表清空”的边界缺陷。复现于 session-87f54c1c：唯一请求「查询南京天气」按新协议 `answered`，最终答复已真实显示，但交付钩子把 `archived` 设为 `true`；快照过滤归档后，界面只剩「任务列表（共 0 个任务）」。现在 `finalizeDeliveredReplies` 在真实可见最终文本交付后保留 `archived:false`，把 `autoDraft` 转成普通已完成答复记录；它不占 holder、不会被自动续跑，后续消息仍各自形成草稿。`merged / duplicate / dismissed` 继续归档隐藏。加载旧数据时仅将 `archived:true + autoDraft:false + triageOutcome:answered + replyDeliveredAt>0 + 零子任务` 的记录规范化为可见，保留 id、原文、交付时间；无交付证明的旧归档行保持隐藏。更新 TASK_PROMPT、工具说明和自状态输出，删除“交付后自动归档”的误导，并明确首条/唯一请求也保留。更新 `tests/auto-draft-triage-actions.test.mjs`、`tests/intake-reply-and-merge.test.mjs`，新增 `tests/answered-first-task-history.test.mjs` 覆盖首任务保留、后续问答独立、旧已交付记录恢复与未交付归档不恢复。未修改真实用户任务文件，未提交、未发布。

> **0.5.6 历史增量（2026-12-31）**：修复真实多消息会话暴露的草稿分流缺陷。每条真实用户消息独立保留、同 id 重投幂等，工具输出用「待整理 / 整理中 / 待答复」区分状态并显示 `ORIGINAL REQUEST`；每条未归档草稿留在磁盘审计账本中，工具层禁止 delete/clear_all 删除未分流草稿，轮末及中断不取消。`answered` 两阶段交付：`triage_draft(answered)` 只登记待答复并阻止其它 `task_window` 变更（仅 list 允许），下一条不含工具调用的可见助手文本交付后才自动归档；`merged` 原子校验归档并追加原请求为目标的待开始子任务（保留来源 id，目标已结束则重开、被占用则排队），不再只是写说明；`duplicate` 只审计不追加工作。`create(taskId)` 原地认领并保留来源/分类；多个草稿无 taskId 的 create 拒绝猜测；排队任务不能越过其它持有者完成，持有者结束后按序提升。提示词明确逐条分流并兑现答复/合并；写入与前缀归一化同时阻止模型把列表派生序号「一、」「二、」复制进标题。新增重写 `tests/auto-draft-and-claim.test.mjs`、`tests/auto-draft-triage-actions.test.mjs`，新增 `tests/intake-reply-and-merge.test.mjs`，Windows 与 WSL 全部 16 个测试文件通过；未修改已有任务数据，未提交、未发布。

> **0.5.5 历史增量（2026-12-31）**：移除 `engines.dsh` 的 `^0.4.0-rc.2` 版本限制，包仅要求 Node.js `>=20`；README 的安装/升级命令改为 `dsh plugin --profile web add dsh-task-window-popup@latest`，并移除 GitHub Packages 安装说明段。插件仍使用 DSH 的 Host/Client 扩展点，但已在隔离的 DSH 0.3.0-rc.4 中实测 Host 接口、真实任务弹窗渲染和新增任务表单交互，没有证据表明存在必须锁定 0.4.0-rc.2 的运行依赖。

> **0.5.4 历史增量（2026-12-31）**：修复 0.5.3 更名后真实 DSH 界面不显示任务弹窗的问题。原因是 `client.js` 仍以旧名 `task-window-popup` 调用 `window.__ModuleLoader__.load`，而客户端加载器期待与 `package.json.name` 一致的 `dsh-task-window-popup`，导致 bundle 被判为未注册并把旧工厂重复登记。现仅把 bundle 注册 id 与导出插件名改为新包名；内部语言命名空间、API 路径、插件行 id 任务数据目录与浏览器本地存储键继续沿用旧名以保持兼容。客户端测试 harness 强制校验 bundle id 与插件名和包名一致，并新增 `tests/client-bundle-identity.test.mjs`；Windows 与 WSL 全部 14 个测试文件通过，真实界面已验证恢复。

> **0.5.3 历史增量（2026-12-31）**：npm 包名从 `task-window-popup` 改为 `dsh-task-window-popup`，GitHub Packages 包名同步为 `@johnson-learn/dsh-task-window-popup`，插件声明、英文显示名、发布工作流与市场条目同步更新。为保留已有任务数据，任务数据目录仍为 `plugin-data/task-window-popup/tasks.json`，内部 API 路径、插件行 id 与浏览器本地存储键保持原值。本版无功能逻辑改动，全部测试和包校验通过。
>
> **0.5.2 历史增量（2026-12-31）**：保留 0.5.1 恢复的多任务/多子任务模型，并修复真实界面复测发现的表单串用、空列表无法新建、数据目录不可用时报错激活等问题。普通消息草稿改用独立「待整理 / 整理中」状态并先分流，不再默认追加；任务列表空状态仍显示新增入口；任务表单与子任务表单互斥；损坏或不可写数据目录只读降级。仓库全部 13 个测试文件在 Windows 与 WSL 通过，并在真实 DSH 桌面界面逐项验证。
>
> **0.5.1 历史增量**：撤销 0.5.0 的单任务卡错误回归，恢复“每会话一份任务列表文档，其中可有多张任务卡，每张任务卡可有多个子任务”。新建任务只追加或插入新卡，不覆盖已有任务及其子任务；保留 0.4.10 及更早的全部健康修复。新增 `tests/multi-task-list.test.mjs` 回归测试。
>
> **0.4.9 历史增量**：修复普通用户请求进入会话时任务列表为空、必须等智能体主动调用 `task_window create` 才显示任务卡的问题。`user/message` 的 `user`、`retry`、`im` 来源会立即创建一张带 `autoDraft: true` 的零子任务草稿卡；模型 `create(taskId)` 原地认领并保留 id 与创建时间，直接新增子任务或更新也会认领；未认领草稿正常轮末取消、下轮清理，中断则保留复用。内部提示、插件通知、子代理消息与定时提醒不会创建普通草稿；旧任务与并发写盘沿用锁和默认 `autoDraft: false` 兼容。新增 `tests/auto-draft-and-claim.test.mjs`，仓库全部 6 个测试文件通过，市场包校验通过，发布包 786305 字节、SHA-256 `b07265ba9c9845427a6902e2f549af468a095a3f25497e5e610435434a8ccdfb`。
>
> **0.4.8 历史增量**：修复任务弹窗默认折叠与多进程状态覆盖。首次显示已完成的子任务或待复核任务时默认展开，同时保留用户手动折叠状态；宿主 index.js 增加跨进程锁（`${dataFile}.lock`）、事务内重载磁盘最新状态与写回，两个 Host 实例交替创建/修改任务均不丢失，并保留损坏主档从 `.bak` 恢复的路径。新增 `tests/preview-default-expanded.test.mjs`、`tests/concurrent-state-merge.test.mjs`。本文件下方为 0.3.14 历史复核报告，保留作审计记录。

- 插件：`dsh-task-window-popup`（内部插件行 id 与数据目录仍沿用 `task-window-popup`）
- 版本：`0.5.14`（下方 0.3.14 及更早为历史复核记录）
- 目标环境：DSH `>=0.2.2-rc.5 <0.5.0`；实测 `0.4.0-rc.1` / Desktop profile
- 结论：**0.3.13 复评报告（`_eval/twp-1301-review-report.md`，1 个 P2 新回归）已闭环，且该回归在冻结的 0.3.13 快照上会变红。** 全量回归 `run-all-suites.mjs`：**TOTAL 41, PASSED 41, FAILED 0**。
- 报告同时确认上一轮两条修复（表单 attempt 代次、旧账本未知字段按 null 跳过）均成立，与本次复核一致。

## 0. 0.3.14 本轮改动（第十三次复评）

### 0.0 对 1301 报告的复核结果

| 报告编号 | 严重度 | 判定 | 证据 |
|---|---|---|---|
| 「attempt 令牌绑定泄漏」：add 表单打开时发起的 ambiguous 删除，会因用户取消并重开表单而跳过收尾，错误永久停在“正在核对…” | P2（0.3.13 引入） | **已修复** | `client-attempt-leak.mjs`（子任务删除）与 `client-task-delete-attempt.mjs`（任务删除）在 live 上均 PASS，在 0.3.13 快照上均 FAIL；`client-attempt-scope-both.mjs` 双向断言同时通过 |

报告判定为「已修复」的上一轮两条，本次独立复跑确认：`client-same-session-reopen.mjs` 与 `host-legacy-gaps.mjs` 在 0.3.13 快照上均 PASS。

### 0.1 根因与修复

| 项 | 内容 |
|---|---|
| 根因 | `beginSave()` 无条件读取 `formAttemptRef.current.attempt` 并塞进令牌，而 `stillMine()` 对所有动作都比 attempt。打开任意 add 表单后，`removeTask`/`removeSubtask`/`saveEdit`/`saveTask` 的令牌也带上该编号；表单重开后编号自增，旧删除令牌被判为“不是我的”，在 `if (!stillMine(token)) return` 处提前返回，跳过 `failDelete`/`setPendingDelete(null)`。 |
| 修复 | `beginSave({ bindForm = false } = {})`；只有 `recheckAdd`（`client.js:2355`）与 `saveAdd`（`:2403`）传 `bindForm: true`，其余 4 个调用点保持不绑定。`stillMine` 未改（`token.attempt === undefined` 时短路为真）。 |
| 值得记录 | 代码原注释写的正是“只有表单写入才携带编号”，但实现没有照做——意图正确、代码没跟上，因此本轮修复本质是让实现追上注释。 |

### 0.2 防矫抖：双侧探针 + 变异测试

这类“收紧/放松”型修复容易矫枉过正，因此除探针外还做了变异测试，确认探针能区分两种错误修法：

| 变异体 | 改动 | 结果 |
|---|---|---|
| weak | 移除 `stillMine` 的 attempt 比较（过松） | add 侧 FAIL（`draft=""`）、delete 侧 PASS，exit 1 |
| strong | 把 attempt 绑回所有写入（过紧 = 0.3.13 缺陷） | add 侧 PASS、delete 侧 FAIL，exit 1 |

变异体需放在完整插件树副本（`twp-mutants`）中，仅复制 `client.js` 会因夹具按自身 URL 解析同级资源而使 `pluginModule` 为 null。

### 0.3 全量回归（0.3.14）

`twp-investigate/run-all-suites.mjs` 统一执行 **41 个套件**，结果 `TOTAL 41, PASSED 41, FAILED 0`，每个套件独立临时 `DSH_TASK_WINDOW_DATA_DIR`，并对探针类套件额外校验「必须出现 `PASS |`、不得出现 `FAIL |`」。

本轮新增 3 支探针（`wp-1301-probes`）。三支默认指向 live 源码；指向 0.3.13 冻结快照 `_eval/twp-1301-snapshot-1715` 时全部 exit 1（各 1 行 FAIL）。

## 0-A. 0.3.13 改动（第十二次复评，历史记录）

### 0.0 对 1201 报告的逐条复核结果

| 报告编号 | 严重度 | 判定 | 证据 |
|---|---|---|---|
| P1-1 同会话 ambiguous add 的迟到重读会关闭新表单、清空新草稿 | P1（修复不完整） | **已修复** | `client-same-session-reopen.mjs`：取消后在同会话重开表单并输入 `Fresh draft in A`，放行旧 GET 后 `after={"formPresent":true,"draft":"Fresh draft in A","posts":1}`；0.3.12 快照为 `after={"formPresent":false,"draft":""}` |
| P2-1 旧版创建账本记录被误判为「内容不同」而拒绝同 payload 重放 | P2（0.3.12 新回归） | **已修复** | `host-legacy-gaps.mjs` 3 项全过：v1 带 status/evidence、无 signature 带顶层 status、无 signature 带 afterTaskId 的原样重放都 `ok:true`；0.3.12 快照为 `TOTAL 3, PASSED 0, FAILED 3` |

### 0.1 逐条修复与证据

| 编号 | 根因 | 修复 | 探针证据 |
|---|---|---|---|
| P1-1 | `stillMine` 只比 `sessionId` + `generation`；取消并同会话重开表单不改变这两者，旧 attempt 的 `cancelEdit()` 仍被当成当前表单 | 新增单调计数器 `formSeqRef` + `nextFormAttempt()`，`beginAdd`/`beginInsert` 用它生成 `editing.attempt`（原实现 `editing.attempt + 1` 在取消后 `editing` 为 null 会从 1 重新计数，与它本应超越的编号撞号）；`beginSave` 把 `attempt` 写进令牌（仅表单类写入带，删除/确认类留 `undefined` 以保持原有守卫）；`stillMine` 增加「令牌 attempt === 当前表单 attempt」 | `client-same-session-reopen.mjs` 由 FAIL 变 PASS；跨会话 `client-1112-late-reload.mjs` 仍 PASS |
| P2-1 | `describeCreateDifference` 先比子任务 status/evidence 才 `if (stored.partial) return`，而 v1 解析把未知字段填成 `pending/''`；从 live task 重建的 stored 侧未标 partial，`requestedStatus`/锚点被填空串严格比较 | 未知字段改用 `null` 表示；新增 `fieldKnown()` 与局部 `differs()`，**每一处**比较都跳过未知字段，并删除太晚的 partial 早退；`parseCreateSignature` 的 v1 分支子任务为 `status:null/evidence:null`、其余五项 null，v2 分支按行长度判定（早于四字段的 v2 行同样 null）；live-task 重建侧显式 `partial:true` 且 `requestedStatus/afterTaskId/beforeTaskId` 为 `null` | `host-legacy-gaps.mjs` 3/3；`host-1112-signature.mjs` 8/8 与 `host-1113-legacy-v1.mjs` 4/4 仍通过（真正的差异照旧被拒并点名） |

### 0.2 修复过程中自身引入并修正的问题

| 问题 | 表现 | 处理 |
|---|---|---|
| 报告版探针默认指向快照 | `host-legacy-gaps.mjs` 的 `PLUGIN` 默认是 `_eval/wp-1201-snapshot-1640/index.js`，直接放进回归集时「全绿」只证明快照没变，与当前源码无关 | 复制到 `wp-1201-probes` 后改为默认 live 源码，`TWP_HOST_PLUGIN` 保留用于指向快照 |
| 夹具靠跨目录相对路径 | `client-same-session-reopen.mjs` 原 `import '../../wp-1112-probes/c039-harness.mjs'`，套件一挪位置就断 | 夹具 `c039-harness.mjs` 复制到同目录，import 改 `./c039-harness.mjs` |

### 0.3 全量回归（0.3.13）

`twp-investigate/run-all-suites.mjs` 统一执行 **38 个套件**，结果 `TOTAL 38, PASSED 38, FAILED 0`，每个套件独立临时 `DSH_TASK_WINDOW_DATA_DIR`，并对探针类套件额外校验「必须出现 `PASS |`、不得出现 `FAIL |`」。

本轮新增 2 支探针（`wp-1201-probes`）。两支默认指向 live 源码；指向 0.3.12 冻结快照 `_eval/twp-1201-snapshot-1640` 时都会变红（`host-legacy-gaps` 0/3、`client-same-session-reopen` FAIL），证明它们在真的测这两个缺陷。

## 0-A. 0.3.12 改动（第十一次复评，历史记录）

原文保留如下。

## 0-A-1. 0.3.12 对 1101 报告的逐条复核（历史记录）

### 0.0 对 1101 报告的逐条复核结果

| 报告编号 | 严重度 | 判定 | 证据 |
|---|---|---|---|
| P1-1 宿主 `create` 幂等签名比较原始载荷、存储规范化结果，合法重放被误判冲突 | P1 | **已修复** | `host-1112-signature.mjs` 8 项：字符串子任务、首尾空白、含空项、超上限四种原样重放都 `ok:true` 且任务数仍为 1；改备注/改子任务文本仍被拒并逐字段点名。快照上 4 项 FAILED |
| P1-2 歧义 `add_subtask` 的迟到重读会清空另一会话正在编辑的表单 | P1 | **已修复** | `client-1112-late-reload.mjs`：A 的重读挂起期间切到 B 并输入草稿，放行后 B 表单与 `Draft in B` 仍在、B 无错误、只发出 A 一条 POST。快照上 `after=false, B draft after=""` |
| P3 签名用 `|` 拼接，标题含 `|` 时解析失败、差异说明退化 | P3 | **已修复** | `host-1113-legacy-v1.mjs` 4 项：含 `|` 标题的 v1 记录精确重放仍被接受；改完成标准时能报出 `subtask 1 doneWhen (stored "left|right", requested "DIFFERENT")`，不再出现 "stored only the title and subtask count"。快照上 3/4 |

### 0.1 逐条修复与证据

| 编号 | 根因 | 修复 | 探针证据 |
|---|---|---|---|
| P1-1 | 写入侧内联 map 做 trim/过滤/截断，签名侧把每个 sub 当对象读、不 trim/不过滤/不截断/不认字符串 | 抽出 `normalizeCreateSubtask` / `normalizeCreateSubtasks` / `canonicalCreatePayload` / `createPayloadSignature`，写入与比较都走同一条规范化；签名只描述规范化形状，**刻意不含解析后的任务状态**（它取决于会话是否已有 holder，签进去会让排队位置一移动就把合法重放判成冲突） | `host-1112-signature.mjs` 3/8 → 8/8；快照 4 项 FAIL |
| P1-2 | `recheckAdd` 先 `endSave(token)` 释放锁再 `await reloadChecked()`，之后的回落逻辑改的是**共享** `setEditing` / `setEditError` | 新增 `stillMine(token)`（会话 + generation 与 `viewRef.current` 一致），`recheckAdd` 改 `try/finally` 并在重读后复查；`saveAdd` / `removeTask` / `removeSubtask` / 确认提交 / 频率条同样补守卫 | `client-1112-late-reload.mjs` PASS；快照上 B 表单被清空 |
| P3 | 指纹 `${JSON.stringify(t)}|${JSON.stringify(d)}`，解析用 `indexOf('|')` | 指纹改单个 JSON 值；v1 行切分改为「逐个 `|` 候选、两侧都能 `JSON.parse` 成字符串才接受」；`describeCreateDifference` 改收已解析对象并标 `partial` | `host-1113-legacy-v1.mjs` 4/4；快照 3/4 |

### 0.2 修复过程中自身引入并修正的问题

| 问题 | 表现 | 处理 |
|---|---|---|
| 探针可能假绿 | `client-1112-late-reload.mjs` 末尾是无条件 `process.exit(0)`，即使 `result()` 判 FAIL 也返回 0 | 改为 `process.exit(verdict.pass ? 0 : 1)`；runner 的 `expect`/`forbid` 门槛保留作第二层 |
| 频率条仍在共享控件上写迟到响应 | 审计时发现 `cyclePreset` / `saveNormalEvery` 在 `await store.setNoticeFrequency(...)` 后直接写错误与草稿 | 两处都在 await 前取 `store.generation`，await 后比较再写 |

### 0.3 全量回归（0.3.12）

`twp-investigate/run-all-suites.mjs` 统一执行 **36 个套件**，结果 `TOTAL 36, PASSED 36, FAILED 0`，每个套件独立临时 `DSH_TASK_WINDOW_DATA_DIR`（不可能写真实 profile），并对探针类套件额外校验「必须出现 `PASS |`、不得出现 `FAIL |`」。

本轮新增 3 支探针（`wp-1112-probes`）：`host-1112-signature.mjs`、`host-1113-legacy-v1.mjs`、`client-1112-late-reload.mjs`。三支都用 `TWP_HOST_PLUGIN` / `TWP_CLIENT` 选择被测产物，因此同一批文件指向冻结快照 `_eval/twp-1101-snapshot-1536` 时全部 exit 1（4 FAILED / 1 FAILED / 表单被清空），证明它们在真的测这三个缺陷，而不是「什么都没跑」。

## 0-A. 0.3.11 改动（第十次复评，历史记录）

### 0.0 对 1001 报告的逐条复核结果

| 报告编号 | 严重度 | 判定 | 证据 |
|---|---|---|---|
| R-1「重新核对」锁可被取消绕过，重试产生重复子任务 | P1 | **已修复** | `lead-cancel-recheck.mjs`：重核态下「取消」不再解除冻结（按钮保留但只关闭表单、`recheckRequired` 不清除）；重开表单仍为「重新核对」且 POST 计数保持 1；重核成功落库则关表单、`hostSubtasks=1` |
| R-2 同名任务创建后表单挂到旧任务 | P1 | **已修复** | `lead-duplicate-title.mjs`：宿主 `create` 响应带 `createdTaskId`，表单挂到新任务行；另测缺失 `createdTaskId` 时用 id 集合 diff，候选多于一个则放弃展开、不发第二表单 |
| R-3 重核锁跨会话泄漏 | P2 | **已修复（比报告要求更强）** | `lead-recheck-leak.mjs`：B 会话表单不再被 A 的未决状态冻结；**且回切 A 能恢复原来的「重新核对」与「待核对」徽标**——报告只要求不污染，实测发现第一版实现顺手把 A 的记忆也丢了，已改为按「会话 → 任务」两层键存 |
| R-4 跨任务重开已完成子任务返回成功却被静默降级 | P2 | **已修复** | `lead-r4-holders.mjs` 8 项：`edit_subtask` / `set_subtask_status(in_progress)` / `check(in_progress)` 三处都在**改字段之前**检查会话持有者并拒绝，磁盘不变；`check(in_progress)` 对 completed 任务改为明确「已完成，无运行步骤」 |
| R-5 create 同键不同 payload 静默重放 | P3 | **已修复** | `lead-create-conflict.mjs` 7 项 + `lead-create-edge.mjs` 4 项：逐字段点名「存储值 vs 请求值」；旧记录无指纹时用磁盘上该键创建的任务现场比对，不再静默成功 |

### 0.1 逐条修复与证据

| 编号 | 根因 | 修复 | 探针证据 |
|---|---|---|---|
| R-1 | 未决重核只用组件级 `recheckRequired` 表达，`cancelEdit()` 直接 `setRecheckRequired(false)` 并清空 requestId，随后 `beginAdd` 发新键 | 冻结状态改由 `unresolvedAdds` 承载，取消只关表单不清冻结；主按钮在冻结期为「重新核对」且只重读不发 mutation | `lead-cancel-recheck.mjs` 全绿；基线 3 项 FAIL |
| R-2 | 成功后按 `title` 回找任务，同名取到第一项（旧任务） | 宿主 `create` 返回 `createdTaskId`；客户端优先用 id，缺失时用创建前 id 集合作差并要求唯一 | `lead-duplicate-title.mjs` 全绿；基线表单挂在 row0（旧任务） |
| R-3 | 冻结态是 TaskDock 组件 state，会话切换只清了编辑/草稿/错误，漏了它；补清后又把原会话记忆一并抹掉 | 改为 `unresolvedAdds[sessionId][taskId]` 两层键，派生「当前会话切片」供读/写/清，切换时不整体重置 | `lead-recheck-leak.mjs` 双向断言；基线报 B 被污染 + 回切 A 不恢复 |
| R-4 | 会话持有者守卫只覆盖 `target.status === 'pending'`，`edit_subtask` 重开路径完全无守卫；先写入 `in_progress` 再由 `ensureActiveSubtask` 降回 `pending` | 新增 `stepHolderConflict()`，按目标状态选动词（start/resume/reopen）并在修改前拒绝；`check` 对 completed 单独给出「已完成」拒绝，排队任务保留「checkpoint 未记录」这条后果说明 | `lead-r4-holders.mjs` 8 项 + `lead-positive-paths.mjs` 5 项（防过度拦截）；基线 3 项 FAIL |
| R-5 | 只比较布尔 `signatureKnown`，无指纹时走重放成功分支；有指纹时消息只给一句笼统描述 | 新增 `parseCreateSignature` 逆解指纹与 `describeCreateDifference` 逐字段差分；旧记录用磁盘任务现场构造存储侧 | `lead-create-conflict.mjs` 7 项 + `lead-create-edge.mjs` 4 项；基线各 3 项 FAIL |

### 0.2 修复过程中自身引入并修正的问题

| 问题 | 表现 | 处理 |
|---|---|---|
| R-4 文案改过头 | 把排队任务的 `check` 拒绝也改成 `Cannot start ...`，旧套件 `probe-single-active.mjs:143` 的 `/queued behind/` 断言失败 | 判断为「不是纯断言过期」：旧消息含「本次 checkpoint 未记录」这一关键后果。保留排队专用文案，仅 `check` 对**已完成**任务改用新文案 |
| R-3 修一半 | 为挡住 B 的污染加了 `setUnresolvedAdds({})`，等于把 A 的未决写入也丢掉 | 改为按会话键存储，探针增加「回切 A 恢复」断言，防止只满足报告字面要求 |

### 0.3 全量回归（0.3.11 当时）

`twp-investigate/run-all-suites.mjs` 统一执行 **33 个套件**，结果 `TOTAL 33, PASSED 33, FAILED 0`，每个套件独立临时 `DSH_TASK_WINDOW_DATA_DIR`（不可能写真实 profile），并对探针类套件额外校验「必须出现 `PASS |`、不得出现 `FAIL |`」——JSDOM 探针打印失败行仍 exit 0，只看退出码会误报绿色。

本轮新增 7 支探针（均在 `twp-1010-probes`）：`lead-cancel-recheck`、`lead-duplicate-title`、`lead-recheck-leak`、`lead-positive-paths`、`lead-create-conflict`、`lead-create-edge`、`lead-r4-holders`。

1001 报告指定的修复后必跑项：本轮 12 个适配套件全绿；`lead-cancel-recheck`（期望不再发第 2 个 POST）、`lead-duplicate-title`（期望表单挂新 id）、`c039\lead-recheck-leak`（期望 A/B 互不影响且回切可恢复）、`host-1010-probe` 的跨任务冲突段（期望 `ok:false` 且状态不变）全部满足。

## 0-A. 0.3.10 本轮改动（第九次复评）

> 以下为历史记录，保留原判定：0.3.9 复评报告的 3 个 P1 与 5 个 P2 已全部修复（26/26 回归）。其中 R-1/R-3/R-4 相关路径在 0.3.11 被第十次复评再次发现残留，已在本报告第 0 节闭环。

### 0.0 对 0901 报告的逐条复核结果

| 报告编号 | 判定 | 证据 |
|---|---|---|
| P1-1 同一任务可持久多个 `in_progress` 子任务 | **已修复** | `probe-single-active.mjs`：create 带两个 active 只留一个、`edit_subtask` 重开被拒且完成标准不变、`set_subtask_status` 启动第二 active 被拒、旧数据多 active 读入即修复 |
| P1-2 幂等账本载入只取前 5000 条 | **已修复** | `probe-p12-ledger.mjs`：createKeys 5200 条与每任务 requestKeys 5200 条均完整读回，重放最新键不重复建任务/不复活子任务；40 键往返不丢 |
| P1-3 add 响应丢失+重核失败后仍可改名重试 | **已修复** | `probe-p13-lock.mjs`：重核失败后输入框 `disabled=true`、主按钮变「重新核对」、`postCount` 保持 1；点「重新核对」后确认落库则关表单，`hostSubtasks=1` |
| P2-1 steer 失败回滚硬编码 `needs_review` | **已修复（范围比报告大）** | `probe-p21-steer.mjs`：seed `status=pending`、`reviewRequired=false`，steer 抛错后磁盘 deepEqual 回前像；把回滚改回旧写法后同一探针变红（`afterStatus=in_progress`） |
| P2-2 `set_subtask_status`/`check(in_progress)` 不预检 holder | **已修复** | `probe-single-active.mjs` P2-2：排队任务上 `check(in_progress)` 被拒，现有 holder 不受影响 |
| P2-3 `set_status(holder,'pending')` 不停 active 子任务 | **已修复** | `probe-single-active.mjs` P2-3：暂停 holder 后下一个任务被提升为 in_progress，不再全部饥饿排队 |
| P2-4 A 的在途保存失败提示落到 B 的表单 | **已修复** | `c039-probe-session.mjs`：切到 B 后 A 的 500 失败不再显示，`errorAfter=""`，B 草稿保留、POST 仍只 1 条 |
| P2-5 任务级「更多」菜单无 role/aria/焦点/Esc | **已修复** | `probe-p25-menu.mjs`：`role=group`、`aria-label="任务操作"`、6 个按钮、焦点落在 BUTTON；Esc 后菜单与触发器均关闭 |

### 0.1 逐条修复与证据

| 编号 | 根因 | 修复 | 探针证据 |
|---|---|---|---|
| P1-1 | `ensureActiveSubtask` 见到任一 `in_progress` 就早退；`create`/`edit_subtask`/`set_subtask_status` 无单任务单 active 预检；`reconcileTurnEnd` 只取第一个 active | 建立「单任务至多一个 in_progress 子任务」不变量：`create` 归一化传入子任务状态，`edit_subtask` 重开第二项被拒，`set_subtask_status` 启动第二项被拒，读入时修复历史多 active 数据 | `probe-single-active.mjs` 6 项（P1-1a/b/c/d 与 P2-2/P2-3）全过 |
| P1-2 | `normalizeSubtaskKeys`/`normalizeCreateKeys` 在**载入**时按 5000 计数 `break`，静默丢弃最新键 | 载入不截断，键全部读回；上限只在写入端做确定性淘汰，且永不淘汰墓碑 | `probe-p12-ledger.mjs` 3 项；对照冻结快照 0.3.9 同一探针报 `replay of ck-5199 must not create a second task; got 2` |
| P1-3 | 重核失败只 `setEditError` 就 return，不锁表单；改标题即清 requestId 换新键，绕过幂等 | 新增 `recheckRequired` + `formLocked`；重核失败冻结标题/完成标准/主按钮，主按钮变「重新核对」且只重读不发 mutation；`editDraft` 在锁定时直接 return（jsdom 的 `setValue` 绕过 `disabled`，只靠 disabled 会让草稿与提交内容静默分叉） | `probe-p13-lock.mjs` 2 项：`inputDisabled=true`、`primaryLabel="重新核对"`、`postCount=1`；解锁后 `uniqueRequestIds=1`、`hostSubtasks=1` |
| P2-1 | 失败回滚只记住 `resumed` 布尔，一律写 `needs_review`；不恢复 `reviewRequired`/子任务状态 | `maybeContinueTurn` 在 `continuationTarget` 之后快照 `{status, reviewRequired, updatedAt, subtasks[]}`，两处失败分支改为整形状 `restoreBefore()`；只在真的发生过变更（`mutated`）时回滚 | `probe-p21-steer.mjs`；变体对照（旧回滚）变红 |
| P2-2/P2-3 | holder 预检只在 `set_status` 的部分分支 | 在 `set_subtask_status`/`check(in_progress)` 修改字段前做与 `set_status` 一致的 holder 预检并拒绝；`set_status` 离开执行态时把 active 子任务规范退回 pending 并触发提升 | `probe-single-active.mjs` P2-2/P2-3 |
| P2-4 | 保存回调只判断是否仍是当前保存者，未比对 session/generation；B 的新表单复用了全局 `editError` | 新增 `viewRef`（每次渲染写入当前 `{sessionId, generation}`），`saveIdle`/`endSave` 与它比对。**关键**：`store` 是每会话一个对象，闭包捕获的 A 的 store 其 `sessionId` 永不变化，与 `store.sessionId` 比对永远为真 | `c039-probe-session.mjs`：修复前 `[DBG] mine=true storeSid=SESSION_A`，修复后 `mine=false`，`errorAfter=""` |
| P2-5 | 任务级菜单未复用子任务菜单的可访问性处理 | 容器补 `role="group"` + `aria-label` + 首项 `ref` 焦点（`dataset.twpTaskFocused` 防重复抢焦点）；新增 `taskMenuFor` 的 Esc effect（置于 `taskPendingDelete` 声明之后） | `probe-p25-menu.mjs` 2 项 |
| 附带 | 任务 `create` 的幂等键缺少「载荷变了就换键」逻辑（`add_subtask` 有） | 新增 `lastTaskCreateSent`，比对 `{title, notes, placement}` 签名；变化即换新键 | `c039-probe-recovery.mjs` 由 2 PASS/1 FAIL 变为 3 PASS/0 FAIL：两次 create 得到**不同** requestId |

### 0.2 修复过程中自身引入并修正的问题

- P2-5 的 Esc effect 最初写在 `taskPendingDelete` 声明**之前**，触发 TDZ 风险；移到声明之后。
- `probe-p21-steer.mjs` 第一版误以为续跑挂在 `turn/end` 或 `session/event`，实际挂在 `agent/turn-stopping`（`index.js` 的 `ctx.on('agent/turn-stopping', ({ agent }) => ...)`），且 `reviveStalledSession` 的候选排除 `needs_review`。改为直接 seed「`status=pending` + 一个 `in_progress` 子任务」这一真实可达形状。
- 对照变体最初用 PowerShell `Get-Content -Raw`/`Set-Content` 改写 `index.js`，PowerShell 5 默认按 ANSI 读、按 UTF-8 写，把中文注释读成乱码，写出后语法错误（`missing ) after argument list`）。改用 Node 以 `utf8` 读、只替换最后一处、`utf8` 写，变体才可运行。教训：改写含中文的源码一律用 Node/`-Encoding utf8`，不要用 PowerShell 默认编码往返。
- `run-all-suites.mjs` 最初只校验 exit 0。JSDOM 探针会用 `result()` 打印 `FAIL |` 但脚本本身 exit 0，于是「有失败断言」的套件会被报成绿色。现在对探针类套件同时校验必须出现 `PASS |`、不得出现 `FAIL |`。另：新增探针目录名是 `twp-0390-*`，runner 首版误写 `wp-0390-*`，报 6 个 `missing`。

### 0.3 全量回归（0.3.10）

`run-all-suites.mjs` 统一执行 **26 个套件**，结果 `TOTAL 26, PASSED 26, FAILED 0`（exit 0）。清单同时覆盖历史宿主套件与本轮新增探针，且对探针类套件额外校验「必须出现 `PASS |`、不得出现 `FAIL |`」——因为 JSDOM 探针用 `result()` 打印失败行但脚本仍 exit 0，只看退出码会把带失败断言的套件报成绿色。

- 历史宿主套件 18 个：`test-031-fixes`、`test-autocontinue`、`test-contract`、`test-data-layer`、`test-holder`、`test-ledger-map`、`test-lifecycle`、`test-migration`、`test-numbering`、`test-p04-tombstone`、`test-pending-consistency`、`test-preset-identity`、`test-scheduled`、`test-state`、`verify-16-a11y`、`verify-16-confirm-arrival`、`verify-16-confirm-happy`、`probe-review-open-items`。
- 0901 复评新增宿主探针 2 个：`probe-single-active`（6 项不变量）、`probe-p12-ledger`（3 项账本）。
- 本轮新增宿主探针 1 个：`probe-p21-steer`。
- 本轮新增客户端探针 5 个：`c039-probe-a11y`（10 项）、`c039-probe-recovery`（3 项）、`c039-probe-session`、`probe-p13-lock`（2 项）、`probe-p25-menu`（2 项）。

真实浏览器 e2e 在 0.3.9 上重跑：`probe-e2e-numbering`（编号重排，含 十二）、`probe-e2e-states`（折叠/展开/清空/换会话保高度）、`probe-e2e-drag`（含窗口缩小回收）、`probe-e2e-p17b`（删除失败错误归属且折叠态可见）均 exit 0；本轮改动不触碰这些路径，未重跑。

`probe-e2e-p14.mjs` 在 0.3.9 上 exit 1，属**断言过期**：它断言删除失败出现 `1` 个 `.twp-inline-error` 且该节点**不在任何任务行内**（`rowIndex === -1`），即 0.3.8 之前的全局横幅行为；0.3.8 起错误有意改成按任务归属（`.twp-edit-error` + `data-twp-delete-error`），`p17b` 是这一行为的当前探针并通过。p14 的 P1-4 断言（键盘调高后重挂载保持 `sized`）仍然有效；该文件不应再计入回归，见第 5 节。

## 0. 0.3.8 本轮改动

报告：`_eval/twp-0701-review-report.md`。

### 0.1 逐条修复与证据

| 编号 | 问题 | 修复 | 探针证据 |
|---|---|---|---|
| P0-1 | 同一会话出现两个 `in_progress` 子任务 | `create`/`add_subtask`/`set_subtask_status` 三路统一走单活跃约束；手工把排队任务设为进行中直接拒绝 | `diag-p0.mjs`：修复前 `in_progress=2 -> 任务A,任务B`；修复后 `=1 -> 任务A`，任务B 排队 `pending` |
| P0-1b | 绕过约束的第四条路径 | `set_subtask_status` 在写状态前检查同会话是否已有他人持有当前步骤，有则 `fail` | `diag-rest.mjs`：`in_progress` 任务数=1 |
| P0-4 | 删除任务后墓碑/账本残留 | 删除时同步清理 create 账本与墓碑，避免重放复活 | `test-p04-tombstone.mjs` 2/2 |
| P0-5 | `create` 幂等 | 客户端每次新建生成 `requestId`，Host 落盘账本（7 天 / 200 条）命中即返回原任务 | `diag-open-items.mjs` P0-5 转 OK |
| P1-1 | schema 与工具描述不一致 | `action.enum` 补 `edit_subtask`；描述改掉 “most recently touched” 与 “中断即 cancelled” | `diag-rest.mjs`：`edit_subtask=true requestId=true normalEvery=true`，两处过时描述 `=false` |
| P1-2 | scheduled 被 `add_subtask` 降为 `pending` 卡死 | 定时任务保持 `in_progress`，只补子任务 | `diag-open-items.mjs` P1-2 OK |
| P1-3 | 通知频率接受 `3.9`/`'3'`/`true` | 改为严格整数校验 1–50 | `diag-open-items.mjs` P1-3 转 OK |
| P1-4 | 键盘调高后重挂载丢 `sized` | `storeListSized()` → `storeListSized(true)` | 客户端静态接线探针 |
| P1-5 | `edit_subtask` 清确认但不重算派生状态 | 清确认后调用 `refreshReviewRequired`/`applyDerivedStatus`/`ensureActiveSubtask`；改已完成项的 `doneWhen` 会重新打开它 | `diag-open-items.mjs` P1-5 转 OK |
| P1-6 | `confirm` 采信客户端 `optionId` | Host 校验 `optionId` 必须在 `OPTION_IDS` 内且任务确实待确认 | `diag-open-items.mjs` P1-6 OK |
| P1-7 | 删除失败的错误串到全局 | 客户端按任务 id 归属错误条 | 客户端静态接线探针 |
| P2-3 | 文档/包停留在旧版本 | 版本升 `0.3.8`，README/DELIVERY 更新，重建 zip 与 `.sha256` | 本文件与 zip 校验 |

### 0.2 新增：自动续跑

根因：计划还有 `pending`/`in_progress`，但 DSH 的 agent loop 在 `agent/turn-stopping` 之后若无 next-step 就 `break`，轮次正常收口。

实现：监听 `agent/turn-stopping`，仍有未完成子任务时用 `agent.steer()` 注入 `AUTO-CONTINUE` 提醒，带任务/子任务 id、`doneWhen` 与下一步工具参数；`needs_review`/待确认/已完成/已取消不续跑；单轮上限 8 次，到顶写入 `nextAction` 说明原因；预算按轮重置；`autoContinue: false` 可关。

契约已对照真实 DSH 源码：`agent.id === agent.session.id`（`dsh-agent/lib/index.js:672` 硬断言）、`steer(input)` 等价 `send(input,'next-step',true)`（`dsh-agent-loop/lib/index.js:608-610`）、`inbox.splice('next-step', Infinity, 0, [message])`（同文件 602 行）。

证据：`test-autocontinue.mjs` 10/10。

### 0.3 六条需求对照（用户原话拆解）

用户原话：「任务列表的作用除了让用户跟踪掌握任务进度，还是让用户实时修正补充调整任务，更是让大模型依据任务列表执行任务，同时大模型也可以根据实际情况更新更合理的任务列表（你不更新，用户怎么知道你在执行什么任务），但最终的执行都是依据任务列表顺序来，达到任务列表和执行过程实时对应同步。」

拆成六条，每条都有实现位置与可复现证据：

| 需求 | 实现 | 证据 |
|---|---|---|
| ① 用户跟踪进度 | 任务行显示 `done/total`、状态徽标、当前子任务 `doneWhen` 与证据；折叠态仍显示进度与待复核标记 | `test-contract.mjs` 1「user sees exactly one current subtask」；三个真实浏览器 e2e（编号/状态/拖拽） |
| ② 用户实时修正补充调整 | 面板内可增/改/删任务与子任务，走 HTTP `/action` 同一通道；`edit_subtask` 保留进度、改 `doneWhen` 会重新打开已完成项；删除为两段式（先 arm 再确认）防误删 | `test-contract.mjs` 2「user can add/edit/remove plan items in real time」；`probe-e2e-p17b.mjs` 走真实行菜单完成两段式删除并验证错误归属 |
| ③ 模型依据列表执行 | 系统提示要求先 `list`、按子任务逐个 `check`；轮末还有未完成子任务时 `agent/turn-stopping` 注入 `AUTO-CONTINUE` 继续本轮，不再提前收口 | `test-contract.mjs` 3「unfinished plan is not closed at turn end」；`test-autocontinue.mjs` 10/10（含用户报的 `needs_review` 仍有 pending 场景） |
| ④ 模型更新列表可见 | 每次 `create`/`add_subtask`/`edit_subtask`/`check` 都写盘并推高 `updatedAt`；客户端 1 秒轮询用 `rev` 短路拉取 | `test-contract.mjs` 4「model can update the list and the user sees it」；`test-state.mjs`（`rev` 命中返回 89B 且不含 tasks） |
| ⑤ 按列表顺序执行 | 单活跃约束：`create`/`add_subtask`/`set_subtask_status` 都不制造第二个 `in_progress`；`check` 只能针对当前子任务；排队任务等持有者结束再接管 | `test-contract.mjs` 5「subtask order is enforced」、6「queued task does not run ahead of the active one」；`diag-p0.mjs` 修复前 2 → 修复后 1 |
| ⑥ 列表与执行实时同步 | 非任务工具结果后注入自状态 notice，点名当前子任务、`doneWhen`、证据与是否 overdue；状态变更时立刻再注入一条 | `test-contract.mjs` 7「notice tracks the running subtask and flags an overdue self-check」 |

「还有任务没完成，为什么会话结束了」这一条对应的真实 bug 已修：轮末收口由 `agent/turn-stopping` 拦截（见 0.2），并且 `needs_review` 且仍有 pending 的场面也会续跑。

### 0.4 全量回归（0.3.8）

10 个套件全部 exit 0：`test-data-layer`(6)、`test-lifecycle`(9)、`test-state`(1，1171B→89B)、`test-contract`(7)、`test-autocontinue`(10)、`test-p04-tombstone`(2)、`test-migration`(4)、`diag-p0`(1)、`diag-open-items`(5/5)、`diag-rest`(2/2)、`verify-stale-probes`(2/2)。

真实浏览器 e2e（headless Chrome + 真实 React 18 + 真实 `client.js`，CDP 读回 DOM）：`probe-e2e-numbering`（编号重排）、`probe-e2e-states`（折叠/展开/清空/换会话保高度）、`probe-e2e-drag`（1/2/20 行、上下限、窗口缩小回收）、`probe-e2e-p14`（键盘调高后重挂载保持 `sized`）、`probe-e2e-p17b`（删除失败错误归属且折叠态可见）。

`diag-requirements*.mjs` 是已被取代的迭代探针，其 FAIL 为断言过期，见第 5 节。

## 0.5 0.3.7 修复

用户要求新增任务编号与子任务编号；同时反复报告「新任务一直是待开始」「会话几次中途停住，这个 bug 解决了没有」。

### 0.5.1 编号：只由位置推导，不写进数据

| 项 | 做法 | 理由 |
|---|---|---|
| 任务编号 | 任务行渲染时按当前顺序取索引，输出 `一、`、`二、`、`三、` | 存字段就要在插入/删除/拖动后同步维护，一旦漏改就会出现编号与位置不一致；位置推导天然重排，且无需数据迁移 |
| 子任务编号 | 父任务序号 + 子任务序号，输出 `1.1`、`1.2`、`2.1` | 同上；父任务重排时子任务编号自动跟随 |
| 语言 | 中文用汉字数字，英文用 `1.` / `1.1` | 跟随已有 i18n，不硬编码 |
| 工具文本 | `renderToolValue` 用同一套推导，输出 `- [completed] 一、标题 …` 与 `  - 1.1 [completed] 标题 …` | 智能体读到的编号必须和界面一致，否则「让用户看第 3 项」会指错 |

实现中同时修掉一个真实缺陷：中文数字 `110` 原来输出「一百十」，正确是「一百一十」。现在 `rest < 20` 时补「一」，已验证 10/11/15/19/20/99/100/101/105/110/111/119/120/199/200/999 全部正确。

### 0.5.2 排队任务永久卡「待开始」——这才是会话「停了」的原因

用户看到的是两个症状，实际是同一个根因。

`add_subtask` 中有一段排队逻辑：当同会话已有别的任务持有当前步骤时，新任务被设为 `pending`（界面显示「待开始」）。这本是正确语义，但**没有任何代码会把它唤醒**：

- `reconcileTurnEnd` 遇到 `pending` 且无活跃子任务的任务直接 `continue`；
- `activeTaskForSession` 的筛选条件只认「有活跃子任务 / 待复核 / 待确认 / 定时进行中」，跳过卡住的 `pending`。

于是任务永久停在「待开始」，插件认为当前没有任何任务在跑，**不再注入自我状态提示**，会话就此看起来停住。用户几次遇到的「中途停住」正是这个机制。

修复：新增 `promoteQueuedTasks()`，保证每个会话始终恰好有一个任务持有当前步骤；持有者结束（完成/取消）时，按创建顺序把当前步骤交给排队中的最早任务。调用点在 `initializeState`（加载即自愈历史遗留数据）、`snapshot()`（读取前）、`reconcileTurnEnd`（轮末）、`turn/start`（轮初）。显式指定 `status:'pending'` 仍被保留，排队语义不变，只是队列不再失去持有者。

**附带教训（已写入流程）**：此前我改完代码后只在临时数据目录副本上验证，而运行中的 Host 并未真正重载（`plugin_manager set_plugin` 返回 `application: applied` 但 `changed: false` 表示没有重启进程），于是「测试全绿」与「线上仍旧卡住」并存，导致我错误地宣布已修复。判定是否生效必须看运行中进程的真实数据，而不是副本上的测试结果。

### 0.5.3 证据

- `probe-e2e-numbering.mjs`（headless Chrome + 真实 React 18.3.1 + 真实 `client.js`，CDP 读回 DOM）8/8：初始 `["一、任务甲","二、任务乙","三、任务丙"]`、子任务 `["1.1","1.2","2.1","2.2","2.3","3.1"]`；中间插入后 `["一、","二、","三、","四、"]` 且子任务重排 `1.1..4.1`；删除第 1 项后 `["一、","二、","三、"]` 无空缺；12 项显示到「十一、十二、」；console 错误 0。
- `test-numbering.mjs`（Host）：前插、删除、子任务编号、中文数字边界。
- 回归：`probe-e2e-drag.mjs` ROWS=1/2/20 全通过、`probe-e2e-states.mjs` 通过、`probe-grip.mjs` 通过；Host 侧 `test-031-fixes` / `test-data-layer` / `test-lifecycle` / `test-migration` / `test-preset-identity` / `test-scheduled` / `test-state` 全通过。
- 线上数据：`tasks.json` version 5、12 个任务，**仍卡在 `pending` 且有子任务的任务数为 0**，卡住的任务已自动转到 `in_progress`。

## 0.6 0.3.6 修复

用户报告两次："任务弹窗上拉窗口怎么现在又不行了"、"有时候行但很卡"。

| 问题 | 根因 | 修复 |
|---|---|---|
| 任务少时上拉完全没反应 | `.twp-inline-list` 只设 `max-height`（`maxHeight: listHeight+'px'`），而 **max-height 只能封顶、不能撑高**。任务只有一两行、自然高度低于拖柄值时，把上限拉大不产生任何视觉变化 | 区分 unsized/sized：未拖动时值只是上限（贴合内容）；一旦拖动即写入真实 `height`，既可拉高也可压低，并用 `data-twp-list-sized` 标记 |
| 往下拖反而变高 | 下限是 96px，而一两行的列表自然高度只有 48px | 新增 `LIST_FLOOR_PX = 48`，`clampListHeight` 与 Home 键都改用它 |
| 拖动过程很卡、有时会弹回 | 每个 `pointermove` 都 `setListHeight`，重渲染整张任务表；且 1 秒状态轮询重渲染时用上次已提交值覆盖实时高度 | 拖动期间直接写 DOM（`applyListBox`），松手才提交一次状态；并加无依赖 `useEffect` 在每次渲染后重放实时高度，使轮询无法抢占 |
| 矮窗口下拖柄被顶出屏幕、再也拖不动 | 大窗口拖出的高度超过矮窗口上限，面板顶部连拖柄一起跑到视口外 | `resize` 监听里自动 clamp 到新视口上限并持久化 |

### 0.6.1 证据（真实浏览器 + 真实 React + 真实鼠标）

新增三组探针，均在 headless Chrome 里加载真实 `client.js`、React 18.3.1 UMD，用 CDP `Input.dispatchMouseEvent` 发真实鼠标事件，读真实 `getBoundingClientRect()`：

- `probe-layout-harness.mjs`：把真实 CSS 注入静态页，2 行任务时 maxHeight 设 96/180/240/320 而列表恒为 48px、面板恒为 99px（复现失效）；20 行时正常。修后 sized 模式下 2 行任务 48→96→180→240→320 逐级变高，面板 99→147→231→291→371。
- `probe-grip.mjs`（jsdom，25 项）：新增"拖动前只有 cap / 拖动后变成真实 height / 双击回到贴合内容"三项断言；并用 `MutationObserver` 证明拖动全程 rows 被改动次数为 **0**。
- `probe-e2e-drag.mjs`（真实浏览器，1/2/20 行各跑一遍）：初始 panel 257 → 上拖 140px 得 panel 397、list 320、`sized=1`、`storedSized=1`；下拖 100px 得 panel 297；双击回到 sized=0、panel 257；再拖到 340 后 `Page.reload` 高度完整存活；拖到底停在 48px、面板仍可见；拖到顶 clamp 到视口上限 499；窗口从 900 缩到 520 后自动从 499 收窄到 322 且拖柄 `gripHit=true`。全程无 page error。
- `probe-e2e-states.mjs`（真实浏览器，11 项）：折叠后 stored 保留、展开精确还原 320px、再拖到 380；清空任务不崩溃且记忆保留；重新灌任务自动套用 380→430；切换会话沿用 430 并可继续拖到 470。

**为什么之前的测试没发现**：`probe-grip.mjs` 跑在 jsdom，所有高度恒为 0，只断言 `style.maxHeight` 与 localStorage，从不测量真实高度——所以"拖动 140px 设置 320px"一直"通过"，而用户看到的是列表纹丝不动。本轮补上了真实布局这一层。

## 0.7 0.3.5 修复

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

对当前 0.3.14 源码快照运行（SHA-256 全值）：

| 文件 | SHA-256 |
|---|---|
| `index.js` | `b4e20e7fda1d02c0eb3a9c286bb115bf621c34ac603b23abdc9ff2cf7e09a69e` |
| `client.js` | `a940f7c60b0d3dec20ed07118b76f708731499f7d15ad17042df9d872aada6c2` |
| `package.json` | `12286d67f55ef1c258c35b70bc9e9c785887cc70d898af4b7e66149936f22a11` |

下表为历史各轮修复对应的套件与覆盖（0.3.14 全量清单见第 0.3 节，共 41 个套件全绿）：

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

- `plugin_manager set_plugin` 返回 `application: applied`；Host 已热加载 0.3.14 源码（未重启进程）。
- 实际数据目录：`<profile-dir>/plugin-data/task-window-popup/tasks.json`（数据版本 5，含 `settings.noticeMode`、`noticeEvery`、`normalEvery`、`noticePreset`）。
- legacy 文件 `<home>/.dsh/task-window-popup/tasks.json`（version 3）保留为回滚备份。
- 注意：客户端改动需要刷新一次 Web 页面才能看到新 UI；本轮 `client.js` 的改动只涉及迟到响应的会话归属判定（`stillMine` 与 generation 比较），不改变 DOM 结构。

## 4. 与历史交付包的差异

`task-window-popup.zip` 已重建为 0.3.14，SHA256 见 `task-window-popup.zip.sha256`。0.3.0–0.3.13 的旧包都不再对应本源码。

## 5. 陈旧探针说明

`probe-e2e-p14.mjs`（`_eval/twp-0701-tests/`）在 0.3.9 上 exit 1，是断言过期而非插件缺陷：它要求删除失败的错误出现在任务行之外（`.twp-inline-error`、`rowIndex === -1`），即 0.3.8 之前的全局横幅；0.3.8 起错误按任务归属。替代探针为 `probe-e2e-p17b.mjs`（删除失败错误归属）、`live-p038-05-delete-error-scope.mjs` 与 `verify-16-a11y.mjs` 的相关断言，均通过。该文件的 P1-4 部分（键盘调高后重挂载保持 `sized`）仍有效。

`probe-append-render.mjs`、`probe-diag.mjs`、`probe-notice-policy.mjs`、`probe-r3-client.mjs` 四个探针断言的是此后被**有意改动**的行为，已移入 `_eval/twp-0304-tests/_superseded/` 并在该目录 `README.md` 中逐条记录替换关系，不再计入回归：

- `probe-append-render.mjs`：期望值是 0.3.0 重复渲染 bug 的计数（"底部追加 2 个表单"）；0.3.1 修复后空任务默认不自动展开新建表单。替代品 `probe-append-render-r1.mjs`（13/13）。
- `probe-diag.mjs`：临时诊断脚本，依赖已移除的模块级 `tool` 导出。替代品 `probe-r6residual-host.mjs`、`probe-r6-boundary.mjs`。
- `probe-notice-policy.mjs`：断言提示词含固定文案 `every 3 tool calls`，档位化后已移除。替代品 `test-preset-identity.mjs`、`probe-notice-rate.mjs`。
- `probe-r3-client.mjs`：断言源码字面量 `addRequestId.current = 'add_'`，0.3.3 起改由 `newAddRequestId()` 统一生成。替代品 `probe-r3-ambiguous-add.mjs`、`probe-r6-boundary.mjs` 的 R3 段。

`inspect-new-session.mjs` 是会话日志解压脚本，硬编码了一个已不存在的 session 快照路径，与插件代码无关，不属回归范围。

`diag-requirements.mjs` 与 `diag-requirements2/3/4.mjs` 是 12-29 当天写的迭代探针，已被 `test-contract.mjs` + `diag-open-items.mjs` + `diag-rest.mjs` + `verify-stale-probes.mjs` 取代，单独运行时会报 2 条 FAIL，均为断言过期而非插件缺陷：

- R2a「子任务顺序强制」：旧探针只认 `throw`；0.3.5 起拒绝通过 `ok:false` + `message` 返回（工具协议要求可读失败而不是异常）。`verify-stale-probes.mjs` 重跑同场景：`ok=false`，`message` 为 `Self-check must target the active subtask "s1"`，且 s3 仍 `pending`、s1 仍 `in_progress`。
- R7「计划不足提示」：旧探针在手动任务会话里等 `PLAN INCOMPLETE`；该提示只出现在定时任务自己的会话。`verify-stale-probes.mjs` 用单条提醒建卡后在定时会话读到 `PLAN INCOMPLETE: add at least 3 subtasks with doneWhen before doing more work.`
- `diag-requirements2.mjs` 的 `req.writeHead` 报错是探针桩缺 `res` 对象（不是 Host 代码）；`diag-requirements3/4.mjs` 的 `HTTP create 400` 是探针桩缺 `async *[Symbol.asyncIterator]()`，`diag-requirements5.mjs` 补上后 4/4 全过，`test-contract.mjs` 也用同一正确桩。

结论：这 5 个脚本不再计入回归，替代关系记录在此，避免以后误判为回归失败。

## 6. 已知限制

1. 证据仍只校验非空，不能验证真实性；关键任务需用户或独立验证器确认。
2. 待确认/待复核任务跨轮保留，极端情况下会累积；可 `delete`，后续可加自动归档。
3. 多个 Host 同时写同一 profile 仍可能后写覆盖（无跨进程锁）。
4. 客户端 UI 的自动化覆盖分两层：headless Chrome 加载真实 React 与真实 `client.js`、读回真实 DOM（编号、状态、拖拽、错误归属），以及 JSDOM 断言可访问性与确认弹窗行为。两者都不是人工的像素级手感验收，真实鼠标的手感仍需一次人工确认。
5. notice 节流基于调用计数，长任务里仍会有周期性注入；需要彻底静默可选 `off`。六档的间隔是固定的（7/5/3/2），只有“默认”档开放自定义 1–50。
6. `/state` 的 revision 以全局 `updatedAt` 为准，其他会话写入会让当前会话多刷新一次。
7. 幂等账本**没有容量上限**：键按请求 id 存进 map，只有显式删除或清空才移除，因此不存在「重放一个很旧的键被当作全新请求」的窗口。代价是账本随增删次数线性增长（每键一条小记录）；若将来需要淘汰，必须同时保证「已落盘项全部可读回」且永不淘汰墓碑，不能像 0.3.9 那样在载入时截断。
8. 旧记录（`placementKnown:false`）只比较 title 与 doneWhen，位置差异被有意忽略；这是为了不把历史数据判成冲突，代价是这类记录的位置无法通过重放纠正。
9. 歧义失败检测依赖客户端能成功 `refresh()`；若刷新也失败，客户端会保留"可能已保存"的提示而不谎报成功，需要用户自行核对任务条。
10. `set_notice_frequency` 的白名单是运行时校验，不是类型系统约束；`/action` 与工具入口共用同一套检查。
11. 重核冻结态按「会话 → 任务」两层键存在内存里，不落盘：刷新页面或重启 Host 后，未决的「待核对」会丢失，此时只能靠用户自己核对任务条。冻结的目的是防止同一次未知结果被重复提交，而不是跨重启的幂等保证——后者由宿主账本承担。
12. 同名任务兜底用了「创建前 id 集合 diff」，它要求两次快照之间没有**其他会话**插入任务；若有，候选会多于一个，客户端选择放弃展开（不猜），代价是这一次新建任务后需要手动展开。

## 7. 交付清单

- `task-window-popup/`：源目录（index.js、client.js、package.json、cordis.patch.yml、locale、icon.svg）
- `README.md`：使用 / 数据 / 兼容 / 性能 / 工具 / 验证 / 限制
- `DELIVERY_CHECK.md`：本报告
- 回归清单：`twp-investigate/run-all-suites.mjs`（41 个套件，全部指向 live 源码）
- 本轮新增探针：`wp-1112-probes`（`host-1112-signature.mjs`、`host-1113-legacy-v1.mjs`、`client-1112-late-reload.mjs`；`c039-harness.mjs` 为探针公共夹具，`_repoint-harness.mjs` 是其快照重定向补丁）
- 历史探针：`_eval/twp-032-live-tests`、`_eval/twp-1001-*`

## 8. 全量回归说明

0.3.9 起以一个清单统一执行，避免"哪些脚本算回归"靠口口相传：`twp-investigate/run-all-suites.mjs` 逐个校验每个套件，每个套件运行时都会拿到一个独立的临时 `DSH_TASK_WINDOW_DATA_DIR`，因此任何脚本都不可能写到真实 profile。0.3.14 当前结果：**TOTAL 41, PASSED 41, FAILED 0**。

`diag-p0`、`diag-open-items`、`diag-rest`、`verify-stale-probes` 四支诊断探针另外单跑，均 exit 0（`still-buggy 0`）。

历史上 `twp-investigate` 与 `_eval/twp-032-live-tests` 合计 82 个 `.mjs` 的普查结果为 78 个 exit 0；其中 4 个失败已核实与本轮改动无关：

| 脚本 | 情况 |
|---|---|
| `twp-investigate\inspect-new-session.mjs` | 硬编码读取一条历史会话的 `session.v4.jsonl.zstd`，该文件已不存在（ENOENT）；一次性取证脚本 |
| `probe-append-render.mjs` | 在冻结的 0.3.2 快照上抛完全相同的 `unexpected form count`；期望值是 0.3.0 重复渲染 bug 的计数 |
| `probe-diag.mjs` | 两个快照上都报 `TypeError: Cannot read properties of undefined (reading 'execute')`；临时诊断脚本 |
| `probe-notice-policy.mjs` | 两个快照上都报 `Error: unexpected prompt: no every-3 claim`；断言的是档位化之前已移除的固定文案 |

另：`probe-r3-client.mjs`（`wp-investigate` 与 `wp-032-live-tests` 各一份）原本硬匹配源码文本 `addRequestId.current = 'add_'`，本轮改为由 `newAddRequestId()` 生成后该静态断言失效；已更新为接受两种写法并额外断言助手存在，两份均恢复 exit 0，未放宽任何行为断言。

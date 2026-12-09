# 任务弹窗插件交付验收报告

- 插件：`dsh-task-window-popup`
- 版本：`0.2.2`
- 目标环境：DSH `0.2.2-rc.5`，Desktop profile
- 交付包：`task-window-popup.zip`
- 外部校验和：`task-window-popup.zip.sha256`
- 验收日期：2026-12-07
- 结论：**PASS**，附 4 项运行时/环境注意事项（见第 10 节）

## 1. 验收范围

本次检查覆盖：

- 清单、版本、入口、依赖、文件完整性
- Host 侧工具、HTTP 接口、数据目录、轮次收尾、会话清理
- Client 侧渲染、按会话隔离、子任务状态、错误态、确认弹窗
- 数据路径、旧数据迁移、删除会话清理
- 安装、移植、zip 内容、README、兼容性声明
- 可复现的自动化验证

## 2. 结论摘要

| 类别 | 结果 | 说明 |
| --- | --- | --- |
| 清单与打包 | PASS | 9 个文件齐全（含本报告），无 npm 依赖、无构建步骤 |
| Host 工具 | PASS | `task_window` 可 list/create/update/子任务/确认/删除 |
| Host 接口 | PASS | 状态读取、操作写入、跨站拦截、确认流程均通过 |
| Client 渲染 | PASS | 任务条、子任务、错误态、确认弹窗均通过 SSR/stateful 测试 |
| 自动化任务 | PASS | 定时批次自动建顶层任务；真实 scheduled 事件测试通过；历史轮次已回填 |
| 按会话隔离 | PASS | 两个 composer 会话各自只显示自己的任务 |
| 轮末行为 | PASS | 正常完成收尾；错误/中断标取消；轮末保留 |
| 下一轮清理 | PASS | 新 turn 开始时清空上一轮 |
| 删除会话清理 | PASS | `session/disposed` 清理对应任务 |
| 数据路径 | PASS* | 代码支持 profile/home 优先；当前 Desktop Host 未向插件暴露环境变量，实际回退 legacy 路径 |
| 安装/移植 | PASS | 解压到稳定目录 → 插件页添加目录即可；无依赖 |
| 文档 | PASS | README + 本报告 + 兼容性/数据路径说明 |
| 校验和 | PASS | 见外部 `.sha256` |

\* 数据目录的“profile 隔离”依赖 Host 进程向插件提供 `DSH_PROFILE_DIR` 或 `DSH_HOME`。当前实机 Host 进程未提供，所以实际使用回退的 legacy 路径；隔离路径与迁移已在独立测试中验证通过。

## 3. 清单与打包

已验证：

- `package.json`：`name=dsh-task-window-popup`，`version=0.2.1`，`private=true`，`type=module`
- `exports`：`.`, `./client`, `./locale/*.json`, `./icon`, `./package.json`
- `dsh.bundle.patch=./cordis.patch.yml`
- `dsh.client.platform=web`，`immediately=true`
- `dsh.client.inject`：locale、ui-slots、ui-conversation
- `engines.node >=20`，`dshCompatibility=0.2.2-rc.5`
- `files` 包含 `index.js`、`client.js`、`cordis.patch.yml`、locale、README、DELIVERY_CHECK、icon
- `index.js` 只导入 Node 内置模块：`node:crypto`、`node:fs`、`node:os`、`node:path`
- `client.js` 只要求 `react`、`react-dom`（DSH Client 基线）
- 代码中没有硬编码 `C:\` / `E:\` 磁盘路径
- `node --check` 通过；`package.json`、locale JSON 解析通过
- `cordis.patch.yml` 正确插入 `task-window-popup` 行
- `locale/zh.json`、`locale/en.json` 的 meta 完整
- `icon.svg` 存在且可交付

## 4. Host 侧

已验证：

- `task_window` 工具注册成功，`list/create/update_task/add_subtask/remove_subtask/toggle_subtask/set_subtask_status/request_confirmation/set_status/delete/seed_demo` 动作可用
- 子任务自动接续：完成任务时下一个 pending 自动变 `in_progress`
- 任务开始时第一个 pending 子任务自动变 `in_progress`
- 正常 `turn/end`：当前 `in_progress` 子任务收尾为 `completed`
- 错误/中断 `turn/end`：当前子任务与任务标为 `cancelled`
- 新 `turn/start`：清空该会话上一轮任务
- `session/disposed`：清理该会话任务
- 数据目录解析顺序：
  1. `DSH_PROFILE_DIR/plugin-data/task-window-popup/`
  2. `DSH_HOME/plugin-data/task-window-popup/`
  3. `~/.dsh/task-window-popup/`
- 旧路径数据在首次保存时迁移到目标目录（独立测试通过）
- 同一数据文件中的其他会话任务不受影响

## 5. Client 侧

已验证：

- `conversation.input.dock` 中 `task-window-popup-inline` 为 **active**
- `shell.overlay` 中 `task-window-popup-confirm` 注册为 **active**
- 任务条可折叠、宽度与输入卡片对齐
- 每个任务显示标题、进度、状态
- 展开后显示子任务：待开始 / 进行中 / 已完成 / 已取消
- 当前有 `in_progress` 子任务的任务会自动展开
- 每个会话独立 store：
  - 会话 A 只显示 A 的任务
  - 会话 B 只显示 B 的任务
  - A/B 互不覆盖
- 接口失败显示错误信息和“重试”，不再静默显示 0
- 确认弹窗：
  - 点击任务行“确认”按钮后打开
  - 显示任务标题、子任务进度
  - 选择“稍后处理”后关闭
- Client SSR 渲染通过
- Client stateful（jsdom）渲染通过：两会话隔离、自动展开、错误态
- 确认弹窗 stateful 打开/关闭通过

## 5.1 自动化/定时任务

问题定位：

- 定时任务的会话日志显示 `task_window` 工具和 Task popup 系统提示都已注入，但模型在 58 个 turn 中没有调用 `task_window`；任务数据为空。
- 定时消息在 turn/start 之后以 `user/message` 到达，事件为扁平结构：`data.content` 数组，不是 `data.message`。

修复：

- Host 监听 `user/message`，检测 `[SCHEDULE REMINDER BATCH]`，解析 `reminders_json`，按 schedule_id 自动创建「定时任务：…」顶层任务，标记 `in_progress`。
- 自动任务带 `[scheduled-run:<schedule_id>]` notes，避免重复创建。
- 系统提示新增：定时/自动化批次仍是用户请求，必须 `task_window list`，使用自动创建的「定时任务：…」任务并补 3–7 个子任务。
- 正常轮末对无子任务的自动任务直接收尾为 `completed`；错误轮末标 `cancelled`。
- 下一次定时 turn/start 清理上一轮，再在 user/message 自动创建新任务。
- 已运行过的 5 个活动定时会话做了历史回填（`[scheduled-backfill:<schedule_id>]`，已完成）；下一轮触发时由自动逻辑接管。

验证：

- 真实 scheduled user/message（session-521d 的日志）自动解析并创建任务：`定时任务：请产出今日的「6G 与 3GPP 标准进展」专题简报…`
- schedule_id 正确写入 notes；重复消息不重复创建。
- 正常轮末自动完成；下一轮 turn/start 清空并重新创建。
- 当前 521d 会话状态接口返回：`completed | 定时任务：每日6点半6G与3GPP标准进展专题推送`。

## 6. 数据与持久化

- 当前实机数据文件：
  - `C:\Users\job_p\.dsh\task-window-popup\tasks.json`（legacy 回退路径）
  - JSON 合法；中文标题读取正常；任务数随当前会话、历史会话与定时回填任务变化
- Profile 路径文件：
  - `C:\Users\job_p\.dsh\profiles\desktop\plugin-data\task-window-popup\tasks.json` 当前不存在
  - 原因：Host 进程未向插件暴露 `DSH_PROFILE_DIR` / `DSH_HOME`；插件按设计回退 legacy
- 数据只保留最近一轮；轮末保留，下一轮开始清空
- 删除会话清理
- 数据文件不进入 zip；不发送远端

## 7. 接口与安全

实机验证（当前 Web URL）：

- `GET /state` 无 Sec-Fetch 头：`200`
- `GET /state` `sec-fetch-site: same-origin`：`200`
- `GET /state` `sec-fetch-site: cross-site`：`403`
- `GET /state` Origin 与 Host 不一致：`403`
- `POST /action` 无 Sec-Fetch 头：`200`
- `POST /action` `cross-site`：`403`

确认流程端到端（临时测试会话，已删除）：

- create → 子任务完成 → request_confirmation → awaiting → confirm complete → delete
- 结果全部通过

## 8. 安装与移植

- 解压 `task-window-popup.zip` 到稳定目录（不要放临时目录）
- DSH → 插件 → 添加插件 → 选该目录
- 或 `plugin_manager install_bundle`，target 填绝对路径
- 无需 `pnpm install` / `node_modules` / 构建
- 本地安装是链接到目录；安装后不要移动/删除
- 数据文件在目标机器本机，不跨机同步
- 目标 DSH 需支持：`systemPrompt`、`webServer`、`tools`、`session/event`、`session/disposed`、`conversation.input.dock`
- `dshCompatibility=0.2.2-rc.5`、`engines.node>=20` 为声明；0.2.2-rc.5 的 manifest 不提供强制兼容门禁，版本差异大时以接口核对为准

## 9. 自动化验证汇总

| 测试 | 结果 |
| --- | --- |
| `node --check index.js` / `client.js` | PASS |
| JSON/manifest 解析 | PASS |
| Host：profile 路径 + legacy 迁移 | PASS |
| Host：首个子任务自动开始 | PASS |
| Host：完成一个后下一个自动进行中 | PASS |
| Host：正常轮末收尾 | PASS |
| Host：错误轮末取消 | PASS |
| Host：新 turn 清空 | PASS |
| Host：`session/disposed` 清理 | PASS |
| 实机接口：无头 200 / 跨站 403 | PASS |
| 确认流程（HTTP） | PASS |
| Client SSR：任务条 + 空 overlay | PASS |
| Client stateful：两会话隔离 + 自动展开 | PASS |
| Client stateful：错误态 | PASS |
| Client stateful：确认弹窗打开/关闭 | PASS |
| 自动化：真实 scheduled 消息自动建任务 | PASS |
| 自动化：重复消息不重复创建 | PASS |
| 自动化：轮末完成 / 下一轮重建 | PASS |
| zip 内容/结构 | PASS |
| SHA256 | 见外部 `.sha256` |

## 10. 残余风险与注意事项

1. **数据目录 profile 隔离依赖 Host 环境变量**
   当前 Desktop Host 未向插件暴露 `DSH_PROFILE_DIR`/`DSH_HOME`，实际使用 legacy 路径。代码路径和迁移测试均通过；若目标部署需要多 profile 隔离，应确保 Host 进程提供对应变量，或后续改用 Host profile service。

2. **接口安全是“跨站拦截”，不是强制 token**
   为兼容不发送 `Sec-Fetch-Site` 的 DSH WebView，接口允许无 Sec-Fetch 头的同源请求；跨站和 Origin/Host 不一致会被 403。无来源的本地脚本仍可访问本机接口；确认操作在工具层是用户专属，但 HTTP 层没有独立 token。这是“本机信任”边界，不是远程攻击面。

3. **兼容性声明不是强制门禁**
   `dshCompatibility` 是包内声明；DSH 0.2.2-rc.5 manifest 没有独立强制校验字段。目标版本差异较大时，需要按 README 的接口清单核对。

4. **轮询固定 1 秒**
   `POLL_MS=1000` 为 Client 常量；未做用户级配置。

5. **少量页面级 CSS 残留**
   主要死代码（TaskPage/TaskFormModal/TaskCard/TaskPopup）及未使用 locale 已移除；仍有少量历史页面 CSS 未使用，不影响运行。

6. **自动化任务仍依赖模型补子任务**
   Host 会自动创建顶层「定时任务：…」，保证任务列表至少有一项；模型是否继续拆 3–7 个子任务仍取决于模型是否遵循系统提示。当前真实 scheduled 事件测试覆盖了自动顶层任务，不保证模型一定补子任务。

## 11. 交付清单

- `task-window-popup/`：可安装源目录
- `task-window-popup.zip`：移植包
- `task-window-popup.zip.sha256`：交付包校验和
- `README.md`：使用/安装/数据路径/兼容性
- `DELIVERY_CHECK.md`：本报告

## 12. 结论

该版本达到可交付状态：核心任务条、子任务状态、轮次行为、确认弹窗、按会话隔离和移植安装均通过验收。上述第 10 节 1、2、3 项属于运行环境/安全边界说明，不是阻塞交付的功能缺陷。

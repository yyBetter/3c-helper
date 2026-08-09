# 交接文档（HANDOFF）

> 新对话交接用：读本文件 + AGENTS.md（自动加载）+ TODO.md + ARCHITECTURE.md，即可完整接手 3C Helper 项目。
> 最后更新：2026-08-09（迁移到飞书 + WorkBuddy 后）——主线：**fix/feishu-workbuddy-migration（已切流，无 pi/Telegram 残留）**；版本口径 v0.2.1。

## 迁移总览（2026-08-09）

| 维度 | 旧（已删除） | 新（当前） |
|---|---|---|
| 交互通道 | Telegram bot 桥（`bot/bridge.js` + `lib/telegram-notify.js`） | 飞书（`lib/feishu-notify.js` + `scripts/feishu-report.mjs`），经 WorkBuddy 飞书轮询自动化转交 |
| 执行引擎 | pi-reactor 守护进程 + croner | WorkBuddy（桌面 App + 定时自动化） |
| 任务解析 | `lib/bridge-core.js`（双队列/实例锁/offset 幂等） | `lib/task-parse.js`（`SUGGESTED_BATCH=10` + `buildTask` + `saveStateAtomic`） |
| 运维脚本 | `ops/`（install/preflight/watchdog） | 已删除——MCP 工具内置写后验证，无需 preflight 外壳 |
| 扩展 | `extensions/`（progress-notify / inspect-images） | 已删除——进度走 `feishu-notify.js`，眼睛筛选改 Agent 原生多模态视觉 |

**保留不动**：`mcp/index.js`（13 工具，零依赖 CDP 复用 Chrome 登录态）、`knowledge/*`、`config/stores.local.json`、商品级数据仍只存店小秘。

## 项目一句话

Shopee 台湾 3C 配件自动化 Agent：趋势 → 找品采集（1688/52HQB）→ 认领 → 全字段编辑 → 保存 → 报告。飞书交互（用户发指令/看进度/收报告），WorkBuddy 定时自动化触发执行。

## 基础设施状态

| 组件 | 状态 | 怎么检查/启动 |
|---|---|---|
| WorkBuddy 桌面 App | ✅ 运行中（用户本机） | 飞书轮询 + 每日趋势两个定时自动化已设为 ACTIVE |
| 飞书轮询自动化 | ✅ ACTIVE | `automation_update` 查看 `3c-helper · 飞书指令轮询`（rrule `FREQ=HOURLY;INTERVAL=1`）；游标 `feishu-trigger-state.json` |
| 每日趋势自动化 | ✅ ACTIVE | `3c-helper · 每日更新趋势`（`FREQ=DAILY;BYHOUR=9;BYMINUTE=0`） |
| 工作浏览器 Canary | ✅ 运行中 | 9222 端口：`curl localhost:9222/json/version`；启动参数同下 |
| **MCP server（v0.2.1）** | ✅ 已验收 | `mcp/index.js`（CDP 连 Canary 复用登录态）；用户级 **`~/.workbuddy/mcp.json`** 注册（WorkBuddy 注册名 `3c-helper`），**不随仓库分发**；13 工具全验收通过；修改 `mcp/index.js` 或 `~/.workbuddy/mcp.json` 后需重新加载 MCP 生效；调用超时 120s |
| 飞书目标会话 | ✅ 已配置 | `config/feishu.local.json`（ignored 本地实例，含 openId 白名单）；`lark-cli` 复用现有登录态发消息 |

## 关键配置/凭证位置

- 飞书 openId 白名单 / bot 身份：`config/feishu.local.json`（不入库）
- 飞书发送：`lark-cli`（复用现有登录态，scope `im:message.send_as_bot`）；Agent 侧封装在 `lib/feishu-notify.js`
- 登录态：Canary 专用 profile（`~/.chrome-agent`），店小秘/52HQB/1688 已登录持久
- **MCP**：用户级 **`~/.workbuddy/mcp.json`** 注册 `3c-helper`（当前为绝对路径 + `cwd` 绝对路径 + `requestTimeoutMs: 120000`）；凭证一律不进代码（登录态走 CDP）
  - ⚠️ 别混淆：`~/.workbuddy/.mcp.json`（有前导点）是 WorkBuddy 的 connector-proxy 聚合文件，不是我们的注册位
  - ⚠️ 当前是**绝对路径**，换机器/换平台需改路径（跨平台"同一份配置"结论不成立，见 TODO M1）
- 无火山/opencode 外部依赖迁移遗留问题（详见 AGENTS.md「趋势来源」）

## 任务模型（4 类，软目标）

```
更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N
用户指令 → 飞书（或 WorkBuddy 对话）→ 飞书轮询自动化转交 → Agent 按 AGENTS.md 执行
```

## 关键规则速查

- **MCP 工具优先（2026-08-08 起）**：采集/认领/编辑/清理/草稿定位/池子状态 6 环节已有工具（`mcp/index.js`），任务执行优先调工具；SOP 文本降级为兜底（工具失效/接口变更排查用）。工具清单见 AGENTS.md「MCP 工具」节。
- 编辑：批量四段模板 + 页面地图；标题必带 A 前缀；成本从采集箱货源价格(CNY)；折扣按店铺；变种 SKU 不加 AI；**已实测批量 60 件一次决策+保存（2026-08-08，WorkBuddy 对话直发不受单批上限限）**
- 找品：标题粗筛 + 眼睛筛选（Agent 原生多模态视觉看主图）；IP 一律不碰；手机整机排除词
- 店铺分配：规则表优先（`store_profiles.md`）→ 眼睛兜底 → 人工
- 批量优先、页面地图优先、回读必做、不截图
- 单批规模：飞书轮询自动化触发的任务 ≤10 件/批（硬限，见 `lib/task-parse.js` `SUGGESTED_BATCH`）；**WorkBuddy 对话直发任务不受限**（已验证 60 件/批）
- 并发：同一时刻只跑一个任务（飞书轮询自动化串行 + 任务进行中拒绝新指令）

## 常用操作

- 发任务：在飞书发 `更新趋势` / `采集 200` / `认领 200 编辑 200` / `今天完成 1000 个` / `继续`；或在 WorkBuddy 对话直发
- 查状态：看飞书进度消息 / 报告卡片；本地 `current_task.json` 看跨批进度
- 页面地图：knowledge/defaults/sops/*-page-map.md

## Skills 索引（.workbuddy/skills/，任务时按需加载）

| Skill | 用途 | 触发时机 |
|---|---|---|
| `resume-task` | 断点检查（三分支判定） | 任何采集/认领/编辑/完整目标任务开始前**必做** |
| `onboard-stores` | 店铺初始化/追加引导 | 首次部署 / 新增店铺 / 重对选品逻辑 |
| `ensure-work-browser` | 工作浏览器 9222 探活/启动/登录态 | MCP 报「9222 不可达」/ 登录失效 / 用户要求启动浏览器 |
| `run-trend-update` | 更新趋势任务编排（扩词/explore/分析/小报告） | 「更新趋势」指令 / 每日 9:00 定时 |
| `run-collection` | 选品采集 N 编排（找品/粗筛/眼睛/采集/回读） | 「采集 N」「采 N」指令 |
| `run-claim-edit` | 认领编辑 N 编排（匹配/认领/定位/编辑/回读） | 「认领 N」「编辑 N」「认领 N 编辑 N」指令 |
| `run-full-goal` | 完整目标 N 顶层编排（两阶段 + 跨批进度 + 批次契约） | 「完整目标 N」「今天完成 N 个」「目标 N」指令 |
| `memory-dream` | 记忆整理（experience.md 去重/归档/报告） | 每天 00:15 定时 / 用户说「整理记忆」 |

> 依赖关系：`run-full-goal` → `run-collection` + `run-claim-edit` →（共用）`resume-task`。SOP/地图/template 仍是操作细节权威源（sops.md 索引），skill 只做任务级编排。

## 待办（详见 TODO.md）

- ✅ 迁移切流完成：飞书 + WorkBuddy 取代 Telegram + pi-reactor；删除全部 pi 专属代码（bot/extensions/ops/.pi/）
- ✅ 测试/CI 侧效应修复：`node scripts/check.mjs` 10/10（任务解析契约替代原 Bridge 契约）
- 🟡 Windows 跨平台：方案见 WINDOWS-DESIGN.md（**设计态/待真机验证**——WorkBuddy 下比 pi 时代简单：无 NSSM 守护、无 pi 运行时，仅 Node + Chrome + WorkBuddy）
- 🟡 规模化验证：60 件/批已验证（WorkBuddy 对话直发）；1000 件/天仍需分批 + 定时调度

## 注意

- 飞书轮询自动化是**每小时**轮询一次（WorkBuddy RRULE 无 MINUTELY），非实时长轮询；紧急任务请在 WorkBuddy 对话里直接发
- 用户飞书消息需 openId 在白名单（config/feishu.local.json），未授权一律忽略
- 凭证绝不写入对话/文档

## 环境自愈 / 故障排查

- **MCP 不可达**：检查 Chrome Canary 是否还活着（`curl localhost:9222/json/version`）。Canary 一死，9222 不可达，链路瘫痪——重启 Canary 即可（登录态在 profile 里持久）。
- **飞书消息无回复**：
  1. 先看 openId 是否在白名单（config/feishu.local.json）
  2. 是否在等下一轮轮询（每小时一次；急用请在 WorkBuddy 对话直发）
  3. `feishu-trigger-state.json` 游标是否卡住（必要时手动清 last_msg_id 重新拉取）
  4. 看 WorkBuddy 自动化运行历史有无报错
- **1688 搜索滑块**：并行 >3 标签会触发风控锁定（10min+）。限 2-3 标签/次，触发后转 52HQB 补足（见 sops/1688.md）
- **opencode 网关 503**（Endpoint unavailable）：临时故障，等待重试即可

## 运维体系（2026-08-09 校正）

- **现状**：原 `ops/`（install/preflight/watchdog）与 pi 守护已随迁移删除。当前运维 = WorkBuddy 定时自动化 + MCP 工具内置写后验证，无独立守护进程、无 shell 门禁脚本。
- **已生效的防线**：① MCP 工具写后回读（采集写前/写后基线、认领 delta 对账、编辑七字段回读、清理 confirmed 判定，纯逻辑在 `lib/mcp-verify.js` 或工具内）；② 执行熔断靠 WorkBuddy 自动化配置（单批 ≤10 + 任务进行中拒绝新指令）；③ 忙时拒绝 + 闲聊过滤（`lib/task-parse.js` `TASK_RE` 只命中任务关键词）。
- **原子写入约定**：`current_task.json`、`feishu-trigger-state.json` 等状态文件一律先写 `.tmp` 再 `mv`/`renameSync` 原子替换，防飞书轮询自动化读到半截 JSON 误判。
- **thinkingLevel**：保持 medium（用户确认），实测运行值受模型 provider 映射影响，接受现状。

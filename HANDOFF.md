# 交接文档（HANDOFF）

> 新对话交接用：读本文件 + AGENTS.md（自动加载）+ TODO.md + ARCHITECTURE.md，即可完整接手 3C Helper 项目。
> 最后更新：2026-08-08（晚）——当前主线：v0.2.0 交付基线（MCP 全量合并 main 并推送 + install.ps1 补 MCP 部署 + preflight Windows 分支 + 客户手册）；Windows 真机验收待执行

## 项目一句话

Shopee 台湾 3C 配件自动化 Agent：趋势 → 找品采集（1688/52HQB）→ 认领 → 全字段编辑 → 保存 → 报告。Telegram 交互（用户发指令/看进度/收报告），本地 pi-reactor 无人值守执行。

## 基础设施状态

| 组件 | 状态 | 怎么检查/启动 |
|---|---|---|
| pi-reactor daemon | ✅ 运行中（可重启） | `pi-reactor status`；macOS 启动：`nohup ~/.pi/agent/npm/node_modules/.bin/pi-reactor serve &`；Windows 启动：`Start-Service pi-reactor`（NSSM） |
| Telegram bot 桥 | ✅ 运行中 | `ps aux \| grep bridge`；日志 /tmp/bot-bridge.log；启动：`node bot/bridge.js` |
| 工作浏览器 Canary | ✅ 运行中 | 9222 端口：`curl localhost:9222/json/version`；macOS 启动：`"/Applications/Google Chrome Canary.app/..." --remote-debugging-port=9222 --user-data-dir=$HOME/.chrome-agent`；Windows 启动：`powershell -File scripts/start-canary.ps1` |
| **运维体系（ops/）** | ⚠️ **脚本已编写，未实际部署** | `ops/install.sh`/`preflight.sh`/`watchdog.sh` 已就绪但 **launchd 守护未安装**（无 plist、无 metrics.jsonl）；bridge + reactor 当前为手工启动进程。要启用：`bash ops/install.sh`（需用户确认） |
| preflight 门禁 | ✅ 已生效 | bridge 发任务前调用 `ops/preflight.sh`（Chrome 9222 + daemon 可达性检查） |
| **MCP server（v0.2.0 入库，2026-08-08 晚）** | ✅ 已验收 | `mcp/index.js`（CDP 连 Canary 复用登录态）+ `lib/telegram-notify.js`（告警/截图，dedupeKey 跨进程防重）+ 项目 `.mcp.json` 注册（**相对路径 `mcp/index.js` + cwd `.`**，跨平台）；13 工具全验收通过；修改 mcp/index.js 或 .mcp.json 后需 `/reload` 生效；调用超时 120s（requestTimeoutMs）；**Windows 部署：install.ps1 2b 节装 pi-mcp-adapter + 校验 mcp/lib/.mcp.json + 配置 settings.json 的 pi-browser-use（existing/9222）**；preflight.sh 已加 Windows NSSM 服务自愈分支（禁 nohup 双 daemon） |
| collector agent | 配置在 reactor | 模型 opencode-go/deepseek-v4-flash，**maxDuration 2h（7200s）**，thinkingLevel=medium（用户确认保持；实测运行值 high，opencode-go 级别映射所致，接受现状不再调），扩展：pi-browser-use + progress-notify + inspect-images |
| inspect-images 扩展 | ✅ A+D 优化已落地（2026-08-07 晚） | 内部做筛选决策，content 只返回精简结论（通过/拦截/缺少），完整 URL 在 details；主 agent 不再背负逐张 JSON，缓解上下文膨胀 |
| Telegram sink | chatId 8149146398 | token 存 /reactor secret |

## 关键配置/凭证位置

- bot token / API keys：`~/.pi-reactor/credentials.json`、`~/.pi/agent/auth.json`（不写入任何文档）
- 登录态：Canary 专用 profile（~/.chrome-agent），店小秘/52HQB/1688 已登录持久
- **MCP：项目 `.mcp.json` 注册 3c-helper server（相对路径 `mcp/index.js` + `cwd: "."`，依赖 agent 以项目目录为 cwd；`lib/telegram-notify.js` 已入库）**；pi-mcp-adapter 扩展（settings.json 已启用；Windows 由 install.ps1 2b 安装）；改配置/代码后 `/reload` 生效
- 火山 volcengine-ark：**已停用（2026-08-08）**——provider 已从 ~/.pi/agent/models.json 移除（备份 models.json.bak-*-pre-remove-volc）；vision-inspect 扩展已迁移到 opencode-go / minimax-m3（anthropic-messages 端点 opencode.ai/zen/go/v1/messages，x-api-key 认证，凭证走 ctx.modelRegistry.getProviderAuth），改后需 /reload 生效。不要再新增火山依赖

## 任务模型（4 类，软目标）

```
更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N
用户指令 → bot 桥 → reactor emit（任务描述引导 Agent 读 AGENTS.md + 知识库）
```

## 关键规则速查

- **MCP 工具优先（2026-08-08 起）**：采集/认领/编辑/清理/草稿定位/池子状态 6 环节已有工具（`mcp/index.js`），任务执行优先调工具；SOP 文本降级为兜底（工具失效/接口变更排查用）。工具清单与使用规则见 AGENTS.md「MCP 工具」节（待补充）
- 编辑：批量四段模板（sops/edit-template.md：批量读→一次决策→标准脚本提交→回读）+ 页面地图（edit-page-map.md）；标题必带 A 前缀；成本从采集箱货源价格(CNY)；折扣按店铺（潮壳3/彩家3）；变种 SKU 不加 AI；**已实测批量 60 件一次决策+保存（2026-08-08）**
- 找品：标题粗筛 + 眼睛筛选（inspect_images，minimax-m3；**返回已精简：通过/拦截/缺少，无逐张 JSON**）；IP 一律不碰；手机整机排除词
- 店铺分配：规则表优先（store_profiles.md）→ 眼睛兜底 → 人工
- 批量优先、页面地图优先、回读必做、不截图
- 单批规模：bridge 触发任务 ≤10 件/批（硬限）；**reactor 直发不受限（已验证 60 件/批一次完成 ~81min，含风控异常成本）**，2026-08-07/08 实测
- 并发：单任务串行（reactor 队列保证）

## 常用操作

- 发任务：`reactor_emit(agent=collector, task=..., notify=telegram)`
- 查状态：reactor_status / reactor_runs；bot 桥支持用户发"任务/进度"
- 看 Agent 动作：tail 最新 session：`ls -t ~/.pi/agent/sessions/--Users-shawn-Project-3c-helper--/`
- 页面地图：knowledge/defaults/sops/*-page-map.md

## 待办（详见 TODO.md）

- ✅ 认领编辑收尾（剩余件）已由 60 件全链路任务消化（2026-08-08）
- 🟡 Windows 跨平台：✅ **v0.2.0 交付基线已完成**（2026-08-08 晚：MCP 全量合并 main+推送、.mcp.json 相对路径、install.ps1 MCP 三件套、preflight Windows 分支、客户手册 `docs/客户使用说明.md`；v0.1.0 作历史不含 MCP）——**真机验收待执行**（方案见 DEPLOYMENT-WINDOWS.md）
- 🟡 规模化验证：60 件/批已验证（1.35min/件含风控异常）；1000 件/天仍需分批+cron+日预算决策
- 🟢 部署包 / 规模化 cron：Windows 部署方案已定稿（DEPLOYMENT-WINDOWS.md，v0.1.0 基线已推）；规模化 cron（60 件/批已验证，1000 件/天 = 分批+cron+日预算决策）待用户决策

## 注意

- 对话与 reactor 任务是两个独立会话——任务结果不会自动出现在对话里，需要主动查
- 用户 Telegram 可随时发指令/查进度（bot 桥白名单）
- 凭证绝不写入对话/文档

## 环境自愈机制（D11 修复）

- **preflight 自愈**：每次任务前 `ops/preflight.sh` 检查 Chrome + reactor。reactor 不可达时自动重启 daemon；MODULE_NOT_FOUND 时自动重装 pi 并重启。Chrome 不可达无法自动修复，报错给用户。
- **手动修复**：`bash ops/restore-env.sh`（重装 pi 当前/最新版 + 重启 daemon）。升级 pi 后也可用此脚本验证。
- **可以升级 pi**：`pi update self` 或 `npm install -g @earendil-works/pi-coding-agent`。升级后跑一个测试任务验证；如果崩了，preflight 会自动重装修复，或手动跑 restore-env.sh。
- **不锁定版本**：修复时装当前/最新版，不回滚旧版本。MODULE_NOT_FOUND 的根因是依赖链接断裂，不是版本问题。

## 故障排查（2026-08-07 实战）

- **Telegram 消息"很多都是错的"（2026-08-08 修复，D21）**：症状=任务完成却收"❌ 任务失败"、进度显示负数分钟、发"进度"收 `env: node: No such file`、消息丢失/错乱。根因与修复：
  - ① **双 bridge 实例**：watchdog.sh 手动拉起 bridge 与 launchd KeepAlive 重复管理 → getUpdates Conflict。修复：watchdog 只告警不拉起（已改，重跑 install.sh 或手动改 watchdog.sh 均生效）。排查：`ps aux | grep bridge.js` 应恰 1 个；`/tmp/com.earendil.3c-helper.bridge-err.log` 不应有 Conflict。
  - ② **失败误报**：run 收尾断连（provider_error/crash）但产物已落地 → bridge 误发失败。修复：checkFailedRuns 先查 current_task.json completed + session 尾部完成标志，已落地发"⚠️ 任务中断"。
  - ③ **launchd plist 缺 PATH**：三个 plist（bridge/reactor/watchdog）只设 NODE_PATH → 进程内 exec pi-reactor 找不到 node。修复：plist 补 `PATH=<pi-node bin>:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`（install.sh 模板已同步）。
  - ④ **agent 写错日期**：current_task.json started_at 写成未来日期 → 负数分钟。修复：bridge 钳制 elapsed<0 为 0；agent 必须用 `date` 实取时间（经验已沉淀）。
- **任务启动崩溃 MODULE_NOT_FOUND**：pi 更新/包管理清除了依赖链接。**修复：重启 daemon 带 NODE_PATH**（不要手动 ln -s 符号链接--pi 包管理会清掉）：
  ```
  # macOS
  NODE_PATH=<pi-node 目录> nohup ~/.pi/agent/npm/node_modules/.bin/pi-reactor serve &
  # Windows（PowerShell，NSSM 服务会自动设 NODE_PATH，手动调试用：）
  $env:NODE_PATH = "$env:USERPROFILE\.local\share\pi-node\node-vXX\lib\node_modules"
  & "$env:USERPROFILE\.pi\agent\npm\node_modules\.bin\pi-reactor.cmd" serve
  ```
- **pi 命令 broken**：`bin/pi` 是符号链接指向 pi-coding-agent，包没了就断。修复：`npm install -g @earendil-works/pi-coding-agent`（会装到 pi-node 环境）
- **opencode 网关 503**（Endpoint unavailable）：临时故障，等待重试即可（曾 6:18-6:24 故障）

## 运维体系（2026-08-07 校正，以现实为准）

- **现状**：运维脚本已编写（install.sh / preflight.sh / watchdog.sh），但 **launchd 守护未实际安装**（`launchctl list` 无 com.earendil.3c-helper.*，~/Library/LaunchAgents 无对应 plist）、`metrics.jsonl` 未启用、`ops/README.md` 与 `ops/config.sh` 不存在（早期文档引用有误，已修正）。
- **已生效的防线**：① bridge 前置门禁（emitTask 前调 preflight.sh，环境不通过不发任务）；② 执行熔断：reactor maxDuration=7200s（2h）+ bridge 日 token 上限（WARN 50M / HARD 1亿，仅拦截**新任务发起**，运行中任务由 maxDuration 兜底）；③ 忙时拒绝 + 闲聊过滤。
- **thinkingLevel 配置为 medium（用户确认保持，2026-08-08）**：实测运行值 high（opencode-go 级别映射），接受现状不再调；若未来想再省决策时间可改 low 小验证
- **1688 搜索端点风控**：并行 >3 标签会触发滑块+锁定（持续 10min+ 不恢复）；应对：限 2-3 标签/次、触发后转 52HQB 补足（见 sops/1688.md）
- **Telegram 新增命令**：`系统`（环境健康检查）、`进度`（任务详情）、`任务`（看板）
- **关键阈值**（硬编码于 bot/bridge.js）：MAX_BATCH=10, DAILY_TOKEN_WARN=50M, DAILY_TOKEN_HARD=100M；maxDuration 在 reactor agent 配置（7200s）
- **maxDuration 已从 40min 调至 2h（2026-08-07 晚）**——支撑 reactor 直发 60 件/批；日 token 熔断仅拦新任务（运行中由 maxDuration 兜底，run 22 曾 2.12 亿 token 超时为前车之鉴）
- **启用完整运维体系**（可选）：`bash ops/install.sh`（需用户/主会话确认后执行）

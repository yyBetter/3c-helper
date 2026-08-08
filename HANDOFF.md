# 交接文档（HANDOFF）

> 新对话交接用：读本文件 + AGENTS.md（自动加载）+ TODO.md + ARCHITECTURE.md，即可完整接手 3C Helper 项目。
> 最后更新：2026-08-08（二轮）——当前主线：**fix/delivery-preflight-blockers（交付前检查二轮修复，未 merge/commit/tag）**；版本口径 v0.2.1（首个安全升级基线）；v0.2.0 tag 保留但不作回滚目标。

## 交付前检查修复（2026-08-08，分支 fix/delivery-preflight-blockers）

- **Windows PS5.1**：install/update/register-services 三个脚本已去掉 `?.` 等 PS7-only 语法、加 UTF-8 BOM + 输出编码策略、`Invoke-Checked` 退出码门禁（必需依赖失败非零退出）；旧版 Node 强制升级不再短路；静态契约测试见 tests/windows-static.test.mjs
- **Windows Bridge**：不再 execFile 直跑 `.cmd`——统一 `process.execPath` 直接运行 `pi-reactor/dist/cli.js`（无 shell 无注入，多行 --task 原样传递）；isBusy 同时查 pending+running；offset 改 tmp+rename 原子写 + update_id 幂等去重
- **客户实例隔离（v0.2.1）**：`config/stores.json` 改为无真实标识的示例模板（tracked）；真实店铺配置写 `config/stores.local.json`（ignored 本地实例，init.mjs 生成；当前 Mac 真实配置已保留在 stores.local.json，描述文案指向 `knowledge/local/descriptions/`）；客户专属 `store_profiles.md` 与两份描述文案已移入 ignored `knowledge/local/`，tracked defaults 为通用模板；install.ps1 强制 init.mjs + 占位门禁（唯一数字 idStr/数字折扣/非空描述文案）
- **Windows 服务安全**：服务以受限 Windows 用户运行（nssm ObjectName，密码 SecureString 输入、内存即用即清），禁止 LocalSystem，未提供密码 fail closed；daemon wrapper 带 --daily-token-cap 300000000；preflight Windows 分支真实回读 `pi-reactor status`（非仅 Get-Service）
- **升级/回滚**：update.ps1 要求管理员、失败非零退出、关键文件含 MCP 三件套 + release-manifest、目标版本迁移检查（v0.1.0 等不含 MCP 的版本禁止升级/回滚）；生成的 start-*.ps1 放 `ops/.state/`（ignored），安装后仓库不 dirty
- **MCP 安全/写后验证**：认领 shopIdStr 必须属于配置、编辑折扣必须与草稿 shopId 配置一致、采集写前/写后基线、编辑回读覆盖类目/标题/SKU/品牌/描述/折扣/全部变种价格、清理必须点到确认且计数下降、认领 timeout/delta 不一致 verified:false（纯逻辑在 lib/mcp-verify.js）
- **统一检查入口**：`npm run check`（node scripts/check.mjs，离线检查：语法/shell/JSON/tests/MCP=13/配置门禁/Bridge 契约/版本口径/隐私扫描/manifest files/diff-check）+ 交付检查测试（tests/ 下全部 .test.mjs）。检查/测试项数以实际运行为准，不硬编码过时数字
- 版本口径：MCP server version = 0.2.1 = release-manifest = package.json（v0.2.1 首个安全升级基线）

## 交付前检查二轮修复（2026-08-08，同分支）

- **A1**：install/register-services 的 `$svcPwd` 不再在第一个服务后清空——两个 ObjectName 都成功后 finally 统一清理；第二项失败回滚本轮两服务（静态控制流测试守护）
- **A2**：update.ps1 / preflight.sh 检查已注册服务 StartName，LocalSystem/LocalService/NetworkService → fail closed（提示受限账户迁移）；register-services 完成后也校验 StartName
- **A3**：服务账户仅支持当前部署用户（$env:USERNAME），不再提示输入用户名（路径/凭证错位防护）
- **A4**：install.ps1 对 manifest 解析失败/reactor CLI 缺失 throw；bot token/chatId/secret/sink/agent/settings 失败进 configIssues → 最终“部分安装未完成”非零退出（不宣告完整安装）
- **A5**：Start-Service 改 -ErrorAction Stop + Get-Service Running 回读（Start-ServiceChecked），不依赖 $LASTEXITCODE
- **A6**：update.ps1 -SkipServiceRestart 放行权限检查，跳过服务重启与 daemon 回读，明确“新代码未生效”
- **B7**：storesConfigStatus/install/init 要求至少一家、shopIdStr 唯一数字、discountId 非空数字、descriptionFile 存在且非空；mcp 描述读取失败不再静默（编辑 fail closed）；纯逻辑可测
- **B8**：客户专属 store_profiles + 两份描述文案移入 ignored knowledge/local/（stores.local.json 已指向 local）；tracked defaults 为通用模板；52hqb.md/sourcing-page-map.md 的 手机号/offerId 已清除
- **B9**：隐私扫描扩展到版本化集合（tracked + 未忽略 untracked），patterns 在 scripts/privacy-patterns.json（手机号/token/绝对用户路径/已知泄露标识），排除模式源与 tests/
- **C10**：claimVerified 至少一个 delta 可用且所有可用 delta == idsLength（before/after 缺失不可用，0 不能伪造）
- **C11**：编辑回读变种为空/缺失不得 OK（无变种验证顶层价格，缺失 fail closed）；描述非空门禁
- **C12**：cleanupCleared 仅 failedAfter===0 → cleared:true；下降非零 → partial:true
- **C13**：bridge 跨进程单实例锁（原子创建 + PID 存活 + stale 恢复 + 退出清理），防双 bridge
- **C14**：批次语义统一为“本 run 只执行首批 ≤10 件，报告剩余；发继续才下一批”（buildTask/README/AGENTS/客户手册一致并有断言）
- **D15**：版本口径统一 0.2.1（package/manifest/MCP/docs）；v0.2.0 tag 保留不重用
- **D16**：release-manifest 写精确版本（Node 22.19.0 / pi 0.84.1 / pi-reactor 0.2.2 / pi-browser-use 0.1.7 / pi-mcp-adapter 2.21.0），install 按版本安装并校验，禁 latest
- **D17**：升级契约= scripts/verify-upgrade.mjs（tag 存在/manifest 合法/tag==deliveryVersion/requires.files 逐项/MCP 要件）；update.ps1 默认拒绝 dirty tracked 工作区；临时 git 仓库契约测试（不做真实服务操作）；文档移除把旧 v0.2.0 当直接回滚目标的说法
- **D18**：Node 最低版本统一 22.19.0（package engines/manifest/install 从 manifest 读）
- **D19**：check 入口文件集合 = git ls-files --cached --others --exclude-standard（新文件也做 syntax/隐私/manifest 检查）

## 三路独立复验修复（2026-08-08，同分支，版本口径仍 0.2.1）

- **P0-1**：三个 ps1 的 catch 中非法 C 注释 `/* */` 全部改 PowerShell 注释（PS 5.1 无法解析）；新增静态守卫拒绝 `/*`/`*/`
- **P0-2**：delta 方向显式化——deltaBeforeAfter(before−after) 用于 claim no；deltaAfterBefore(after−before) 用于 collect no 与 claim claimed；缺失仍 null（正增量均 +N，有集成测试）
- **P0-3**：单实例锁加 grace 期——pid 缺失/损坏的新锁在 grace 内视为 busy（防偷锁），超 grace 才原子 rename 接管；8 进程并发抢全新锁恰 1 成功
- **运行正确性**：描述防重按 editing_rules（完整块精确存在 或 ≥2 特征词才跳过，保存前构造与保存后验证同一规范化 lib/description.js）；bridge offset 持久化失败 fail closed（不处理/不 emit，prepareUpdateProcessing）；tracker 落盘失败如实上报 persisted:false；init.mjs 全部校验通过后才 tmp+rename 原子写入（失败保证旧文件字节不变）
- **Windows**：update.ps1 同 tag 不再早退（继续服务重启/回读，跳过 checkout）；preflight 检测到不安全 StartName 后禁止 Start-Service、空 StartName 对已注册服务 fail closed；服务账户改 `[WindowsIdentity]::GetCurrent().Name` 完整身份；必需扩展缺失进 configIssues（服务前拦截）；install 委托短生命周期子进程 register-services.ps1 完成密码提示/注册（如实说明托管堆无法真正清零）
- **Release/隐私**：privacy-patterns 改存 SHA-256 哈希（lib/privacy-scan.js 候选哈希比对），测试只用合成假值，scanner 不再整体跳过 tests；manifest 增加 requires.tests 与 package.json/privacy-patterns，validateManifest 要求精确必需依赖名集合；新增 scripts/verify-runtime.mjs（checkout 后重启前按目标 manifest 校验 Node+四依赖精确版本，fail closed）
- 验证：tests 67/67 稳定；npm run check 11/11；git diff --check 干净；无 staged；本地 ignored 配置/文案字节不变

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
| Telegram sink | chatId（值存 ~/.pi-reactor/sinks.json，不入库） | token 存 /reactor secret |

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
- 看 Agent 动作：tail 最新 session：`ls -t ~/.pi/agent/sessions/--Users-<user>-Project-3c-helper--/`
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
- **关键阈值**（硬编码于 bot/bridge.js → lib/bridge-core.js）：SUGGESTED_BATCH=10（bot 桥单批建议，AGENTS 单批上限口径一致）, DAILY_TOKEN_WARN=50M, DAILY_TOKEN_HARD=100M；maxDuration 在 reactor agent 配置（7200s）
- **maxDuration 已从 40min 调至 2h（2026-08-07 晚）**——支撑 reactor 直发 60 件/批；日 token 熔断仅拦新任务（运行中由 maxDuration 兜底，run 22 曾 2.12 亿 token 超时为前车之鉴）
- **启用完整运维体系**（可选）：`bash ops/install.sh`（需用户/主会话确认后执行）

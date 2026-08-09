# 待办事项（TODO）

> 2026-08-08（晚）更新。新对话：读本文件 + AGENTS.md（自动加载）+ HANDOFF.md 即可接手。
> 上一轮全部任务已完成；**v0.2.0 交付基线已完成**（下方「本轮已完成」）。

## ✅ 上一轮已完成（归档）

- [x] **MCP 工具化（2026-08-08）**：自写 3c-helper MCP server（mcp/index.js，零依赖 CDP 桥复用 Canary 登录态）+ .mcp.json 注册 + 6 工具（pool_status/collect/claim_and_verify/verify_drafts/edit_batch/cleanup_failed）全链路验收通过（真实采集/认领/编辑/清理/草稿定位）；修复：pi 调用超时（requestTimeoutMs 120s）、checkProcess 响应结构、模板正则转义×2、弹窗遮罩挡按钮、自研 dropdown 选择器
- [x] 编辑接口直调测绘 + Step2 验证 + 批量四段固化（401ms/件，1300 倍提速）
- [x] 60 件全链路验证（采集 60/60 -> 认领 60 -> 编辑 60/60 -> 回读零差异）
- [x] 认领接口直调（210ms，1500 倍提速）
- [x] 全局测绘：六环节四件套（地图+模板）全产出
- [x] 飞书体验升级 + 环境修复 + 眼睛上线 + 店铺规则表
- [x] 代码 bug 修复（任务解析字段名/正则/format/飞书通知）
- [x] 审查 Agent 越权改动（ops 保留但未部署，文档已校正）
- [x] Windows 脚本编写（install.ps1/register-services.ps1/update.ps1，真机验收待做）
- [x] 认领编辑收尾（剩余件已由 60 件全链路任务消化）

## ✅ 本轮已完成（2026-08-08 晚，v0.2.0 交付基线）

- [x] **G1/G4｜git 基线修复**：feat/telegram-sync-optimize（MCP 13 工具 + 进度优化）fast-forward 合并 main 并推送；工作区 D22 滑块告警 + lib/ + tests/ 一并提交
- [x] **M1｜.mcp.json 跨平台**（⚠️ pi 时代结论，已失效）：原「绝对路径 → 相对路径 `mcp/index.js` + `cwd: "."`」经 pi-mcp-adapter 验证；**2026-08-09 复核：当前 WorkBuddy 注册实为绝对路径，跨平台同一份配置不成立**。详见 DEPLOYMENT-WINDOWS.md / WINDOWS-DESIGN.md 复核结论
- [x] **M2｜install.ps1 MCP 三件套**（⚠️ pi 时代，已作废）：装 pi-mcp-adapter + 校验 mcp/lib/.mcp.json + 配置 pi-browser-use——整条随 pi 删除不适用；WorkBuddy 下 MCP 注册见 AGENTS.md「MCP 工具」节
- [x] **W1｜preflight.sh Windows 分支**：NSSM 服务 Get-Service/Start-Service 自愈，禁 nohup 双 daemon
- [x] **交付教学手册**：`docs/客户使用说明.md`（指令/报告/FAQ/升级回滚）
- [x] **M3｜stores.json 策略定稿**：仓库携带默认店铺模板（clone 自带），.gitignore 注释更新，update.ps1 dirty 检查保护
- [x] 验证：tests 通过（feishu-notify 1/1）+ MCP 冒烟（13 工具注册）+ dxm_pool_status 只读回读（未认领 107）

## ✅ 交付前检查修复（2026-08-08 晚，分支 fix/delivery-preflight-blockers）

- [x] **PS5.1 兼容**：去 `?.`、UTF-8 BOM、Invoke-Checked 退出码门禁、旧版 Node 强制升级（tests/windows-static.test.mjs 静态守护）
- [x] **任务解析契约**：SUGGESTED_BATCH=10（lib/task-parse.js）+ TASK_RE 指令识别 + 飞书口径；状态原子写（.tmp+mv）
- [x] **客户实例隔离**：stores.json=占位模板（tracked），stores.local.json=真实实例（ignored），init.mjs 改写本地文件 + 占位门禁
- [x] **Windows 服务安全**：受限用户 ObjectName（禁 LocalSystem，fail closed）+ daemon 每日 token cap + preflight 真实 status 回读
- [x] **升级/回滚**：update.ps1 管理员要求/失败非零退出/MCP 迁移检查（v0.1.0 拒绝）/release-manifest 契约；start-*.ps1 移入 ops/.state
- [x] **MCP 安全/写后验证**：认领店铺门禁 + verified 判定、编辑折扣对账 + 七字段回读、采集基线、清理 confirmed 判定（lib/mcp-verify.js）
- [x] **统一检查入口**：`npm run check`（离线检查清单见 scripts/check.mjs）+ 交付检查测试全绿；MCP tools/list=13、版本口径一致、隐私扫描（哈希+正则）、git diff --check 通过（项数不硬编码，以实际运行为准）

## ✅ 交付前检查二轮修复（2026-08-08 晚，同分支，版本口径 0.2.1）

- [x] **A1 密码生命周期**：install/register-services 两个服务共用 $svcPwd，finally 统一清理；失败回滚两服务（静态控制流测试）
- [x] **A2 StartName 检查**：update.ps1/preflight.sh 对 LocalSystem/LocalService/NetworkService fail closed
- [x] **A3 仅当前部署用户**：服务账户不再允许输入其他用户
- [x] **A4 部分安装 fail closed**：manifest/CLI/凭证/配置失败 → configIssues → “部分安装未完成”非零退出
- [x] **A5 Start-ServiceChecked**：-ErrorAction Stop + Get-Service Running 回读
- [x] **A6 -SkipServiceRestart**：放行权限检查、跳过重启/回读、明确代码未生效
- [x] **B7 配置门禁加固**：唯一数字 idStr + 非空数字折扣 + 描述文件存在非空（storesConfigStatus/install/init/mcp 统一）
- [x] **B8 客户数据入 local**：store_profiles + 两份 description → knowledge/local/；手机号/offerId 清除
- [x] **B9 隐私扫描扩展**：版本化集合 + patterns 文件（手机号/token/绝对路径）
- [x] **C10/C11/C12 回读判定加固**：claim 全 delta 对账 / 无变种顶层价校验 / cleanup 归零才 cleared
- [x] **C13 单实例锁**：飞书轮询自动化串行 + 任务进行中拒绝新指令（替代原 bridge 跨进程锁，已随迁移删除）
- [x] **C14 批次语义**：本 run 首批 ≤10、报告剩余、发继续才下一批（文档+断言一致）
- [x] **D15/D16/D17/D18/D19**：版本 0.2.1 统一；manifest 精确版本安装校验；升级契约 verify-upgrade.mjs + 临时 git 仓库测试；Node 22.19.0；check 覆盖版本化集合
- [x] 验证：全部 tests 通过（67 项，三路复验新增：C 注释守卫/delta 方向/锁 grace 与 8 进程竞态/描述防重/offset fail-closed/init 原子写/同 tag 流程/StartName fail closed/服务账户/扩展门禁/隐私哈希/依赖精确集合/verify-runtime）；npm run check 通过；git diff --check 干净；无 staged；本地 ignored 配置/文案字节不变
- [x] **三路独立复验修复（2026-08-08）**：P0-1 C 注释、P0-2 delta 方向、P0-3 锁 grace；描述防重同源规范化、offset/tracker fail-closed、init 原子写；update 同 tag 继续重启、preflight/update/register StartName fail closed、服务账户完整身份、扩展缺失拦截、install 委托短生命周期子进程；privacy 哈希化+不跳过 tests、manifest requires.tests+精确依赖集、verify-runtime

---

## 🔴 严重（影响核心功能或部署）

- [x] **D1：install.sh 硬编码绝对路径** → 已修复：install.sh 改为动态探测（npm root -g / glob 兑底），文档不再写死本机路径（2026-08-08 交付前检查）
- [x] **D2：批量编辑脚本硬编码店铺文案** → 已修复：mcp/index.js BATCH_EDIT_JS 的 SHOPS 从 config/stores.local.json 动态注入（2026-08-08 交付前检查）
- [x] **D3：current_task.json 读写竞态** → 已修复：AGENTS.md 强制原子写入（tmp + mv），飞书轮询器读到半截 JSON 标记 unreadable 而非空闲（2026-08-08 交付前检查）

## 🟠 高（影响可靠性或正确性）

- [ ] **D4：飞书轮询批量上限（10）vs WorkBuddy 对话直发（60+）双轨行为未统一**
  - 同一指令，飞书轮询触发只做 10 件，WorkBuddy 对话直发做 60 件，软目标原则被架空
- [ ] **D5：运维脚本依赖 python3（pi 时代 ops/，已删除），原 preflight 也回避 python3**
  - 两个脚本对运行环境假设矛盾，Windows/无 python3 环境下 watchdog 静默失败
- [ ] **D6：experience.md 无限增长，"遗忘机制"未实际执行**
  - 文件已超 50KB，含大量一次性调试细节（情景记忆），不是语义记忆；每次任务开头读取消耗大量 token
- [ ] **D7：stat 滞后 -> 重复草稿，已知问题但无系统性防护**
  - 依赖 agent 每次遵守"重试前 getByProductId 确认"，一旦遗漏就产生脏数据；60 件需 90s 验证

## 🟡 中（影响可维护性或边界场景）

- [ ] **D18：SOP 文本与 MCP 工具双轨漂移**（2026-08-08 MCP 上线后）：6 环节已工具化但 template 文件未标记，Agent 可能旧路径执行；需给已工具化 template 加「已工具化，MCP 优先」标记 + 回退说明
- [x] **D19：MCP 二期+三期（2026-08-08 完成）**：找品 4 工具 + 趋势 3 工具（autocomplete/explore 网络监听/tiktok 探测）全验收通过；13 工具覆盖全环节执行，仅剩分析/粗筛/眼睛/报告为 Agent 决策
- [x] **D20：MCP server 无 Windows 支持** ✅ v0.2.0 已解决：.mcp.json 改相对路径（M1）+ install.ps1 补 MCP 三件套（M2）+ preflight Windows 分支（W1）；真机验证仍待执行（WINDOWS-DESIGN §4）

- [ ] **D8：飞书回调处理有死代码**（pi 时代 bot 桥，已删除）
- [ ] **D9：无日志轮转**（pi 时代日志，已删除）
- [ ] **D10：token 预算只管飞书轮询触发的任务，WorkBuddy 对话直发无限制**
- [ ] **D11：无版本锁定（pi 时代 MODULE_NOT_FOUND 事故；WorkBuddy 下无此风险）**
- [ ] **D12：sourcing_rules.md 过于单薄**（平台偏好空白、无价格区间、IP 词与 template 不同步）
- [ ] **D13：清理环节缺少正式 SOP 四件套**（无 page-map/template，步骤散在 dianxiaomi.md）

## 🟢 低（改进建议）

- [ ] **D14：飞书轮询游标非原子写入**（已改为 .tmp+mv 原子写，防重复处理）
- [ ] **D15：reports.md 有占位符模板行未清理**（2026-xx-xx 行混在实际报告中）
- [ ] **D16：sourcing_rules.md 与 sourcing-template.md 的 IP 排除词列表不同步**
- [ ] **D17：环境自愈脚本在 Windows 原生环境可能无法运行**（pi 时代 preflight.sh，已删除）

---

## 📋 上一轮遗留（低优先级，非诊断项）

- [ ] Windows 真机 Spike（WorkBuddy + Canary + **MCP 三件套验证**，无 NSSM）——设计态待真机验收
- [ ] TikTok 趋势源登录（工作浏览器登录一次）
- [ ] 部署包：初始化向导（install.ps1 已覆盖）；**客户使用说明 ✅ 已完成**（docs/客户使用说明.md）
- [ ] 规模化验证（1000 件/天）：分批 + cron + 日预算决策
- [ ] 定时触发（WorkBuddy 自动化）：时区确认 + 每日任务配置

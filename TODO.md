# 待办事项（TODO）

> 2026-08-08（晚）更新。新对话：读本文件 + AGENTS.md（自动加载）+ HANDOFF.md 即可接手。
> 上一轮全部任务已完成；**v0.2.0 交付基线已完成**（下方「本轮已完成」）。

## ✅ 上一轮已完成（归档）

- [x] **MCP 工具化（2026-08-08）**：自写 3c-helper MCP server（mcp/index.js，零依赖 CDP 桥复用 Canary 登录态）+ .mcp.json 注册 + 6 工具（pool_status/collect/claim_and_verify/verify_drafts/edit_batch/cleanup_failed）全链路验收通过（真实采集/认领/编辑/清理/草稿定位）；修复：pi 调用超时（requestTimeoutMs 120s）、checkProcess 响应结构、模板正则转义×2、弹窗遮罩挡按钮、自研 dropdown 选择器
- [x] 编辑接口直调测绘 + Step2 验证 + 批量四段固化（401ms/件，1300 倍提速）
- [x] 60 件全链路验证（采集 60/60 -> 认领 60 -> 编辑 60/60 -> 回读零差异）
- [x] 认领接口直调（210ms，1500 倍提速）
- [x] 全局测绘：六环节四件套（地图+模板）全产出
- [x] Telegram 体验升级 + 环境修复 + 眼睛上线 + 店铺规则表
- [x] 代码 bug 修复（bridge 字段名/正则/format.js/progress-notify）
- [x] 审查 Agent 越权改动（ops 保留但未部署，文档已校正）
- [x] Windows 脚本编写（install.ps1/register-services.ps1/update.ps1，真机验收待做）
- [x] 认领编辑收尾（剩余件已由 60 件全链路任务消化）

## ✅ 本轮已完成（2026-08-08 晚，v0.2.0 交付基线）

- [x] **G1/G4｜git 基线修复**：feat/telegram-sync-optimize（MCP 13 工具 + Telegram 进度优化）fast-forward 合并 main 并推送；工作区 D22 滑块告警 + lib/ + tests/ 一并提交
- [x] **M1｜.mcp.json 跨平台**：绝对路径 → 相对路径 `mcp/index.js` + `cwd: "."`（已验证 pi-mcp-adapter defaultCwd=ctx.cwd）
- [x] **M2｜install.ps1 MCP 三件套**：装 pi-mcp-adapter + 校验 mcp/lib/.mcp.json + 配置 settings.json pi-browser-use（existing/9222）
- [x] **W1｜preflight.sh Windows 分支**：NSSM 服务 Get-Service/Start-Service 自愈，禁 nohup 双 daemon
- [x] **交付教学手册**：`docs/客户使用说明.md`（指令/报告/FAQ/升级回滚）
- [x] **M3｜stores.json 策略定稿**：仓库携带默认店铺模板（clone 自带），.gitignore 注释更新，update.ps1 dirty 检查保护
- [x] 验证：tests 通过（slider-alert 1/1）+ MCP 冒烟（13 工具注册）+ dxm_pool_status 只读回读（未认领 107）

---

## 🔴 严重（影响核心功能或部署）

- [ ] **D1：install.sh 硬编码绝对路径，破坏单租户部署模型**
  - `PROJ="/Users/shawn/Project/3c-helper"` 和 `NODE_PATH` 版本号写死，客户部署时 launchd plist 指向不存在的路径
- [ ] **D2：批量编辑脚本硬编码店铺文案，与 editing_rules.md "无需改代码"声明矛盾**
  - `buildSaveJson()` 里 `DESC_CAIJIA`/`DESC_CHAOKE` 常量 + shopId 三元判断，新增店铺必须改 JS
- [ ] **D3：current_task.json 读写竞态，可能导致并发任务冲突**
  - bridge 用 `JSON.parse(readFileSync(...))` 读，agent 用 `writeFileSync` 写（非原子），读到半截 JSON 会被 try/catch 吞掉 -> bridge 误判空闲 -> 接受新指令

## 🟠 高（影响可靠性或正确性）

- [ ] **D4：bridge 批次上限（10）vs reactor 直发（60+）双轨行为未统一**
  - 同一指令，Telegram 触发只做 10 件，reactor 直发做 60 件，软目标原则被架空
- [ ] **D5：watchdog.sh 依赖 python3，但 preflight.sh 刻意回避 python3**
  - 两个脚本对运行环境假设矛盾，Windows/无 python3 环境下 watchdog 静默失败
- [ ] **D6：experience.md 无限增长，"遗忘机制"未实际执行**
  - 文件已超 50KB，含大量一次性调试细节（情景记忆），不是语义记忆；每次任务开头读取消耗大量 token
- [ ] **D7：stat 滞后 -> 重复草稿，已知问题但无系统性防护**
  - 依赖 agent 每次遵守"重试前 getByProductId 确认"，一旦遗漏就产生脏数据；60 件需 90s 验证

## 🟡 中（影响可维护性或边界场景）

- [ ] **D18：SOP 文本与 MCP 工具双轨漂移**（2026-08-08 MCP 上线后）：6 环节已工具化但 template 文件未标记，Agent 可能旧路径执行；需给已工具化 template 加「已工具化，MCP 优先」标记 + 回退说明
- [x] **D19：MCP 二期+三期（2026-08-08 完成）**：找品 4 工具 + 趋势 3 工具（autocomplete/explore 网络监听/tiktok 探测）全验收通过；13 工具覆盖全环节执行，仅剩分析/粗筛/眼睛/报告为 Agent 决策
- [x] **D20：MCP server 无 Windows 支持** ✅ v0.2.0 已解决：.mcp.json 改相对路径（M1）+ install.ps1 补 MCP 三件套（M2）+ preflight Windows 分支（W1）；真机验证仍待执行（WINDOWS-DESIGN §4）

- [ ] **D8：bot 桥回调处理有死代码**（feedback:good/bad、logged_in 回调永不触发）
- [ ] **D9：无日志轮转**（telegram-chat.log / bot-bridge.log 无限增长）
- [ ] **D10：token 预算只管 bridge 触发的任务，reactor 直发/cron 无限制**
- [ ] **D11：无版本锁定，pi 更新会破坏运行环境**（MODULE_NOT_FOUND 事故已发生）
- [ ] **D12：sourcing_rules.md 过于单薄**（平台偏好空白、无价格区间、IP 词与 template 不同步）
- [ ] **D13：清理环节缺少正式 SOP 四件套**（无 page-map/template，步骤散在 dianxiaomi.md）

## 🟢 低（改进建议）

- [ ] **D14：bot-offset.txt 非原子写入**（崩溃后可能重复处理消息）
- [ ] **D15：reports.md 有占位符模板行未清理**（2026-xx-xx 行混在实际报告中）
- [ ] **D16：sourcing_rules.md 与 sourcing-template.md 的 IP 排除词列表不同步**
- [ ] **D17：preflight.sh 在 Windows 原生环境可能无法运行**（依赖 bash/curl/grep）

---

## 📋 上一轮遗留（低优先级，非诊断项）

- [ ] Windows 真机 Spike（Git Bash + pi 链路 / NSSM 服务 / Canary+扩展 / **MCP 三件套验证**）——v0.2.0 基线已就绪，待真机验收
- [ ] TikTok 趋势源登录（工作浏览器登录一次）
- [ ] 部署包：初始化向导（install.ps1 已覆盖）；**客户使用说明 ✅ 已完成**（docs/客户使用说明.md）
- [ ] 规模化验证（1000 件/天）：分批 + cron + 日预算决策
- [ ] 定时触发（cron）：时区确认 + 每日任务配置

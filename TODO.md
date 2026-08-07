# 待办事项（TODO）

> 2026-08-07（晚）更新。新对话：读本文件 + AGENTS.md（自动加载）+ HANDOFF.md 即可接手。

## 🔴 高优先级（编辑提速，当前主线）

- [x] **Step 1：编辑接口测绘**——✅ 完成（2026-08-07 晚）：读 `GET shopeeProduct/edit.json` + 存 `POST shopeeProduct/add.json`（multipart: file=deflate zip 内含 shopeeSave.txt 全表单 JSON + op=1），实测 401ms/件保存成功；四段模板已沉淀到 edit-template.md「⚡ 接口直调编辑」节
- [x] **Step 2：编辑接口直调小批量验证（3 件）**——✅ 完成（2026-08-07 晚）：双色边（潮殼 499/459）、猫咪（彩家 289/239 + 类目修正）、秒變防摔补标题（潮殼 349/299）3/3 全通 + 回读核对。**关键方法：保存基底必须用目标商品自己的 UI 抓包**（edit.json 变种 id ≠ 保存 id，跨商品基底会整包覆盖目标——商品1 污染事故教训）；含决策约 1-2 分钟/件
- [x] **审查 Agent 越权改动**——✅ 审计完成（2026-08-07 晚）：① ops/ 保留，但**实测未部署**（launchd 无 plist、无 metrics.jsonl、ops/README.md 与 config.sh 不存在）——文档已改为现实，是否执行 `bash ops/install.sh` 待用户确认 ② inspect_images A+D 优化保留（以 A+D 返回逻辑为准；已同步修正 store_profiles 兜底流程） ③ Windows 适配保留（代码已完成，真机验收待做）
- [x] **代码 bug 修复（2026-08-07 晚，用户授权）**：① bridge 读 current_task.json 字段名 startedAt→started_at（进度时间显示修复）+ nameMap 补 claim_edit_verify ② bridge 看板 parse 正则适配 pi-reactor runs 实测格式（token/时间错位修复）+ format.js ISO 时间戳格式化 ③ progress-notify report 后 startTs 清零 + isStale 含 !startTs（防 <30min 连续任务报告耗时虚高）。已重启 bridge 生效
- [ ] **认领编辑收尾**：剩余 4 件编辑（jobId 24 终止时 4/8）+ 2 件补标题（3 件中秒變防摔已完成）+ 商品1（秒变17磁吸壳）污染删稿需重新采集/认领 ≈ 7 件（以店小秘实时池为准）——接口直调已就绪，可直接用四段模板批量处理

## 🟡 中优先级（规模与自动化）

- [ ] **灵活性验证**：4 类指令实测（更新趋势/采集 N/认领编辑 N/完整目标 N）
- [ ] **规模化验证（1000 件/天）**：依赖编辑接口直调落地后的成本重算
- [ ] **店小秘批量编辑能力调研**：批量改字段功能是否存在
- [ ] **定时触发（cron）**：时区确认 + 每日任务配置
- [ ] **成本核算指标**：每次任务报告带 token + 单件成本（PERFORMANCE.md 持续更新）

## 🟢 低优先级（产品化与增强）

- [ ] **🔧 全链路验收（用户已确认一致性，下一步）**：跑一次完整任务（建议「认领编辑 4」起步），验收关注：① 每个节点耗时（报告必须附逐节点耗时：搜索/粗筛/采集/回读/认领/编辑/保存/回读）② 最终汇报质量（固定结构 + 回读核对结果 + 抽查链接）
- [ ] **Windows 真机 Spike**：Git Bash + pi 链路 / named pipe / NSSM 服务 / Canary+扩展（WINDOWS-DESIGN.md 有完整清单）
- [ ] **TikTok 趋势源登录**（工作浏览器登录一次）
- [ ] **部署包**：初始化向导 + 客户使用说明
- [ ] **bot 桥开机自启**（launchd 已由 Agent 建，验证）
- [ ] **3 件商品标题补写**（2026-08-06 留空：潮殼磁吸壳/彩家花朵壳/彩家珍珠挂绳）

## ✅ 已完成（最近）

- [x] 全局测绘：采集/找品/趋势 地图+模板全产出（六环节四件套齐备）
- [x] **编辑接口直调测绘（Step 1）**：读/存接口全破解，401ms/件实测成功（2026-08-07 晚）
- [x] Telegram 体验升级：3 分钟新消息推送 / 闲聊不触发任务 / thinking 可见 / HTML 统一风格 / 对话日志
- [x] 环境修复：NODE_PATH 方案（弃符号链接）+ 事故沉淀 + 先检索后探索原则
- [x] 眼睛上线：inspect_images（minimax-m3）+ 视觉筛选规则
- [x] 店铺规则表 + 分批认领 + 12 步编辑模板 + JS 回读

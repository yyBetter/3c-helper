# 平台操作 SOP（程序性记忆）

> 各平台"怎么操作"的沉淀手册。Agent 每次任务**执行前读**对应平台 SOP，**执行后补充**新学到的步骤/踩坑。
> 与 experience.md 的分工：SOP 记"怎么做"（步骤、入口、按钮位置）；experience.md 记"偏好/教训/来源状态"。
> 规则：涉及平台操作的任务，先读本目录对应文件；执行中发现新步骤/新坑，任务结束前写回本目录。
> **改动后必做（D20）**：本目录任何文件改动后，按 `knowledge/verification-checklist.md` 分级跑回归评测（L1 不跑 / L2 单环节 3 件 / L3 全链路 3 件），结果入 reports.md。

## 平台文件（按平台的操作 SOP）

| 平台 | 文件 | 状态 |
|---|---|---|
| 1688 | `sops/1688.md` | ✅ 已提炼（2026-08-07：搜索/提取/链接采集/粗筛/踩坑） |
| 52HQB | `sops/52hqb.md` | ✅ 已提炼（2026-08-07：列表提取/按钮采集/扩展异常/链接采集不支持） |
| 店小秘 | `sops/dianxiaomi.md` | ✅ 已提炼（采集/认领接口/编辑接口指针/清理/踩坑）；**采集/认领/编辑/清理已 MCP 工具化（2026-08-08），本文件为兑底排查文档** |
| 谷歌趋势 | `sops/trend-page-map.md` + `sops/trend-template.md` | ✅ 已提炼（autocomplete 免 token / explore DOM 主路径 / widgetdata 429 降级） |
| TikTok 创意中心 | 同上（trend 环节文件内） | ✅ 已探测（登录墙策略：跳过记录，不硬闯） |

> 注：趋势/TikTok 未单建平台文件，统一沉淀在 trend-page-map.md / trend-template.md（TEMPLATE-STANDARD 四件套结构）。

## 环节四件套（地图 + 模板，见 TEMPLATE-STANDARD.md）

| 环节 | 页面地图 | 动作模板 | 状态 |
|---|---|---|---|
| 编辑 | edit-page-map.md | edit-template.md（含接口直调四段配方） | ✅ **已 MCP 工具化**（dxm_edit_batch，2026-08-08）；地图/模板保留为兑底 |
| 认领 | claim-page-map.md | 配方内嵌 dianxiaomi.md（接口直调首选 + 页面回退） | ✅ **已 MCP 工具化**（dxm_claim_and_verify / dxm_verify_drafts，2026-08-08） |
| 采集 | acquisition-page-map.md | acquisition-template.md | ✅ **已 MCP 工具化**（dxm_collect / dxm_pool_status，2026-08-08） |
| 找品 | sourcing-page-map.md | sourcing-template.md | ✅ **已 MCP 工具化**（src_search_1688 / src_search_52hqb / dxm_collected_ids，2026-08-08）；粗筛+眼睛仍 Agent 按 sourcing_rules |
| 趋势 | trend-page-map.md | trend-template.md | ✅ **已 MCP 工具化**（trend_autocomplete / trend_explore / trend_tiktok_status，2026-08-08）；分析+报告仍 Agent |
| 清理 | `sops/cleanup-page-map.md` | `sops/cleanup-template.md` | ✅ **已 MCP 工具化**（dxm_cleanup_failed，2026-08-08） |

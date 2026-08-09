---
name: run-collection
description: 3C Helper「选品采集 N」任务编排（飞书/WorkBuddy 指令「采集 N」「采 N」触发）。固定步骤：断点检查 → 读 sourcing_rules + sourcing_logic 定分配方向 → dxm_collected_ids 预取已采池 → src_search_1688 / src_search_52hqb 搜候选（带 excludeIds）→ 标题粗筛 + 主图去重 → 眼睛筛选 → dxm_collect 批量提交（写前/写后基线回读）→ 报告。选品分析（粗筛/眼睛/分配）仍由 Agent 决策，工具只做提取与对账。不要在没有采集任务时加载本 skill。
agent_created: true
---

# 选品采集（run-collection）

> 目的：把找品→采集编排固化，防止漏掉已采池预取（D19）、分配方向（sourcing_logic 铁律）、写后回读等关键步骤。操作细节以 `knowledge/defaults/sops/sourcing-template.md` 为权威参照（JS 模板/正则/GBK 编码不在此重复）。

## 0. 前置（必做）

1. **断点检查**（AGENTS.md 强制）：读 `current_task.json` + `reports.md` 最近一条 + `dxm_pool_status` 实际池子。上次采集已入库但未汇报 → 补发报告不重采；采了一半 → 只补剩余。
2. **读规则**：
   - `knowledge/defaults/sourcing_rules.md`（过滤标准/价格带/IP 词/平台偏好）
   - `knowledge/local/sourcing_logic.md`（**分配方向铁律**：品类锚 手机壳48/挂绳24/耳机壳15/表壳7/平板壳6 + 源头 52HQB floor / 1688 flex + 店铺份额从店档取，禁止写死店名）
   - `experience.md`「采集」教训（风控/登录墙/去重坑）
3. **读池子基线**：`dxm_pool_status` → 全部/未认领/失败 计数（写后对账用）。

## 1. 预取已采 ID 池（D19，找品前必做）

- `dxm_collected_ids`：翻 5 页收集 1688 offerId + 52HQB 商品 ID。
- **粗筛对照必须用完整池**（禁止手写子集——曾漏 ID 导致重复提交被服务端拦截，教训见 experience.md）。
- 52HQB 的 `isCollect` 字段不可靠（恒 0），已采判定只认店小秘池。

## 2. 定分配方向（按 sourcing_logic 执行）

- 按 `sourcing_logic.md` 取：品类锚 + 各店 `sourcing_ratio`/`category_weight`/`style_orientation`（从店档读，不写死）→ 本次采哪些品类关键词、哪些风格 cell。
- 趋势款 10-15%（用最近趋势报告方向）+ 基础款 85-90%（按锚分配）。
- 软目标原则：N 是期望，实际按池子与可采量判断，报告说明差距原因。

## 3. 搜索候选（工具优先）

- `src_search_1688`：关键词 **GBK 编码**（1688 只认 GBK，UTF-8 乱码返错）；节流：换词间隔 ≥30s、并行 ≤2-3 标签（滑块触发 → 停手 ≥10min，转 52HQB）。
- `src_search_52hqb`：UTF-8 编码；⚠️ 未登录**静默返回 0 结果**（不报错）——0 结果时先查登录态（ensure-work-browser skill §3），确认是登录墙还是真没货。
- 都传 `excludeIds[]`（步骤 1 的池）过滤已采。
- 候选不足 → 换词/详情页相关区/52HQB 补足，报告说明。

## 4. 标题粗筛 + 主图去重（Agent 决策）

- **标题粗筛**（sourcing-template §3 正则）：排除词（手机整机/非目标品类）→ 拒；目标词缺失 → 拒；IP 词（21 个列表，与 sourcing_rules.md 同步）→ 拒；`isCopyright` 标记 → 拒。
  - ⚠️ 「耳机/手表/平板」仅当标题无 壳/套/保护/挂绳/支架 等目标词时才视为整机排除（避免误杀耳机壳）。
- **主图 URL 去重**：同款多链接（同主图 URL）只留一个，避免近重复。
- 粗筛后仍多的 → 按价格带（sourcing_rules.md：手机壳 2-20 CNY 等）+ 趋势匹配度排序取所需数量。

## 5. 眼睛筛选（视觉，Agent 直接看图）

- 主图按批查看（5-10 张/批），逐张判：类型=手机/其他 → 拦截；IP 风险 → 拦截；审美 <3 → 拦截。
- 通过 = 候选列表减拦截项；**眼睛只做找品筛选，不参与店铺匹配**。
- 不要为凑数量放低标准（软目标原则：做多少算多少）。

## 6. 批量提交采集

- `dxm_collect`：传通过筛选的标准链接（1688 `https://detail.1688.com/offer/<offerId>.html`；52HQB 详情页按钮路径见 sops/52hqb.md）。
- 工具内置写前/写后基线回读；**首返 stat 可能滞后**（如 +3 实为 +7）——以最终 `dxm_pool_status` 稳定值为准，禁止凭单次 stat 重试。
- 重复链接会被服务端拦截（进失败 tab「已存在相同链接」）——正常去重，不是失败，报告归因。

## 7. 回读核对（强制写后验证）

- 工具返回的 stat_before/stat_after + 最终 `dxm_pool_status` 对账：净增数 = 提交数 − 去重 − 失败。
- 抽验 3-5 件：标题与来源链接与提交清单一致。
- 失败项若残留 → 报告说明（清理走 dxm_cleanup_failed，属另一任务，不擅自清除非本次失败项以外内容）。

## 8. 报告（固定结构）

```
📊 任务报告 · 选品采集 N  目标：N 件 · 实际：M 件
- 来源分布（1688/52HQB × 品类）与关键数据（净增/去重/失败）
- 分配方向说明（按 sourcing_logic 哪个锚/哪家店份额）
- 差距原因（饱和/风控/登录墙/价格带）
- 异常清单（滑块/静默 0 结果/stat 滞后等）
- 🔗 抽查链接（3-5 条代表性商品）
```

- 经 `scripts/feishu-report.mjs` 推送；进度消息经 `lib/feishu-notify.js`（开始/预取完成/采集前/回读前/结束 ≥4 次）。
- 批次契约：飞书触发 ≤10/批（执行完首批即停，报告剩余）；WorkBuddy 对话直发不限。N>上限时进度跨批记 `current_task.json`（原子写 tmp+mv）。

## 9. 收尾

- 更新 `experience.md`：新坑/新有效步骤写回（标签格式：**【分类标签】**，见 verification-checklist.md）；「历史方向」记录本次采集方向与饱和状态。
- 发现新页面结构/新坑 → 写回 `sourcing-page-map.md` 踩坑区。

## 相关引用

- 操作参照：`knowledge/defaults/sops/sourcing-template.md`（GBK 编码/粗筛正则/JS 提取）、`acquisition-template.md`、`sops/1688.md`、`sops/52hqb.md`
- 规则：`knowledge/defaults/sourcing_rules.md`、`knowledge/local/sourcing_logic.md`（优先级 local > defaults）
- 工具：`dxm_collected_ids` / `src_search_1688` / `src_search_52hqb` / `dxm_collect` / `dxm_pool_status`（MCP 3c-helper）
- 上游 skill：`run-trend-update`（趋势方向词）、`resume-task`（断点检查）

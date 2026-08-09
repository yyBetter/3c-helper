---
name: run-trend-update
description: 3C Helper「更新趋势」任务编排（每日 9:00 定时自动化 / 飞书或 WorkBuddy 指令「更新趋势」触发）。把趋势环节收敛为固定步骤：TikTok 登录墙探测 → 品类基础词初始化 → trend_autocomplete 扩词 → trend_explore 逐个词读时间线/相关词（含 multiline 超时降级 SOP 主路径）→ 近8周 vs 前8周分析（hasData 过滤）→ 提炼找品方向 → 小报告推飞书。执行前先读本 skill；分析决策仍由 Agent 执行，工具只负责取数。不要在没有趋势任务时加载本 skill。
agent_created: true
---

# 更新趋势（run-trend-update）

> 目的：每日趋势任务按固定步骤执行，避免每次现场拼流程、重复踩工具超时/降级坑。步骤以 `knowledge/defaults/sops/trend-template.md` 为权威操作参照（本 skill 只做任务级编排，JS 细节不在此重复）。

## 0. 前置（每次进入先做）

1. **断点检查**（AGENTS.md 强制）：读 `current_task.json` + `reports.md` 最近一条。趋势任务一般无跨批概念，若发现上次「更新趋势」已完成但报告未推送 → 补推报告（report_sent 判据，见 §6），不重跑。
2. **读 experience.md「来源状态 + 历史方向」**：上次趋势方向是什么、各来源可用状态——避免重复方向、知道该跳过哪些源。
3. **读 trend-template.md / trend-page-map.md**：操作定位与 JS 模板（执行中可回查）。

## 1. 探测来源可用性（并行/快速）

- `trend_tiktok_status`：TikTok 创意中心登录墙探测。未登录 → **跳过并记录**（不硬闯、不登录墙截图），只用谷歌趋势。
- 谷歌趋势 TW 免登录，默认可用；`trend_explore` 报 429/异常 → 记入报告异常清单，继续其他词。

## 2. 关键词初始化与扩词

1. **基础词**：5 类品类词（手机壳 / iPad壳 / 耳机壳 / 手机挂件 / 手表壳）+ 上次趋势方向词（如 Samsung S26 手機殼）+ 大盘词（手機殼）。
2. `trend_autocomplete` 逐个扩词：每词取前 5 建议，合并去重。
3. **总量控制 8-15 词**（含扩词），避免 token 浪费；超出时按"新方向 > 已有方向复查"排序取舍。

## 3. 逐个词 explore 取数

对每个选定词调 `trend_explore`：

- **时间线**：52 周逐周值。⚠️ **必须先过滤 `hasData:false` 的周**（无数据 ≠ 0，不过滤均值严重低估）。
- **相关词**：TOP + RISING（RISING 可能为空，属正常）。
- **地区分布**：有则看，无则略。

**⚠️ multiline 超时降级（2026-08-09 实测，工具已知坑）**：`trend_explore` 的 multiline 解析超时不代表数据失败（network 全 200 + 页面已渲染）。工具超时 → 改走 SOP 主路径：

```
browser 直构 explore?geo=TW&q=<kw> URL → 等渲染 → browser_list_network_requests 找 widgetdata/multiline reqid
→ browser_get_network_request 读响应体 → strip 前缀 → JSON.parse → timelineData 逐周值
```

（⚠️ 若当前环境无 browser_* 工具，则用页面直构 + network 读取的等价方式，见 trend-template.md「2b/3」备选：related queries DOM 读取。发现新可用路径 → 写回 trend-template.md。）

## 4. 分析（Agent 决策，工具只供数）

每个词输出判断：

| 指标 | 算法 | 判定 |
|---|---|---|
| 趋势方向 | 近 8 周均值 vs 前 8 周均值 | ≥1.5× = ↑上升 / ≤0.7× = ↓下降 / 其他 = →平稳 |
| 峰值 | 时间线最大值的 3 周 | 新机型发布/节日爆点信号 |
| 新词 | RISING + Breakout 标记 | 未出现在历史方向的词 = 新方向候选 |
| 品牌词 | 惡魔/犀牛盾/casetify 等 Breakout | 风格平替机会（禁仿品牌，只做方向不做品） |

## 5. 产出找品方向

- **2-3 条可执行找品建议**：每条 = 关键词 + 目标品类 + 期望价格带（按 sourcing_rules.md 价格带核对）+ 对应店铺风格（按 sourcing_logic.md 店铺维度，不写死店名）。
- **特殊关注产品/话题 1-2 条**（峰值爆点、RISING 词）。
- 新方向先小批量验证再放量（如 S26 壳：首搜即 8 新候选才算"可采空白方向"）。

## 6. 小报告推送（固定结构，Markdown）

```
📊 趋势报告 · <date 用 date 命令实取>
- 热点词 TOP5（含 Breakout/涨幅标记 + 峰值时间）
- 上升方向 → 找品建议（2-3 条）
- 特殊关注产品/话题（1-2 条）
- 来源说明：谷歌趋势 TW（TikTok 未登录跳过/已用）
```

- 经 `scripts/feishu-report.mjs` 推送；执行中进度消息经 `lib/feishu-notify.js`（开始/取数完成/分析完成/结束 ≥4 次）。
- 报告只留摘要与方向，不落地商品级数据。

## 7. 收尾

- 更新 `experience.md`「历史方向」：本次方向、可用来源状态变更（如 TikTok 登录了）。
- 报告追加到 `reports.md`（固定格式：目标/实际/差距原因/异常清单/抽查链接；趋势任务抽查链接可省或给代表性方向词）。
- 异常（429/工具超时/来源不可用）全部记入报告异常清单。

## 相关引用

- 操作参照：`knowledge/defaults/sops/trend-template.md`（JS 模板/降级路径）、`trend-page-map.md`
- 规则：`AGENTS.md`「趋势来源/异常策略」、`experience.md`「趋势」教训
- 工具：`trend_tiktok_status` / `trend_autocomplete` / `trend_explore`（MCP 3c-helper）

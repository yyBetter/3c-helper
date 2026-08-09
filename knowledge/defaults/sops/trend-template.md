# 趋势 · 动作模板

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_wait_for` / `browser_list_network_requests` / `browser_get_network_request`）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。趋势数据读取已由 MCP 工具 `trend_explore` 覆盖（它内部监听页面自调 `widgetdata`，无需手动读 network），**勿调用 `browser_*`**。缺口：`trend_explore` 监听超时**无兜底降级**（方案 B 待授权，见 `tmp/migration-audit-2026-08-09.md` P0-1）。

> ⚠️ **已部分 MCP 工具化（2026-08-08）**：扩词/explore 读取/登录墙探测走 `trend_autocomplete` / `trend_explore` / `trend_tiktok_status` 工具；本文件保留**分析逻辑/JS 解析细节**供 Agent 执行与排查。

> 基于 `trend-page-map.md` 的执行模板。「更新趋势」任务**必须按本模板执行**。
> 核心：关键词 → autocomplete 扩词 → explore 页面自调 widgetdata → **network 读响应体** → 分析 → 小报告。
> 范围：3C 配件类（手机壳/iPad壳/耳机壳/手机挂件/手表壳），台湾地区。

## 动作模板（6 步）

| 步 | 动作 | 定位（地图节） | 操作 | 填什么 |
|---|---|---|---|---|
| 1 | 探测 TikTok 可用性 | TikTok 登录墙 | 开 `/creativecenter/trends` 查 Log in / Data error | 不可用 → 跳过（记录），只用谷歌趋势 |
| 2 | 关键词初始化 | 品类基础词 | 直构 explore URL 或调 autocomplete API | 5 类 × 基础词（手机壳/iphone 17 pro 手机殼/airpods 保护套/手机挂绳…） |
| 3 | autocomplete 扩词 | `/trends/api/autocomplete/<kw>` | JS fetch（免 token），strip 前缀解析 | 每个基础词拿前 5 建议，合并去重 |
| 4 | 逐个词 explore + network 读数据 | explore URL 直构 | 导航 → 等渲染 → **network 请求读响应体**（主）或 JS 读 related queries DOM（辅） | 时间线逐周值（过滤 hasData）+ TOP/RISING 相关词 |
| 5 | 分析 | — | 对比近 8 周 vs 前 8 周均值、峰值时间 | 上升词/新词/爆点 → 找品方向 |
| 6 | 小报告 | 飞书报告 | 结构：热点词 + 方向建议 + 特殊关注产品 | 喂给找品环节 |

## JS 模板

### 1) autocomplete 扩词（免 token）

```js
async function ac(kw) {
  const r = await fetch('/trends/api/autocomplete/' + encodeURIComponent(kw) + '?hl=en-US&tz=-480', { credentials: 'include' });
  const t = await r.text();
  const j = JSON.parse(t.replace(/^\)\]\}',?\s*/, ''));
  return (j.default?.topics || []).map(x => ({ title: x.title, type: x.type, mid: x.mid }));
}
// 用法：Promise.all(['手机壳', 'airpods 保护套'].map(ac)) → 合并去重
```

### 2) explore + 数据读取（主路径：network 读 widgetdata 响应）

```js
// 前置：页面已导航到 explore?geo=TW&q=<kw> 且数据已渲染（browser_wait_for 相关查询链接出现）  ⚠️ browser_wait_for / browser_list_network_requests / browser_get_network_request 均是 pi-browser-use 工具，**WorkBuddy 无执行者**；trend_explore 已内置监听页面自调 widgetdata，正常无需手动读 network。监听超时**无兜底**（方案 B 待授权）
// 1. browser_list_network_requests（resourceTypes=[xhr,fetch]）找 reqid：
//    - widgetdata/multiline     → 时间线逐周数据（解析见下）
//    - widgetdata/relatedsearches → 相关搜索 TOP/RISING（页面有 ENTITY 与 QUERY 两个）
//    - widgetdata/comparedgeo    → 地区分布
// 2. browser_get_network_request 读响应体（自动解 gzip），strip 前缀后 JSON.parse：
//    j = JSON.parse(body.replace(/^\)\]\}',?\s*/, ''))
// 3. 时间线（52 周）：j.default.timelineData.map(d => ({
//      t: d.formattedAxisTime,        // '2026年7月26日'
//      v: d.value[0],                 // 0-100
//      hasData: d.hasData,            // ⚠️ false = 无数据周（v=0 是占位不是真 0），分析前必须过滤
//      partial: !!d.isPartial         // 最近一周可能未完整
//    }))
// 4. 相关词：j.default.rankedList[0].rankedKeyword（TOP）/ [1].rankedKeyword（RISING，可能空）
//     每项 { query, value, formattedValue, hasData, link }
```

### 2b) related queries DOM 读取（辅助：页面已渲染时快速看 rising 词）

```js
// ⚠️ 导航链接（timeline 探索/Explore）href 也含 explore?q=，必须排除：文本含 timeline/Explore/探索 或链接为导航的
// ⚠️ 相关词文本格式：`1 2026 - 主題 飆升`（排行 + 词 + - 類型 + 飆升/Breakout）
const links = Array.from(document.querySelectorAll('a[href*="trends/explore?q="]'))
  .filter(a => !a.href.includes('/g/'))                    // topic 带 /g/ mid，query 不带
  .filter(a => !/timeline|Explore|探索|Trending now/i.test(a.textContent));  // 排导航
const parsed = links.map(a => {
  const t = a.textContent.replace(/\s+/g, ' ').trim();
  const m = t.match(/^(\d+)\s*(.*?)(?:-\s*[^ ]+)?\s*(飆升|爆红|Breakout|\+\d+%)?$/);
  return { rank: m?.[1] || null, q: (m?.[2] || t).trim(), flag: m?.[3] || null };
}).slice(0, 10);
// 注意：subregion 区（台北市 100）也带 progress-label class，若用 class 定位需按容器区分
```

### 3) explore API 直调（拿 JSON 数据，备选）

```js
const strip = s => s.replace(/^\)\]\}',?\s*/, '');
const req = { comparisonItem: [{ keyword: '手机壳', geo: 'TW', time: 'today 12-m' }], category: 0, property: '' };
const r = await fetch('/trends/api/explore?hl=en-US&tz=-480&req=' + encodeURIComponent(JSON.stringify(req)), {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json;charset=UTF-8' },
  body: window.xsrfToken                      // ⚠️ 必须带 xsrfToken 否则 500
});
const j = JSON.parse(strip(await r.text()));  // j.widgets[] 含 token
// ⚠️ widgetdata 手动 fetch 必 429 → 不要试；直接走第 2 步 network 读页面自调响应
```

### 4) 分析逻辑（hasData 过滤版）

```js
// 输入：ts = [{t:'2026-06-01', v:12, hasData:true}, ...]（近一年 52 周，network 读回）
// ⚠️ 先过滤 hasData=false 的周（无数据 ≠ 0），否则均值严重低估
const valid = ts.filter(x => x.hasData);
// 近 8 周均值 vs 前 8 周均值
const last8 = ts.slice(-8), prev8 = ts.slice(-16, -8);
const avg = a => a.reduce((s, x) => s + x.v, 0) / a.length;
const ratio = avg(last8) / Math.max(1, avg(prev8));
`${ratio >= 1.5 ? '↑上升' : ratio <= 0.7 ? '↓下降' : '→平稳'}（近8周均值 ${avg(last8).toFixed(1)} vs 前8周 ${avg(prev8).toFixed(1)}）`;
// 峰值周：ts 中 v 最大的 3 周（新机型发布/节日爆点信号）
```

## 报告结构（小报告，飞书）

```
📊 趋势报告 · <日期>
- 热点词 TOP5（含 Breakout/涨幅标记 + 峰值时间）
- 上升方向 → 找品建议（2-3 条）
- 特殊关注产品/话题（1-2 条）
- 来源说明：谷歌趋势 TW（TikTok 未登录跳过/已用）
```

## 效率铁律

- 扩词走 API（快），数据读取主走 **network 读 widgetdata 响应**（页面自调 200 稳定）；DOM 只作 related queries 辅助（需清洗）；widgetdata 手动 fetch 不试（必 429）
- 每词一个导航 + 一次 JS 读取，不截图
- 关键词控制在 8-15 个（含扩词），避免无谓 token 消耗
- 发现新结构/新坑 → 写回 trend-page-map.md

# 趋势页 · 页面地图

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_list_network_requests` / `browser_get_network_request`）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。趋势数据读取已由 MCP 工具 `trend_explore` 覆盖（它内部监听页面自调 `widgetdata`，无需手动读 network），**勿调用 `browser_*`**。缺口：`trend_explore` 监听超时**无兜底降级**（方案 B 待授权，见 `tmp/migration-audit-2026-08-09.md` P0-1）。

> 谷歌趋势（台湾） + TikTok 创意中心。2026-08-07 全局测绘（API 路径实测 + 登录墙确认）。
> 执行前读本地图 + `trend-template.md`。

## 谷歌趋势（主源，免登录）

### 入口与状态

- Explore URL 直构：`https://trends.google.com/trends/explore?geo=TW&q=<关键词>`（URL 编码）
- 登录态：免登录 ✅（有 Google 账号登录态更稳，浏览器持久）
- 页面重定向：会带 `hl=en-US` 等参数，无碍
- ⚠️ 新版 UI 提示（Try the new experience）弹窗可忽略，Dismiss 或不管

### 页面 DOM（数据已渲染后）

| 数据 | DOM 定位 | 备注 |
|---|---|---|
| 时间线 | ⚠️ **DOM 无逐点数值**（2026-08-07 实测：图表 SVG 只有 y 轴刻度 25/50/75/100，无日期+值文本）——数值必须走 network 读 widgetdata 响应（见下） | 主路径见下 |
| Related queries | `a.progress-label` 链接文本 + 飆升/Breakout 标记 | 找品方向主要来源（rising）；⚠️ 文本含排行数字/`- 類型`后缀需清洗；⚠️ `progress-label` 被 subregion 区共用（需按父容器区分）；⚠️ 导航链接（timeline/Explore/探索）href 也含 `explore?q=` 会混入，须排除 |
| Related topics | 同上区域（topic 链接带 `/g/` mid） | 次要看 |
| Interest by subregion | 地区按钮文本（台北市 100 / 台中市 58…） | 次要 |
| 搜索框 | `input[aria-label="Add a search term"]` | 关键词输入/替换 |

### 内部 API（2026-08-07 实测）

| 接口 | 方法 | 关键点 | 状态 |
|---|---|---|---|
| `/trends/api/autocomplete/<kw>?hl=en-US&tz=-480` | GET | **免 token**；返回 `)]}'\n{"default":{"topics":[{mid,title,type}]}}`，前 5 建议 | ✅ 稳定（扩词用） |
| `/trends/api/explore?hl=en-US&tz=-480&req=<urlencoded JSON>` | POST | **body = `window.xsrfToken` 字符串**（Content-Type: application/json）；req=`{comparisonItem:[{keyword,geo:"TW",time:"today 12-m"}],category:0,property:""}`；返回 widgets（TIMESERIES/GEO_MAP/RELATED_TOPICS/RELATED_QUERIES + token） | ✅ 稳定 200 |
| `/trends/api/widgetdata/multiline?req&token&tz=-480` | GET | 时间线数据；token 用 explore 返回的 | ⚠️ **不稳定**：新 explore 签发的 token 调 widgetdata 常 429（绑定页面初始会话）；实测页面加载时的 token 可 200 |
| `/trends/api/widgetdata/relatedsearches?req&token` | GET | 相关搜索 TOP/RISING | ⚠️ 同 429 风险 |

**关键坑**：
- explore 的 req **必须在 URL query**（放 body 会 500）
- explore 的 body 必须带 `window.xsrfToken`（页面内联脚本注入，42 字符），否则 500
- 响应统一带 JSONP 前缀 `)]}'\n`，解析前 strip：`s.replace(/^\)\]\}',?\s*/, '')`
- widgetdata 手动 fetch 必 429 → **降级主路径：导航 explore URL 让页面自己加载（页面自调全 200），然后从 network 请求读响应体**（见下）

### 推荐主路径（2026-08-07 全局测绘实测，数据最全）

**页面自身加载时调 widgetdata 全部 200**（实测 multiline/comparedgeo/relatedsearches×2 均 200；手动 fetch 同样 URL 却 429——绑定页面会话）。因此：

1. 直构 `explore?geo=TW&q=<kw>` → 等页面渲染完（related queries 链接出现）
2. `browser_list_network_requests`（resourceTypes=xhr/fetch）找 `widgetdata/multiline`（时间线逐周）、`widgetdata/relatedsearches`（TOP/RISING 相关搜索）、`widgetdata/comparedgeo`（地区）的 reqid  ⚠️ `browser_list_network_requests` / `browser_get_network_request` 是 pi-browser-use 工具，**WorkBuddy 无执行者**；`trend_explore` 已内置监听页面自调 widgetdata 响应，正常无需手动读 network。监听超时**无兜底**（方案 B 待授权）
3. `browser_get_network_request` 读响应体 → strip JSONP 前缀 → JSON 解析

数据形态（已实测）：
- **multiline**：`default.timelineData[]` = `{time, formattedTime(2026年7月26日至8月1日), formattedAxisTime, value:[0-100], hasData, isPartial(最近一周)}`
- ⚠️ **hasData=false 的周 value=0 是"无数据"不是真 0**（搜索量太低 Google 不给值）——做均值/趋势分析必须过滤 hasData=false，否则严重低估
- **relatedsearches**：`default.rankedList[0].rankedKeyword`=TOP，`[1]`=RISING（`{query, value, formattedValue, hasData, link}`）；TOP 或 RISING 可能为空数组
- 页面有 2 个 relatedsearches 请求：keywordType=ENTITY（相关主题）与 QUERY（相关查询），req URL 里可见

## TikTok 创意中心（需登录）

### 登录墙状态（2026-08-07 实测）

- URL：`https://ads.tiktok.com/business/creativecenter/trends`
- **现状：未登录**。`/trends` 重定向到 `/business/creativecenter/pc/en?rid=...`（PC 英文首页）
- 页面可打开，Trend Discovery 区存在；未登录态数据 API 失败（曾有 Data error 卡片，2026-08-07 复测未渲染但 **Log in 按钮稳定存在**）
- 右上角显示 **Log in** 按钮（`div` 文本 === 'Log in'）→ **登录墙主信号**：趋势数据必须登录态

### 处理策略

1. 执行前先探测：开页面 → 查文本 === 'Log in' 的元素存在（主信号）；Trend Discovery 区 Data error 卡片（辅助信号，可能不渲染）
2. 未登录 → **按 AGENTS.md 趋势异常策略**：记录「该来源拿不到」→ 跳过 TikTok 继续谷歌趋势，不硬闯登录
3. 首次人工登录一次后（Canary profile 持久），后续可读：
   - 登录后趋势数据 URL 形态（待登录后补测，写入本文件）
4. 需要人工登录时：浏览器停在登录页 → sendFeishuMessage（飞书）通知用户 → 超时未登录记入日志

## 关键词范围（AGENTS.md 定）

手机壳、iPad 壳、耳机壳、手机挂件、手表壳等 3C 配件类（可按需扩充）。

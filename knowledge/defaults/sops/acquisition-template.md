# 采集 · 动作模板与 JS 回读

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_fill` 等）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。采集已由 MCP 工具 `dxm_collect` / `dxm_pool_status` 覆盖，**勿调用 `browser_*`**。缺口：52HQB 详情页「按钮采集」当前无 MCP 工具（方案 B 待授权，见 `tmp/migration-audit-2026-08-09.md` P0-1）；52HQB 候选改走 `src_search_52hqb`。

> ⚠️ **已 MCP 工具化（2026-08-08）**：正常执行走 `dxm_collect` / `dxm_pool_status` 工具（mcp/index.js），本文件为**兑底排查文档**（工具失效/接口变更时使用）。

> 基于 `acquisition-page-map.md` 的执行模板。采集任务**必须按本模板执行**。
> 核心：链接批量粘贴 → 提交 → 异步轮询 → 计数回读。控件选择器见地图，本文件只写步骤。

## 前置检查（每任务开头）

1. 读 `acquisition-page-map.md` + `sourcing_rules.md`（过滤标准）
2. 清「采集失败」tab 残留（dianxiaomi.md §采集失败项清理）——失败项会污染计数
3. 记基线：切「全部」tab 读当前总数（或调 count.json）

## 动作模板（5 步）

| 步 | 动作 | 定位（地图节） | 操作 | 填什么 |
|---|---|---|---|---|
| 0 | 基线计数 | 采集箱 tabs / count.json | JS 读 `count.json` 或 tab 文本 | `baseline.all` / `baseline.no` 记入任务上下文 |
| 1 | 填链接 | 链接 textbox | setVal（textarea 原生 setter + input 事件）或 browser_fill | **每行一个**，只放通过标题粗筛 + 眼睛筛选的链接（1688 用 sourcing-template 标准化的 `detail.1688.com/offer/<id>.html`；52HQB 不支持链接采集，走详情页按钮）  ⚠️ `browser_fill` 是 pi 工具，WorkBuddy 无；52HQB 详情页「按钮采集」当前也无 MCP 工具（`src_collect_52hqb` 待补，方案 B 待授权），该通道暂不可用，52HQB 候选改走 `src_search_52hqb` |
| 2 | 提交 | 开始采集按钮 | 文本过滤定位 → 点击 | — |
| 3 | 异步等待 | — | **不阻塞**：先做其他渠道/直接轮询；轮询 `POST /api/checkProcess.json {uuid}`（uuid 从 `POST /api/crawl/crawl.json {urls,repeatCheck:1,oneKeyPubliush:""}` 响应 data 拿） | 间隔 3-5s，最多 ~120s；code=0 完成。**多渠道时最后统一回读，禁止逐渠道等完再走**（run #39 实测：1688 提交后直接转 52HQB，回读一次性核对增量） |
| 4 | 计数回读 | count.json / tabs | JS 调 count.json 或切 tab 读文本 | 对比增量：`no` 增 ≈ 成功数；`FAILED_TAB` 增 = 失败数 |
| 5 | 报告 | — | 回读结果进报告（成功 X / 失败 Y / 去重跳过 Z） | 差异归因（去重/unsupported/超时） |

## JS 模板

### 1) 提交链接（fill + click）

```js
// 输入：urlsText = 多行链接字符串（已粗筛）
const ta = document.querySelector('textarea[placeholder*="产品详情页"]');
const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
setter.call(ta, urlsText);
ta.dispatchEvent(new Event('input', { bubbles: true }));
// 点开始采集（文本过滤！）
const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '开始采集');
btn && btn.click();
`已提交 ${urlsText.split('\n').filter(Boolean).length} 条`;
```

### 2) 直接 API 提交 + 轮询（首选，比点击快且拿得到 uuid）

```js
// 提交
const res = await fetch('/api/crawl/crawl.json', {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ urls: urlsText, repeatCheck: '1', oneKeyPubliush: '' })
}).then(r => r.json());
const uuid = res.data;
// 轮询（最多 120s）
let done = null;
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 3000));
  const p = await fetch('/api/checkProcess.json', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ uuid })
  }).then(r => r.json());
  if (p.code !== undefined && p.code !== 0) { done = p; break; } // 完成或失败
  if (p.processMsg && p.processMsg.code === 0) { done = p.processMsg; break; }
}
// done.data: { bor: { successList:[], failList:[] }, stat, RepeatCrawlList }
`成功 ${done?.data?.bor?.successList?.length ?? '?'} / 失败 ${done?.data?.bor?.failList?.length ?? '?'}`;
```

### 3) 计数回读（增量验证）

```js
const q = new URLSearchParams({ pageNo: '1', pageSize: '50', state: 'all', collectStatus: 'CLAIM_TAB', site: 'all' });
const r = await fetch('/api/crawl/count.json?' + q, { credentials: 'include' }).then(r => r.json());
// r.data.state: { all, no, claimed }  r.data.collectStatus: { SUCCESS, LEGACY, FAILED, COLLECTING, FAILED_TAB }
`全部=${r.data.state.all} 未认领=${r.data.state.no} 已认领=${r.data.state.claimed} 失败=${r.data.collectStatus.FAILED_TAB} 采集中=${r.data.collectStatus.COLLECTING}`;
```

### 4) DOM 行读取（抽验 3-5 件）

```js
// 切到目标 tab 后：读前 5 行的标题/价格/来源
const rows = Array.from(document.querySelectorAll('table.vxe-table--body tr.vxe-body--row')).slice(0, 5);
rows.map(tr => ({
  title: tr.querySelector('td.col_9 .no-new-line4')?.getAttribute('title'),
  priceCNY: tr.querySelector('td.col_11 .gray-c')?.textContent?.trim(),
  priceUSD: tr.querySelector('td.col_11 div')?.textContent?.trim(),
  src: tr.querySelector('a[href*="52hqb.com/good/"], a[href*="detail.1688.com"]')?.href
}));
```

## 回读对比逻辑

- `no` 增量 ≥ 提交数 - 失败数 - 去重数：通过（去重会「成功但未增量」）
- `FAILED_TAB` 增量 = 失败清单（unsupported crawl url 等），需清理
- 采集中 `COLLECTING` 长时间 > 0：任务可能挂起，报告异常
- 抽验 3-5 件：标题与来源链接与提交清单一致

## 效率铁律

- 第 2、3 步优先走 JS/API（fetch 带登录态 cookie），不点页面弹窗
- 全程不截图；提交后不需要等 modal，直接轮询接口
- 链接采集会触发扩展后台开详情页标签 → 任务后检查并关闭多余标签

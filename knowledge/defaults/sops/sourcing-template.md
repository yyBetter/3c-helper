# 找品 · 动作模板与 JS 提取

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_wait_for` / `browser_evaluate_script` 等）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。找品搜索/提取已由 MCP 工具 `src_search_1688` / `src_search_52hqb` 覆盖（底层仍是真实 Chrome，经 CDP），**勿调用 `browser_*`**。缺口：52HQB 详情页「按钮采集」、1688 详情页「相关区补品」当前无 MCP 工具（方案 B 待授权，见 `tmp/migration-audit-2026-08-09.md` P0-1）。

> ⚠️ **已部分 MCP 工具化（2026-08-08）**：搜索/提取/已采池预取走 `src_search_1688` / `src_search_52hqb` / `dxm_collected_ids` 工具；本文件保留**粗筛词表/眼睛筛选/GBK 编码说明**供 Agent 执行与排查。

> 基于 `sourcing-page-map.md` 的执行模板。选品采集任务**必须按本模板执行**。
> 核心：搜索 → 批量提取（链接+标题+主图）→ 标题粗筛 → 眼睛筛选 → 提交采集。
> 过滤标准以 `sourcing_rules.md` 为准；提交走 `acquisition-template.md`。

## 动作模板（8 步）

| 步 | 动作 | 定位（地图节） | 操作 | 填什么 |
|---|---|---|---|---|
| 0 | 关键词编码 | - | **1688: GBK 百分号编码**；52HQB: UTF-8 encodeURIComponent | ⚠️ 1688 只认 GBK（UTF-8 会乱码返错，2026-08-09 实测）；52HQB 用普通 UTF-8 编码 |
| 0.5 | **预取已采 ID 池（D19 修复，必做）** | 店小秘采集箱「全部」tab | JS 翻页收集来源链接 ID（模板见下） | 52HQB 商品 ID + 1688 offerId 去重集合，供步骤 3 对照过滤 |
| 1 | 确定关键词 | 趋势报告方向 | 直构编码 URL 开搜索页 | 趋势词 + 品类词（手机壳/iPad壳/耳机壳/挂件/手表壳） |
| 2 | 批量提取 | 1688：`a.search-offer-wrapper`；52HQB：NUXT goodList | **JS 一次提取**（模板见下） | 链接+标题+主图 URL 三元组列表 |
| 3 | 标题粗筛 + **已采 ID 对照** | sourcing_rules 过滤标准 + 步骤 0.5 的 ID 池 | JS/文本过滤 | 排除词→拒；目标词缺失→拒；IP 词→拒；**ID 在已采池 → 拒** |
| 4 | 眼睛筛选 | Agent 原生多模态视觉 | 主图 URL 直接查看（1-10 张/次，Agent 自己看图，零外部 API 成本） | 只留：3C 配件类、风格符合、清晰、无 IP、审美 ≥ 3。Agent 直接对每张主图判 通过/拦截 并标注原因（类型=手机/其他→拦截；IP风险=是→拦截；审美<3→拦截）；通过的 = 传入列表减拦截项 |
| 5 | 提交采集 | acquisition-template | 1688 链接标准化后走链接采集；52HQB 走详情页按钮 | 通过筛选的链接 |
| 6 | 回读核对 | acquisition-template §4 | 计数增量 + 抽验 3-5 件 | 成功/失败/去重数进报告 |

## JS 模板

### 0) 关键词编码（提交/直构前必做）

```js
// 关键词编码：⚠️ 1688 只认 GBK（2026-08-09 实测），52HQB 用 UTF-8 encodeURIComponent 即可
//   1688 bash 侧：python3 -c "import urllib.parse; print(urllib.parse.quote_from_bytes('手机壳'.encode('gbk')))"  → %B4%C5%CE%FC%CA%D6%BB%FA%BF%C7
//   URL = https://s.1688.com/selloffer/offer_search.htm?keywords=%B4%C5%CE%FC%CA%D6%BB%FA%BF%C7
//   52HQB：https://www.52hqb.com/list/new?key=' + encodeURIComponent(kw)
//   验证：1688 页面标题正常中文即对；出现 纾佸惛/鎵嬫満 乱码 = 编码错
const kw = '手机壳';
const encoded = encodeURIComponent(kw);  // 52HQB 用 UTF-8；1688 见上方 GBK 方式
// 验证搜索结果是否错乱：页面标题若含 %XX 乱码字符（鎵嬫満 等）→ 关键词编码错
```

### 0.5) 预取已采 ID 池（D19 修复，找品前必做）

> 背景：52HQB/1688 不知道哪些被采过（isCollect 字段实测不可靠，全为 0），只有店小秘知道。
> 做法：任务开始先从店小秘采集箱「全部」tab 拉已采商品的来源 ID，找品粗筛时对照过滤，避免点进详情页才发现重复（run #50 的 52HQB 31 候选全重复、6.5 分钟白费的根因）。

```js
// 在店小秘采集箱「全部」tab 执行：翻页收集来源链接 ID
// 进入采集箱 → 切「全部」tab → 执行本脚本
const collected = { '52hqb': new Set(), '1688': new Set() };
let page = 1;
for (let p = 0; p < 5; p++) {  // 翻 5 页 = 250 条（覆盖近期采集，重复主要发生在近期）
  const rows = document.querySelectorAll('tr.vxe-body--row');
  rows.forEach(tr => {
    // 行内来源链接：52hqb.com/good/xxx 或 detail.1688.com/offer/xxx.html
    tr.querySelectorAll('a[href*="52hqb.com/good/"], a[href*="detail.1688.com/offer/"]').forEach(a => {
      const m52 = a.href.match(/52hqb\.com\/good\/(\d+)/);
      const m16 = a.href.match(/detail\.1688\.com\/offer\/(\d+)/);
      if (m52) collected['52hqb'].add(m52[1]);
      if (m16) collected['1688'].add(m16[1]);
    });
  });
  // 翻下一页
  const next = document.querySelector('.vxe-pager--next-btn');
  if (!next || next.disabled) break;
  next.click();
  await new Promise(r => setTimeout(r, 1500));  // 等表格刷新
}
JSON.stringify({ counts: { '52hqb': collected['52hqb'].size, '1688': collected['1688'].size } });
// Agent 把两个 Set 转数组存到变量，找品粗筛时注入
```

### 1) 1688 结果页提取（链接 + 标题 + 主图）

```js
const cards = Array.from(document.querySelectorAll('a.search-offer-wrapper.search-offer-item'));
const items = cards.map(a => {
  const href = a.href || '';
  const id = (href.match(/offerId=(\d+)/) || [])[1];
  if (!id) return null;
  const title = (a.querySelector('.offer-title-row')?.textContent || '').trim();
  const img = a.querySelector('img.main-img');
  return {
    url: `https://detail.1688.com/offer/${id}.html`,   // 已标准化（提交前无需再转）
    title,
    img: (img && (img.currentSrc || img.src)) || null,
    priceText: (a.querySelector('[class*="price"]')?.textContent || '').trim().slice(0, 40)
  };
}).filter(Boolean);
// 去重（按 url）
const seen = new Set();
const uniq = items.filter(i => !seen.has(i.url) && seen.add(i.url));
uniq;
```

### 2) 52HQB 列表页提取（NUXT 数据，一次 60 条）

```js
const gl = window.__NUXT__.pinia.goodList;
const items = (gl?.goodsList || []).map(g => ({
  id: g.id,
  url: `https://www.52hqb.com/good/${g.id}`,
  title: (g.title || '').trim(),
  img: g.imageUrl || g.thumbUrl,          // 原图优先（眼睛筛选用）
  price: g.price,
  isCopyright: !!g.isCopyright            // IP 风险标记：true → 直接拒
}));
`共 ${items.length} 条，page=${gl.page}/${Math.ceil(gl.total / 60)}`;
```

> ⚠️ 2026-08-09 修正：~~isCollect 字段~~ 不可靠（run #50 实测全为 0，52HQB 不知道我们采过哪些）。
> 已采判定改走步骤 0.5 的店小秘 ID 池对照（步骤 3）。
```

### 3) 52HQB 翻页（跨页提取时）

```js
// 点击下一页页码（⚠️ 选择器是 li.ant-pagination-item，2026-08-07 实测）
const target = 2;
const li = Array.from(document.querySelectorAll('li.ant-pagination-item'))
  .find(x => x.textContent.trim() === String(target));
li?.querySelector('a')?.click();
// 等待 NUXT 数据更新后重新提取（轮询 window.__NUXT__.pinia.goodList.page === target）
```

### 标题粗筛（提交前强制，含已采 ID 对照）

```js
// 排除词（命中任一 → 拒）：手机整机/配件以外的品类
const EXCLUDE = /智能手机|全网通|5G|骁龙|天玑|1TB|512G|整机|手机批发|充电器|数据线|快充|钢化膜|贴膜|电池|耳机|手表|平板电脑|ipad保护壳(?!.*适用)/;
// 目标词（必须命中其一）
const INCLUDE = /壳|套|保护|挂绳|挂件|支架|磁吸|链|贴纸|气囊/;
// IP 词
const IP = /皮卡丘|宝可梦|迪士尼|米奇|哆啦A梦|蜡笔小新|海贼王|火影|三丽鸥|库洛米|美乐蒂|高达|奥特曼|柯南|小黄人|星球大战|漫威|复仇者|蝙蝠侠|蜘蛛侠/;
// ⚠️ D19：已采 ID 池（步骤 0.5 从店小秘收集，Agent 注入）
const COLLECTED_52HQB = new Set(/* ['13120713', ...] */);
const COLLECTED_1688 = new Set(/* ['656599213189', ...] */);

// 先按标题粗筛
let pass = items.filter(i => !EXCLUDE.test(i.title) && INCLUDE.test(i.title) && !IP.test(i.title) && !i.isCopyright);
// 再按已采 ID 对照（关键：避免点进详情页才发现重复）
const before2 = pass.length;
pass = pass.filter(i => {
  if (i.id) return !COLLECTED_52HQB.has(String(i.id));  // 52HQB 商品 ID
  if (i.url.includes('detail.1688.com/offer/')) {
    const offerId = i.url.match(/offer\/(\d+)/)?.[1];
    return offerId ? !COLLECTED_1688.has(offerId) : true;
  }
  return true;
});
`标题粗筛 ${items.length} → ${before2} 条；已采 ID 对照再滤 ${before2 - pass.length} 条 → 剩 ${pass.length} 条`;
```

### 5) 1688 翻页（跨页提取）

```js
// ⚠️ 整页导航（2026-08-07 实测）：点数字页后 URL 变 beginPage=N 并整页刷新
const pageEl = Array.from(document.querySelectorAll('div.fui-page-item'))
  .find(d => d.textContent.trim() === String(target));
pageEl?.click();
// 等待页面重新加载（browser_wait_for 卡片出现）后再提取；跳页：input.input-page 设值 → 点 .paging-to-page-button
```

## 回读对比逻辑

- 提交数 vs 店小秘未认领增量：差 = 去重/失败（报告归因）
- 抽验 3-5 件：标题与来源链接与提交清单一致；52HQB 用按钮采集的以「采集成功」文本为准

## 效率铁律

- 提取/粗筛/翻页全 JS 一次完成（browser_evaluate_script），禁止逐件快照
- 眼睛筛选按批 10 张一次（Agent 原生多模态视觉，直接看图），只筛通过标题粗筛的
- 页面标签用完即关（1688/52HQB 各 1 个 tab 循环复用，不累积）
- 发现新页面结构/新坑 → 写回 sourcing-page-map.md 踩坑区

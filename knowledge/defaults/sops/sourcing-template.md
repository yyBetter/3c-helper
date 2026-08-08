# 找品 · 动作模板与 JS 提取

> 基于 `sourcing-page-map.md` 的执行模板。选品采集任务**必须按本模板执行**。
> 核心：搜索 → 批量提取（链接+标题+主图）→ 标题粗筛 → 眼睛筛选 → 提交采集。
> 过滤标准以 `sourcing_rules.md` 为准；提交走 `acquisition-template.md`。

## 动作模板（7 步）

| 步 | 动作 | 定位（地图节） | 操作 | 填什么 |
|---|---|---|---|---|
| 0 | 关键词编码 | - | **1688: GBK 百分号编码**；52HQB: UTF-8 encodeURIComponent | ⚠️ 1688 只认 GBK（UTF-8 会乱码返错，2026-08-09 实测）；52HQB 用普通 UTF-8 编码 |
| 1 | 确定关键词 | 趋势报告方向 | 直构编码 URL 开搜索页 | 趋势词 + 品类词（手机壳/iPad壳/耳机壳/挂件/手表壳） |
| 2 | 批量提取 | 1688：`a.search-offer-wrapper`；52HQB：NUXT goodList | **JS 一次提取**（模板见下） | 链接+标题+主图 URL 三元组列表 |
| 3 | 标题粗筛 | sourcing_rules 过滤标准 | JS/文本过滤 | 排除词（手机整机/5G/骁龙/1TB/批发…）→ 拒；目标词（壳/套/保护/挂绳/支架/磁吸）缺失 → 拒；IP 词（皮卡丘/宝可梦/迪士尼…）→ 拒 |
| 4 | 眼睛筛选 | inspect_images | 主图 URL 批量（1-10 张/次） | 只留：3C 配件类、风格符合、清晰、无 IP、审美 ≥ 3。**新版返回已精简**：content 只给 通过/拦截/缺少 三行结论，不再有逐张 JSON；拦截项按传入序号标注原因；通过的 = 传入列表减拦截项；details 里有 passedUrls/blocked 完整数据 |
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
  isCopyright: !!g.isCopyright,           // IP 风险标记：true → 直接拒
  isHot: !!g.isHot,
  isCollect: g.isCollect                  // 已采集标记（若 true 可跳过）
}));
`共 ${items.length} 条，page=${gl.page}/${Math.ceil(gl.total / 60)}`;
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

### 标题粗筛（提交前强制）

```js
// 排除词（命中任一 → 拒）：手机整机/配件以外的品类
const EXCLUDE = /智能手机|全网通|5G|骁龙|天玑|1TB|512G|整机|手机批发|充电器|数据线|快充|钢化膜|贴膜|电池|耳机|手表|平板电脑|ipad保护壳(?!.*适用)/;
// 目标词（必须命中其一）
const INCLUDE = /壳|套|保护|挂绳|挂件|支架|磁吸|链|贴纸|气囊/;
// IP 词
const IP = /皮卡丘|宝可梦|迪士尼|米奇|哆啦A梦|蜡笔小新|海贼王|火影|三丽鸥|库洛米|美乐蒂|高达|奥特曼|柯南|小黄人|星球大战|漫威|复仇者|蝙蝠侠|蜘蛛侠/;
const pass = items.filter(i => !EXCLUDE.test(i.title) && INCLUDE.test(i.title) && !IP.test(i.title) && !i.isCopyright);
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
- 眼睛筛选按批 10 张一次（inspect_images），只筛通过标题粗筛的
- 页面标签用完即关（1688/52HQB 各 1 个 tab 循环复用，不累积）
- 发现新页面结构/新坑 → 写回 sourcing-page-map.md 踩坑区

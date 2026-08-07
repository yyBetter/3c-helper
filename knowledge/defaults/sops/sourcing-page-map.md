# 找品页 · 页面地图（待测绘补全）

> 1688 / 52HQB 列表页与详情页。骨架先行，细节待全局测绘任务补全（2026-08-07 规划）。

## 1688（已知）

- 搜索 URL 直构：`https://s.1688.com/selloffer/offer_search.htm?keywords=<关键词>`
- 链接提取 JS：`document.querySelectorAll('a[href*="detail.1688.com/offer/"]')` → href 去 `?` → Set 去重
- **提取时同时取标题**（标题粗筛必须，2026-08-07 事故教训）
- 详情页：`detail.1688.com/offer/<id>.html`

## 52HQB（已知）

- 列表页：`https://www.52hqb.com/list/new?key=<关键词>`
- 商品 ID 提取：页面 `__NUXT__.pinia.goodList`（正则一次拿全，比调 API 快）
- 详情页：`52hqb.com/good/<id>`（底部「采集到店小秘/开始采集」扩展按钮，JS 坐标点击 + 校验"采集成功"文本）

## 待补全（测绘任务）

- [ ] 1688 结果页标题 DOM 结构（与链接同层级？）
- [ ] 52HQB 列表页主图 URL 提取（眼睛筛选需要）
- [ ] 1688 列表页主图 URL 提取
- [ ] 分页结构（批量提取跨页时）

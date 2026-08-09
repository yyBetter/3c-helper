# 找品页 · 页面地图

> 1688 / 52HQB 列表页与详情页。2026-08-07 全局测绘补全（1688 移动版列表结构、52HQB NUXT 数据、主图、分页）。
> 执行前读本地图 + `sourcing-template.md`；过滤标准见 `sourcing_rules.md`。

## 1688（主通道）

### 搜索页

- 搜索 URL 直构：`https://s.1688.com/selloffer/offer_search.htm?keywords=<GBK编码关键词>`（不做页面交互，直接导航）
- ⚠️⚠️ **关键词必须 GBK 编码（2026-08-07 全局测绘实测）**：1688 服务端按 **GBK** 解码 keywords 参数。UTF-8 编码（encodeURIComponent 默认）会被按 GBK 字节解成乱码（`手机壳`→`鎵嬫満澹�`），页面标题乱码、**返回无关热销结果**（实测返回镓铟锡合金等）。GBK 编码示例：`手机壳` → `%CA%D6%BB%FA%BF%C7`；JS 侧用 `TextDecoder('gbk')` 逆推或 Python 预编码，模板见 sourcing-template.md §0
- ⚠️ 页面内搜索框 setVal + 回车**不触发搜索**（合成事件无效，2026-08-07 实测）——发现关键词错乱时**重新导航** GBK URL，不要试图页内改词
- 登录态：工作浏览器持久 ✅；直接访问首页偶发滑块验证码，直构搜索页少触发

### 结果页结构（2026-08-07 实测，移动版渲染）

| 元素 | 选择器 | 备注 |
|---|---|---|
| 商品卡片 | `a.search-offer-wrapper.search-offer-item[href*="detail.m.1688.com/page/index.html"]` | **卡片即链接**；一页 ~14 张 |
| 标题 | `a.search-offer-wrapper .offer-title-row .title-text` | 卡片内唯一标题节点（title-text 可能嵌套，直接取 `.offer-title-row` textContent 也行） |
| 主图 | `a.search-offer-wrapper img.main-img` | `currentSrc || src`；URL 带 `_460x460q100.jpg_.webp` 后缀，可直接用（眼睛筛选） |
| 价格 | 卡片内 `[class*="price"]` | 多档阶梯价 `¥18.00 1~299个 ...`，粗筛看最低档 |
| 分页 | `div.fui-page-item`（数字页，当前页带 `fui-current`）+ `input.input-page`（跳页）+ `div.paging-to-page-button`（确定） | ⚠️ **翻页=整页导航**（2026-08-07 实测：点数字页 URL 变 `&beginPage=N` 整页刷新，非 SPA）——翻页后需等页面重新加载再提取；共 N 页文本 `共 34 页` |
| 去重 | — | ⚠️ 同一 offerId 会出现在多张卡片（不同商家同货源），**提取后必须按 offerId 去重**（实测 13 卡 → 8 唯一） |

### 链接标准化（提交店小秘前必做）

- 页面链接：`http://detail.m.1688.com/page/index.html?offerId=<offerId>&...`（移动版）
- 标准化：`https://detail.1688.com/offer/<offerId>.html`（与店小秘 placeholder 示例一致，实测可采集）
- 提取时**同时取标题**（标题粗筛强制，2026-08-07 手机整机事故教训）

### 详情页

- `detail.1688.com/offer/<id>.html`；扩展「采到店小秘」按钮是 Span 无反馈——**不用扩展，统一走店小秘链接采集**

## 52HQB（次通道）

### 列表页

- URL 直构：`https://www.52hqb.com/list/new?key=<关键词>`
- 登录态：持久 ✅（账号不写入文档；页面显示「未登录」时刷新即可）

### 数据源（最快路径，2026-08-07 实测）

- **`window.__NUXT__.pinia.goodList`**（Nuxt SSR 数据，一次拿全）：
  - `{ goodsList: [60条], page, total, hasMore, needLogin }`
  - 每项字段：`id`（商品ID）、`title`、`imageUrl`（主图原图）、`thumbUrl`（缩略）、`price`（最低价）、`isCopyright`（版权风险）、`isHot`、`isCollect`（已在店小秘?）、`goodsType`、`createTime`
- **isCopyright=1 直接拒**（IP 风险预筛，眼睛筛选前先机器筛）

### DOM 卡片（备用路径/眼睛筛选定位）

| 元素 | 选择器 | 备注 |
|---|---|---|
| 卡片 | `div.goods-list-item` | 列表容器 `div.grid.grid-cols-5`，一页 60 张 |
| 主图 | `div.goods-list-item-pic img` | src 带 `_400X400.jpg` 后缀（原图在 NUXT imageUrl） |
| 标题 | `.goods-list-item-center` 文本（价格 ￥8.00-13.00 同行） | 或直接读 NUXT title |
| 操作按钮 | `.goods-list-item-top`（收藏/同款/上货/云商品库） | 非采集按钮 |
| 分页 | antd：`li.ant-pagination-item`（⚠️ 是 li 不是 a，2026-08-07 实测；内嵌 `a`，点 li 或内 a 均可） | 翻页 SPA 更新 NUXT（URL 带 `&page=N`）；当前页 `.ant-pagination-item-active` |

### 详情页

- URL：`https://www.52hqb.com/good/<id>`（卡片点击新标签打开）
- 采集：底部悬浮「采集到店小秘/开始采集」按钮（店小秘助手扩展注入，html 有 `dxm-ready` class）
- 批量：导航到详情页 → JS 找 text=「开始采集」的 button click → 等 2.5s 查按钮文本变「采集成功」→ 下一个（实测 10/10）
- ⚠️ 52HQB 链接**不支持**店小秘链接采集（unsupported crawl url，0/6 两次验证）——必须走按钮
- ⚠️ 扩展异常（Service Worker 无效/挂起）：chrome://extensions 重启「店小秘助手」+ 刷新；仍无效如实报告

## 踩坑汇总

- 1688：卡片是移动版链接（detail.m.1688.com），提交前转 `detail.1688.com/offer/<id>.html`
- 1688：标题提取必须同批（卡片 textContent 含价格/商家杂讯，用 `.offer-title-row`）
- ⚠️ 1688 中文关键词 GBK 编码（最重要坑，见搜索页节）；UTF-8 直构 = 乱码 + 无关结果
- ⚠️ 1688 翻页是整页导航（beginPage 参数），每页都等加载完再提取
- ⚠️ 1688 同 offerId 多卡片 → 按 url 去重（模板已有）
- ⚠️ 52HQB 分页选择器是 `li.ant-pagination-item`（旧记录写成 a 有误，已修正）
- 52HQB：优先 NUXT 数据（含 isCopyright），DOM 兜底
- 52HQB：分页是 antd Pagination（SPA 刷新 NUXT 数据）；列表页点击卡片开新标签，用完即关
- 眼睛筛选（Agent 原生多模态视觉）输入主图 URL：1688 用 `img.main-img` src，52HQB 用 `imageUrl`（原图更清晰）；Agent 直接查看主图判 通过/拦截

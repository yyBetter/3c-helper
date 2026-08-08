# 采集页 · 页面地图

> 店小秘数据采集页（dataAcquisition）。2026-08-07 全局测绘补全（Vue3 + antd + vxe-table）。
> 执行前读本地图 + `acquisition-template.md`；本文件只写控件定位与踩坑，步骤见模板。

## 页面入口

- URL：`https://www.dianxiaomi.com/web/productCrawl/dataAcquisition`
- 登录态：工作浏览器持久 ✅（无需重复登录）
- 页面技术栈：Vue 3 + antd + vxe-table；关键 JS chunk：`dataAcquisition-DB9uzcPv.js`（API 模块）、`index-CidH9LdU.js`（页面组件）

## 链接采集区（顶部）

| 控件 | 选择器 | 备注 |
|---|---|---|
| 链接 textbox | `textarea[placeholder*="产品详情页"]` | 唯一；多行，每行一个链接；placeholder 示例 `https://detail.1688.com/offer/123.html?offerId=123` |
| 开始采集按钮 | `button.ant-btn-primary` 中 **textContent 精确 === '开始采集'** | ⚠️ 页面有多个 primary 按钮（搜索/批量认领/批量操作…），**必须文本过滤**，禁止用 class 定位 |
| 清空按钮 | `button.ant-btn-default` 中 text === '清空' | 清空输入框 |
| 自动认领 checkbox | `label:has-text 自动认领` → `input.ant-checkbox-input` | 默认不勾；勾了=采集并自动认领 |
| 模式 tabs | `.ant-tabs-nav-list > .ant-tabs-tab`（链接采集/分类采集/关键词采集/插件采集/整店采集/导入采集） | 默认在「链接采集」；tab 文本定位 |
| 支持平台筛选 | 文本 StaticText（1688/淘宝/52华强北…） | 采集时默认全部，无需改 |

## 采集箱（下方表格区）

### Tabs（计数 tab）

- 容器：`.old-data-state-tabs .ant-tabs-tab`
- 文本格式：`全部(679)` / `未认领(101)` / `已认领(578)` / `采集失败(0)` / `采集中(0)`
- **计数回读直接读 tab 文本**（`/\((\d+)\)/` 提取），切换 tab 后文本更新

### 表格（vxe-table）

- 容器：`table.vxe-table--body`，行：`tr.vxe-body--row`
- 表头（`table.vxe-table--header`）：图片 / 标题 / 描述 / 货源价格 / 货源价格(折扣价) / 售价(USD) / 责任人 / 创建时间 / 操作
- 列结构（**列索引固定**，由 colid 决定，跨页稳定）：

| colid | 列 | 内容定位 |
|---|---|---|
| col_7 | checkbox | `tr .ant-checkbox-input`（表头全选在 header 表 col_7） |
| col_8 | 图片 | `.col_8 img`（懒加载，src 在 `div.w-70 img`） |
| col_9 | 标题 | `td.col_9 .no-new-line4`（`title` 属性=完整标题） |
| col_10 | 描述 | `td.col_10 .no-new-line2`（title=完整描述） |
| col_11 | 货源价格 | 第一行 div = `4.15 USD`；`.gray-c` = `28 CNY`（**成本以此为准**） |
| col_12 | 货源价格(折扣价) | 同上结构 |
| col_13 | 售价(USD) | div 文本 |
| col_14 | 责任人 | `.vxe-cell--label` |
| col_15 | 创建时间 | div 文本 `2026-07-31 23:54` |
| col_16 | 操作 | 链接：认领 / 编辑（`/web/productCrawl/edit?id=`）/ 更多 |

- 行内来源链接：`td.col_16` 前（第 2 列图片区上方）有 `a[href*="52hqb.com/good/"]` 等来源链接（行首链接「五二华强北」）

### 分页

- 容器：`.vxe-pager`；`input` 跳页（value=页码，回车/确定）；`button.vxe-pager--prev-btn` / `--next-btn`
- 页码文本：`第51-100条，共 101 条记录`（在 `.vxe-pager` 内）
- 每页条数：`.vxe-pager input[readonly]`（默认 50条/页）

### 搜索/筛选（定位用）

- 搜索输入：`input[placeholder]` 无特征——用行内文本「搜索内容：」后的 input（第 1 个无 placeholder 的 input）
- 货源价格筛选：`input[placeholder="最低价"]` / `input[placeholder="最高价"]`（USD）
- 筛选按钮：「筛选」link（text）

## 内部接口（2026-08-07 从 JS chunk 提取并实测）

| 接口 | 方法 | 参数 | 用途 |
|---|---|---|---|
| `/api/crawl/count.json` | GET | `state=all\|no\|claimed`、`collectStatus=CLAIM_TAB\|FAILED_TAB\|COLLECTING`、`pageNo/pageSize/site=all` | **计数回读**（实测 200）：`data.state.{all,no,claimed}` + `data.collectStatus.{SUCCESS,LEGACY,FAILED,COLLECTING,SKIPPED,FAILED_TAB}` |
| `/api/crawl/crawl.json` | POST form | `{urls:<多行链接>, repeatCheck:1, oneKeyPubliush:""}` | **链接采集提交**；返回 `data` = uuid（进程号） |
| `/api/checkProcess.json` | POST form | `{uuid}` | **进度轮询**：返回 `processMsg`；`code=0` 完成（`data.bor.successList/failList`、`data.stat`）；`-1` 失败；`-10` 需 1688 授权；`-11` 授权失效 |
| `/api/crawl/list.json` | POST form | 同 count 参数 + 分页 | ⚠️ **2026-08-07 验证 A：GET query 与 POST form 均返回空列表（参数格式未知），不可依赖**；读行用页面 DOM `tr.vxe-body--row` |
| `/api/crawl/delete.json` / `batchDelete.json` | GET/POST | ids | 删除采集记录 |
| `/api/crawl/crawlNewTaskGray.json` | GET | — | 新任务灰度开关探测（无需调用） |

**count.json 各 tab 参数映射**（从页面 JS `Fl()` 逻辑提炼）：

| tab | 参数 |
|---|---|
| 全部 | `state=all`（或不传 state） |
| 未认领 | `state=no&collectStatus=CLAIM_TAB` |
| 已认领 | `state=claimed&collectStatus=CLAIM_TAB` |
| 采集失败 | `collectStatus=FAILED_TAB` |
| 采集中 | `collectStatus=COLLECTING` |

## 已采 ID 池收集（D19 修复，找品前必做）

> 背景：52HQB/1688 不知道哪些被采过（isCollect 不可靠），只有店小秘知道。任务开始先从采集箱「全部」tab 拉已采商品的来源 ID，供找品粗筛对照（避免点进详情页才发现重复）。

| 定位 | 选择器 | 备注 |
|---|---|---|
| 来源链接 | `td` 内 `a[href*="52hqb.com/good/"]` / `a[href*="detail.1688.com/offer/"]` | 行内图片来源区上方；采集箱每行都有来源链接 |
| 翻页按钮 | `.vxe-pager--next-btn` | 点击后等 1.5s 表格刷新；disabled 即到底 |
| 每页条数 | 50 条/页 | 翻 5 页 = 250 条，覆盖近期采集 |

- 提取规则：`52hqb.com/good/(\d+)` → 52HQB 商品 ID；`detail.1688.com/offer/(\d+)` → 1688 offerId
- 收集后 Agent 存变量，找品时注入 `COLLECTED_52HQB` / `COLLECTED_1688` 两个 Set 对照
- 收集步骤见 `sourcing-template.md` 步骤 0.5

## 采集执行流程（简述，详见模板）

1. 填链接（多行粘贴）→ 点「开始采集」（文本过滤定位）
2. 异步任务：页面弹进度 modal；页面侧用扩展离屏（`dxmOffscreenCrawl`）或 `checkProcess` 轮询 uuid
3. **Agent 侧无需等 modal 完成**：直接轮询 `checkProcess.json`（uuid 从 crawl.json 响应拿）或稍后切「未认领」tab 数增量核对
4. 成功后输入框自动清空、列表刷新、tab 计数更新

## 踩坑（实测记录）

- ⚠️ **开始采集按钮不能按 class 定位**：`button.ant-btn-primary` 页面有多个（搜索/批量认领/批量操作/认领规则都是 primary），必须 `Array.from(...).find(b => b.textContent.trim() === '开始采集')`
- ⚠️ **重复链接去重**：重复提交 1688 链接「采集成功」但未增量（服务端去重，`跳过采集/已存在相同链接` 会进失败 tab 或静默跳过）——计数增量法天然免疫
- ⚠️ 52HQB 链接**不支持**链接采集（`unsupported crawl url`，见 52hqb.md），1688 链接 6/7~10/10 成功
- ⚠️ 链接采集会触发店小秘扩展在后台打开来源详情页（新标签），任务后检查关闭
- ⚠️ 采集失败 tab 残留：任务前先清（见 dianxiaomi.md 批量删除步骤）
- 计数 tab 数字是异步刷新的：提交后立刻读可能未变，等 2-5 秒再读 count.json

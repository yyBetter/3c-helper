# 店小秘操作 SOP

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_evaluate_script` / `browser_list_network_requests` 等）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。店小秘 6 环节已由 `dxm_*` MCP 工具覆盖（底层仍是真实 Chrome，经 CDP），**勿调用 `browser_*`**。本文件为 `dxm_*` 失效时的兑底排查文档。

> ⚠️ **已 MCP 工具化（2026-08-08）**：采集/认领/编辑/清理/草稿定位/池子状态走 mcp/index.js 的 6 个 dxm_* 工具，本文件为**兑底排查文档**（工具失效/接口变更时使用）。

> 采集入口 + 认领编辑主战场。2026-08-06/07 实测提炼。

## 批量操作原则（效率关键，执行时优先）

- **能用批量绝不用逐件**：价格/SKU/品牌等确定性字段，优先用 `browser_evaluate_script` 执行页面 JS 一次改多行（变种表 cells 批量填充），禁止逐件点击填写
- **内部接口优先（具体方法，2026-08-07 强化）**：
  1. 用 `browser_list_network_requests`（resourceTypes: xhr/fetch）观察页面操作时前端调的接口（如删除/采集/保存）
  2. 在页面 JS 中查接口定义：`window.fetch` 调用点、页面源码里的 `/api/` `/web/` 路径
  3. 直接 `fetch(接口URL, {method, headers, body})` 调用（页面上下文自动带登录态 cookie）——比页面点击快 10 倍+
  4. 接口路径与参数成功后写入本 SOP 留存（删除接口示例：待补充）
- **批量后抽验**：批量操作完成后抽 3-5 件回读核对（不是全查，不是不查）
- **上下文控制**：批量 = 少步骤 = 少上下文，本身即成本优化

## 数据采集（采集箱）

- 链接采集已验证可用（2026-08-06）：https://www.dianxiaomi.com/web/productCrawl/dataAcquisition 粘贴商品链接 → 采集。1688 链接 6/7 成功；52HQB 链接不支持（0/6）。
- 疑似去重：重复链接采集"成功"但未增量（待确认）。

## 采集失败项清理

- **规则**：采集任务开始前先检查采集箱里的"采集失败"记录，清理后再继续采集（失败项残留于首次采集实测，2026-08-06）。
- **入口**：数据采集页 → 采集箱 → 「采集失败(n)」tab（位于 全部/未认领/已认领 之后）。
- **批量删除步骤（2026-08-07 验证有效）**：切到「采集失败」tab → 勾选表头全选 checkbox（提示"已选 n 条"）→ 顶部「批量操作」→ 菜单选「批量删除」→ 弹窗确认「确 定」→ 顶部 toast "删除成功！"。
- **回读验证**：删除后「采集失败」计数归 0 且列表显示"暂无数据"，同时「全部」计数相应减少，即确认生效。
- **失败原因识别**：`unsupported crawl url` = 链接格式平台不支持（52HQB 全此类，重试无效，直接删）；`跳过采集/已存在相同链接` = 去重拦截，商品已在库中，删除该条不影响已有商品。

## 未认领列表

- 入口：数据采集页 → 采集箱 → 「未认领(n)」tab（页面 5：https://www.dianxiaomi.com/web/productCrawl/dataAcquisition）
- 行操作「认领」→ 弹窗「选择店铺-认领到采集箱」选店铺 → 确定 → 弹窗「认领到采集箱」状态完成（成功 1 条）
- ⚠️ 弹窗默认勾选上次选择的店铺，跨店铺认领需手动切换

## 认领接口直调（2026-08-07 调研实证，**认领首选路径**）

> UI 分批认领 5.5 分钟 → 接口直调 210ms（含轮询），约 1500 倍提速。实测 6+2 件两次调用全部成功。

**配方（前端 batchCollectData 真实请求抓包确认）**：

1. **读未认领列表**（拿商品 idStr）：`POST /api/crawl/index.json`，form-urlencoded，`{state:"no", pageNo:1, pageSize:50}` → `data.page.list[].idStr`（price/time/platform 可辅助对账）；权威计数 = `data.stat`（no/claimed/all）
   - ⚠️ **index.json 分页失效（2026-08-08 实测）**：pageNo/page/pageIndex 参数全部无效，恒返回前 50 行——读取全部未认领需走**页面 DOM**：`tr.vxe-body--row` 行内「编辑」链接 href 的 `id=(\d+)` = collect record idStr；翻页点 `.action-bar-sticky-pager .vxe-pager--next-btn`（vxe-pager 专用，勿用 li.ant-pagination）；每页 50 行。
   - ⚠️ **getByProductId 参数 = collect record idStr**（333968434192xxxxx 格式），**不是 52HQB 商品 ID**——传商品 ID 恒返回空，不能判落地；落地判定用 count.json 增量。
   - ⚠️ **接口不返回商品标题**（title 字段为空）——店铺匹配（规则关键词）需标题：**一次性 JS 读页面 DOM** 50 行 `tr.vxe-body--row` 的标题+价格，按 price/time 与接口 idStr 对账后合并（实测可用）
   - **批量店铺匹配（2026-08-07 固化，零成本首选）**：拿到 标题+idStr 合并表后，**一次 JS 表驱动按 store_profiles 关键词规则表批量分类整批**（磁吸/MagSafe/支架/防摔/散热/军工/科技/磨砂/360/碳纤→潮殼；可爱/花朵/爱心/挂绳/珍珠/卡通(非IP)/闪粉/蝴蝶结/少女/果冻→彩家；都无/都有→待定）→ **待定件才 LLM 批量判断**（一次输出全部待定件）→ 仍无法确定报「需人工决定店铺」。**禁止逐件 LLM 往返**
2. **批量认领**：`POST /api/crawl/batchCollectMoreShop.json`，**Content-Type: application/x-www-form-urlencoded**：
   ```
   repetition=0&ids=<idStr1,idStr2,...>&obj=<urlencoded JSON>&isNew=2
   obj = {"shopee":"<店铺idStr>"}   # 店铺idStr：从 config/stores.local.json 读取（无则回退 stores.json 模板），动态获取见下方第 5 条
   ```
   → `{code:0, data:{uuid}}`（如 `PRODUCT:CRAWL_BATCH_COLLECT:2425:485988`）
   - **ids 逗号拼接 = 天然多件批量**（一次 6+ 件实测成功）；多店铺分多次调用（每店一批）
   - `repetition=1` = 已认领至相同店铺不再认领（UI 勾选框）；`isNew=2` 固定
3. **轮询进度**：`POST /api/checkProcess.json` form `{uuid}` → `code===0` 即完成（秒级）
4. **回读核对**（强制）：`POST /api/crawl/index.json` `{state:"no"}` → `data.stat.no` 减少 / `data.stat.claimed` 增加 / `data.shopeeDraftNum` 增加（认领即生成站点草稿）；逐件核可用 `POST /api/collectRecord/getByProductId.json` form `{id:<idStr>}` → `data[0].shopId`（与 config/stores.local.json 的 shopIdStr 比对），**需间隔 ≥1.5s 限速（快查报 2005 系统繁忙）**
5. 店铺 idStr 动态获取：`data.accountMap.shopee[].idStr`（index.json 响应自带）

**坑**：
- ❌ `/api/crawl/collect/create.json`（JSON body）不是认领接口——返回 `crawl url is empty`（那是其他采集链路）
- ❌ `state:"claimed"` 参数无效（返回的仍是 no 列表）——计数一律读 `stat` 字段
- ⚠️ 直调后页面 tab 计数不会自动刷新，刷新页面或重新读 index.json 即可
- ⚠️ **stat 滞后坑（D7 强制规则）**：batchCollectMoreShop 返回 code=0 + checkProcess code=0 后 stat 可能不立即更新。**禁止凭 stat 数字判断是否需要重试**。对账规则：
  1. 认领后等 3 秒再读 stat
  2. stat 减少量 < 预期时用 checkProcess.json 的 data.processMsg.msg 做权威对账
  3. 仍有差异时对未消失的件用 getByProductId.json 逐件确认（限速 1.5s/件）
  4. **确认未认领才重试**；未确认就重试 = 生成重复草稿（D7 已多次发生）
  5. 重复草稿用草稿箱批量操作批量删除清理

6. **认领后立即批量探测草稿（2026-08-07 固化）**：认领接口完成 → 不等页面，立即循环 `GET /api/shopeeProduct/edit.json?id=<草稿id>`（草稿 id 从 pageList/DOM 编辑链接取）→ 返回 isVip/无 product 的记入「待触发」→ **统一导航编辑页 UI 触发生成**（每件 10-30s）→ 已就绪件先进入批量读，等待期不空转；全部就绪后进入编辑（避免逐件“探测-等待-再探测”空转）

## 编辑接口直调（2026-08-07 测绘实证，**编辑首选路径**）

> UI 12 步页面路径 8-9 分钟/件 → **接口直调 401ms/件（约 1300 倍提速）**。
> **完整四段配方（读 `edit.json` → 改字段 → 存 `add.json`(zip) → 回读验）+ JS 代码 + 踩坑，见 `edit-template.md`「⚡ 接口直调编辑」节**，执行时直接引用，本文件不再重复。
> ⚠️ 接口失效/报错 → 回退同文件「页面路径」12 步 + `edit-page-map.md`。

## 认领与编辑

- **控件定位看页面地图**：编辑页所有字段的稳定选择器/操作方式（含 antd 下拉真实点击、React setVal、变种表列索引）见 `knowledge/defaults/sops/edit-page-map.md`（2026-08-07 测绘），执行时直接引用，不再大快照找控件
- **认领一次到位（2026-08-07 验证）**：未认领列表点「认领」选店铺 → 确定 → 商品进已认领采集箱**并生成 Shopee 站点草稿**。**不要在「已认领」列表再点认领**（会重复生成相同草稿，需手动删）。
- 站点草稿箱入口：`https://www.dianxiaomi.com/web/shopeeSite/draft`（每行「编辑」→ `/web/shopeeSite/edit?id=<site_draft_id>`，字段规则见 editing_rules.md）
- 编辑要点（2026-08-07 实测补充）：
  - 成本读采集箱列表「货源价格(CNY)」列（编辑页促销价栏 = TWD 售价 ≈USD×32，非 CNY 成本）
  - 价格/促销价批量填：变种表行内 inputs[1]=标价、inputs[2]=促销价，原生 setter + input/change/blur 事件，成对填不同值
  - 保存前检查每行库存/重量非空（缺失补 580/0.2），否则保存报「库存不能为空/请填写重量」
  - 折扣活动：潮殼店选「潮壳3」，彩家店选「彩家3」（对话框按店铺命名）
  - 描述追加店铺文案：源码按钮（.cke_button__source）→ textarea.cke_source 末尾追加 → 切回；防重查特征词
  - 重复草稿清理：草稿箱列表勾选 → 「批量操作」→「批量删除」→ 确认弹窗「确 定」

## 踩坑

- 详见 experience.md「2026-08-07 首次认领编辑实测」条目（标题 60 字 vs 36 型号冲突转人工复核；认领弹窗记忆店铺；库存缺失行等）

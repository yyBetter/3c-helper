# 店小秘站点草稿编辑页 · 页面地图

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_evaluate_script` / `browser_click_at` / `browser_press_key`）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。店小秘编辑已由 MCP 工具 `dxm_edit_batch` 覆盖（底层仍是真实 Chrome，经 CDP，页面 JS 注入填值），**勿调用 `browser_*`**。缺口：antd 下拉「真实点击」兜底（原 `browser_click_at`）当前无 MCP 工具——`dxm_edit_batch` 暂走 JS 注入；真实点击兜底待补 `clickByText` 接 `dxm_edit_batch`（方案 B 待授权，见 `tmp/migration-audit-2026-08-09.md` P0-1）。

> 一次性测绘（2026-08-07），之后编辑任务**直接按本地图定位控件**，不再大快照找控件。
> 测绘对象：`https://www.dianxiaomi.com/web/shopeeSite/edit?id=<site_draft_id>`（示例 id=33396843227740529，实测页 96 变种行）。
> 全部选择器均经 JS 查询验证存在。本文件只读测绘，不含任何值修改。

## 0. 整体布局

- 页面 = 7 个 `.form-card` 区块，自上而下：**基本信息 / 店小秘信息 / 产品信息 / 图片信息 / 变种属性 / 变种信息 / 包装与运输**
- 页面有 8 个 `<form>`、约 1061 个 `<input>`，**选择器必须精确**（label 定位优先）
- 顶部 `.header` 与底部 `.footer` 各有一组相同操作按钮：引用产品 / 移入待发布 / **保存**（`button.btn-orange`）
- 店铺名称显示当前店铺（如「<店铺名>」）→ 折扣活动列表按店铺过滤

## 1. 通用操作技术（全字段适用，先读）

### 1.1 React 受控输入填值（标题/SKU/变种表/描述）

页面输入框是 React 受控组件，**直接 `el.value=xxx` 无效**，必须用原生 setter + 事件：

```js
function setVal(el, v) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}
```

### 1.2 antd 下拉触发（关键坑）

- **JS `dispatchEvent`（mousedown/click/keydown）无法打开 antd 下拉**（React 合成事件不响应），实测无效
- **必须真实点击**：`browser_evaluate_script` 取坐标（`getBoundingClientRect`）→ `browser_click_at` 点击 → 下拉出现  ⚠️ `browser_click_at` / `browser_evaluate_script` 是 pi-browser-use 工具，**WorkBuddy 无执行者**；`dxm_edit_batch` 暂走页面 JS 注入填值，antd 下拉「真实点击」兜底待补 `clickByText` 接 `dxm_edit_batch`（方案 B 待授权，见 migration-audit P0-1）
- 关闭下拉：`Escape`（browser_press_key）
- 下拉选项统一结构：`.ant-select-dropdown .ant-select-item-option`（点击即选中）

### 1.3 label 定位 helper（首选定位法）

```js
function fiByLabel(text, within = document) {
  const items = within.querySelectorAll('.ant-form-item');
  for (const fi of items) {
    const l = fi.querySelector('.ant-form-item-label, .ant-form-item-label label');
    if (l && l.textContent.trim().includes(text)) return fi;
  }
  return null;
}
// 用法：fiByLabel('产品标题').querySelector('input.ant-input-sm')
```

⚠️ 注意：`includes` 匹配「品牌」会命中 2 个（品牌 + 适用手机品牌），需用精确文本 `=== '品牌'` 区分。

## 2. 字段地图

### a. 标题输入框（产品标题）

| 项 | 值 |
|---|---|
| 定位 | `fiByLabel('产品标题')` 内 `input.ant-input-sm`（唯一） |
| 结构 | 外层 `.ant-input-group`（带前缀），class=`ant-input ant-input-sm css-l8jjhh`，无 id/name |
| 操作 | 1.1 setVal 填值（标题带 A 前缀规则见 editing_rules.md） |

### b. Parent SKU 输入框

| 项 | 值 |
|---|---|
| 定位 | `fiByLabel('ParentSKU')` 内 `input.ant-input`（唯一，label 文本含空格 "ParentSKU"） |
| 结构 | class=`ant-input css-l8jjhh`，无 id；placeholder 是示例文案 |
| 操作 | 1.1 setVal 填值（如 "AI"） |

### c. 商品种类下拉（Goods Type）

| 项 | 值 |
|---|---|
| 定位 | input id=`rc_select_4`（label=「商品种类(Goods Type)」，**唯一命中**） |
| 当前值 | 「一般商品／联名款／其他(Others)」（自定义输入框同步显示 "Others"） |
| 结构 | `.ant-select`（`!w-260`，show-search）+ 旁边 `input[placeholder*="自定义输入"]` 可直填 |
| 选项 | 点击打开后 `.ant-select-dropdown.combobox-custom-select` 内 2 项：`收藏款(Designed Goods)` / `一般商品／联名款／其他(Others)` |
| 操作 | 1.2 真实点击打开 → 点 `.ant-select-item-option`（按文本匹配）→ 或直接对自定义输入框 setVal |

### d. 品牌下拉（品牌）

| 项 | 值 |
|---|---|
| 定位 | input id=`rc_select_3`（label **精确** `=== '品牌'`，不能 includes） |
| 当前值 | 空（placeholder「请选择」） |
| 结构 | 容器 `.d-selector .ant-select.in-selector`；input readonly + opacity:0（无需关心 input 本身） |
| 选项 | 打开后共 **10 个固定选项**（无分页/虚拟滚动）：自有/其他品牌、Benten、COTEetCI、DAYDREAMER、HI STAR HI星創意、LEPA、MAGIC、POLARIS、altek、aroose… |
| 操作 | 1.2 真实点击 selector → 点对应 `.ant-select-item-option` |

### e. 适用手机品牌（Applicable Mobile Brand）⚠️ 特殊

| 项 | 值 |
|---|---|
| 定位 | input id=`rc_select_5`，但其 `.ant-select` 容器 **`opacity:0` 隐藏不可点** |
| 实际控件 | 同 form-item 内 `input[placeholder*="自定义输入"]`（class=`ant-input css-l8jjhh`，当前值如 "Apple"）——**直接对自定义输入框 setVal** |
| 操作 | 1.1 setVal（不用管隐藏的下拉） |

### f. 产品分类（类目）下拉

| 项 | 值 |
|---|---|
| 定位 | input id=`rc_select_1`（label=「产品分类」，唯一命中） |
| 当前值 | 「手机外壳、外壳和外壳(手機保護周邊)」 |
| 结构 | 扁平选项列表（非级联树），`.ant-select-dropdown` 内 `.rc-virtual-list-holder-inner` 下 `.ant-select-item-option`，每项带属性：`id`（分类id）、`categoryname`、`chinesename`、`nodepath`（如 `手機平板與周邊/手機周邊配件/保護殼/手機保護周邊`）、`site="TW"` |
| 选项数 | 实测 10 项（手机壳/平板壳/屏幕膜/其他等 TW 站点分类） |
| 操作 | 1.2 真实点击 → 按 `chinesename` 文本点 `.ant-select-item-option[chinesename="..."]`（或按 id 属性） |

### g. 描述编辑器（产品描述，CKEditor）

| 项 | 值 |
|---|---|
| 定位 | `fiByLabel('产品描述')` 内 `.cke`（label 唯一命中） |
| 所见即所得 | `iframe.cke_wysiwyg_frame`（title=「所见即所得编辑器, ckeditor26」）位于 `.cke_contents` |
| 源码按钮 | `.cke_button__source`（title=「源码」），位于 `.cke_top .cke_toolgroup`；点击后 class 变 `cke_button_on` |
| 源码文本域 | 点击源码按钮后出现 `textarea.cke_source`（class=`cke_source cke_reset ...`），内容为 HTML，直接 setVal 追加文案 |
| 操作 | 源码模式：点 `.cke_button__source` → 对 `textarea.cke_source` setVal（读旧值+追加）→ 再点同一按钮切回（class 回 `cke_button_off`） |
| 注意 | 初始无 `textarea.cke_source`，必须先切源码模式 |

### h. 变种表（变种信息，核心批量区）

| 项 | 值 |
|---|---|
| 表定位 | `table.myj-table`（无 id），DOM 路径 `.sku-data-table > .mt-20.skuDataTable` |
| 规模 | 实测 96 行 × 9 列；表头含列名与批量工具 |
| 列布局（td 索引） | 0=颜色(纯文本) · 1=型号(纯文本) · 2=SKU · 3=价格TWD · 4=促销价+折扣% · 5=库存 · 6=重量KG · 7=尺寸长/宽/高 · 8=GTIN |
| 行内输入索引 | 每行 `tr` 内 `input` 顺序：`[0]=SKU(w-full!)` · `[1]=价格(w-100!)` · `[2]=促销价(w-80!)` · `[3]=折扣%(w-80!)` · `[4]=库存(w-100!)` · `[5]=重量(w-full!)` · `[6..8]=长/宽/高(w-60!)` · `[9]=GTIN(w-80!)` —— 全部 class 含 `g-form-component` |
| 行内开关 | 每行促销价开关 `button.ant-switch-small.ant-switch-checked`（96 行各 1 个） |
| 批量工具 | 表头：SKU「一键生成/高级」、价格「批量•尾数取整」、库存/重量/尺寸/GTIN「批量」；表格上方：批量设置 / Excel快速编辑 / 选择分类 / 添加自定义属性 |

**批量操作方式（性能关键）**：不要逐行填——`browser_evaluate_script` 一次循环全部行：

```js
const rows = document.querySelectorAll('table.myj-table tbody tr');
rows.forEach((tr, i) => {
  const ins = tr.querySelectorAll('input.g-form-component');
  // ins[1]=价格, ins[2]=促销价, ins[4]=库存, ins[5]=重量
  setVal(ins[1], '269.00'); setVal(ins[2], '229.00'); ...
});
```

### i. 折扣活动（促销价联动）

| 项 | 值 |
|---|---|
| 入口 | 变种表表头第 4 列 th 内 `span.link[title="潮壳3"]`（活动名 link，点击打开弹窗） |
| 弹窗 | 「选择折扣活动」（`.ant-modal.exchange-btn-position`）；搜索框 `input[name="tableSearchInput"]`（placeholder「请输入搜索内容」）；活动表格行含 活动名称/产品数/开始/结束/状态/**选择** 按钮 |
| 选活动 | 弹窗列表按**当前店铺**过滤（潮壳店只见 潮壳1-6，彩家店才有 彩家3）→ 点目标行「选择」按钮 |
| 删除活动 | 表头活动名旁 `i.iconfont.icon_close` |
| 限购 | 表头 th 内 `input.w-60!.g-form-component`（「限购：」旁） |
| 促销价开关 | 表头 `button.ant-switch-small`（促销价总开关）+ 每行 1 个 |
| 关闭弹窗 | `.ant-modal .ant-modal-close`（或 关闭 按钮） |

### j. 保存按钮

| 项 | 值 |
|---|---|
| 选择器 | `button.btn-orange`（文本「保存」），**顶部** `.header .btn-box`（y≈84）+ **底部** `.footer .btn-box`（y≈10800）各一 |
| 操作 | 底部页面滚到底再点；保存后等待跳转/提示，回读草稿列表验证 |

### k. 店铺名称下拉

| 项 | 值 |
|---|---|
| 定位 | input id=`rc_select_0`（label=「店铺名称」） |
| 说明 | 认领时已定店铺，编辑页通常不改 |

## 3. 踩坑记录（本次测绘发现）

1. **antd 下拉无法用 JS 事件打开**：dispatchEvent(mousedown/click/keydown) 全部无效，必须 `browser_click_at` 真实点击坐标。已实测（商品种类/品牌/类目均如此）  ⚠️ `browser_click_at` 是 pi 工具，**WorkBuddy 无执行者**；`dxm_edit_batch` 暂走 JS 注入，真实点击兜底待方案 B
2. **适用手机品牌下拉是隐藏的**（容器 opacity:0），真正控件是旁边的「请选择或自定义输入」框——不要试图点下拉
3. **label 匹配歧义**：「品牌」includes 命中 2 个 form-item（品牌/适用手机品牌），必须精确匹配
4. **折扣活动按店铺过滤**：当前店铺是潮殼系店铺时，弹窗只有潮殼系活动、无彩家系活动——彩家店商品需在彩家店铺上下文中操作
5. **页面 input 极多（1061 个）**：严禁裸 `input` 选择器，必须 label 定位或表格内限定
6. **变种表行内 input 无 name/id**：按固定索引取（跨列顺序见 h），改版风险点；批量填完抽验 3-5 行
7. **保存按钮有 2 份**（header/footer）：用 footer 的（页面滚动到底可见），避免 header 误触「引用产品/移入待发布」等相邻按钮
8. **「批量设置」按钮点击未弹窗**（2026-08-07 实测，可能是 span 无绑事件或需 hover）——批量填值走表内 JS 循环，不依赖该按钮

## 4. 编辑任务引用指引

认领编辑任务流程（对照本地图）：标题(a) → ParentSKU(b) → 商品种类(c) → 品牌(d) → 适用手机品牌(e) → 类目(f) → 描述(g) → 变种表批量(h) → 折扣活动(i) → 保存(j) → 草稿列表回读。
字段规则一律以 `knowledge/defaults/editing_rules.md` 为准；批量后回读抽验 3-5 件。

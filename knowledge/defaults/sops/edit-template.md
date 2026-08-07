# 认领编辑 · 动作模板与 JS 回读

> 基于 `edit-page-map.md`（页面地图）的执行模板。认领编辑任务**必须按本模板执行**：
> 打开编辑页后按 12 步走，每步先按地图定位再操作；保存后用 JS 回读一次性核对。
> 控件选择器/交互细节见 edit-page-map.md，本文件只写"步骤 + 每步填什么"。

## 动作模板（12 步，顺序执行）

| 步 | 动作 | 定位（地图节） | 操作 | 填什么 |
|---|---|---|---|---|
| 1 | 类目预检 | 产品分类下拉 (f) | 真实点击打开 → 按 `chinesename` 点选项 | 手机保護周邊（不一致才改） |
| 2 | 标题 | 产品标题输入 (a) | setVal | `A 前缀 + 公式标题`（≤60 字，规则见 editing_rules.md §2） |
| 3 | Parent SKU | ParentSKU 输入 (b) | setVal | `AI`（变种 SKU 不动！） |
| 4 | 商品种类 | rc_select_4 (c) | 真实点击 → 选 Others | `一般商品／联名款／其他(Others)` |
| 5 | 品牌 | rc_select_3 (d) | 真实点击 → 选实际品牌 | 商品实际品牌（谁是谁） |
| 6 | 适用手机品牌 | 自定义输入框 (e) | setVal（隐藏下拉不用管） | 实际机型品牌（如 Apple） |
| 7 | 描述 | CKEditor (g) | 切源码 → textarea.cke_source 追加 → 切回 | 店铺文案（descriptions/，先防重检查） |
| 8 | 变种表批量 | 变种表 (h) | **JS 循环一次填全部行**（模板见下） | 价格/促销价（9 结尾成对） |
| 9 | 折扣活动 | 表头活动 link (i) | 点击弹窗 → 选活动 | 按店铺（潮殼=潮壳3，彩家=彩家3） |
| 10 | 保存 | footer btn-orange (j) | 滚到底 → 点击 | 等待保存成功提示 |
| 11 | **JS 回读** | 全字段 | **一段 JS 一次读全部值**（模板见下） | 与预期对比 |
| 12 | 报告 | — | 只报差异 | 全对=通过；差异=修正或如实报告 |

## 变种表批量填值 JS 模板（第 8 步）

```js
// 输入：priceList（每行价格/促销价，或统一值）
function setVal(el, v) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}
const rows = document.querySelectorAll('table.myj-table tbody tr');
const PRICE = '269.00', PROMO = '229.00'; // ← 换成公式计算结果
rows.forEach((tr) => {
  const ins = tr.querySelectorAll('input.g-form-component');
  if (ins.length >= 3) { setVal(ins[1], PRICE); setVal(ins[2], PROMO); }
});
`已填 ${rows.length} 行`;
```

## JS 回读模板（第 11 步，保存后调用）

```js
// 一次读全部关键字段，返回 JSON 供对比
function fiByLabel(text, within = document) {
  const items = within.querySelectorAll('.ant-form-item');
  for (const fi of items) {
    const l = fi.querySelector('.ant-form-item-label, .ant-form-item-label label');
    if (l && l.textContent.trim().includes(text)) return fi;
  }
  return null;
}
const out = {};
// 标题
out.title = fiByLabel('产品标题')?.querySelector('input.ant-input-sm')?.value ?? null;
// Parent SKU
out.parentSku = fiByLabel('ParentSKU')?.querySelector('input')?.value ?? null;
// 品牌（选中项文本）
const brandFi = fiByLabel('品牌');
out.brand = brandFi?.querySelector('.ant-select-selection-item, .ant-select-selection-selected-value')?.textContent?.trim() ?? null;
// 适用手机品牌（自定义输入框）
out.applicableBrand = fiByLabel('适用手机品牌')?.querySelector('input[placeholder*="自定义输入"], input.ant-input')?.value ?? null;
// 商品种类
out.goodsType = document.querySelector('#rc_select_4')?.value ?? null;
// 变种表（总行数 + 前 3 行 SKU/价格/促销价）
const rows = document.querySelectorAll('table.myj-table tbody tr');
out.variantRows = rows.length;
out.variantSample = Array.from(rows).slice(0, 3).map((tr) => {
  const ins = tr.querySelectorAll('input.g-form-component');
  return { sku: ins[0]?.value ?? '', price: ins[1]?.value ?? '', promo: ins[2]?.value ?? '' };
});
// 描述（切源码模式读）
const srcBtn = document.querySelector('.cke_button__source');
if (srcBtn) {
  srcBtn.click();
  const src = document.querySelector('textarea.cke_source');
  out.descHasShopText = src ? /新品不斷|下標須知|免運/.test(src.value) : null;
  srcBtn.click();
}
// 折扣活动（表头活动名）
out.discount = document.querySelector('span.link[title*="3"], span.link')?.textContent?.trim() ?? null;
JSON.stringify(out);
```

**回读对比逻辑**：标题含 `A 前缀` · parentSku === 'AI' · 价格促销价 9 结尾且促销 < 标价 · 变种行数与编辑前一致 · descHasShopText === true · discount 含店铺对应活动名。任一不符 → 修正或如实报告。

## 效率铁律

- 第 8、11 步必须用 JS 模板（禁止逐行点击、禁止逐项快照）
- 全程不截图、不用 browser_take_snapshot（页面地图已替代）
- 遇到地图未覆盖的控件 → 记录到 edit-page-map.md 踩坑区并报告

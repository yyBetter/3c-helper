# 认领编辑 · 动作模板与 JS 回读

> ⚠️ **执行方说明（2026-08-09 迁移后）**：本文 `browser_*`（`browser_evaluate_script` / `browser_take_snapshot` 等）是 **pi 时代 `pi-browser-use` 工具名**，**WorkBuddy 下已不存在、也未装任何浏览器技能**。认领编辑已由 `dxm_*` MCP 工具覆盖（底层仍是真实 Chrome，经 CDP，页面 JS 注入填值），**勿调用 `browser_*`**。本文件为 `dxm_*` 失效时的兑底排查文档。

> ⚠️ **已 MCP 工具化（2026-08-08）**：正常执行走 `dxm_claim_and_verify` / `dxm_verify_drafts` / `dxm_edit_batch` 工具（mcp/index.js），本文件为**兑底排查文档**（工具失效/接口变更时使用）。

> 基于 `edit-page-map.md`（页面地图）的执行模板。认领编辑任务**必须按本模板执行**：
> 打开编辑页后按 12 步走，每步先按地图定位再操作；保存后用 JS 回读一次性核对。
> 控件选择器/交互细节见 edit-page-map.md，本文件只写"步骤 + 每步填什么"。

---

## ⚡ 接口直调编辑（2026-08-07 测绘实证，**编辑首选路径**）

> UI 12 步页面路径 8-9 分钟/件 → **接口直调 401ms/件（含 zip 压缩），约 1300 倍提速**。
> 读→算→存→验 四段全部实测通过（含真实保存 + 回读核对）。

### 四段链路总览

```
① 读  GET  /api/shopeeProduct/edit.json?id=<id>          → 全字段（product + variations）
② 算  改 name/itemSku/attributes/brandInfo/variationsStr 等（按 editing_rules.md）
③ 存  POST /api/shopeeProduct/add.json                   → FormData{file:zip, op:'1'}（401ms）
④ 验  GET  /api/shopeeProduct/edit.json?id=<id>          → 回读对比关键字段
```

### ⚡⚡ 批量四段（20 件级，2026-08-07 验收后固化，批量任务首选）

> 单件四段是基底；**批量任务按「批量读 → 批量算 → 批量提交 → 批量回读」执行，禁止逐件循环决策**。
> 实测基线（run #36）：逐件混合 1-15 件 ~18min；直构一体 16-20 件 ~4min → 批量四段目标 20 件 ≤8min。

1. **批量读（页面 JS 一次执行）**：循环 `GET edit.json?id=<DOM编辑id>`（20 件，间隔 ~300ms），每件只提取**决策最小字段**：
   `{id, name, cat:categoryId, shopId, cost:variations[].sourcePrice 首个非空, models:option2 去重列表(≤20 个), descHas:描述是否已含店铺特征词, variants:变种数, sku:itemSku}`
   → 输出 20 行精简 JSON（≈10-15KB，喂 LLM 决策用；**禁止把全量 edit.json 贴进 LLM**——上下文会爆）
2. **批量算（LLM 一次决策 20 件）**：精简数据一次性给模型，输出 20 件 JSON 数组：
   `[{id, title, price, promo, brand, catFix?}...]`（标题公式/价格公式/品牌判断按 editing_rules.md，LLM 只输出决策字段）
3. **批量提交（页面 JS 一次执行）**：循环每件：读 edit.json 全量 → **直构 45 字段保存 JSON**（变种 id 用 edit.json 原值、id 用 URL 编辑 id）→ 改字段（name/itemSku/discountId/attributes/brandInfo/variationsStr 价格促销库存重量）→ zip deflate → POST add.json → 收集 `{code,data,ms}`
4. **批量回读**：循环 edit.json 对比 name/itemSku/价格/折扣 → 只报差异（抽验 3-5 件 + 整体 pageList 标题 A 前缀核对）

- 每批 20 件；超过 20 件拆批
- isVip 残缺草稿（edit.json 无 product）→ 先按下方「草稿定位」节 UI 触发生成，再进批量读

### 📜 批量提交标准脚本（run #39 实测归档，2026-08-07）

> 来源：`tmp/edit_batch.js`（run #39 批量 20 件实测：16 件一次成功 + 3 件 attributes=null 兜底重试成功）。
> 用法：① LLM 批量决策输出 → 填 `DECISIONS`（id/title/price/promo/brand/disc/cat）② 店铺文案从 `knowledge/defaults/descriptions/<店铺名>.md` 读入 `DESC_*` 常量 ③ 页面执行本脚本 → `await window.__batchSave(window.__DECISIONS)`。

```js
// ===== 店小秘批量编辑：直构 45 字段 → zip deflate → POST add.json（run #39 实测全通）=====
// DECISIONS：LLM 批量决策输出（每件一行；id=草稿编辑 id）
const DECISIONS = [
  { id: '<草稿编辑id>', title: 'A 鉤子 Apple 蘋果 iPhone 17 Pro Max 17 Pro 手機殼', price: '279', promo: '229', brand: 'Apple', disc: '<潮壳3或彩家3 discountId>', cat: null }
  // ...其余件
];
// ===== 店铺配置：从 config/stores.local.json 动态注入（无则回退 stores.json 模板；新增店铺不改脚本）=====
// Agent 执行前读 stores.local.json + 各 descriptionFile，构造 SHOPS 映射：
const SHOPS = {
  // '<shopIdStr>': { name, desc: '<描述文案HTML>', discountId: '<折扣ID>' }
  // 示例（占位，勿用真实 idStr/折扣ID 硬编码）：
  // '12345678': { name: '示例店铺A', desc: textToHtml('...'), discountId: '900000000000001' },
};

function textToHtml(t) {
  const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
  return lines.map(line => '<p>' + line.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>') + '</p>').join('');
}

async function makeShopeeZip(saveJson) {
  function crc32(buf) {
    let t = crc32.t;
    if (!t) { t = crc32.t = new Int32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } }
    let crc = -1;
    for (let i = 0; i < buf.length; i++) crc = t[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ -1) >>> 0;
  }
  const name = 'shopeeSave.txt';
  const nameBytes = new TextEncoder().encode(name);
  const data = new TextEncoder().encode(JSON.stringify(saveJson));
  const compressed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const crc = crc32(data), dt = 0, dd = 0x21;
  const lfh = new Uint8Array(30 + nameBytes.length);
  const dv = new DataView(lfh.buffer);
  dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true);
  dv.setUint16(8, 8, true); dv.setUint16(10, dt, true); dv.setUint16(12, dd, true);
  dv.setUint32(14, crc, true); dv.setUint32(18, compressed.length, true); dv.setUint32(22, data.length, true);
  dv.setUint16(26, nameBytes.length, true); dv.setUint16(28, 0, true);
  lfh.set(nameBytes, 30);
  const cdh = new Uint8Array(46 + nameBytes.length);
  const cd = new DataView(cdh.buffer);
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
  cd.setUint16(8, 8, true); cd.setUint16(10, dt, true); cd.setUint16(12, dd, true);
  cd.setUint32(16, crc, true); cd.setUint32(20, compressed.length, true); cd.setUint32(24, data.length, true);
  cd.setUint16(28, nameBytes.length, true); cd.setUint16(30, 0, true); cd.setUint16(32, 0, true);
  cd.setUint16(34, 0, true); cd.setUint16(36, 0, true); cd.setUint32(38, 0, true); cd.setUint32(42, 0, true);
  cdh.set(nameBytes, 46);
  const eocd = new Uint8Array(22);
  const ed = new DataView(eocd.buffer);
  ed.setUint32(0, 0x06054b50, true); ed.setUint16(4, 0, true); ed.setUint16(6, 0, true);
  ed.setUint16(8, 1, true); ed.setUint16(10, 1, true);
  ed.setUint32(12, cdh.length, true); ed.setUint32(16, lfh.length + compressed.length, true); ed.setUint16(20, 0, true);
  const total = new Uint8Array(lfh.length + compressed.length + cdh.length + eocd.length);
  total.set(lfh, 0); total.set(compressed, lfh.length); total.set(cdh, lfh.length + compressed.length); total.set(eocd, lfh.length + compressed.length + cdh.length);
  return total;
}

async function saveProduct(saveJson) {
  const zipBytes = await makeShopeeZip(saveJson);
  const fd = new FormData();
  fd.set('file', new Blob([zipBytes], { type: 'application/zip' }), 'shopeeSave.txt');
  fd.set('op', '1');
  const r = await fetch('/api/shopeeProduct/add.json', { method: 'POST', body: fd });
  return r.json();
}

// 直构保存 JSON（基于 edit.json 全量 + 决策覆盖）
function buildSaveJson(p, dec, shopId) {
  const vs = (p.variations || []).map(v => ({
    id: String(v.id),           // ⚠️ 变种 id 用 edit.json 原值（实测直构可保存成功）
    price: dec.price + '.00',
    salePrice: dec.promo + '.00',
    sourceCurrency: v.sourceCurrency || 'CNY',
    sourcePrice: v.sourcePrice ?? 0,
    sourcePriceUsd: v.sourcePriceUsd ?? 0,
    sourceDiscountPrice: v.sourceDiscountPrice ?? v.sourcePrice ?? 0,
    sourceDiscountPriceUsd: v.sourceDiscountPriceUsd ?? v.sourcePriceUsd ?? 0,
    stock: String(v.stock ?? 580),
    weight: String(v.weight ?? 0.2),
    variationSku: v.variationSku || '',
    packageLength: String(v.packageLength ?? 16),
    packageWidth: String(v.packageWidth ?? 8),
    packageHeight: String(v.packageHeight ?? 5),
    gtinCode: v.gtinCode || '',
    option1: v.option1 || '',
    option2: v.option2 || '',
    variationName: v.variationName || '',
    activityStatus: v.activityStatus || 0,
    daysToShip: String(v.daysToShip ?? 7)
  }));
  // attributes：⚠️ attributes="null" 字符串兜底（run #39 新坑，run #40 确认必须 `|| []`：JSON.parse('null') 不抛异常返回 null，map 崩溃）+ 适用手机品牌 100488 修正
  let attrs = [];
  try { attrs = JSON.parse(p.attributes || '[]') || []; } catch (e) { attrs = []; }
  let hasBrand = false;
  attrs = attrs.map(a => {
    if (String(a.attribute_id) === '100488') {
      hasBrand = true;
      return { ...a, attribute_value_list: [{ value_id: 0, original_value_name: dec.brand, display_value_name: null, value_unit: '', parent_attribute_list: null, parent_brand_list: null }] };
    }
    return a;
  });
  if (!hasBrand) {
    attrs.push({ mandatory: true, attribute_id: 100488, original_attribute_name: 'Applicable Mobile Brand', is_mandatory: true, input_validation_type: null, format_type: null, date_format_type: null, input_type: null, attribute_unit: null, attribute_type: null, attribute_value_list: [{ value_id: 0, original_value_name: dec.brand, display_value_name: null, value_unit: '', parent_attribute_list: null, parent_brand_list: null }], mandatory_region: null, max_input_value_number: null });
  }
  // 描述：从 SHOPS 映射读店铺文案（防重追加）
  const shop = SHOPS[String(p.shopId)];
  const descText = shop?.desc || '';
  const descAppend = descText ? textToHtml(descText) : '';
  const baseDesc = p.descriptionInfoStr || '';
  const finalDesc = !descAppend || /新品不斷|下標須知|免運/.test(baseDesc) ? baseDesc : baseDesc + descAppend;
  return {
    op: 1, id: dec.id, opType: 'save', shopId: String(p.shopId),
    categoryId: dec.cat || String(p.categoryId), site: p.site || 'TW',
    certificationInfo: p.certificationInfo || '', sourceUrl: p.sourceUrl || '', fullCid: p.fullCid || '',
    itemSku: 'AI', descriptionType: p.descriptionType || 'extended', descriptionInfoStr: finalDesc,
    name: dec.title, hasVariation: String(p.hasVariation ?? 1), categoryIds: p.categoryIds || '',
    mainImage: p.mainImage || '', endTime: p.endTime || '', oldImgUrl: p.oldImgUrl || '', sizeChart: p.sizeChart || '',
    videoThumbnail: p.videoThumbnail || '', extraImages: p.extraImages || '', videoUrl: p.videoUrl || '',
    option1: p.option1 || '', option1Value: p.option1Value || '', option2: p.option2 || '', option2Value: p.option2Value || '',
    variationImageUrls: p.variationImageUrls || '',
    price: '', salePrice: '0.00', gtinCode: '', stock: '',
    discountId: dec.disc, purchaseLimit: p.purchaseLimit ?? 0, wholesales: p.wholesales || '', minPurchaseLimit: p.minPurchaseLimit ?? 1,
    condition: p.condition || 'NEW', daysToShip: String(p.daysToShip ?? 7),
    weight: '0.2', packageLength: '16', packageWidth: '8', packageHeight: '5',
    variationsStr: JSON.stringify(vs), logistics: p.logistics || '',
    attributes: JSON.stringify(attrs), brandInfo: p.brandInfo || ''
  };
}

// 批量入口（onlyId 可单件重试）
async function batchSave(decisions, onlyId) {
  const targets = onlyId ? decisions.filter(d => d.id === onlyId) : decisions;
  const results = [];
  for (const dec of targets) {
    try {
      const r = await fetch('/api/shopeeProduct/edit.json?id=' + dec.id, { credentials: 'include' }).then(r => r.json());
      const p = r.data?.product;
      if (!p) { results.push({ id: dec.id, err: 'no-product' }); continue; }
      const saveJson = buildSaveJson(p, dec, String(p.shopId));
      const res = await saveProduct(saveJson);
      results.push({ id: dec.id, code: res.code, msg: (res.msg || '').slice(0, 60) });
    } catch (e) { results.push({ id: dec.id, err: String(e).slice(0, 80) }); }
    await new Promise(r2 => setTimeout(r2, 800));  // 限速 800ms/件
  }
  return results;
}

window.__batchSave = batchSave;
window.__DECISIONS = DECISIONS;
'ready ' + DECISIONS.length;
```

**入口校验（提交前拦截，2026-08-07 最安全组）**——批量提交前先跑校验，不合规件直接改 DECISIONS 重提，省“保存失败→重试”往返：

```js
// 用法：const problems = validateDecisions(window.__DECISIONS); problems.length && return problems;
function validateDecisions(ds) {
  const problems = [];
  for (const d of ds) {
    const errs = [];
    if (!d.id) errs.push('缺 id');
    if (!d.title || String(d.title).length > 55) errs.push('标题为空/超限(' + String(d.title || '').length + '字，需 ≤55 留余量，服务端计数偏大)');
    if (!/^\d+$/.test(String(d.price ?? ''))) errs.push('price 非数字(' + d.price + ')');
    if (!/^\d+$/.test(String(d.promo ?? ''))) errs.push('promo 非数字(' + d.promo + ')');
    if (Number(d.promo) >= Number(d.price)) errs.push('promo>=price');
    if (!d.brand) errs.push('缺品牌');
    if (!d.disc) errs.push('缺折扣');
    if (errs.length) problems.push({ id: d.id, errs });
  }
  return problems;
}
```

**提交+回读合并（2026-08-07 最安全组）**——每件保存成功后立即回读对比（不再单独写回读脚本）：

```js
// batchSave 循环内保存成功后调用：results.push({ id: dec.id, code: res.code, ...(await verifyAfterSave(dec)) })
async function verifyAfterSave(dec) {
  const r = await fetch('/api/shopeeProduct/edit.json?id=' + dec.id, { credentials: 'include' }).then(r => r.json());
  const p = r.data?.product;
  if (!p) return { verify: 'no-product' };
  const diffs = [];
  if (p.name !== dec.title) diffs.push('标题:' + String(p.name || '').slice(0, 24));
  if (p.itemSku !== 'AI') diffs.push('SKU:' + p.itemSku);
  const v0 = p.variations?.[0];
  if (v0 && Number(v0.price) !== Number(dec.price)) diffs.push('价格:' + v0.price);
  if (v0 && Number(v0.salePrice) !== Number(dec.promo)) diffs.push('促销:' + v0.salePrice);
  return { verify: diffs.length ? 'DIFF' : 'OK', diffs: diffs.slice(0, 3) };
}
```

**决策输出约束（2026-08-07 最安全组）**——批量算提示词必须要求：**只输出 JSON 数组（每件一行对象），无任何解释/分析/markdown 代码块标记**，减少清洗步骤。

**数据走文件（2026-08-07 最安全组）**——批量读结果写 `tmp/batch_read.json`（browser_evaluate_script 的 filePath 或页面内 localStorage），上下文只保留摘要（`N 件读完，M 件就绪`），禁止把 30 件精简数据全文贴进对话（run #39 已验证此模式）。

**脚本要点**（对应注释）：
- 变种 id 用 edit.json 原值；`attributes="null"` 字符串已兜底（try/catch + `|| '[]'`）；适用品牌 100488 无则 push
- `disc`：从 config/stores.local.json 读取（无则回退 stores.json 模板），按 dec.shopId 对应的 discountId 填（Agent 执行前读本地配置注入 SHOPS）
- `cat`：null=保持原类目；需修正填 `100490`（手機保護周邊）
- 调用：`await window.__batchSave(window.__DECISIONS)` 返回 `[{id, code, msg}]`；失败件用 `onlyId` 单件重试
- 执行前若页面已有旧版 `window.__batchSave`（上次任务残留），先 `delete window.__batchSave` 再执行

### 草稿定位（前置步骤，2026-08-07 实测固化）

> run #35 曾在此花 13min 探索；规律已固化，按步骤执行约 3-6min（20 件）。

1. **拉草稿列表**：`POST /api/shopeeProduct/pageList.json`，**必须带完整参数**（form：`dxmState=draft&shopId=-1` + 分页）→ `total` + 列表（name/创建时间可对账认领范围）
2. **⚠️ id 漂移**：pageList 返回 id 与编辑页有效 id **±1 漂移无规律**（每件不同）——**权威 id = 草稿箱页面滚动 DOM 收集每行「编辑」链接**（`a[href*="/web/shopeeSite/edit?id="]`），按标题/sourceUrl/创建时间与认领清单对账
3. **isVip 残缺探测**：`GET edit.json?id=<DOM id>` 返回 `{code:0, data:{product:{...}}}` 即有效；只返回 isVip/无 product = 异步生成未就绪 → **导航编辑页 UI 等加载（d-page-loading 消失）触发详情生成** → 重试探测（限速 ≥1.5s，防 2005）
4. **⚠️ DOM 操作列懒渲染（2026-08-09 实测）**：草稿箱虚拟滚动，操作列（编辑链接）只渲染可见行（100 行仅 3 个编辑链接，滚动不触发加载）→ 改用 **±1 探测法**：对 pageList id 逐个试 id±1 调 `edit.json`，按标题片段 + shopId 匹配确认有效编辑 id（20 件约 1.5min，比 DOM 滚动收集稳）
5. 探测通过后才进入编辑（单件或批量四段）

### 📋 标准任务描述参考（发认领编辑任务时直接套用）

```
【认领编辑 N】从店小秘未认领池处理 N 件：
0. 只读必要文件：AGENTS.md（已自动加载）+ experience.md（教训）+ dianxiaomi.md（认领配方）+ edit-template.md（编辑配方）+ store_profiles.md（店铺匹配）+ descriptions/<店铺>.md。其他文件（HANDOFF/TODO/reports/ARCHITECTURE）不需要读，不要浪费时间。
1. 按 dianxiaomi.md「认领接口直调 + 批量店铺匹配」认领（规则表批量分类，待定件 LLM 一次判断）
2. 按 edit-template.md「批量四段」编辑：草稿定位（固化步骤）→ 批量读（精简字段，结果写 /tmp 文件，上下文只留摘要）→ LLM 一次决策 N 件（只输出 JSON，无解释）→ 批量提交（标准脚本 window.__batchSave，**先 validateDecisions 入口校验**，提交中每件保存后立即 verifyAfterSave 回读）→ 整体回读只报差异
3. 每阶段 sendFeishuMessage（飞书进度）；最终报告经 scripts/feishu-report.mjs（固定结构 + 逐节点耗时）
4. 单件异常记录继续，不中断；写后验证必做
```

### ① 读接口（已实证）

- `GET /api/shopeeProduct/edit.json?id=<dxmProductId>`，返回 `{code:0, data:{product, arrayVariant, ...}}`
- `data.product`：标题=`name`、ParentSKU=`itemSku`、类目=`categoryId`(如 100490)、店铺=`shopId`（与 config/stores.local.json 的 shopIdStr 对应）、
  站点=`site:'TW'`、描述=`descriptionInfoStr`、属性=`attributes`(JSON字符串)、品牌=`brandInfo`(JSON字符串或 null)、
  折扣=`discountId`、限购=`purchaseLimit`、变种维度=`option1/option1Value/option2/option2Value`、图片=`mainImage/extraImages`
- `data.product.variations`：变种数组，每项含 `id/idStr/variationSku/price/salePrice/stock/weight/gtinCode/packageLength/Width/Height/option1/option2/sourcePrice(CNY货源价)`
- ⚠️ **edit.json 的 variations[].id ≠ 保存 JSON variationsStr 里的 id**（UI 序列化用另一套 id，实测 edit.json 读 ...492、UI 保存用 ...491）——**禁止直接改 edit.json 数据构造保存 JSON**（必报 `请检查是否退登店小秘账号或产品是否已被删除`）

### ② 基底获取（最重要，2026-08-07 Step2 实证）

**保存 JSON 必须以目标商品自己的 UI 保存抓包为基底**（保证变种 id 正确、字段全集正确）：

```js
// 1) 打开目标商品编辑页 → hook FormData → 点「保存」（原样保存，无害）
const origAppend = FormData.prototype.append;
FormData.prototype.append = function(k, v, filename) {
  if (k === 'file' && v instanceof Blob) {
    const fr = new FileReader();
    fr.onload = () => { window.__zipReady = fr.result; };
    fr.readAsDataURL(v);
  }
  return origAppend.call(this, k, v, filename);
};
// 2) 点保存后解 zip（deflate）得到 shopeeSave.txt JSON = 基底（window.__baseSave）
// 3) 修改目标字段（name/itemSku/discountId/attributes/variationsStr 价格等）后直调提交
```

> ⚠️ **绝不用其他商品的保存 JSON 改 id 直调**——会整包覆盖目标商品（2026-08-07 污染事故：商品1 被参考商品数据覆盖，需删草稿重新认领）。基底必须来自目标商品自己。

**直构基底方案（B 路径，2026-08-07 晚批量 20 件实测 5 件全通）**——UI 保存卡死/页面 spinner 不消失时，无需抓包：

```
① 读  GET edit.json?id=<URL编辑id>（product 全字段，含 variations[].sourcePrice 成本）
② 构  按 45 字段模板直接构造保存 JSON（字段全集见下方结构示例）
③ 改  name/itemSku/discountId/attributes/brandInfo/variationsStr（价格/库存/重量）等
④ 存  POST add.json（zip deflate + op=1，同 UI 基底路径）
⑤ 验  GET edit.json?id=<URL编辑id> 回读
```

- ⚠️ **id 用 URL 的编辑 id**（草稿 pageList id 与编辑页有效 id ±1 漂移，edit.json 响应 product.id 也可能漂移 ±1——请求 515 返回 516，保存 JSON 必须用 URL id）
- **变种 id 用 edit.json 原值**（实测直构可保存成功；与 UI 基底路径的 id±1 现象不同，两路径均可用，直构更快）
- 字段全集：op/id/opType/shopId/categoryId/site/certificationInfo/sourceUrl/fullCid/itemSku/descriptionType/descriptionInfoStr/name/hasVariation/categoryIds/mainImage/endTime/oldImgUrl/sizeChart/videoThumbnail/extraImages/videoUrl/option1/option1Value/option2/option2Value/variationImageUrls/price/salePrice/gtinCode/stock/discountId/purchaseLimit/wholesales/minPurchaseLimit/condition/daysToShip/weight/packageLength/packageWidth/packageHeight/variationsStr/logistics/attributes/brandInfo/opType
- variationsStr 每项：id/price/salePrice/sourceCurrency/sourcePrice/sourcePriceUsd/sourceDiscountPrice/sourceDiscountPriceUsd/stock/weight/variationSku/packageLength/packageWidth/packageHeight/gtinCode/option1/option2/variationName/activityStatus/daysToShip（**salePrice 就是促销价字段**，2026-08-07 实测确认）
- 前提：edit.json 详情已生成（isVip 时先开编辑页 UI 触发生成）

### ③ 存接口（已实证，关键）

- `POST /api/shopeeProduct/add.json`，**Content-Type: multipart/form-data**（不是 JSON！）
- FormData 字段：`file` = zip 文件（内含 **`shopeeSave.txt`**，即整个编辑表单的 JSON 序列化）+ `op` = `'1'`
- zip 必须 **deflate 压缩（method=8）**——store 模式（method=0）返回 `code:-1 保存对象转换异常`（实测踩坑）
- zip 内 shopeeSave.txt 的 JSON 结构（45 字段，全量见下）：
  ```json
  {"op":1,"id":"<商品id>","opType":"save","shopId":"<config中某店铺的shopIdStr>","categoryId":"100490","site":"TW",
   "name":"<标题>","itemSku":"<ParentSKU>","attributes":"<JSON字符串：商品属性>","brandInfo":"<JSON字符串>",
   "descriptionType":"extended","descriptionInfoStr":"<描述HTML>","hasVariation":"1","categoryIds":"",
   "mainImage":"<;分隔>","extraImages":"<|分隔>","option1":"<维度1名>","option1Value":"[\"..\"]",
   "option2":"<维度2名>","option2Value":"[...]","variationImageUrls":"{...}",
   "price":"","salePrice":"0.00","gtinCode":"","stock":"","discountId":0,"purchaseLimit":0,
   "wholesales":"","minPurchaseLimit":1,"condition":"NEW","daysToShip":"7","weight":"0.2",
   "packageLength":"16","packageWidth":"8","packageHeight":"5",
   "variationsStr":"[{\"id\":\"<变种id>\",\"price\":\"95.27\",\"sourceCurrency\":\"CNY\",\"sourcePrice\":20,\"sourcePriceUsd\":2.97,\"sourceDiscountPrice\":20,\"sourceDiscountPriceUsd\":2.97,\"stock\":\"580\",\"weight\":\"0.2\",\"variationSku\":\"\",\"packageLength\":\"16\",\"packageWidth\":\"8\",\"packageHeight\":\"5\",\"gtinCode\":\"\",\"option1\":\"<颜色>\",\"option2\":\"<型号>\",\"variationName\":\"<颜色,型号>\",\"activityStatus\":0,\"daysToShip\":\"7\"}]",
   "logistics":"[{\"enabled\":true,\"is_free\":false,\"logistic_id\":\"30005\"},...]"}
  ```
- **建议做法：读接口 → 改关键字段（name/itemSku/attributes/brandInfo/variationsStr 等）→ 其余字段原样回传**，避免遗漏必填字段
- 返回 `{code:0, msg:"您的产品已保存成功！", data:"<商品id>"}`；`code:-1` 看 msg（如 zip 格式/字段错误）

### 存接口 JS 模板（zip 构造 + 提交，已实测）

```js
// 1) 构造 deflate zip（内含 shopeeSave.txt）——浏览器原生 CompressionStream，无需 jszip
async function makeShopeeZip(saveJson) {
  function crc32(buf) {
    let t = crc32.t;
    if (!t) { t = crc32.t = new Int32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } }
    let crc = -1;
    for (let i = 0; i < buf.length; i++) crc = t[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ -1) >>> 0;
  }
  const name = 'shopeeSave.txt';
  const nameBytes = new TextEncoder().encode(name);
  const data = new TextEncoder().encode(JSON.stringify(saveJson));
  const compressed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const crc = crc32(data), dt = 0, dd = 0x21;
  const lfh = new Uint8Array(30 + nameBytes.length);
  const dv = new DataView(lfh.buffer);
  dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0, true);
  dv.setUint16(8, 8, true); dv.setUint16(10, dt, true); dv.setUint16(12, dd, true);
  dv.setUint32(14, crc, true); dv.setUint32(18, compressed.length, true); dv.setUint32(22, data.length, true);
  dv.setUint16(26, nameBytes.length, true); dv.setUint16(28, 0, true);
  lfh.set(nameBytes, 30);
  const cdh = new Uint8Array(46 + nameBytes.length);
  const cd = new DataView(cdh.buffer);
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
  cd.setUint16(8, 8, true); cd.setUint16(10, dt, true); cd.setUint16(12, dd, true);
  cd.setUint32(16, crc, true); cd.setUint32(20, compressed.length, true); cd.setUint32(24, data.length, true);
  cd.setUint16(28, nameBytes.length, true); cd.setUint16(30, 0, true); cd.setUint16(32, 0, true);
  cd.setUint16(34, 0, true); cd.setUint16(36, 0, true); cd.setUint32(38, 0, true); cd.setUint32(42, 0, true);
  cdh.set(nameBytes, 46);
  const eocd = new Uint8Array(22);
  const ed = new DataView(eocd.buffer);
  ed.setUint32(0, 0x06054b50, true); ed.setUint16(4, 0, true); ed.setUint16(6, 0, true);
  ed.setUint16(8, 1, true); ed.setUint16(10, 1, true);
  ed.setUint32(12, cdh.length, true); ed.setUint32(16, lfh.length + compressed.length, true); ed.setUint16(20, 0, true);
  const total = new Uint8Array(lfh.length + compressed.length + cdh.length + eocd.length);
  total.set(lfh, 0); total.set(compressed, lfh.length); total.set(cdh, lfh.length + compressed.length); total.set(eocd, lfh.length + compressed.length + cdh.length);
  return total;
}

// 2) 提交保存
async function saveProduct(saveJson) {
  const zipBytes = await makeShopeeZip(saveJson);
  const fd = new FormData();
  fd.set('file', new Blob([zipBytes], { type: 'application/zip' }), 'shopeeSave.txt');
  fd.set('op', '1');
  const r = await fetch('/api/shopeeProduct/add.json', { method: 'POST', body: fd });
  return r.json();  // {code:0, msg:'您的产品已保存成功！', data:'<id>'}
}
```

> ⚠️ **踩坑**：① FormData 用 `fd.set` 而非 `fd.append`（调试时注入的 hook 可能污染 append，见 experience）；
> ② zip 必须 deflate（method=8），store 会被服务端拒（`保存对象转换异常`）；③ 变更种表时 `variationsStr` 每项 id 必须保留原 id（改价格/库存即可，勿删 id 字段）。

### ④ 验接口

- 复用 ①：`GET edit.json?id=<id>` 回读，对比 name/itemSku/variations[0].price 等关键字段与预期一致即通过
- 批量编辑后抽验 3-5 件（项目规则）

---

## 页面路径（原 12 步，接口不可用时回退）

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

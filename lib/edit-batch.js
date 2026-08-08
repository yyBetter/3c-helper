/**
 * 批量编辑浏览器脚本构建（v0.2.1 二轮加固，issue 1/6）
 *
 * BATCH_EDIT_JS 在浏览器上下文运行，绝不能引用 Node 侧导入的标识符。
 * buildEditBatchExpression 会把 readbackPriceCheck 的纯函数源码（toString 注入）
 * 内联到生成的 IIFE 顶部，保证浏览器内定义可用（无 ReferenceError）。
 */
import { readbackPriceCheck } from "./mcp-verify.js";
import { textToHtml, shouldAppendDescription, buildFinalDescription } from "./description.js";

const BATCH_EDIT_JS = String.raw`  const SHOPS = __SHOPS_JSON__;
  const DECISIONS = __DECISIONS_JSON__;
  const ONLY_ID = __ONLY_ID_JSON__;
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
  function buildSaveJson(p, dec) {
    const vs = (p.variations || []).map(v => ({
      id: String(v.id),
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
    const shop = SHOPS[String(p.shopId)];
    const descText = shop?.desc || '';
    const baseDesc = p.descriptionInfoStr || '';
    // issue 4：防重按 editing_rules（完整块精确存在 或 特征词 ≥2 才跳过；否则追加）——与验证共用同一规范化
    const finalDesc = buildFinalDescription(baseDesc, descText);
    // v0.2.1 二轮加固（issue 6）：无变种商品把顶层 price/salePrice 写为目标值（否则回读必 DIFF）；
    // 有变种维持现状（价格在 variationsStr 里）
    const isNoVariant = !Array.isArray(p.variations) || p.variations.length === 0;
    return {
      op: 1, id: dec.id, opType: 'save', shopId: String(p.shopId),
      categoryId: dec.cat || String(p.categoryId), site: p.site || 'TW',
      certificationInfo: p.certificationInfo || '', sourceUrl: p.sourceUrl || '', fullCid: p.fullCid || '',
      itemSku: 'AI', descriptionType: p.descriptionType || 'extended', descriptionInfoStr: finalDesc,
      name: dec.title, hasVariation: String(p.hasVariation ?? (isNoVariant ? 0 : 1)), categoryIds: p.categoryIds || '',
      mainImage: p.mainImage || '', endTime: p.endTime || '', oldImgUrl: p.oldImgUrl || '', sizeChart: p.sizeChart || '',
      videoThumbnail: p.videoThumbnail || '', extraImages: p.extraImages || '', videoUrl: p.videoUrl || '',
      option1: p.option1 || '', option1Value: p.option1Value || '', option2: p.option2 || '', option2Value: p.option2Value || '',
      variationImageUrls: p.variationImageUrls || '',
      price: isNoVariant ? dec.price : '', salePrice: isNoVariant ? dec.promo : '0.00', gtinCode: '', stock: '',
      discountId: dec.disc, purchaseLimit: p.purchaseLimit ?? 0, wholesales: p.wholesales || '', minPurchaseLimit: p.minPurchaseLimit ?? 1,
      condition: p.condition || 'NEW', daysToShip: String(p.daysToShip ?? 7),
      weight: '0.2', packageLength: '16', packageWidth: '8', packageHeight: '5',
      variationsStr: JSON.stringify(vs), logistics: p.logistics || '',
      attributes: JSON.stringify(attrs), brandInfo: p.brandInfo || ''
    };
  }
  async function verifyAfterSave(dec, pre) {
    const r = await fetch('/api/shopeeProduct/edit.json?id=' + dec.id, { credentials: 'include' }).then(r => r.json());
    const p = r.data?.product;
    if (!p) return { verify: 'no-product' };
    const diffs = [];
    // 覆盖：标题 / SKU / 类目 / 品牌 / 描述 / 折扣 / 所有变种价格+促销
    if (p.name !== dec.title) diffs.push('标题:' + String(p.name || '').slice(0, 24));
    if (p.itemSku !== 'AI') diffs.push('SKU:' + p.itemSku);
    const expectCat = dec.cat ? String(dec.cat) : String(pre?.categoryId ?? '');
    if (String(p.categoryId ?? '') !== expectCat) diffs.push('类目:' + String(p.categoryId ?? ''));
    let brandOk = false;
    try {
      const attrs = JSON.parse(p.attributes || '[]');
      brandOk = attrs.some(a => String(a.attribute_id) === '100488' && a.attribute_value_list?.[0]?.original_value_name === dec.brand);
    } catch (e) { brandOk = false; }
    if (!brandOk) diffs.push('品牌');
    const shop = SHOPS[String(p.shopId)];
    if (shop?.desc) {
      // issue 4：保存前构造与保存后验证用同一规范化——期望最终描述 = buildFinalDescription(pre 描述, 店铺文案)
      const expectedFinal = buildFinalDescription(pre?.descriptionInfoStr || '', shop.desc);
      const block = textToHtml(shop.desc);
      const hasBlock = (p.descriptionInfoStr || '').includes(block);
      if (expectedFinal.includes(block) ? !hasBlock : hasBlock) diffs.push('描述');
    }
    if (String(p.discountId ?? '') !== String(dec.disc)) diffs.push('折扣:' + String(p.discountId ?? ''));
    // 价格回读（v0.2.1 加固）：变种为空/缺失时不得 OK——无变种商品验证真实顶层价格，缺失即 fail closed
    const priceCheck = readbackPriceCheck({
      variations: p.variations,
      topPrice: p.price,
      topSalePrice: p.salePrice,
      price: dec.price,
      promo: dec.promo,
    });
    if (!priceCheck.ok) diffs.push(priceCheck.reason);
    return { verify: diffs.length ? 'DIFF' : 'OK', diffs: diffs.slice(0, 5) };
  }
  async function batchSave(decisions, onlyId) {
    const targets = onlyId ? decisions.filter(d => d.id === onlyId) : decisions;
    const results = [];
    for (const dec of targets) {
      try {
        const r = await fetch('/api/shopeeProduct/edit.json?id=' + dec.id, { credentials: 'include' }).then(r => r.json());
        const p = r.data?.product;
        if (!p) { results.push({ id: dec.id, err: 'no-product' }); continue; }
        // ⚠️ 安全门禁：店铺必须已配置，且折扣必须与草稿实际 shopId 对应配置一致
        const shopCfg = SHOPS[String(p.shopId)];
        if (!shopCfg) { results.push({ id: dec.id, err: '店铺未配置: shopId=' + p.shopId + '（stores 配置缺失该店铺）' }); continue; }
        if (String(shopCfg.discountId || '') !== String(dec.disc || '')) {
          results.push({ id: dec.id, err: '折扣与店铺配置不符: dec.disc=' + dec.disc + ' 但 shopId ' + p.shopId + ' 配置=' + shopCfg.discountId });
          continue;
        }
        const saveJson = buildSaveJson(p, dec);
        const res = await saveProduct(saveJson);
        results.push({ id: dec.id, code: res.code, msg: (res.msg || '').slice(0, 60), ...(res.code === 0 ? await verifyAfterSave(dec, p) : {}) });
      } catch (e) { results.push({ id: dec.id, err: String(e).slice(0, 80) }); }
      await new Promise(r2 => setTimeout(r2, 800));
    }
    return results;
  }
  return await batchSave(DECISIONS, ONLY_ID);
`;

/**
 * 构建最终浏览器执行表达式（Node 端拼装，浏览器端执行）。
 * 注入：SHOPS/DECISIONS/ONLY_ID + 内联 readbackPriceCheck 纯函数源码。
 */
export function buildEditBatchExpression({ shops, decisions, onlyId }) {
	return `(async () => {
  const readbackPriceCheck = ${readbackPriceCheck.toString()};
  const textToHtml = ${textToHtml.toString()};
  const shouldAppendDescription = ${shouldAppendDescription.toString()};
  const buildFinalDescription = ${buildFinalDescription.toString()};
${BATCH_EDIT_JS
		.replaceAll("__SHOPS_JSON__", JSON.stringify(shops))
		.replaceAll("__DECISIONS_JSON__", JSON.stringify(decisions))
		.replaceAll("__ONLY_ID_JSON__", JSON.stringify(onlyId || null))}
})()`;
}

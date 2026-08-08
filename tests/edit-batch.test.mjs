/**
 * 编辑批次浏览器脚本测试（issue 1 / issue 6，v0.2.1 二轮加固）
 *
 * issue 1：BATCH_EDIT_JS 在浏览器上下文运行，绝不能引用 Node 侧导入的 readbackPriceCheck。
 * 本测试把 buildEditBatchExpression 生成的最终脚本放到隔离的 vm 上下文（无 Node 模块/无 import）执行，
 * 用 mock fetch 驱动完整 batchSave 流程，证明 readbackPriceCheck 在浏览器内定义可用（无 ReferenceError），
 * 而不只是文本 match。
 *
 * issue 6：无变种商品 buildSaveJson 必须把顶层 price/salePrice 写为目标值（有变种维持现状）；
 * 通过解析保存请求里的 zip（shopeeSave.txt）断言构造结果。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";

import { buildEditBatchExpression } from "../lib/edit-batch.js";
import { shouldAppendDescription, buildFinalDescription, textToHtml } from "../lib/description.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** 解析 makeShopeeZip 产出的单文件 zip，返回 shopeeSave.txt 的 JSON。 */
async function unzipShopeeSave(buf) {
	const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const nameLen = dv.getUint16(26, true); // LFH filename length
	const compSize = dv.getUint32(18, true); // LFH compressed size
	const dataStart = 30 + nameLen;
	const compressed = buf.slice(dataStart, dataStart + compSize);
	const ds = new DecompressionStream("deflate-raw");
	const stream = new Blob([compressed]).stream().pipeThrough(ds);
	const arr = new Uint8Array(await new Response(stream).arrayBuffer());
	return JSON.parse(new TextDecoder().decode(arr));
}

/** 在隔离 vm 上下文运行完整批次脚本，返回 { results, capturedSaveJson }。 */
async function runBatch({ decisions, shops, preProduct, savedProduct, onlyId }) {
	const captured = { saveJson: null };
	let editCalls = 0;
	const mockFetch = async (url, init = {}) => {
		const u = String(url);
		if (u.includes("/api/shopeeProduct/add.json")) {
			const fd = init.body;
			const file = fd.get("file");
			const buf = new Uint8Array(await file.arrayBuffer());
			captured.saveJson = await unzipShopeeSave(buf);
			return { json: async () => ({ code: 0, msg: "ok" }) };
		}
		if (u.includes("/api/shopeeProduct/edit.json")) {
			editCalls++;
			const product = editCalls === 1 ? preProduct : savedProduct;
			return { json: async () => ({ data: { product } }) };
		}
		return { json: async () => ({ code: 0, data: {} }) };
	};
	const sandbox = {
		fetch: mockFetch,
		URLSearchParams,
		JSON,
		Promise,
		// 加速：batchSave 内 800ms 限速改为同步完成
		setTimeout: (fn) => { fn(); return 0; },
		TextEncoder,
		Blob,
		Response,
		CompressionStream,
		FormData,
		Uint8Array,
		Int32Array,
		DataView,
		Math,
		Array,
		Object,
		String,
		Number,
		Boolean,
		console,
	};
	const expr = buildEditBatchExpression({ shops, decisions, onlyId });
	const ctx = vm.createContext(sandbox);
	const promise = vm.runInNewContext(expr, ctx, { filename: "edit-batch-browser.js" });
	const results = await promise;
	return { results, captured };
}

const DEC = { id: "1", title: "A 測試 iPhone 手機殼", price: "279", promo: "229", brand: "Apple", disc: "900000000000001", cat: null };
const SHOPS = { "12345678": { name: "A店", desc: "出貨須知\n天天出貨", discountId: "900000000000001" } };

function brandAttrs() {
	return JSON.stringify([{ attribute_id: "100488", attribute_value_list: [{ original_value_name: "Apple" }] }]);
}
function descHtml() {
	return "<p>出貨須知</p><p>天天出貨</p>";
}

test("issue 1: 隔离 vm 上下文执行生成脚本——readbackPriceCheck 已内联定义，无 ReferenceError，价格校验生效", async () => {
	const pre = {
		id: "1", shopId: "12345678", name: "舊標題", itemSku: "", categoryId: "100490",
		attributes: "[]", descriptionInfoStr: "", discountId: "", variations: [], hasVariation: 0,
	};
	const saved = {
		id: "1", shopId: "12345678", name: DEC.title, itemSku: "AI", categoryId: "100490",
		attributes: brandAttrs(), descriptionInfoStr: descHtml(), discountId: DEC.disc,
		price: DEC.price, salePrice: DEC.promo, variations: [], hasVariation: 0,
	};
	const { results, captured } = await runBatch({ decisions: [DEC], shops: SHOPS, preProduct: pre, savedProduct: saved });
	assert.equal(results.length, 1);
	assert.equal(results[0].code, 0);
	assert.equal(results[0].verify, "OK", `verify 应为 OK（浏览器内 readbackPriceCheck 定义可用）: ${JSON.stringify(results[0])}`);
	assert.equal(results[0].diffs.length, 0, "无差异");

	// 反例：保存后回读价格不符 → 必须 DIFF（证明浏览器内价格校验真实生效，而非恒 OK）
	const savedBad = { ...saved, price: "300", salePrice: "229" };
	const bad = await runBatch({ decisions: [DEC], shops: SHOPS, preProduct: pre, savedProduct: savedBad });
	assert.equal(bad.results[0].verify, "DIFF", "价格不符必须 DIFF（浏览器内 readbackPriceCheck 生效）");
	assert.match(JSON.stringify(bad.results[0]), /顶层价格不符|变种/);
	assert.equal(captured.saveJson.price, DEC.price);
});

test("issue 6: 无变种商品顶层 price/salePrice 写为目标值（有变种维持现状）", async () => {
	// 无变种
	const pre = {
		id: "1", shopId: "12345678", name: "舊", itemSku: "", categoryId: "100490",
		attributes: "[]", descriptionInfoStr: "", discountId: "", variations: [], hasVariation: 0,
	};
	const saved = {
		id: "1", shopId: "12345678", name: DEC.title, itemSku: "AI", categoryId: "100490",
		attributes: brandAttrs(), descriptionInfoStr: descHtml(), discountId: DEC.disc,
		price: DEC.price, salePrice: DEC.promo, variations: [], hasVariation: 0,
	};
	const noVar = await runBatch({ decisions: [DEC], shops: SHOPS, preProduct: pre, savedProduct: saved });
	assert.equal(noVar.captured.saveJson.price, DEC.price, "无变种顶层 price 必须写为目标值");
	assert.equal(noVar.captured.saveJson.salePrice, DEC.promo, "无变种顶层 salePrice 必须写为目标值");
	assert.equal(noVar.captured.saveJson.variationsStr, "[]");
	assert.equal(noVar.captured.saveJson.hasVariation, "0");

	// 有变种：维持现状（顶层空，价格在 variationsStr）
	const preVar = {
		id: "1", shopId: "12345678", name: "舊", itemSku: "", categoryId: "100490",
		attributes: "[]", descriptionInfoStr: "", discountId: "",
		variations: [{ id: "11", sourcePrice: 100, sourcePriceUsd: 14, stock: 10, weight: 0.2, variationSku: "" }],
		hasVariation: 1,
	};
	const savedVar = {
		id: "1", shopId: "12345678", name: DEC.title, itemSku: "AI", categoryId: "100490",
		attributes: brandAttrs(), descriptionInfoStr: descHtml(), discountId: DEC.disc,
		price: "", salePrice: "0.00",
		variations: [{ id: "11", price: "279.00", salePrice: "229.00" }],
		hasVariation: 1,
	};
	const withVar = await runBatch({ decisions: [DEC], shops: SHOPS, preProduct: preVar, savedProduct: savedVar });
	assert.equal(withVar.captured.saveJson.price, "", "有变种顶层 price 维持现状（空）");
	assert.equal(withVar.captured.saveJson.salePrice, "0.00", "有变种顶层 salePrice 维持现状");
	const vs = JSON.parse(withVar.captured.saveJson.variationsStr);
	assert.equal(vs.length, 1);
	assert.equal(vs[0].price, "279.00");
	assert.equal(vs[0].salePrice, "229.00");
	assert.equal(withVar.results[0].verify, "OK", "有变种回读价格校验应通过");
});

test("issue 1(文本守护): 生成脚本不得引用 Node 导入标识符；readbackPriceCheck 以函数源码内联", () => {
	const expr = buildEditBatchExpression({ shops: SHOPS, decisions: [DEC], onlyId: null });
	assert.match(expr, /const readbackPriceCheck = function readbackPriceCheck/, "readbackPriceCheck 必须内联为函数定义");
	// 定义必须先于使用
	assert.ok(expr.indexOf("const readbackPriceCheck") < expr.indexOf("verifyAfterSave"), "内联定义必须先于 verifyAfterSave 使用");
});

test("issue 4: 防重纯逻辑——完整块/≥2 特征词跳过；单特征仍追加；重跑不重复", () => {
	const block = textToHtml("出貨須知\n新品不斷");
	// 1) 一次免運仍追加（<2 特征词）
	assert.equal(shouldAppendDescription("原描述包含免運一句", "出貨須知"), true, "单特征词不得跳过");
	// 2) 完整块不追加
	assert.equal(shouldAppendDescription(block, "出貨須知\n新品不斷"), false, "完整文案块已存在 → 跳过");
	// 3) 2 特征不追加
	assert.equal(shouldAppendDescription("已有 新品不斷 与 下標須知 字样", "出貨須知"), false, "≥2 特征词 → 跳过");
	// 4) 重跑不重复：追加一次后，base 含完整块 → 第二次不追加
	const once = buildFinalDescription("原描述", "出貨須知");
	assert.ok(once.includes(textToHtml("出貨須知")), "首次追加成功");
	const twice = buildFinalDescription(once, "出貨須知");
	assert.equal(twice, once, "重跑不得重复追加");
	// 5) 配置文案无特征词时同样靠完整块防重
	const blockNoFeature = textToHtml("純文字介紹 無特徵詞");
	const first = buildFinalDescription("", "純文字介紹 無特徵詞");
	assert.ok(first.includes(blockNoFeature), "无特征词也要能追加一次");
	assert.equal(buildFinalDescription(first, "純文字介紹 無特徵詞"), first, "无特征词重跑不重复");
	// 6) 空文案不追加
	assert.equal(shouldAppendDescription("anything", "   "), false);
});

test("issue 4: 保存后验证用同一规范化——期望最终描述按 buildFinalDescription(pre) 校验", async () => {
	// 场景 A：pre 描述含 2 个特征词 → 不追加 → 保存后不得出现新块（否则 DIFF）
	const preFeat = { descriptionInfoStr: "已有 新品不斷 與 下標須知" };
	const descText = "出貨須知文案";
	assert.equal(buildFinalDescription(preFeat.descriptionInfoStr, descText), preFeat.descriptionInfoStr, "特征词 ≥2 时 final=原样");
	// 场景 B：pre 为空 → 追加块 → final 含块
	const finalA = buildFinalDescription("", descText);
	assert.ok(finalA.includes(textToHtml(descText)));
	// 场景 C：pre 已有完整块 → final=原样（不重复追加）
	const finalB = buildFinalDescription(finalA, descText);
	assert.equal(finalB, finalA);
});

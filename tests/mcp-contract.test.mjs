/**
 * MCP 契约测试（v0.2.1）：
 * - stdio tools/list = 14 且 serverInfo.version === release-manifest === 0.2.1（无真实写操作）
 * - storesConfigStatus：至少一家 / shopIdStr 唯一且数字 / discountId 非空数字 / 描述文件存在且非空
 * - claimVerified：至少一个 delta 可用，且所有可用 delta 必须等于 idsLength（before/after 缺失不可用）
 * - cleanupCleared：仅 failedAfter===0 → cleared:true；下降非零 → partial:true
 * - readbackPriceCheck：变种为空/缺失不得 OK（无变种需验证顶层价格）
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { storesConfigStatus, claimVerified, cleanupCleared, readbackPriceCheck, deltaBeforeAfter, deltaAfterBefore } from "../lib/mcp-verify.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test("MCP stdio tools/list 恰 14 个，serverInfo 版本 0.2.1 与 release-manifest 一致", () => {
	const manifest = JSON.parse(readFileSync(join(ROOT, "release-manifest.json"), "utf8"));
	assert.equal(manifest.deliveryVersion, "0.2.1");
	assert.equal(manifest.mcp.serverVersion, "0.2.1");
	const input =
		'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}\n' +
		'{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n';
	const r = spawnSync(process.execPath, ["mcp/index.js"], { cwd: ROOT, input, encoding: "utf8", timeout: 30000 });
	assert.equal(r.status, 0, `mcp server 退出码 ${r.status}: ${(r.stderr || "").slice(0, 300)}`);
	const lines = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
	const init = lines.find((l) => l.id === 1);
	const tl = lines.find((l) => l.id === 2);
	assert.equal(init.result.serverInfo.name, "3c-helper");
	assert.equal(init.result.serverInfo.version, "0.2.1");
	assert.equal(init.result.serverInfo.version, manifest.mcp.serverVersion);
	assert.equal(tl.result.tools.length, 14);
	const names = tl.result.tools.map((t) => t.name);
	assert.equal(names.length, new Set(names).size, "工具名不得重复");
	for (const t of ["dxm_claim_and_verify", "dxm_edit_batch", "dxm_cleanup_failed", "dxm_collect"]) {
		assert.ok(names.includes(t), `缺少写工具 ${t}`);
	}
});

test("storesConfigStatus：B7 全项——至少一家/唯一数字 idStr/非空数字 discountId/描述文件存在且非空", () => {
	const fileExists = (f) => f === "knowledge/local/descriptions/A.md";
	const fileContentLength = (f) => (f === "knowledge/local/descriptions/A.md" ? 10 : 0);
	const ok = () => ({ status: "ok" });

	assert.equal(storesConfigStatus([], { fileExists, fileContentLength }).status, "missing");
	assert.equal(storesConfigStatus(null).status, "missing");
	assert.equal(storesConfigStatus([{ name: "A", shopIdStr: "REPLACE_WITH_DXM_SHOP_ID", discountId: "1", descriptionFile: "x.md" }]).status, "placeholder");

	// 结构：唯一 + 数字 + 折扣非空
	const good = [{ name: "A", shopIdStr: "12345678", discountId: "900000000000001", descriptionFile: "knowledge/local/descriptions/A.md" }];
	assert.equal(storesConfigStatus(good, { fileExists, fileContentLength }).status, "ok");
	assert.equal(storesConfigStatus([{ name: "A", shopIdStr: "12345678", discountId: "", descriptionFile: "x" }]).status, "placeholder", "discountId 空 → 拦截");
	assert.equal(storesConfigStatus([{ name: "A", shopIdStr: "12345678", discountId: "abc", descriptionFile: "x" }]).status, "placeholder", "discountId 非数字 → 拦截");
	assert.equal(storesConfigStatus([{ name: "A", shopIdStr: "12345678" }, { name: "B", shopIdStr: "12345678" }]).status, "placeholder", "shopIdStr 重复 → 拦截");
	// 描述文件：存在且非空
	const missingDesc = [{ name: "A", shopIdStr: "12345678", discountId: "1", descriptionFile: "nope.md" }];
	assert.equal(storesConfigStatus(missingDesc, { fileExists, fileContentLength }).status, "placeholder", "描述文件不存在 → 拦截");
	const emptyDesc = [{ name: "A", shopIdStr: "12345678", discountId: "1", descriptionFile: "knowledge/local/descriptions/A.md" }];
	assert.equal(storesConfigStatus(emptyDesc, { fileExists, fileContentLength: () => 0 }).status, "placeholder", "描述文件为空 → 拦截");
	// tracked 模板必须是占位
	const tpl = JSON.parse(readFileSync(join(ROOT, "config", "stores.json"), "utf8"));
	assert.equal(storesConfigStatus(tpl).status, "placeholder", "tracked stores.json 必须是占位模板");
});

test("claimVerified：C10——至少一个 delta 可用且所有可用 delta 必须等于 idsLength", () => {
	// timeout → false
	assert.equal(claimVerified({ timeout: true, noDelta: 5, claimedDelta: 5, idsLength: 5 }).verified, false);
	// code 非 0 → false
	assert.equal(claimVerified({ timeout: false, code: 1, noDelta: 5, claimedDelta: 5, idsLength: 5 }).verified, false);
	// 无可用 delta（before/after 缺失）→ false，不能用 0 伪造
	assert.equal(claimVerified({ timeout: false, noDelta: null, claimedDelta: null, idsLength: 5 }).verified, false);
	assert.equal(claimVerified({ timeout: false, noDelta: undefined, claimedDelta: undefined, idsLength: 5 }).verified, false);
	// 交叉矛盾：一个 delta 对、另一个错 → false
	const cross = claimVerified({ timeout: false, noDelta: 5, claimedDelta: 3, idsLength: 5 });
	assert.equal(cross.verified, false);
	assert.match(cross.reason, /claimed_delta=3/);
	// 0 不是合法成功值
	assert.equal(claimVerified({ timeout: false, noDelta: 0, claimedDelta: 0, idsLength: 5 }).verified, false);
	// 单个可用 delta 且相等 → true
	assert.equal(claimVerified({ timeout: false, noDelta: 5, claimedDelta: null, idsLength: 5 }).verified, true);
	assert.equal(claimVerified({ timeout: false, noDelta: null, claimedDelta: 5, idsLength: 5 }).verified, true);
	// 全部可用且相等 → true
	assert.equal(claimVerified({ timeout: false, noDelta: 5, claimedDelta: 5, idsLength: 5 }).verified, true);
});

test("cleanupCleared：C12——仅 failedAfter===0 才 cleared:true；下降非零 → partial", () => {
	assert.deepEqual(cleanupCleared({ confirmClicked: false, failedBefore: 5, failedAfter: 0 }), { cleared: false, partial: false, reason: "未点到确认按钮，删除未执行" });
	assert.deepEqual(cleanupCleared({ confirmClicked: true, failedBefore: 5, failedAfter: null }), { cleared: false, partial: false, reason: "删除后回读不到失败计数，无法确认生效" });
	assert.deepEqual(cleanupCleared({ confirmClicked: true, failedBefore: 5, failedAfter: 0 }), { cleared: true, partial: false });
	const partial = cleanupCleared({ confirmClicked: true, failedBefore: 5, failedAfter: 2 });
	assert.equal(partial.cleared, false);
	assert.equal(partial.partial, true);
	assert.equal(cleanupCleared({ confirmClicked: true, failedBefore: 5, failedAfter: 5 }).cleared, false);
	assert.equal(cleanupCleared({ confirmClicked: true, failedBefore: 5, failedAfter: 6 }).cleared, false);
});

test("readbackPriceCheck：C11——变种为空/缺失不得 OK（无变种验证顶层价格，缺失 fail closed）", () => {
	// 有变种：全部价格匹配 → ok
	assert.equal(readbackPriceCheck({ variations: [{ price: 279, salePrice: 229 }, { price: 279, salePrice: 229 }], price: 279, promo: 229 }).ok, true);
	// 有变种但价格不符 → 不 ok
	assert.equal(readbackPriceCheck({ variations: [{ price: 300, salePrice: 229 }], price: 279, promo: 229 }).ok, false);
	// 变种缺失 → 必须验证顶层价格
	assert.equal(readbackPriceCheck({ variations: [], price: 279, promo: 229, topPrice: 279, topSalePrice: 229 }).ok, true);
	assert.equal(readbackPriceCheck({ variations: [], price: 279, promo: 229, topPrice: 300, topSalePrice: 229 }).ok, false);
	// 变种缺失且顶层价格缺失 → fail closed
	assert.equal(readbackPriceCheck({ variations: null, price: 279, promo: 229, topPrice: null, topSalePrice: null }).ok, false);
	assert.equal(readbackPriceCheck({ variations: undefined, price: 279, promo: 229 }).ok, false);
	// 变种非数组 → 按缺失处理
	assert.equal(readbackPriceCheck({ variations: "oops", price: 279, promo: 229, topPrice: 279, topSalePrice: 229 }).ok, true);
});

test("P0-2: delta 方向显式——deltaBeforeAfter=before−after；deltaAfterBefore=after−before；缺失 null", () => {
	// 方向语义
	assert.equal(deltaBeforeAfter(100, 90), 10, "before−after");
	assert.equal(deltaAfterBefore(100, 110), 10, "after−before");
	// 正增量 +N（三个调用点语义）
	assert.equal(deltaAfterBefore(100, 110), 10, "collect no：before=100 after=110 → +10");
	assert.equal(deltaBeforeAfter(100, 90), 10, "claim no：before=100 after=90 → +10");
	assert.equal(deltaAfterBefore(50, 55), 5, "claim claimed：before=50 after=55 → +5");
	// 缺失 → null（不补 0）
	assert.equal(deltaBeforeAfter(100, null), null);
	assert.equal(deltaAfterBefore(null, 110), null);
	assert.equal(deltaBeforeAfter(undefined, undefined), null);
	assert.equal(deltaAfterBefore("abc", 5), null);
	assert.equal(deltaBeforeAfter("", 90), null);
	// 真 0 增量合法
	assert.equal(deltaBeforeAfter(0, 0), 0);
	assert.equal(deltaAfterBefore(10, 10), 0);
});

test("P0-2: mcp/index.js 页面脚本注入方向正确——collect no=after−before、claim no=before−after、claim claimed=after−before", () => {
	const src = readFileSync(join(ROOT, "mcp", "index.js"), "utf8");
	// 采集：注入 deltaAfterBefore（after−before）
	assert.match(src, /const deltaAfterBefore = \$\{deltaAfterBefore\.toString\(\)\};/, "采集脚本必须内联 deltaAfterBefore");
	assert.match(src, /no_delta: deltaAfterBefore\(c0\.data\?\.state\?\.no, c1\.data\?\.state\?\.no\)/, "采集 no_delta 必须 after−before");
	// 认领：注入两个方向函数
	assert.match(src, /const deltaBeforeAfter = \$\{deltaBeforeAfter\.toString\(\)\};/, "认领必须内联 deltaBeforeAfter");
	assert.match(src, /const deltaAfterBefore = \$\{deltaAfterBefore\.toString\(\)\};/, "认领必须内联 deltaAfterBefore");
	assert.match(src, /no_delta: deltaBeforeAfter\(sb\.no, sa\.no\)/, "认领 no_delta 必须 before−after");
	assert.match(src, /claimed_delta: deltaAfterBefore\(sb\.claimed, sa\.claimed\)/, "认领 claimed_delta 必须 after−before");
	// 不得再用 ?? 0 补缺失
	assert.ok(!/\(sa\.no \?\? 0\)/.test(src), "不得再用 after 缺失补 0");
	assert.ok(!/\(sa\.claimed \?\? 0\)/.test(src), "不得再用 claimed 缺失补 0");
	assert.ok(!/\(c1\.data\?\.state\?\.no \?\? 0\)/.test(src), "采集不得补 0");
});

test("issue 2(集成): 认领脚本运行时注入的 deltaOrNull——before 有值、after 缺失 → delta 为 null（不补 0）", async () => {
	// 模拟 mcp/index.js 的注入方式：Node 侧 deltaBeforeAfter.toString() / deltaAfterBefore.toString() 拼进页面脚本
	const { deltaBeforeAfter, deltaAfterBefore } = await import("../lib/mcp-verify.js");
	// 模拟页面 fetch：认领前 stat 有 no=100/claimed=50；认领后 stat 缺失（接口字段变化）
	const responses = [
		{ data: { stat: { no: 100, claimed: 50 }, shopeeDraftNum: 10 } }, // 认领前 idx
		{ data: "PRODUCT:CRAWL_BATCH:1" },                                // batchCollectMoreShop → uuid
		{ data: { processMsg: { msg: "ok" } } },                          // checkProcess
		{ data: {} },                                                     // 认领后 idx：stat 缺失
	];
	let call = 0;
	const mockFetch = async () => ({ json: async () => responses[call++] ?? { data: {} } });
	const sandbox = { fetch: mockFetch, URLSearchParams, JSON, Promise, setTimeout: (fn) => { fn(); return 0; }, Object, String, Number, Array, console };
	const script = `(async () => {
  const deltaBeforeAfter = ${deltaBeforeAfter.toString()};
  const deltaAfterBefore = ${deltaAfterBefore.toString()};
  const idx = async () => (await fetch('/api/crawl/index.json', { method:'POST', credentials:'include', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state:'no', pageNo:'1', pageSize:'1' }) }).then(r => r.json()));
  const before = await idx();
  const sb = before.data?.stat || {};
  const res = await fetch('/api/crawl/batchCollectMoreShop.json', { method:'POST', credentials:'include', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ids:'a,b', obj:'{}', isNew:'2' }) }).then(r => r.json());
  const uuid = res.data;
  if (!uuid) return { submitted: false };
  let done = null;
  for (let i = 0; i < 2; i++) {
    const p = await fetch('/api/checkProcess.json', { method:'POST', credentials:'include', headers:{ 'Content-Type':'application/x-www-form-urlencoded' }, body: new URLSearchParams({ uuid }) }).then(r => r.json());
    if (p.data?.processMsg) { done = p.data.processMsg; break; }
  }
  const after = await idx();
  const sa = after.data?.stat || {};
  return {
    no_delta: deltaBeforeAfter(sb.no, sa.no),
    claimed_delta: deltaAfterBefore(sb.claimed, sa.claimed),
  };
})()`;
	const vm = await import("node:vm");
	const ctx = vm.createContext(sandbox);
	const result = await vm.runInNewContext(script, ctx);
	assert.equal(result.no_delta, null, "before=100 但 after 缺失 → no_delta 必须为 null（不得补 0 成 100）");
	assert.equal(result.claimed_delta, null, "claimed after 缺失 → null");
});

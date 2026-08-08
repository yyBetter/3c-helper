/**
 * MCP 写环节的纯校验逻辑（可单测；真实写操作的前置门禁与回读判定）
 *
 * 规则（2026-08-08 定稿，v0.2.1 加固）：
 * - storesConfigStatus：至少一家；shopIdStr 唯一且数字；discountId 非空数字；
 *   descriptionFile 存在且内容非空（由调用方传回调校验）→ 任一不满足即 placeholder/missing，
 *   禁止真实写任务（fail closed）。
 * - claimVerified：至少一个 delta 可用，且所有可用 delta 都必须等于 idsLength；
 *   before/after 缺失 → delta 不可用，不得用 0 伪造成功。
 * - cleanupCleared：只有 failedAfter===0 才 cleared:true；下降但非零 → partial:true/cleared:false。
 * - readbackPriceCheck：回读变种为空/缺失时不得 OK（无变种商品需验证真实顶层价格，否则 fail closed）。
 */

/** 店铺配置门禁。stores 为 config/stores.json（或 stores.local.json）解析后的数组。 */
export function storesConfigStatus(stores, opts = {}) {
	const { fileExists, fileContentLength } = opts;
	if (!Array.isArray(stores) || stores.length === 0) {
		return { status: "missing", reason: "店铺配置为空或缺失（config/stores.json / stores.local.json）" };
	}
	const problems = [];
	const seenShopIds = new Set();
	for (const s of stores) {
		const name = s?.name || "?";
		const sid = String(s?.shopIdStr ?? "").trim();
		if (!/^\d{4,}$/.test(sid)) {
			problems.push(`${name}: shopIdStr 非数字（${sid || "空"}）`);
		} else if (seenShopIds.has(sid)) {
			problems.push(`${name}: shopIdStr 重复（${sid}）`);
		}
		seenShopIds.add(sid);
		const disc = String(s?.discountId ?? "").trim();
		if (!/^\d+$/.test(disc)) {
			problems.push(`${name}: discountId 为空或非数字`);
		}
		if (fileExists && !fileExists(s?.descriptionFile)) {
			problems.push(`${name}: descriptionFile 不存在（${s?.descriptionFile || "未配置"}）`);
		} else if (fileContentLength && fileContentLength(s?.descriptionFile) <= 0) {
			problems.push(`${name}: descriptionFile 内容为空（${s?.descriptionFile}）`);
		}
	}
	if (problems.length > 0) {
		return {
			status: "placeholder",
			reason: `店铺配置未就绪：${problems.join("；")}。请运行 node scripts/init.mjs 配置真实店铺。`,
		};
	}
	return { status: "ok" };
}

/**
 * 认领/采集增量对账（v0.2.1 加固）：before/after 必须都是有限数字才计算 delta，否则返回 null。
 * 缺失值不得用 0 伪造；方向必须显式。函数体自包含（toString 注入浏览器执行，不得引用外部标识符）。
 * 用法：collect no（after−before）、claim no（before−after）、claim claimed（after−before）。
 */

/** before − after（认领 no 用：认领后 no 减少，增量应为正）。 */
export function deltaBeforeAfter(before, after) {
	if (before == null || after == null || before === "" || after === "") return null;
	const b = Number(before);
	const a = Number(after);
	if (!Number.isFinite(b) || !Number.isFinite(a)) return null;
	return b - a;
}

/** after − before（collect no / claim claimed 用：增加为正）。 */
export function deltaAfterBefore(before, after) {
	if (before == null || after == null || before === "" || after === "") return null;
	const b = Number(before);
	const a = Number(after);
	if (!Number.isFinite(b) || !Number.isFinite(a)) return null;
	return a - b;
}

/**
 * 认领对账判定（v0.2.1 加固）：
 * - timeout → verified:false；
 * - 提交 code 非 0 → verified:false；
 * - 至少一个 delta 可用（非 null/undefined），且所有可用 delta 都必须等于 idsLength；
 *   before/after 缺失（delta 为 null）→ 不可用，不得以 0 伪造成功。
 * @param {object} p { timeout, code, noDelta, claimedDelta, idsLength }
 * @returns {{verified: boolean, reason?: string}}
 */
export function claimVerified({ timeout, code, noDelta, claimedDelta, idsLength }) {
	if (timeout) return { verified: false, reason: "认领轮询超时，状态未知，禁止重试（先回读池子确认）" };
	if (code !== undefined && code !== null && Number(code) !== 0) {
		return { verified: false, reason: `认领提交返回 code=${code}` };
	}
	const usable = [];
	if (noDelta !== null && noDelta !== undefined) usable.push({ name: "no_delta", v: Number(noDelta) });
	if (claimedDelta !== null && claimedDelta !== undefined) usable.push({ name: "claimed_delta", v: Number(claimedDelta) });
	if (usable.length === 0) {
		return { verified: false, reason: "无可用对账数据（before/after 缺失，delta 不可用）——禁止重试，先调 dxm_pool_status 确认" };
	}
	const bad = usable.filter(({ v }) => v !== idsLength);
	if (bad.length > 0) {
		return {
			verified: false,
			reason: `认领对账不一致：${bad.map((b) => `${b.name}=${b.v}`).join("，")}，ids=${idsLength}。禁止重试，先调 dxm_pool_status 或 getByProductId 确认。`,
		};
	}
	return { verified: true };
}

/**
 * 清理失败项判定（v0.2.1 加固）：
 * 只有 failedAfter===0 才算 cleared:true；下降但非零 → partial:true / cleared:false。
 * @param {object} p { confirmClicked, failedBefore, failedAfter }
 * @returns {{cleared: boolean, partial?: boolean, reason?: string}}
 */
export function cleanupCleared({ confirmClicked, failedBefore, failedAfter }) {
	if (!confirmClicked) return { cleared: false, partial: false, reason: "未点到确认按钮，删除未执行" };
	if (failedAfter == null) return { cleared: false, partial: false, reason: "删除后回读不到失败计数，无法确认生效" };
	const after = Number(failedAfter);
	const before = Number(failedBefore);
	if (after === 0) return { cleared: true, partial: false };
	if (after < before) {
		return {
			cleared: false,
			partial: true,
			reason: `failed_after(${after}) 已下降但未归零（可能含无法删除项），需人工检查`,
		};
	}
	return { cleared: false, partial: false, reason: `failed_after(${after}) 未小于 failed_before(${before})，删除未生效` };
}

/**
 * 编辑回读价格校验（v0.2.1 加固）：
 * 变种数组为空/缺失时不得直接 OK——无变种商品必须验证真实顶层价格（price/salePrice）；
 * 顶层价格也缺失 → fail closed。
 * @param {object} p { variations, topPrice, topSalePrice, price, promo }
 * @returns {{ok: boolean, reason?: string}}
 */
export function readbackPriceCheck({ variations, topPrice, topSalePrice, price, promo }) {
	if (!Array.isArray(variations) || variations.length === 0) {
		if (topPrice == null || topSalePrice == null) {
			return { ok: false, reason: "无变种且顶层价格缺失，无法验证" };
		}
		if (Number(topPrice) !== Number(price) || Number(topSalePrice) !== Number(promo)) {
			return { ok: false, reason: `无变种且顶层价格不符（price=${topPrice} salePrice=${topSalePrice}）` };
		}
		return { ok: true };
	}
	const priceMismatch = variations.filter((v) => Number(v.price) !== Number(price)).length;
	const promoMismatch = variations.filter((v) => Number(v.salePrice) !== Number(promo)).length;
	if (priceMismatch > 0 || promoMismatch > 0) {
		return { ok: false, reason: `变种价格×${priceMismatch} 促销×${promoMismatch}` };
	}
	return { ok: true };
}

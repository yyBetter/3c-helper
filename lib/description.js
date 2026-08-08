/**
 * 描述文案规范化与防重逻辑（issue 4，v0.2.1 三路复验修复）
 *
 * 规则（knowledge/defaults/editing_rules.md §6 防重规则）：
 * - 完整文案块精确存在（规范化 HTML 匹配）→ 不追加；
 * - 描述已含店铺文案特征词（「新品不斷」「下標須知」「免運」）命中 ≥2 个 → 不追加；
 * - 其余情况 → 在末尾追加规范化文案块。
 * 保存前构造与保存后验证使用同一套函数（buildFinalDescription），保证重跑不重复追加、
 * 配置文案无特征词时也不会重复追加。
 * 所有函数体自包含（toString 注入浏览器执行，不得引用外部标识符）。
 */

/** 换行转 <p> 段落、链接转 <a>（与编辑模板一致）。 */
export function textToHtml(t) {
	const lines = String(t ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
	return lines.map((line) => "<p>" + line.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>') + "</p>").join("");
}

/** 店铺文案特征词（editing_rules §6）。 */
export const DESC_FEATURES = ["新品不斷", "下標須知", "免運"];

/**
 * 是否应追加店铺文案块。函数体自包含（toString 注入浏览器执行，特征词数组内联）。
 * @param {string} baseDesc 草稿现有描述
 * @param {string} descText 店铺配置文案原文
 * @returns {boolean} true=应追加；false=跳过（完整块已存在 或 特征词 ≥2）
 */
export function shouldAppendDescription(baseDesc, descText) {
	if (!descText || !String(descText).trim()) return false;
	const block = textToHtml(descText);
	if (String(baseDesc ?? "").includes(block)) return false; // 完整块已存在
	const features = ["新品不斷", "下標須知", "免運"];
	const hits = features.filter((w) => String(baseDesc ?? "").includes(w)).length;
	return hits < 2; // 特征词 ≥2 → 不追加
}

/** 构造最终描述：应追加则 base+block，否则原样返回。保存前构造与保存后验证共用。 */
export function buildFinalDescription(baseDesc, descText) {
	return shouldAppendDescription(baseDesc, descText) ? String(baseDesc ?? "") + textToHtml(descText) : String(baseDesc ?? "");
}

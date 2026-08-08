/**
 * 隐私扫描纯逻辑（issue 12，v0.2.1 三路复验修复）
 *
 * 设计：
 * - 已知泄露标识只存 SHA-256 哈希（scripts/privacy-patterns.json 的 sha256Literals），不保存原值；
 * - 通用敏感格式（手机号/token/绝对路径）用 forbiddenRegex 匹配；
 * - 哈希比对：对文本中的候选 token（≥4 位数字、字母数字串、≥2 个汉字的中文串）计算 sha256，
 *   命中哈希集 → 报命中。测试用合成假值验证机制，不硬编码真实值。
 * - 扫描范围：所有版本化文件（tracked + 未忽略 untracked），不整体跳过 tests/。
 */
import { createHash } from "node:crypto";

export function sha256(s) {
	return createHash("sha256").update(String(s ?? ""), "utf8").digest("hex");
}

/** 命中指纹：sha256 前 12 位 hex（不可逆，日志可安全输出）。 */
export function fingerprint(s) {
	return sha256(s).slice(0, 12);
}

/** 解析 patterns 文件（JSON）：返回 { sha256Literals:Set, forbiddenRegex:[{id,re}] }。 */
export function loadPrivacyPatterns(rawJson) {
	const p = JSON.parse(rawJson);
	return {
		sha256Literals: new Set((p.sha256Literals || []).map((h) => String(h).toLowerCase())),
		forbiddenRegex: (p.forbiddenRegex || []).map(({ id, re }) => ({ id, re: new RegExp(re, "g") })),
	};
}

/** 占位符（<user>/xxx 等）不算泄露。 */
function isPlaceholder(val) {
	return /xxx|<\w+>|Xxx/i.test(String(val));
}

/** 扫描单段文本；返回命中数组 [{type, fingerprint}]。绝不返回原始敏感值。 */
export function scanText(text, patterns) {
	const hits = [];
	const content = String(text ?? "");
	for (const { id, re } of patterns.forbiddenRegex) {
		re.lastIndex = 0;
		let m;
		while ((m = re.exec(content)) !== null) {
			const raw = m[0];
			const val = raw.replace(/^\W/, "").replace(/\W$/, "");
			if (!isPlaceholder(val)) hits.push({ type: id, fingerprint: fingerprint(val) });
		}
	}
	// 候选提取 + 哈希比对（已知泄露原值只以哈希形式存在）
	const candidates = new Set();
	const collect = (re) => {
		re.lastIndex = 0;
		let m;
		while ((m = re.exec(content)) !== null) candidates.add(m[0]);
	};
	collect(/\b\d{4,}\b/g);
	collect(/[A-Za-z][A-Za-z0-9_.@-]{5,}/g);
	collect(/[一-龥]{2,}/g);
	for (const cand of candidates) {
		if (isPlaceholder(cand)) continue;
		if (patterns.sha256Literals.has(sha256(cand))) {
			hits.push({ type: "sha256-known-literal", fingerprint: fingerprint(cand) });
		}
	}
	return hits;
}

/** 扫描文件集：files=[{path, text}]。返回命中数组 [{file, type, fingerprint}]。 */
export function scanFiles(files, patterns) {
	const hits = [];
	for (const { path, text } of files) {
		for (const h of scanText(text, patterns)) {
			hits.push({ file: path, ...h });
		}
	}
	return hits;
}

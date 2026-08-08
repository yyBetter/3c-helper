/**
 * 升级/回滚契约校验纯逻辑（D17，v0.2.1）
 *
 * 规则：
 * - validateManifest：release-manifest 结构校验（deliveryVersion / mcp 口径 / requires.node.minVersion /
 *   requires.files / requires.piExtensions 全部精确版本，禁止 "latest"）。
 * - tagMatchesDelivery：升级目标 tag 必须等于 v{deliveryVersion}（防 tag 与 manifest 版本错位）。
 * - nodeVersionAtLeast：Node 版本 >= 最低版本（22.19.0，D18 口径）。
 */

/** 必需的 pi 扩展精确名称集合（issue 13：不是任意 semver 条目即可）。 */
export const REQUIRED_PI_EXTENSION_NAMES = [
	"pi",
	"pi-reactor",
	"@amaster.ai/pi-browser-use",
	"pi-mcp-adapter",
];

/** 校验 manifest 结构；返回错误数组（空 = 通过）。 */
export function validateManifest(m) {
	const errors = [];
	if (!m || typeof m !== "object") return ["manifest 为空或非法"];
	if (!/^\d+\.\d+\.\d+$/.test(String(m.deliveryVersion || ""))) errors.push("deliveryVersion 缺失或非法");
	if (!m.mcp || m.mcp.serverName !== "3c-helper") errors.push("mcp.serverName 缺失或错误");
	if (!/^\d+\.\d+\.\d+$/.test(String(m.mcp?.serverVersion || ""))) errors.push("mcp.serverVersion 缺失或非法");
	if (m.mcp?.serverVersion !== m.deliveryVersion) errors.push(`mcp.serverVersion(${m.mcp?.serverVersion}) ≠ deliveryVersion(${m.deliveryVersion})`);
	if (!Number.isInteger(m.mcp?.tools) || m.mcp.tools <= 0) errors.push("mcp.tools 缺失或非法");
	if (!m.requires?.node || !/^\d+\.\d+\.\d+$/.test(String(m.requires.node.minVersion || ""))) errors.push("requires.node.minVersion 缺失或非法");
	if (!Array.isArray(m.requires?.files) || m.requires.files.length === 0) errors.push("requires.files 缺失或为空");
	// issue（v0.2.1 定稿）：requires.tests 必须为非空数组（交付检查测试清单）
	if (!Array.isArray(m.requires?.tests) || m.requires.tests.length === 0) errors.push("requires.tests 必须为非空数组（交付检查测试清单）");
	if (!Array.isArray(m.requires?.piExtensions) || m.requires.piExtensions.length === 0) {
		errors.push("requires.piExtensions 缺失或为空");
		return errors;
	}
	// issue 13：必需依赖名称集合必须精确（pi/pi-reactor/@amaster.ai/pi-browser-use/pi-mcp-adapter）
	const present = m.requires.piExtensions.map((e) => e?.name).filter(Boolean);
	const missing = REQUIRED_PI_EXTENSION_NAMES.filter((n) => !present.includes(n));
	if (missing.length) errors.push(`piExtensions 缺少必需依赖：${missing.join(", ")}`);
	const extra = present.filter((n) => !REQUIRED_PI_EXTENSION_NAMES.includes(n));
	if (extra.length) errors.push(`piExtensions 含未声明依赖：${extra.join(", ")}`);
	for (const ext of m.requires.piExtensions) {
		if (!ext?.name) errors.push("piExtensions 条目缺 name");
		else if (typeof ext.version !== "string" || !/^\d+\.\d+\.\d+$/.test(ext.version)) {
			errors.push(`piExtensions ${ext.name} 的 version 缺失或非法（禁止 latest）：${ext.version}`);
		}
	}
	return errors;
}

/** tag（可带 v 前缀）必须等于 v{deliveryVersion}。 */
export function tagMatchesDelivery(tag, m) {
	return String(tag || "").replace(/^v/, "") === String(m?.deliveryVersion || "");
}

/** Node 版本是否 >= minVersion（如 22.19.0）。 */
export function nodeVersionAtLeast(ver, minVer) {
	const parse = (v) => String(v || "").replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
	const a = parse(ver);
	const b = parse(minVer);
	for (let i = 0; i < 3; i++) {
		const x = a[i] || 0;
		const y = b[i] || 0;
		if (x !== y) return x > y;
	}
	return true;
}

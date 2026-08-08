/**
 * 隐私扫描机制测试（issue 12，v0.2.1 三路复验修复）
 *
 * 只使用合成假值验证哈希比对与正则机制，不硬编码任何真实泄露值；
 * 所有与敏感格式匹配的测试字符串都通过运行时拼接构造（源码文件本身不含
 * 完整手机号/token/路径字面量），保证“当前树扫描无原始敏感值”。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { sha256, fingerprint, loadPrivacyPatterns, scanText, scanFiles } from "../lib/privacy-scan.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PATTERNS = loadPrivacyPatterns(readFileSync(join(ROOT, "scripts", "privacy-patterns.json"), "utf8"));

// 运行时拼接的合成敏感格式值（源码不含完整字面量）
const SYNTH_PHONE = "13" + "800000000";
const SYNTH_TOKEN = "1234567890" + ":" + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkl";
const SYNTH_PATH = "/Users/" + "realuser" + "/Project";
const SYNTH_PHONE2 = "139" + "00000000";
const SYNTH_LITERAL = "SYNTHETIC_CHAT_ID_900000000001";
const SYNTH_OTHER = "SYNTHETIC_FAKE_TOKEN_99887766";

test("哈希比对：已知原值的哈希命中；合成假值不命中", () => {
	// 机制验证：把合成值的哈希临时加入模式集 → 命中
	const withSynth = {
		sha256Literals: new Set([...PATTERNS.sha256Literals, sha256(SYNTH_LITERAL)]),
		forbiddenRegex: PATTERNS.forbiddenRegex,
	};
	const hits = scanText(`包含 ${SYNTH_LITERAL} 的文本`, withSynth);
	assert.ok(hits.some((h) => h.type === "sha256-known-literal" && h.fingerprint === fingerprint(SYNTH_LITERAL)), "加入合成哈希后必须命中且 fingerprint 为原值哈希前缀");
	// issue3：命中结果不得回显原始敏感值
	const serialized = JSON.stringify(hits);
	assert.ok(!serialized.includes(SYNTH_LITERAL), "命中结果不得包含原始值");
	assert.ok(!serialized.includes(SYNTH_PHONE) && !serialized.includes(SYNTH_TOKEN) && !serialized.includes(SYNTH_PATH), "命中结果不得包含任何原始敏感值");
	// 未加入哈希的另一个合成值 → 不命中
	const noHits = scanText(`另一个 ${SYNTH_OTHER} 不该命中`, PATTERNS);
	assert.equal(noHits.length, 0, "未列入哈希的合成值不得误报");
});

test("通用正则：手机号/bot token/绝对用户路径命中；占位符跳过", () => {
	const phoneHits = scanText(`电话 ${SYNTH_PHONE} 联系`, PATTERNS);
	assert.ok(phoneHits.some((h) => h.type === "mainland-phone"), "手机号应命中");
	const tokenHits = scanText(`token ${SYNTH_TOKEN}`, PATTERNS);
	assert.ok(tokenHits.some((h) => h.type === "telegram-bot-token"), "bot token 应命中");
	const pathHits = scanText(`路径 ${SYNTH_PATH}`, PATTERNS);
	assert.ok(pathHits.some((h) => h.type === "mac-user-path"), "绝对用户路径应命中");
	// issue3：所有命中只含 12 位 hex fingerprint，绝不含原始值
	for (const h of [...phoneHits, ...tokenHits, ...pathHits]) {
		assert.match(h.fingerprint, /^[0-9a-f]{12}$/, "fingerprint 必须是 12 位 hex");
		assert.ok(!("value" in h), "命中不得带 value 字段");
	}
	const allText = JSON.stringify([...phoneHits, ...tokenHits, ...pathHits]);
	assert.ok(!allText.includes(SYNTH_PHONE) && !allText.includes(SYNTH_TOKEN) && !allText.includes("realuser"), "输出不得含原始敏感值");
	assert.equal(phoneHits[0].fingerprint, fingerprint(SYNTH_PHONE), "fingerprint 应等于原值 sha256 前缀");
	assert.equal(scanText("占位 /Users/<user>/Project 与 C:\\Users\\xxx\\App 不算泄露", PATTERNS).filter((h) => /user-path/.test(h.type)).length, 0, "占位符不得命中");
});

test("patterns 文件不包含任何原始敏感值（只有哈希与正则），且哈希数 ≥1", () => {
	const raw = readFileSync(join(ROOT, "scripts", "privacy-patterns.json"), "utf8");
	const p = JSON.parse(raw);
	assert.ok(Array.isArray(p.sha256Literals) && p.sha256Literals.length >= 1, "必须有 sha256Literals");
	for (const h of p.sha256Literals) {
		assert.match(h, /^[0-9a-f]{64}$/, "哈希必须是 64 位 hex");
	}
	// 模式文件自身不得被通用正则命中（不包含手机号/路径等）
	assert.equal(scanText(raw, PATTERNS).length, 0, "patterns 文件自身不得包含命中内容");
});

test("scanFiles：文件集扫描报告 file 归属（不整体跳过 tests）", () => {
	const files = [
		{ path: "tests/synthetic-case.mjs", text: `内含 ${SYNTH_PHONE2} 手机号` },
		{ path: "docs/ok.md", text: "无敏感内容" },
	];
	const hits = scanFiles(files, PATTERNS);
	assert.equal(hits.length, 1);
	assert.equal(hits[0].file, "tests/synthetic-case.mjs", "tests/ 文件同样被扫描");
	assert.equal(hits[0].type, "mainland-phone");
	assert.ok(!JSON.stringify(hits).includes(SYNTH_PHONE2), "scanFiles 结果不得含原始值");
	assert.match(hits[0].fingerprint, /^[0-9a-f]{12}$/);
});

#!/usr/bin/env node
/**
 * 升级目标校验（update.ps1 调用；纯 git 只读操作，无服务/业务写操作）
 *
 * 用法: node scripts/verify-upgrade.mjs --tag v0.2.1 [--cwd <项目目录>]
 * 输出: JSON { ok, tag, deliveryVersion, errors[] }；非 0 退出码 = 校验失败（fail closed）。
 *
 * 校验项（D17）：
 * 1) tag 必须存在；
 * 2) 目标 tag 上必须有 release-manifest.json 且可解析、结构合法（validateManifest）；
 * 3) tag 必须等于 v{deliveryVersion}；
 * 4) requires.files 逐项存在于目标 tag（git ls-tree）；
 * 5) 目标版本必须含 MCP 要件（.mcp.json / mcp/index.js / lib/telegram-notify.js）——v0.1.0 等早期版本禁止作为升级/回滚目标。
 */
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateManifest, tagMatchesDelivery } from "../lib/upgrade-verify.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const tagArg = argv[argv.indexOf("--tag") + 1];
const cwdArg = argv[argv.indexOf("--cwd") + 1];
const CWD = cwdArg || ROOT;

function fail(errors) {
	console.log(JSON.stringify({ ok: false, tag: tagArg || null, deliveryVersion: null, errors }, null, 2));
	process.exit(1);
}
if (!tagArg) fail(["缺少 --tag 参数"]);
const tag = String(tagArg).replace(/^refs\/tags\//, "");

function git(args) {
	const r = spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: CWD, encoding: "utf8" });
	return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

const errors = [];

// 1) tag 存在
if (git(["rev-parse", "--verify", `refs/tags/${tag}`]).status !== 0) {
	errors.push(`tag 不存在: ${tag}`);
}

// 2) 目标 manifest
const manifestAt = git(["show", `${tag}:release-manifest.json`]);
if (manifestAt.status !== 0) {
	errors.push(`目标版本缺少 release-manifest.json（可能为 v0.1.0 等不含 MCP 的早期版本）`);
} else {
	let manifest = null;
	try {
		manifest = JSON.parse(manifestAt.stdout);
	} catch {
		errors.push("目标版本 release-manifest.json 解析失败（fail closed）");
	}
	if (manifest) {
		errors.push(...validateManifest(manifest));
		if (!tagMatchesDelivery(tag, manifest)) {
			errors.push(`tag(${tag}) 与 deliveryVersion(${manifest.deliveryVersion}) 不一致`);
		}
		// 4) requires.files 逐项存在
		const present = git(["ls-tree", "-r", "--name-only", tag]).stdout.split("\n").filter(Boolean);
		for (const f of manifest.requires?.files ?? []) {
			if (!present.includes(f)) errors.push(`requires.files 缺失于目标版本: ${f}`);
		}
		// 4b) requires.tests 双向相等（issue 13/最终审查）：manifest 列出的必须存在于 tag；
		//     tag 实际 tests/*.test.mjs 不得有未声明项——manifest 与 tag 同时漏测试不能通过（旧检查只看列出的文件）
		const tagTests = present.filter((f) => /^tests\/.+\.test\.mjs$/.test(f)).sort();
		const manifestTests = [...(manifest.requires?.tests || [])].sort();
		for (const t of manifestTests) {
			if (!tagTests.includes(t)) errors.push(`requires.tests 缺失于目标版本: ${t}`);
		}
		for (const t of tagTests) {
			if (!manifestTests.includes(t)) errors.push(`目标版本存在未在 requires.tests 声明的测试: ${t}`);
		}
		// 5) MCP 要件
		for (const f of [".mcp.json", "mcp/index.js", "lib/telegram-notify.js"]) {
			if (!present.includes(f)) errors.push(`目标版本缺 MCP 要件: ${f}`);
		}
	}
}

if (errors.length > 0) {
	console.log(JSON.stringify({ ok: false, tag, deliveryVersion: null, errors }, null, 2));
	process.exit(1);
}

const deliveryVersion = (() => {
	try {
		return JSON.parse(manifestAt.stdout).deliveryVersion;
	} catch {
		return null;
	}
})();
console.log(JSON.stringify({ ok: true, tag, deliveryVersion }, null, 2));
process.exit(0);

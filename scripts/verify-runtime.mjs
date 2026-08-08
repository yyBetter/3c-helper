#!/usr/bin/env node
/**
 * 运行时依赖版本校验（issue 14，v0.2.1 三路复验修复）
 *
 * 用途：update.ps1 在 checkout 后、重启服务前调用——按目标 release-manifest 校验
 * Node 与四个必需运行时依赖（pi / pi-reactor / @amaster.ai/pi-browser-use / pi-mcp-adapter）
 * 的精确版本；任一不匹配 → 非零退出（fail closed），绝不带旧运行时启动新代码。
 *
 * 用法: node scripts/verify-runtime.mjs [--manifest <path>] [--node-version <vX.Y.Z>]
 * 环境覆盖（测试用）：
 *   VERIFY_RUNTIME_NODE_VERSION   覆盖 Node 版本（默认 process.version）
 *   VERIFY_RUNTIME_PI_ROOT        覆盖 pi-coding-agent 包目录（含 package.json）
 *   VERIFY_RUNTIME_AGENT_MODULES  覆盖 pi agent node_modules 目录
 * 输出 JSON { ok, mismatches[], versions{} }；非 0 退出码 = 不匹配。
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { nodeVersionAtLeast } from "../lib/upgrade-verify.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const manifestArg = (() => { const i = argv.indexOf("--manifest"); return i >= 0 ? argv[i + 1] : undefined; })();
const nodeVerArg = (() => { const i = argv.indexOf("--node-version"); return i >= 0 ? argv[i + 1] : undefined; })();
const MANIFEST_PATH = manifestArg || join(ROOT, "release-manifest.json");

function pkgVersion(pkgJsonPath) {
	try {
		if (!existsSync(pkgJsonPath)) return "";
		return String(JSON.parse(readFileSync(pkgJsonPath, "utf8")).version || "");
	} catch {
		return "";
	}
}

let manifest;
try {
	manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
} catch (e) {
	console.log(JSON.stringify({ ok: false, errors: [`release-manifest 解析失败: ${String(e.message || e)}`], mismatches: [], versions: {} }, null, 2));
	process.exit(1);
}

const mismatches = [];
const versions = {};
const nodeVer = (nodeVerArg || process.env.VERIFY_RUNTIME_NODE_VERSION || process.version).replace(/^v/, "");

// 1) Node >= minVersion
const minNode = manifest.requires?.node?.minVersion || "";
if (!nodeVersionAtLeast(nodeVer, minNode)) {
	mismatches.push(`node v${nodeVer} < 要求 ${minNode}`);
}
versions.node = nodeVer;

// 2) 四个必需运行时依赖精确版本
const AGENT_MODULES = process.env.VERIFY_RUNTIME_AGENT_MODULES || join(homedir(), ".pi", "agent", "npm", "node_modules");
const piPkgDir =
	process.env.VERIFY_RUNTIME_PI_ROOT ||
	(() => {
		try {
			const root = spawnSync("npm", ["root", "-g"], { encoding: "utf8" }).stdout.trim();
			return root ? join(root, "@earendil-works", "pi-coding-agent") : "";
		} catch {
			return "";
		}
	})();

const exts = manifest.requires?.piExtensions || [];
for (const ext of exts) {
	let pkgJsonPath;
	if (ext.name === "pi") {
		pkgJsonPath = piPkgDir ? join(piPkgDir, "package.json") : "";
	} else {
		pkgJsonPath = join(AGENT_MODULES, ext.name, "package.json");
	}
	const actual = pkgVersion(pkgJsonPath);
	versions[ext.name] = actual || "(缺失)";
	if (actual !== ext.version) {
		mismatches.push(`${ext.name}: 实际 ${actual || "(缺失/无法读取)"} ≠ 要求 ${ext.version}`);
	}
}

console.log(
	JSON.stringify(
		{ ok: mismatches.length === 0, mismatches, versions, nodeMin: minNode },
		null,
		2,
	),
);
process.exit(mismatches.length === 0 ? 0 : 1);

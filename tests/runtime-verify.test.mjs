/**
 * verify-runtime.mjs 测试（issue 14，v0.2.1 三路复验修复）
 *
 * 用临时夹具 + 环境变量覆盖模拟运行时依赖目录：
 * - 版本全部匹配 → ok / exit 0
 * - 任一版本不匹配（Node 过低 / pi / reactor / browser / adapter）→ mismatches 非空 / exit 1
 * - 缺失包 → 报“(缺失)”且不匹配
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const VERIFY = join(ROOT, "scripts", "verify-runtime.mjs");

function runVerify({ manifest, nodeVersion, piVersion, agentVersions }) {
	const dir = mkdtempSync(join(tmpdir(), "rt-verify-"));
	try {
		const manifestPath = join(dir, "release-manifest.json");
		writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
		// pi-coding-agent 包目录
		const piDir = join(dir, "pi-pkg");
		mkdirSync(piDir, { recursive: true });
		writeFileSync(join(piDir, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent", version: piVersion }));
		// pi agent node_modules（pi-reactor / @amaster.ai/pi-browser-use / pi-mcp-adapter）
		const modules = join(dir, "agent-modules");
		for (const [pkg, ver] of Object.entries(agentVersions)) {
			const p = join(modules, pkg);
			mkdirSync(p, { recursive: true });
			writeFileSync(join(p, "package.json"), JSON.stringify({ name: pkg, version: ver }));
		}
		const r = spawnSync(process.execPath, [VERIFY, "--manifest", manifestPath], {
			encoding: "utf8",
			timeout: 15000,
			env: {
				...process.env,
				VERIFY_RUNTIME_NODE_VERSION: nodeVersion,
				VERIFY_RUNTIME_PI_ROOT: piDir,
				VERIFY_RUNTIME_AGENT_MODULES: modules,
			},
		});
		const out = JSON.parse(r.stdout);
		return { status: r.status, out };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const GOOD_MANIFEST = {
	deliveryVersion: "0.2.1",
	mcp: { serverName: "3c-helper", serverVersion: "0.2.1", tools: 13 },
	requires: {
		node: { minVersion: "22.19.0" },
		piExtensions: [
			{ name: "pi", version: "0.84.1" },
			{ name: "pi-reactor", version: "0.2.2" },
			{ name: "@amaster.ai/pi-browser-use", version: "0.1.7" },
			{ name: "pi-mcp-adapter", version: "2.21.0" },
		],
		files: ["x"],
	},
};

test("issue 14: 全部匹配 → ok/exit 0", () => {
	const { status, out } = runVerify({
		manifest: GOOD_MANIFEST,
		nodeVersion: "22.19.0",
		piVersion: "0.84.1",
		agentVersions: { "pi-reactor": "0.2.2", "@amaster.ai/pi-browser-use": "0.1.7", "pi-mcp-adapter": "2.21.0" },
	});
	assert.equal(status, 0);
	assert.equal(out.ok, true);
	assert.deepEqual(out.mismatches, []);
});

test("issue 14: Node 低于要求 → fail closed", () => {
	const { status, out } = runVerify({
		manifest: GOOD_MANIFEST,
		nodeVersion: "22.18.0",
		piVersion: "0.84.1",
		agentVersions: { "pi-reactor": "0.2.2", "@amaster.ai/pi-browser-use": "0.1.7", "pi-mcp-adapter": "2.21.0" },
	});
	assert.equal(status, 1);
	assert.equal(out.ok, false);
	assert.ok(out.mismatches.some((m) => /node v22\.18\.0 < 要求 22\.19\.0/.test(m)), `应报 node 版本：${out.mismatches.join("; ")}`);
});

test("issue 14: 任一运行时依赖版本不匹配/缺失 → fail closed（绝不带旧运行时启动新代码）", () => {
	// pi-reactor 版本不符
	const r1 = runVerify({
		manifest: GOOD_MANIFEST,
		nodeVersion: "22.23.0",
		piVersion: "0.84.1",
		agentVersions: { "pi-reactor": "0.2.1", "@amaster.ai/pi-browser-use": "0.1.7", "pi-mcp-adapter": "2.21.0" },
	});
	assert.equal(r1.status, 1);
	assert.ok(r1.out.mismatches.some((m) => /pi-reactor: 实际 0\.2\.1 ≠ 要求 0\.2\.2/.test(m)), r1.out.mismatches.join(";"));

	// pi 版本不符
	const r2 = runVerify({
		manifest: GOOD_MANIFEST,
		nodeVersion: "22.23.0",
		piVersion: "0.83.0",
		agentVersions: { "pi-reactor": "0.2.2", "@amaster.ai/pi-browser-use": "0.1.7", "pi-mcp-adapter": "2.21.0" },
	});
	assert.equal(r2.status, 1);
	assert.ok(r2.out.mismatches.some((m) => /pi: 实际 0\.83\.0/.test(m)));

	// mcp-adapter 缺失
	const r3 = runVerify({
		manifest: GOOD_MANIFEST,
		nodeVersion: "22.23.0",
		piVersion: "0.84.1",
		agentVersions: { "pi-reactor": "0.2.2", "@amaster.ai/pi-browser-use": "0.1.7" },
	});
	assert.equal(r3.status, 1);
	assert.ok(r3.out.mismatches.some((m) => /pi-mcp-adapter/.test(m) && /缺失/.test(m)), r3.out.mismatches.join(";"));
});

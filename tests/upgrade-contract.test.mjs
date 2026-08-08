/**
 * 升级契约测试（D17，v0.2.1）：
 * - lib/upgrade-verify.js 纯逻辑：validateManifest / tagMatchesDelivery / nodeVersionAtLeast
 * - 临时 Git 仓库端到端：v0.2.0（无 MCP/manifest）被拒；v0.2.1 通过；tag 与 deliveryVersion 错位被拒；
 *   requires.files 缺失被拒（全部只读 git 操作，不做真实服务操作）。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { validateManifest, tagMatchesDelivery, nodeVersionAtLeast } from "../lib/upgrade-verify.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const VERIFY_CLI = join(ROOT, "scripts", "verify-upgrade.mjs");

function git(repoDir, args) {
	const r = spawnSync("git", args, { cwd: repoDir, encoding: "utf8" });
	return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

function runVerify(repoDir, tag) {
	const r = spawnSync(process.execPath, [VERIFY_CLI, "--tag", tag, "--cwd", repoDir], { encoding: "utf8", timeout: 30000 });
	return { status: r.status, stdout: (r.stdout || "").trim() };
}

/** 建一个临时 git 仓库：base（无 MCP）tag v0.2.0；加 MCP+manifest tag v0.2.1。返回 {dir, manifest} */
function buildFixtureRepo() {
	const dir = mkdtempSync(join(tmpdir(), "upgrade-fixture-"));
	git(dir, ["init", "-q"]);
	git(dir, ["config", "user.email", "test@example.com"]);
	git(dir, ["config", "user.name", "test"]);
	writeFileSync(join(dir, "README.md"), "# base\n");
	git(dir, ["add", "."]);
	git(dir, ["commit", "-qm", "base"]);
	git(dir, ["tag", "v0.2.0"]);
	const files = [
		"AGENTS.md", "bot/bridge.js", "bot/format.js",
		"extensions/progress-notify.js", "extensions/inspect-images.js",
		"knowledge/defaults/editing_rules.md", "knowledge/defaults/sourcing_rules.md",
		"knowledge/defaults/store_profiles.md", "knowledge/defaults/descriptions/示例店铺.md",
		"scripts/install.ps1", "scripts/update.ps1", "scripts/register-services.ps1",
		"scripts/init.mjs", "scripts/check.mjs", "scripts/verify-upgrade.mjs",
		"package.json", "scripts/privacy-patterns.json",
		".mcp.json", "mcp/index.js", "lib/telegram-notify.js", "lib/bridge-core.js",
		"lib/mcp-verify.js", "lib/upgrade-verify.js", "release-manifest.json", "config/stores.json",
	];
	for (const f of files) {
		mkdirSync(join(dir, dirname(f)), { recursive: true });
		writeFileSync(join(dir, f), `# ${f}\n`);
	}
	mkdirSync(join(dir, "tests"), { recursive: true });
	writeFileSync(join(dir, "tests", "slider-alert.test.mjs"), "// test\n");
	const manifest = {
		schemaVersion: 1,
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
			files,
			tests: ["tests/slider-alert.test.mjs"],
		},
	};
	writeFileSync(join(dir, "release-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
	git(dir, ["add", "."]);
	git(dir, ["commit", "-qm", "v0.2.1 delivery"]);
	git(dir, ["tag", "v0.2.1"]);
	return { dir, manifest, files };
}

test("validateManifest：结构完整通过；缺字段/版本非法/latest 拒绝；必需依赖名集合精确（issue 13）", () => {
	const good = {
		deliveryVersion: "0.2.1",
		mcp: { serverName: "3c-helper", serverVersion: "0.2.1", tools: 13 },
		requires: {
			node: { minVersion: "22.19.0" },
			files: ["a", "b"],
			tests: ["tests/x.test.mjs"],
			piExtensions: [
				{ name: "pi", version: "0.84.1" },
				{ name: "pi-reactor", version: "0.2.2" },
				{ name: "@amaster.ai/pi-browser-use", version: "0.1.7" },
				{ name: "pi-mcp-adapter", version: "2.21.0" },
			],
		},
	};
	assert.deepEqual(validateManifest(good), []);
	assert.ok(validateManifest(null).length > 0);
	assert.ok(validateManifest({}).length > 0);
	assert.ok(validateManifest({ ...good, deliveryVersion: "latest" }).length > 0, "latest 拒绝");
	assert.ok(validateManifest({ ...good, mcp: { serverName: "x", serverVersion: "0.2.1", tools: 13 } }).length > 0);
	assert.ok(validateManifest({ ...good, mcp: { serverName: "3c-helper", serverVersion: "0.2.0", tools: 13 } }).length > 0, "serverVersion ≠ deliveryVersion 拒绝");
	assert.ok(validateManifest({ ...good, requires: { ...good.requires, piExtensions: [{ name: "pi-reactor", version: "latest" }] } }).length > 0);
	assert.ok(validateManifest({ ...good, requires: { ...good.requires, files: [] } }).length > 0);
	// issue 13：必需依赖名集合必须精确（缺一个 → 拒绝；多余未声明 → 拒绝；任意 semver 条目不算数）
	const missingOne = { ...good, requires: { ...good.requires, piExtensions: good.requires.piExtensions.filter((e) => e.name !== "pi-reactor") } };
	const errs = validateManifest(missingOne);
	assert.ok(errs.some((e) => /缺少必需依赖/.test(e)), "缺 pi-reactor 必须报缺少必需依赖");
	assert.ok(validateManifest({ ...good, requires: { ...good.requires, piExtensions: [...good.requires.piExtensions, { name: "extra-thing", version: "1.0.0" }] } }).some((e) => /未声明依赖/.test(e)), "多余依赖必须拒绝");
});

test("tagMatchesDelivery / nodeVersionAtLeast", () => {
	assert.equal(tagMatchesDelivery("v0.2.1", { deliveryVersion: "0.2.1" }), true);
	assert.equal(tagMatchesDelivery("0.2.1", { deliveryVersion: "0.2.1" }), true);
	assert.equal(tagMatchesDelivery("v0.2.0", { deliveryVersion: "0.2.1" }), false);
	assert.equal(nodeVersionAtLeast("22.19.0", "22.19.0"), true);
	assert.equal(nodeVersionAtLeast("22.23.2", "22.19.0"), true);
	assert.equal(nodeVersionAtLeast("22.18.9", "22.19.0"), false);
	assert.equal(nodeVersionAtLeast("23.0.0", "22.19.0"), true);
	assert.equal(nodeVersionAtLeast("21.7.0", "22.19.0"), false);
});

test("D17: 临时 git 仓库——v0.2.0（无 MCP）被拒；v0.2.1 通过；错位/缺文件被拒", () => {
	const { dir } = buildFixtureRepo();
	try {
		// v0.2.0：无 release-manifest / 无 MCP → 拒绝
		const r020 = runVerify(dir, "v0.2.0");
		assert.equal(r020.status, 1, "v0.2.0 必须被拒（非零退出）");
		const j020 = JSON.parse(r020.stdout);
		assert.equal(j020.ok, false);
		assert.ok(j020.errors.some((e) => /release-manifest\.json/.test(e)), `应报缺 manifest: ${j020.errors.join("; ")}`);

		// v0.2.1：通过
		const r021 = runVerify(dir, "v0.2.1");
		assert.equal(r021.status, 0, `v0.2.1 应通过: ${r021.stdout}`);
		assert.equal(JSON.parse(r021.stdout).ok, true);

		// 错位：tag v0.2.1 但 manifest deliveryVersion 改成 0.2.0
		const manifestPath = join(dir, "release-manifest.json");
		const m = JSON.parse(readFileSync(manifestPath, "utf8"));
		m.deliveryVersion = "0.2.0";
		m.mcp.serverVersion = "0.2.0";
		writeFileSync(manifestPath, JSON.stringify(m, null, 2) + "\n");
		git(dir, ["add", "."]);
		git(dir, ["commit", "-qm", "tamper"]);
		git(dir, ["tag", "-f", "v0.2.1"]); // 覆盖 tag 指向新提交
		const rMismatch = runVerify(dir, "v0.2.1");
		assert.equal(rMismatch.status, 1, "tag 与 deliveryVersion 错位必须被拒");
		assert.ok(JSON.parse(rMismatch.stdout).errors.some((e) => /不一致/.test(e)));

		// 缺 requires.file：从 tag 里删一个文件再打 tag
		git(dir, ["rm", "-q", "lib/mcp-verify.js"]);
		git(dir, ["commit", "-qm", "drop file"]);
		git(dir, ["tag", "-f", "v0.2.1"]);
		const rMissing = runVerify(dir, "v0.2.1");
		assert.equal(rMissing.status, 1, "requires.files 缺失必须被拒");
		assert.ok(JSON.parse(rMissing.stdout).errors.some((e) => /requires\.files 缺失/.test(e)));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("item1: validateManifest 要求 requires.tests 为非空数组（缺失/非数组/空数组拒绝）", () => {
	const base = {
		deliveryVersion: "0.2.1",
		mcp: { serverName: "3c-helper", serverVersion: "0.2.1", tools: 13 },
		requires: {
			node: { minVersion: "22.19.0" },
			files: ["a"],
			tests: ["tests/x.test.mjs"],
			piExtensions: [
				{ name: "pi", version: "0.84.1" },
				{ name: "pi-reactor", version: "0.2.2" },
				{ name: "@amaster.ai/pi-browser-use", version: "0.1.7" },
				{ name: "pi-mcp-adapter", version: "2.21.0" },
			],
		},
	};
	assert.deepEqual(validateManifest(base), []);
	const withoutTests = { ...base, requires: { ...base.requires } };
	delete withoutTests.requires.tests;
	assert.ok(validateManifest(withoutTests).some((e) => /requires\.tests 必须为非空数组/.test(e)), "缺 tests 必须拒绝");
	assert.ok(validateManifest({ ...base, requires: { ...base.requires, tests: [] } }).some((e) => /requires\.tests 必须为非空数组/.test(e)), "空 tests 必须拒绝");
	assert.ok(validateManifest({ ...base, requires: { ...base.requires, tests: "not-an-array" } }).some((e) => /requires\.tests 必须为非空数组/.test(e)), "非数组 tests 必须拒绝");
});

test("item1: 仓库 release-manifest requires.tests 集合等于工作区 tests/*.test.mjs（防未来遗漏）", () => {
		const manifest = JSON.parse(readFileSync(join(ROOT, "release-manifest.json"), "utf8"));
	const actual = readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".test.mjs")).map((f) => `tests/${f}`).sort();
	const listed = [...(manifest.requires.tests || [])].sort();
	assert.deepEqual(listed, actual, "requires.tests 必须与工作区 tests/*.test.mjs 完全一致");
	// 关键新文件必须列入
	assert.ok(manifest.requires.tests.includes("tests/init-contract.test.mjs"), "init-contract 必须列入");
	assert.ok(manifest.requires.tests.includes("tests/runtime-verify.test.mjs"), "runtime-verify 必须列入");
	assert.ok(manifest.requires.files.includes("scripts/verify-runtime.mjs"), "verify-runtime.mjs 必须列入 requires.files");
});


test("item1: 临时 tag 缺 ops/preflight.sh 被拒；manifest 漏测试但 tag 上存在 → 双向相等拒绝（同时漏不能通过）", () => {
	const { dir } = buildFixtureRepo();
	try {
		const manifestPath = join(dir, "release-manifest.json");
		const mutate = (fn, msg) => {
			const m = JSON.parse(readFileSync(manifestPath, "utf8"));
			fn(m);
			writeFileSync(manifestPath, JSON.stringify(m, null, 2) + "\n");
			git(dir, ["add", "."]);
			git(dir, ["commit", "-qm", msg]);
			git(dir, ["tag", "-f", "v0.2.1"]);
		};

		// 1) manifest 声明 ops/preflight.sh 但 tag 上没有该文件 → requires.files 缺失
		mutate((m) => { if (!m.requires.files.includes("ops/preflight.sh")) m.requires.files.push("ops/preflight.sh"); }, "add preflight to manifest");
		const rPreflight = runVerify(dir, "v0.2.1");
		assert.equal(rPreflight.status, 1, "tag 缺 preflight.sh 必须被拒");
		assert.ok(JSON.parse(rPreflight.stdout).errors.some((e) => /requires\.files 缺失于目标版本: ops\/preflight\.sh/.test(e)), JSON.parse(rPreflight.stdout).errors.join(";"));

		// 2) manifest 漏列一个 tag 上实际存在的测试（旧单向检查只看“列出的存在”会通过）→ 双向相等必须拒绝
		mutate((m) => { m.requires.tests = m.requires.tests.filter((t) => t !== "tests/slider-alert.test.mjs"); }, "drop test from manifest");
		const rDrop = runVerify(dir, "v0.2.1");
		assert.equal(rDrop.status, 1, "manifest 漏测试但 tag 上有 → 必须被拒（不能同时漏仍通过）");
		const errs = JSON.parse(rDrop.stdout).errors;
		assert.ok(errs.some((e) => /未在 requires\.tests 声明的测试/.test(e)), `应报未声明测试: ${errs.join("; ")}`);

		// 3) manifest 列了 tag 上不存在的测试 → requires.tests 缺失
		mutate((m) => { m.requires.tests = [...m.requires.tests, "tests/never-exists.test.mjs"]; }, "list nonexistent test");
		const rMissing = runVerify(dir, "v0.2.1");
		assert.equal(rMissing.status, 1, "manifest 列了 tag 上不存在的测试必须被拒");
		assert.ok(JSON.parse(rMissing.stdout).errors.some((e) => /requires\.tests 缺失于目标版本: tests\/never-exists\.test\.mjs/.test(e)), JSON.parse(rMissing.stdout).errors.join(";"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

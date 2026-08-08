/**
 * init.mjs 原子写入测试（issue 6，v0.2.1 三路复验修复）
 *
 * - 全部校验通过后才写入（先校验描述文件 → 后 tmp+rename 原子替换）；
 * - 校验失败保证旧 config 字节不变（不允许先覆盖再检查）；
 * - 成功路径不残留 .tmp。
 * 通过子进程 + INIT_PROJECT_DIR / INIT_CONFIG_PATH 环境注入测试临时夹具。
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const INIT = join(ROOT, "scripts", "init.mjs");

function runInit(fixtureDir, inputLines) {
	const r = spawnSync(
		process.execPath,
		[INIT],
		{
			cwd: ROOT,
			input: inputLines.join("\n") + "\n",
			encoding: "utf8",
			env: {
				...process.env,
				INIT_PROJECT_DIR: fixtureDir,
				INIT_CONFIG_PATH: join(fixtureDir, "config", "stores.local.json"),
			},
			timeout: 20000,
		},
	);
	return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** 交互输入：名称 / idStr / discountId / descriptionFile / keywords / 继续? */
function linesFor(store, more = "n") {
	return [store.name, store.shopIdStr, store.discountId, store.descriptionFile, store.keywords.join(","), more];
}

test("issue 6: 校验失败（描述文件缺失）→ 旧 config 字节不变、退出非零", () => {
	const dir = mkdtempSync(join(tmpdir(), "init-fail-"));
	try {
		mkdirSync(join(dir, "config"), { recursive: true });
		const oldContent = '[{"name":"旧店铺","shopIdStr":"12345678","discountId":"900000000000001","descriptionFile":"knowledge/local/descriptions/旧.md","keywords":[]}]\n';
		writeFileSync(join(dir, "config", "stores.local.json"), oldContent, "utf8");
		// 新店铺描述文件不存在 → 校验失败（先回答“保留现有配置”= y，旧店铺也在校验集合里）
		const r = runInit(dir, ["y", ...linesFor({ name: "新店", shopIdStr: "87654321", discountId: "900000000000002", descriptionFile: "missing.md", keywords: [] })]);
		assert.equal(r.status, 1, "校验失败必须非零退出");
		const after = readFileSync(join(dir, "config", "stores.local.json"), "utf8");
		assert.equal(after, oldContent, "失败时旧文件字节必须不变");
		assert.ok(!existsSync(join(dir, "config", "stores.local.json.tmp")), "失败不得残留 .tmp");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue 6: 校验通过 → 原子写入成功且无 .tmp 残留", () => {
	const dir = mkdtempSync(join(tmpdir(), "init-ok-"));
	try {
		mkdirSync(join(dir, "knowledge", "local", "descriptions"), { recursive: true });
		writeFileSync(join(dir, "knowledge", "local", "descriptions", "新店.md"), "描述文案\n第二行", "utf8");
		const r = runInit(dir, linesFor({ name: "新店", shopIdStr: "87654321", discountId: "900000000000002", descriptionFile: "knowledge/local/descriptions/新店.md", keywords: ["磁吸", "防摔"] }));
		assert.equal(r.status, 0, `成功路径应退出 0: ${r.stderr}`);
		const cfg = JSON.parse(readFileSync(join(dir, "config", "stores.local.json"), "utf8"));
		assert.equal(cfg.length, 1);
		assert.equal(cfg[0].name, "新店");
		assert.equal(cfg[0].shopIdStr, "87654321");
		assert.equal(cfg[0].discountId, "900000000000002");
		assert.ok(!existsSync(join(dir, "config", "stores.local.json.tmp")), "成功不得残留 .tmp");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

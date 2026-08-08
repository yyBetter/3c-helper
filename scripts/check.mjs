#!/usr/bin/env node
/**
 * 3C Helper 仓库统一检查入口（交付验收用，v0.2.1）
 *
 * 运行：npm run check  或  node scripts/check.mjs
 *
 * 覆盖（全部离线，不依赖真实店小秘/浏览器写操作）：
 *   1. JS/MJS 语法（node --check，版本化集合 = tracked + 未忽略 untracked，D19）
 *   2. Shell 语法（bash -n ops/*.sh）
 *   3. JSON 可解析（package.json / .mcp.json / config/stores.json / release-manifest.json / privacy-patterns.json）
 *   4. 现有测试（node --test tests/*.test.mjs，含滑块告警测试）
 *   5. MCP stdio tools/list = 13（不调用任何真实写工具）
 *   6. 店铺配置门禁：tracked config/stores.json 必须为占位（fresh clone 写环节被拦）；
 *      本机 config/stores.local.json（若存在）必须通过门禁（含描述文件存在且非空）
 *   7. Bridge 契约：SUGGESTED_BATCH=10、批次语义文本、TASK_RE、Windows 调用构造（execPath + cli.js）
 *   8. 版本口径一致：mcp/index.js === release-manifest === package.json === 0.2.1
 *   9. 隐私扫描（版本化集合，patterns 见 scripts/privacy-patterns.json；扫描全部文件含 tests/，不跳过）
 *   10. release-manifest requires.files 与 requires.tests 全部存在且被纳入版本；tests 集合须等于工作区 tests/*.test.mjs
 *   11. git diff --check
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { loadPrivacyPatterns, scanFiles } from "../lib/privacy-scan.js";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const failures = [];
const checks = [];

function check(name, fn) {
	checks.push(async () => {
		await fn();
		console.log(`  [OK] ${name}`);
	});
}

/** 版本化文件集合：tracked + 未忽略 untracked（D19），且存在于工作区（剔除已删除但仍在 index 的旧条目）。 */
function versionedFiles() {
	const out = spawnSync("git", ["-c", "core.quotePath=false", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" });
	if (out.status !== 0) throw new Error("git ls-files 失败");
	return out.stdout.split("\n").map((s) => s.trim()).filter(Boolean).filter((f) => existsSync(join(ROOT, f)));
}

// 1) JS/MJS 语法（版本化集合）
check("JS/MJS 语法（node --check 版本化 .js/.mjs）", () => {
	const files = versionedFiles().filter((f) => /\.(js|mjs)$/.test(f));
	if (files.length === 0) throw new Error("版本化集合中无 JS 文件");
	for (const f of files) {
		const r = spawnSync(process.execPath, ["--check", f], { cwd: ROOT, encoding: "utf8" });
		if (r.status !== 0) throw new Error(`${f}:\n${(r.stderr || r.stdout || "").slice(0, 500)}`);
	}
});

// 2) Shell 语法
check("Shell 语法（bash -n ops/*.sh）", () => {
	const dir = join(ROOT, "ops");
	for (const f of readdirSync(dir).filter((f) => f.endsWith(".sh"))) {
		const r = spawnSync("bash", ["-n", join(dir, f)], { encoding: "utf8" });
		if (r.status !== 0) throw new Error(`${f}:\n${(r.stderr || "").slice(0, 500)}`);
	}
});

// 3) JSON 可解析
check("JSON 可解析（package/.mcp/config/manifest/patterns）", () => {
	for (const f of ["package.json", ".mcp.json", "config/stores.json", "release-manifest.json", "scripts/privacy-patterns.json"]) {
		JSON.parse(readFileSync(join(ROOT, f), "utf8"));
	}
});

// 4) 现有测试
check("现有测试（node --test tests/*.test.mjs）", () => {
	const r = spawnSync(process.execPath, ["--test", "tests/*.test.mjs"], { cwd: ROOT, encoding: "utf8" });
	if (r.status !== 0) throw new Error((r.stdout || "") + (r.stderr || "").slice(-2000));
});

// 5) MCP tools/list = 13（stdio 协议，无真实写操作）
check("MCP stdio tools/list = 13（serverInfo 版本）", () => {
	const input =
		'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}\n' +
		'{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n';
	const r = spawnSync(process.execPath, ["mcp/index.js"], { cwd: ROOT, input, encoding: "utf8" });
	if (r.status !== 0) throw new Error(`mcp server 退出码 ${r.status}: ${(r.stderr || "").slice(0, 500)}`);
	const lines = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
	const init = lines.find((l) => l.id === 1);
	const tl = lines.find((l) => l.id === 2);
	if (!init?.result?.serverInfo) throw new Error("initialize 无 serverInfo");
	const count = tl?.result?.tools?.length;
	if (count !== 13) throw new Error(`tools/list 返回 ${count} 个工具（期望 13）`);
	const names = tl.result.tools.map((t) => t.name).sort().join(",");
	const expect13 = ["dxm_cleanup_failed","dxm_collect","dxm_collected_ids","dxm_claim_and_verify","dxm_draft_ids","dxm_edit_batch","dxm_pool_status","dxm_verify_drafts","src_search_1688","src_search_52hqb","trend_autocomplete","trend_explore","trend_tiktok_status"].sort().join(",");
	if (names !== expect13) throw new Error(`工具集不匹配: ${names}`);
});

// 6) 店铺配置门禁
check("店铺配置门禁（模板=占位 / 本地实例=就绪）", async () => {
	const { storesConfigStatus } = await import("../lib/mcp-verify.js");
	const opts = {
		fileExists: (f) => f && existsSync(join(ROOT, f)),
		fileContentLength: (f) => {
			try {
				return readFileSync(join(ROOT, f), "utf8").trim().length;
			} catch {
				return 0;
			}
		},
	};
	const tpl = JSON.parse(readFileSync(join(ROOT, "config", "stores.json"), "utf8"));
	if (storesConfigStatus(tpl, opts).status === "ok") {
		throw new Error("tracked config/stores.json 不是占位模板（含真实 idStr？）——必须保持无真实标识");
	}
	const local = join(ROOT, "config", "stores.local.json");
	if (existsSync(local)) {
		const st = storesConfigStatus(JSON.parse(readFileSync(local, "utf8")), opts);
		if (st.status !== "ok") throw new Error(`本机 stores.local.json 未就绪: ${st.reason}`);
	}
});

// 7) Bridge 契约
check("Bridge 契约（批次/语义文本/指令/Windows 调用构造）", async () => {
	const core = await import("../lib/bridge-core.js");
	if (core.SUGGESTED_BATCH !== 10) throw new Error(`SUGGESTED_BATCH=${core.SUGGESTED_BATCH}，契约应为 10`);
	if (!core.TASK_RE.test("今天完成 100 个")) throw new Error("TASK_RE 未命中「今天完成 100 个」");
	if (!core.TASK_RE.test("继续")) throw new Error("TASK_RE 未命中「继续」");
	if (core.TASK_RE.test("你好呀")) throw new Error("TASK_RE 误命中闲聊");
	if (core.isBusyFromStatus("queue   1 pending · 0 running") !== true) throw new Error("pending>0 应为忙");
	if (core.isBusyFromStatus("queue   0 pending · 1 running") !== true) throw new Error("running>0 应为忙");
	if (core.isBusyFromStatus("queue   0 pending · 0 running") !== false) throw new Error("0/0 应为闲");
	// 批次语义：本 run 只执行首批 ≤10，报告剩余；发「继续」才下一批（C14）
	const task = core.buildTask("采集 200");
	if (!/只执行首批最多 10 件/.test(task)) throw new Error("buildTask 缺首批 ≤10 语义");
	if (!/报告/.test(task)) throw new Error("buildTask 缺报告剩余语义");
	const hint = core.batchHintFor("采集 200");
	if (!/只执行首批最多 10 件/.test(hint)) throw new Error("batchHintFor 缺首批 ≤10 语义");
	if (core.batchHintFor("采集 5") !== "") throw new Error("batchHintFor 小数量不应有提示");
	// Windows 调用构造：临时夹具模拟 pi-reactor npm 布局
	const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const fixture = mkdtempSync(join(tmpdir(), "reactor-fixture-"));
	const pkgDir = join(fixture, "pi-reactor");
	mkdirSync(join(pkgDir, "dist"), { recursive: true });
	writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "pi-reactor", bin: { "pi-reactor": "./dist/cli.js" } }));
	writeFileSync(join(pkgDir, "dist", "cli.js"), "#!/usr/bin/env node\n");
	const reactorBin = join(fixture, ".bin", "pi-reactor");
	const inv = core.buildReactorInvocation("win32", "C:\\node.exe", reactorBin, ["emit", "--task", "第一行\n第二行"]);
	if (!inv || inv.shell) throw new Error("Windows 调用构造失败或仍用 shell");
	if (inv.command !== "C:\\node.exe") throw new Error(`command 应为 execPath: ${inv.command}`);
	if (!inv.args[0].endsWith("cli.js")) throw new Error(`args[0] 应为 dist/cli.js: ${inv.args[0]}`);
	if (inv.args[3] !== "第一行\n第二行") throw new Error("多行 --task 未原样保留为单个 argv");
	if (inv.args.some((a) => /\.cmd$/i.test(a))) throw new Error("参数中出现 .cmd——禁止 execFile 直跑 .cmd");
});

// 8) 版本口径一致（0.2.1）
check("版本口径一致（MCP server / manifest / package.json = 0.2.1）", () => {
	const mcpSrc = readFileSync(join(ROOT, "mcp", "index.js"), "utf8");
	const m = mcpSrc.match(/version:\s*"([^"]+)"/);
	if (!m) throw new Error("mcp/index.js 找不到 version");
	const manifest = JSON.parse(readFileSync(join(ROOT, "release-manifest.json"), "utf8"));
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
	const v = m[1];
	if (v !== "0.2.1") throw new Error(`mcp version=${v}，期望 0.2.1`);
	if (v !== manifest.mcp.serverVersion) throw new Error(`mcp version ${v} ≠ manifest ${manifest.mcp.serverVersion}`);
	if (v !== manifest.deliveryVersion) throw new Error(`mcp version ${v} ≠ deliveryVersion ${manifest.deliveryVersion}`);
	if (v !== pkg.version) throw new Error(`mcp version ${v} ≠ package.json ${pkg.version}`);
});

// 9) 隐私扫描（版本化集合，issue 12：不整体跳过 tests/；patterns 只存哈希，候选 token 哈希比对）
check("隐私扫描（版本化文件无手机号/token/绝对用户路径/已知泄露标识）", () => {
	const patterns = loadPrivacyPatterns(readFileSync(join(ROOT, "scripts", "privacy-patterns.json"), "utf8"));
	const files = versionedFiles().map((f) => ({ path: f, text: readFileSync(join(ROOT, f), "utf8") }));
	const hits = scanFiles(files, patterns);
	if (hits.length) throw new Error(hits.map((h) => `${h.file} → ${h.type}: ${h.fingerprint}`).join("; "));
});

// 10) release-manifest requires.files + requires.tests 全部存在且被纳入版本；tests 与工作区一致
check("release-manifest requires.files/requires.tests 存在且纳入版本（tests=工作区）", () => {
	const manifest = JSON.parse(readFileSync(join(ROOT, "release-manifest.json"), "utf8"));
	const versioned = new Set(versionedFiles());
	const missing = [];
	for (const f of [...(manifest.requires.files || []), ...(manifest.requires.tests || [])]) {
		if (!existsSync(join(ROOT, f))) missing.push(`${f}（文件不存在）`);
		else if (!versioned.has(f)) missing.push(`${f}（未纳入版本/被 ignore）`);
	}
	// 未来新测试防遗漏：requires.tests 集合必须等于工作区 tests/*.test.mjs
	const actualTests = readdirSync(join(ROOT, "tests")).filter((f) => f.endsWith(".test.mjs")).map((f) => `tests/${f}`).sort();
	const listedTests = [...(manifest.requires.tests || [])].sort();
	for (const t of actualTests) if (!listedTests.includes(t)) missing.push(`${t}（工作区测试未列入 requires.tests）`);
	for (const t of listedTests) if (!actualTests.includes(t)) missing.push(`${t}（requires.tests 列了不存在的测试）`);
	if (missing.length) throw new Error(missing.join("; "));
});

// 11) git diff --check
check("git diff --check（无空白错误）", () => {
	const r = spawnSync("git", ["diff", "--check"], { cwd: ROOT, encoding: "utf8" });
	if (r.status !== 0) throw new Error((r.stdout || "") + (r.stderr || ""));
});

console.log("");
await runChecks();

async function runChecks() {
	for (const c of checks) {
		try {
			await c();
		} catch (e) {
			failures.push(e.message);
			console.error(`  [X]  ${e.message}`);
		}
	}
	if (failures.length) {
		console.error(`\n✗ 检查失败 ${failures.length}/${checks.length}:`);
		for (const f of failures) console.error(`   - ${f}`);
		process.exit(1);
	}
	console.log(`\n✓ 全部通过 ${checks.length}/${checks.length}`);
}

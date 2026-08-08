#!/usr/bin/env node
/**
 * 3C Helper 初始化向导
 *
 * 交互式引导用户配置店铺信息，生成 config/stores.local.json（本地实例数据，git 忽略，不入库）。
 * 仓库内的 config/stores.json 仅为无真实标识的示例模板（tracked），真实配置一律写本地文件。
 * 客户交付时运行：node scripts/init.mjs
 *
 * 配置完成后，所有店铺相关环节（认领、编辑、店铺匹配）自动读取 stores.local.json。
 */
import { createInterface } from "node:readline";
import { writeFileSync, readFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
// 测试可注入：INIT_PROJECT_DIR / INIT_CONFIG_PATH（默认 = 本仓库实例路径）
const PROJECT = process.env.INIT_PROJECT_DIR ? resolve(process.env.INIT_PROJECT_DIR) : dirname(__dirname);
const CONFIG_PATH = process.env.INIT_CONFIG_PATH ? resolve(process.env.INIT_CONFIG_PATH) : join(PROJECT, "config", "stores.local.json");

// 用 line 事件读取，兼容 TTY 和管道输入
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lineQueue = [];
let lineResolve = null;

rl.on("line", (line) => {
	const trimmed = line.trim();
	if (lineResolve) {
		const r = lineResolve;
		lineResolve = null;
		r(trimmed);
	} else {
		lineQueue.push(trimmed);
	}
});

function ask(prompt) {
	process.stdout.write(prompt);
	return new Promise((resolve) => {
		if (lineQueue.length > 0) {
			resolve(lineQueue.shift());
		} else {
			lineResolve = resolve;
		}
	});
}

async function askStores() {
	const stores = [];

	// 如果已有本地实例配置，显示并问是否追加（模板 config/stores.json 不导入，仅为示例）
	if (existsSync(CONFIG_PATH)) {
		try {
			const existing = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
			if (Array.isArray(existing) && existing.length > 0) {
				console.log(`\n📋 当前已有 ${existing.length} 家店铺配置（config/stores.local.json）：`);
				for (const s of existing) {
					console.log(`  · ${s.name}（idStr: ${s.shopIdStr}）`);
				}
				const append = await ask("\n保留现有配置并追加新店铺？(y/n): ");
				if (append.toLowerCase() === "y") {
					stores.push(...existing);
				}
			}
		} catch {}
	}

	let idx = stores.length;
	while (true) {
		idx++;
		console.log(`\n第 ${idx} 家店铺：`);
		const name = await ask("  店铺名称（如 潮殼）: ");
		if (!name) {
			console.log("  ⚠️ 名称不能为空，跳过");
			continue;
		}

		let shopIdStr = "";
		while (true) {
			shopIdStr = await ask("  店小秘 idStr（认领接口用，纯数字，如 12345678）: ");
			if (!shopIdStr) {
				console.log("  ⚠️ idStr 不能为空，跳过");
				break;
			}
			if (/^\d{4,}$/.test(shopIdStr.trim())) {
				shopIdStr = shopIdStr.trim();
				if (stores.some((s) => String(s.shopIdStr).trim() === shopIdStr)) {
					console.log("  ⚠️ 该 idStr 已存在，必须唯一，请重新输入");
					continue;
				}
				break;
			}
			console.log("  ⚠️ idStr 必须为纯数字（示例/占位值不能用于真实任务），请重新输入");
		}
		if (!shopIdStr) continue;

		let discountId = "";
		while (true) {
			discountId = (await ask("  折扣活动 ID（纯数字，必填）: ")).trim();
			if (/^\d+$/.test(discountId)) break;
			console.log("  ⚠️ 折扣活动 ID 必须为非空纯数字（v0.2.1 起必填），请重新输入");
		}

		const descriptionFile = await ask(
			`  描述文案文件路径（默认 knowledge/defaults/descriptions/${name}.md）: `,
		);
		const descPath = descriptionFile || `knowledge/defaults/descriptions/${name}.md`;

		const keywordsStr = await ask("  匹配关键词（逗号分隔，如 磁吸,支架,防摔）: ");
		const keywords = keywordsStr
			? keywordsStr.split(/[，,]/).map((k) => k.trim()).filter(Boolean)
			: [];

		stores.push({
			name,
			shopIdStr,
			discountId,
			descriptionFile: descPath,
			keywords,
		});

		const more = await ask("\n继续添加店铺？(y/n): ");
		if (more.toLowerCase() !== "y") break;
	}

	return stores;
}

async function main() {
	console.log("🛍  3C Helper 初始化向导");
	console.log("━━━━━━━━━━━━━━━━━━━━");
	console.log("配置店铺信息（认领/编辑/店铺匹配都会用到）");
	console.log("每家店铺需要：名称、店小秘 idStr、折扣活动 ID、描述文案文件、匹配关键词");
	console.log("⚠️ 配置写入 config/stores.local.json（本机实例数据，git 忽略，绝不入库）\n");

	const stores = await askStores();

	if (stores.length === 0) {
		console.log("\n⚠️ 未配置任何店铺，已退出。");
		rl.close();
		return;
	}

	// issue 6：全部校验通过后才写入；失败保证旧 config 字节不变（先校验 → 后原子写）
	const problems = [];
	for (const s of stores) {
		const p = join(PROJECT, s.descriptionFile);
		if (!existsSync(p)) problems.push(`  · ${s.name}: ${s.descriptionFile}（不存在）`);
		else if (readFileSync(p, "utf8").trim().length === 0) problems.push(`  · ${s.name}: ${s.descriptionFile}（内容为空）`);
	}
	if (problems.length > 0) {
		console.log("\n❌ 以下校验未通过，未写入配置（旧 config/stores.local.json 保持原样）：");
		for (const x of problems) console.log(x);
		console.log("  请修复后重新运行 init.mjs");
		rl.close();
		process.exit(1);
	}

	// 原子写入：先写 tmp 再 rename 替换；失败删除 tmp 并保证旧文件不变
	const configDir = dirname(CONFIG_PATH);
	if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true });
	const tmpPath = CONFIG_PATH + ".tmp";
	writeFileSync(tmpPath, JSON.stringify(stores, null, 2) + "\n");
	try {
		renameSync(tmpPath, CONFIG_PATH);
	} catch (e) {
		try { unlinkSync(tmpPath); } catch { /* tmp 清理尽力而为 */ }
		console.error(`\n❌ 写入失败（旧 config/stores.local.json 保持原样）: ${e.message}`);
		rl.close();
		process.exit(1);
	}

	console.log("\n━━━━━━━━━━━━━━━━━━━━");
	console.log(`✅ 已生成 config/stores.local.json（${stores.length} 家店铺，原子写入）`);
	for (const s of stores) {
		console.log(`  · ${s.name}（idStr: ${s.shopIdStr}）`);
	}

	console.log("\n✅ 初始化完成（店铺配置已通过唯一 idStr/数字折扣/非空描述文案校验），可开始任务。");
	rl.close();
}

main();

#!/usr/bin/env node
/**
 * 3C Helper 初始化向导
 *
 * 交互式引导用户配置店铺信息，生成 config/stores.json。
 * 客户交付时运行：node scripts/init.mjs
 *
 * 配置完成后，所有店铺相关环节（认领、编辑、店铺匹配）自动读取此配置。
 */
import { createInterface } from "node:readline";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT = dirname(__dirname);
const CONFIG_PATH = join(PROJECT, "config", "stores.json");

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

	// 如果已有配置，显示并问是否追加
	if (existsSync(CONFIG_PATH)) {
		try {
			const existing = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
			if (Array.isArray(existing) && existing.length > 0) {
				console.log(`\n📋 当前已有 ${existing.length} 家店铺配置：`);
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

		const shopIdStr = await ask("  店小秘 idStr（认领接口用，如 3433948）: ");
		if (!shopIdStr) {
			console.log("  ⚠️ idStr 不能为空，跳过");
			continue;
		}

		const discountId = await ask("  折扣活动 ID（如 482616059375847，不知道先留空）: ");

		const descriptionFile = await ask(
			`  描述文案文件路径（默认 knowledge/defaults/descriptions/${name}.md）: `,
		);
		const descPath = descriptionFile || `knowledge/defaults/descriptions/${name}.md`;

		const keywordsStr = await ask("  匹配关键词（逗号分隔，如 磁吸,支架,防摔）: ");
		const keywords = keywordsStr
			? keywordsStr.split(/[，,]/).map((k) => k.trim()).filter(Boolean)
			: [];

		stores.push({ name, shopIdStr, discountId: discountId || "", descriptionFile: descPath, keywords });

		const more = await ask("\n继续添加店铺？(y/n): ");
		if (more.toLowerCase() !== "y") break;
	}

	return stores;
}

async function main() {
	console.log("🛍  3C Helper 初始化向导");
	console.log("━━━━━━━━━━━━━━━━━━━━");
	console.log("配置店铺信息（认领/编辑/店铺匹配都会用到）");
	console.log("每家店铺需要：名称、店小秘 idStr、折扣活动 ID、描述文案文件、匹配关键词\n");

	const stores = await askStores();

	if (stores.length === 0) {
		console.log("\n⚠️ 未配置任何店铺，已退出。");
		rl.close();
		return;
	}

	// 确保 config 目录存在
	const configDir = dirname(CONFIG_PATH);
	if (!existsSync(configDir)) mkdirSync(configDir, { recursive: true });

	writeFileSync(CONFIG_PATH, JSON.stringify(stores, null, 2) + "\n");

	console.log("\n━━━━━━━━━━━━━━━━━━━━");
	console.log(`✅ 已生成 config/stores.json（${stores.length} 家店铺）`);
	for (const s of stores) {
		console.log(`  · ${s.name}（idStr: ${s.shopIdStr}）`);
	}

	// 检查描述文案文件是否存在
	const missing = stores.filter((s) => !existsSync(join(PROJECT, s.descriptionFile)));
	if (missing.length > 0) {
		console.log("\n⚠️ 以下描述文案文件不存在，请创建后再开始任务：");
		for (const s of missing) {
			console.log(`  · ${s.descriptionFile}`);
		}
	}

	console.log("\n✅ 初始化完成，可开始任务。");
	rl.close();
}

main();

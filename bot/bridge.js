#!/usr/bin/env node
/**
 * 3C Helper — Telegram bot 桥
 *
 * 职责（纯传话 + 回调分发，不解析语义）：
 * 1. 长轮询接收用户消息 → 校验白名单 → 触发 collector 任务（pi-reactor emit）
 * 2. 处理按钮回调（callback_query）：重试 / 继续 / 已登录 / 反馈
 * 3. 反馈写入 experience.md（偏好沉淀）
 *
 * 运行：node bot/bridge.js（常驻进程）
 */
import { readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Windows 下 execFile 调 .cmd 需 shell:true
const exec = (cmd, args) =>
	promisify(execFile)(cmd, args, process.platform === "win32" ? { shell: true } : {});
const HOME = homedir();
const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT = dirname(__dirname); // 本文件在 bot/ 下，上一级即项目根
const REACTOR = join(HOME, ".pi", "agent", "npm", "node_modules", ".bin", "pi-reactor");
const PREFLIGHT = join(PROJECT, "ops", "preflight.sh");
const MAX_BATCH = 10; // 单批次最大件数
const DAILY_TOKEN_WARN = 50_000_000; // 日 token 告警阈值
const DAILY_TOKEN_HARD = 100_000_000; // 日 token 硬上限

// ---- 跨平台 session 目录探测 ----
// pi 把项目路径的分隔符替换为 -（Mac: /Users/xx → --Users-xx--）
// Windows 下 \ 和 : 的编码不同，先构造候选再扫描兜底
function getSessionDir() {
	const sessionsRoot = join(HOME, ".pi", "agent", "sessions");
	if (!existsSync(sessionsRoot)) return null;
	const encoded = PROJECT.replace(/[/\\]/g, "-").replace(/:/g, "-");
	for (const c of [`-${encoded}-`, `--${encoded}--`, `-${encoded}--`, `--${encoded}-`]) {
		if (existsSync(join(sessionsRoot, c))) return join(sessionsRoot, c);
	}
	// 扫描兜底：按项目名匹配，最具体的优先
	const projectName = PROJECT.split(/[/\\]/).pop();
	const dirs = readdirSync(sessionsRoot, { withFileTypes: true })
		.filter((d) => d.isDirectory() && d.name.includes(projectName))
		.map((d) => d.name)
		.sort((a, b) => b.length - a.length);
	return dirs.length ? join(sessionsRoot, dirs[0]) : null;
}

// ---- 配置读取 ----
function readJson(p) {
	try {
		return JSON.parse(readFileSync(p, "utf8"));
	} catch {
		return null;
	}
}
const cred = readJson(join(HOME, ".pi-reactor", "credentials.json"));
const sinks = readJson(join(HOME, ".pi-reactor", "sinks.json"));
const TOKEN = cred?.telegram?.botToken;
const CHAT_ID = Object.values(sinks?.sinks ?? {}).find((s) => s?.kind === "telegram")?.chatId;
if (!TOKEN || !CHAT_ID) {
	console.error("无法读取 bot token 或 chatId，退出");
	process.exit(1);
}
const API = `https://api.telegram.org/bot${TOKEN}`;

// ---- Telegram API ----
async function api(method, body) {
	try {
		const r = await fetch(`${API}/${method}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		return await r.json();
	} catch (e) {
		return { ok: false, description: String(e) };
	}
}

// ---- 队列状态 ----
async function isBusy() {
	try {
		const { stdout } = await exec(REACTOR, ["status"]);
		const m = stdout.match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
		return m ? Number(m[2]) > 0 : false;
	} catch {
		return false;
	}
}

// ---- 前置门禁 ----
async function preflight() {
	try {
		const { stdout, exitCode } = await exec("bash", [PREFLIGHT]);
		if (exitCode === 0) return { ok: true };
		return JSON.parse(stdout.trim());
	} catch (e) {
		return { ok: false, errors: [`前置检查脚本执行失败: ${String(e.message).slice(0, 100)}`] };
	}
}

// ---- 今日 token 消耗 ----
async function getTodayTokens() {
	try {
		const { stdout } = await exec(REACTOR, ["status"]);
		const m = stdout.match(/(\d+)\s+tokens/);
		return m ? Number(m[1]) : 0;
	} catch {
		return 0;
	}
}

// ---- 系统健康检查（用户可查询）----
async function getSystemHealth() {
	const pf = await preflight();
	const tokens = await getTodayTokens();
	const tokenM = (tokens / 1_000_000).toFixed(1);
	let chrome = "❓", reactor = "❓", bridge = "✅（自身）";
	try {
		const r = await fetch(`http://localhost:9222/json/version`);
		const j = await r.json();
		chrome = `✅ ${j.Browser ?? "?"}`;
	} catch { chrome = "🔴 不可达"; }
	try {
		await exec(REACTOR, ["status"]); reactor = "✅ 运行中";
	} catch { reactor = "🔴 不可达"; }
	const tokenStatus = tokens > DAILY_TOKEN_HARD ? "🔴 硬上限" : tokens > DAILY_TOKEN_WARN ? "⚠️ 接近上限" : "✅ 正常";
	return `🏥 系统健康检查
──────────
🖥 Chrome: ${chrome}
⚙️ Reactor: ${reactor}
🤖 Bridge: ${bridge}
📊 今日 Token: ${tokenM}M（${tokenStatus}）
${pf.ok ? "✅ 前置检查通过" : "⚠️ 前置检查未通过：\n" + (pf.errors || []).map((e) => `  • ${e}`).join("\n")}
──────────
发指令即可开始任务`;
}

// ---- 触发任务 ----
async function emitTask(taskText) {
	await exec(REACTOR, ["emit", "--agent", "collector", "--task", taskText, "--notify", "telegram"]);
}

function buildTask(userText) {
	return (
		`用户通过 Telegram 发出指令：${userText}\n` +
		`请按 AGENTS.md 任务模型判断任务类型（更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N / 清理采集失败项）并执行，按报告规范输出（Markdown 卡片 + emoji 状态）。先读 experience.md 与 knowledge/。\n` +
		`【强制约束】单批次不超过 ${MAX_BATCH} 件。如果用户要求 N>${MAX_BATCH}，只做第一批 ${MAX_BATCH} 件并在报告中说明剩余数量。`
	);
}

// ---- 反馈沉淀 ----
function appendFeedback(text) {
	try {
		const fp = join(PROJECT, "experience.md");
		const content = readFileSync(fp, "utf8");
		const marker = "## 人工干预记录";
		const line = `- ${new Date().toISOString().slice(0, 10)} 用户反馈：${text}（bot 桥记录）`;
		if (content.includes(marker)) {
			const idx = content.indexOf(marker);
			const nextSection = content.indexOf("\n## ", idx + marker.length);
			const at = nextSection === -1 ? content.length : nextSection;
			writeFileSync(fp, content.slice(0, at) + line + "\n" + content.slice(at));
		} else {
			appendFileSync(fp, `\n## 人工干预记录\n${line}\n`);
		}
	} catch (e) {
		console.error("反馈写入失败:", e.message);
	}
}

// ---- 任务状态查询（掌控感：用户随时可问"进度？"）----
async function getTaskStatus() {
	try {
		const { stdout } = await exec(REACTOR, ["status"]);
		const m = stdout.match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
		const running = m ? Number(m[2]) : 0;
		if (!running) {
			return "✅ 当前无任务在执行。\n发指令即可开始：\n\"采集 20\" \"更新趋势\" \"认领编辑 10\" \"今天完成 100 个认领\"";
		}
		const dir = getSessionDir();
		if (!dir) return "🔧 任务执行中（无法定位日志目录）";
		const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
		const latest = files[0];
		if (!latest) return "🔧 任务执行中（无法读取日志）";
		const lines = readFileSync(join(dir, latest), "utf8").trim().split("\n");
		// 提取最近的思考（thinking）与业务文本（过滤技术噪音）
		const thinks = [];
		const texts = [];
		for (let i = lines.length - 1; i >= 0 && (thinks.length < 1 || texts.length < 2); i--) {
			try {
				const d = JSON.parse(lines[i]);
				const content = d?.message?.content;
				if (Array.isArray(content)) {
					for (const c of content) {
						if (c?.type === "thinking" && c.text?.trim() && thinks.length < 1) {
							thinks.push(c.text.trim().slice(0, 200));
						} else if (c?.type === "text" && c.text?.trim() && texts.length < 2) {
							const t = c.text.trim();
							if (t.length < 15) continue;
							if (/Script ran|Latest page snapshot|^```|^\{"|^uid=|Snapshot of/.test(t)) continue;
							texts.push(t.slice(0, 130));
						}
					}
				}
			} catch { /* 跳过坏行 */ }
		}
		// 尝试读 current_task.json 的结构化进度（仅 running 状态显示，避免旧数据误导）
		let progressLine = "";
		try {
			const ct = JSON.parse(readFileSync(join(PROJECT, "current_task.json"), "utf8"));
			if (ct?.type && ct?.status === "running") {
				const nameMap = { trend_update: "更新趋势", collect: "选品采集", claim_edit: "认领编辑", full_goal: "完整目标", sourcing: "选品采集" };
				progressLine = `📊 ${nameMap[ct.type] ?? ct.type} ${ct.progress ?? 0}/${ct.target ?? "?"}\n`;
			}
		} catch {}
		const thinkLine = thinks.length ? `🧠 正在思考：${thinks[0]}\n` : "";
		const recent = texts.length ? "• " + texts.join("\n• ") : "（正在处理页面，稍后再问）";
		return `🔧 任务执行中…\n${progressLine}${thinkLine}📈 最近进展：\n${recent}\n\n（完成后自动推送报告）`;
	} catch (e) {
		return `⚠️ 查询失败：${String(e.message).slice(0, 100)}`;
	}
}

// ---- 任务看板（随时查"谁在干活"）----
async function getTaskBoard() {
	try {
		const { stdout: statusOut } = await exec(REACTOR, ["status"]);
		const qm = statusOut.match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
		const pending = qm ? Number(qm[1]) : 0;
		const running = qm ? Number(qm[2]) : 0;
		const { stdout: runsOut } = await exec(REACTOR, ["runs", "--limit", "6"]);
		const lines = runsOut.trim().split("\n").filter(Boolean);
		const parse = (l) => {
			const m = l.match(/^(live|ok|failed|interrupted)\s+#(\d+)\s+(\S+)\s+(\S+)(?:\s+\((running\s+([^)]+)|(\d+)t)\))?/);
			if (!m) return null;
			return { state: m[1], job: m[2], agent: m[3], time: m[4], dur: m[6] || (m[7] ? `${m[7]}t` : "") };
		};
		const items = lines.map(parse).filter(Boolean);
		const typeNames = { trend_update: "趋势", collect: "采集", claim_edit: "认领编辑", full_goal: "完整目标", sourcing: "采集" };
		let out = "📋 任务看板\n";
		out += running > 0 ? `🔧 执行中：${running} 个\n` : "✅ 空闲：当前无任务执行\n";
		if (pending > 0) out += `⏳ 排队中：${pending} 个\n`;
		out += "──────────\n";
		for (const it of items) {
			const icon = it.state === "live" ? "🔧" : it.state === "ok" ? "✅" : "❌";
			out += `${icon} #${it.job} ${it.agent} ${it.state === "live" ? `运行中(${it.dur})` : it.dur ? `${it.dur}` : it.state} · ${it.time}\n`;
		}
		out += "──────────\n发「进度」看正在执行的任务细节；直接发指令派新任务（忙时会排队/拒绝）";
		return out;
	} catch (e) {
		return `⚠️ 看板查询失败：${String(e.message).slice(0, 100)}`;
	}
}

// ---- 消息处理 ----
async function handleText(chatId, text) {
	if (chatId !== CHAT_ID) {
		console.log(`忽略未授权消息 from ${chatId}`);
		return;
	}
	if (/^(进度|进展|状态|在干嘛|干嘛呢|progress|status)/i.test(text.trim())) {
		await api("sendMessage", { chat_id: chatId, text: await getTaskStatus() });
		return;
	}
	if (/^(任务|看板|谁在干活|队列|board|tasks?$)/i.test(text.trim())) {
		await api("sendMessage", { chat_id: chatId, text: await getTaskBoard() });
		return;
	}
	if (/^(系统|健康|健康检查|health|system|体检)/i.test(text.trim())) {
		await api("sendMessage", { chat_id: chatId, text: await getSystemHealth() });
		return;
	}
	if (await isBusy()) {
		await api("sendMessage", { chat_id: chatId, text: "🔧 有任务正在执行中，完成后我会推送报告，请稍后再发指令。" });
		return;
	}

	// ① 前置门禁：检查环境
	const pf = await preflight();
	if (!pf.ok) {
		const errs = (pf.errors || ["未知错误"]).map((e) => `• ${e}`).join("\n");
		await api("sendMessage", {
			chat_id: chatId,
			text: `🚧 环境检查未通过，任务未启动：\n${errs}\n\n请修复后重试，或发「系统」查看详细状态。`,
		});
		return;
	}

	// ② 日 Token 预算检查
	const todayTokens = await getTodayTokens();
	if (todayTokens > DAILY_TOKEN_HARD) {
		await api("sendMessage", {
			chat_id: chatId,
			text: `🔴 今日 Token 已达硬上限（${(todayTokens / 1_000_000).toFixed(0)}M），拒绝新任务。\n明天自动重置，或联系管理员手动重置。`,
		});
		return;
	}
	let tokenWarning = "";
	if (todayTokens > DAILY_TOKEN_WARN) {
		tokenWarning = `\n⚠️ 今日已消耗 ${(todayTokens / 1_000_000).toFixed(0)}M tokens，注意控制。`;
	}

	// ③ 批量限制提示
	const numMatch = text.match(/(\d+)/);
	let batchWarning = "";
	if (numMatch && Number(numMatch[1]) > MAX_BATCH) {
		batchWarning = `\n📌 目标 ${numMatch[1]} 件超过单批次上限 ${MAX_BATCH}，本批先做 ${MAX_BATCH} 件，完成后可发「继续」补齐。`;
	}

	await api("sendMessage", { chat_id: chatId, text: `✅ 环境检查通过，任务已启动。${batchWarning}${tokenWarning}` });
	try {
		await emitTask(buildTask(text));
		console.log(`[${new Date().toISOString()}] 已触发任务: ${text.slice(0, 80)}`);
	} catch (e) {
		await api("sendMessage", { chat_id: chatId, text: `❌ 任务启动失败：${String(e.message).slice(0, 200)}` });
	}
}

// ---- 回调处理 ----
async function handleCallback(chatId, callbackId, data) {
	await api("answerCallbackQuery", { callback_query_id: callbackId, text: "收到" });
	if (chatId !== CHAT_ID) return;

	if (data === "feedback:good" || data === "feedback:bad") {
		appendFeedback(data === "good" ? "👍 满意" : "👎 有问题");
		await api("sendMessage", { chat_id: chatId, text: "📝 反馈已记录，会用于优化后续执行。" });
		return;
	}
	if (data === "logged_in") {
		await api("sendMessage", { chat_id: chatId, text: "👌 已记录。请重新发送指令继续（如「认领编辑 10」「继续采集」）。" });
		return;
	}
	if (data === "retry" || data === "continue") {
		if (await isBusy()) {
			await api("sendMessage", { chat_id: chatId, text: "🔧 有任务正在执行中，请稍后再试。" });
			return;
		}
		// 前置门禁
		const pf = await preflight();
		if (!pf.ok) {
			const errs = (pf.errors || ["未知错误"]).map((e) => `• ${e}`).join("\n");
			await api("sendMessage", { chat_id: chatId, text: `🚧 环境检查未通过：\n${errs}\n\n请修复后重试。` });
			return;
		}
		const taskText =
			data === "continue"
				? "继续执行上一个任务并补齐至目标数（参照 reports.md 最近报告的实际与目标）"
				: "重试最近一次任务（参照 reports.md 最近报告的任务类型与目标，重新执行）";
		await api("sendMessage", { chat_id: chatId, text: "✅ 已重新启动任务。" });
		try {
			await emitTask(taskText);
		} catch (e) {
			await api("sendMessage", { chat_id: chatId, text: `❌ 失败：${String(e.message).slice(0, 200)}` });
		}
	}
}

// ---- 长轮询（串行循环，避免并发 getUpdates 冲突）----
const OFFSET_FILE = join(HOME, ".pi-reactor", "bot-offset.txt");
let offset = (() => {
	try {
		return Number(readFileSync(OFFSET_FILE, "utf8")) || 0;
	} catch {
		return 0;
	}
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function poll() {
	try {
		const r = await fetch(
			`${API}/getUpdates?timeout=25&offset=${offset}&allowed_updates=${encodeURIComponent('["message","callback_query"]')}`,
		);
		const j = await r.json();
		if (!j.ok) {
			console.error(new Date().toISOString(), "getUpdates error:", j.description);
			return;
		}
		for (const u of j.result || []) {
			offset = Math.max(offset, u.update_id + 1);
			try {
				if (u.message?.text) {
					await handleText(u.message.chat.id, u.message.text);
				} else if (u.callback_query) {
					await handleCallback(
						u.callback_query.message?.chat?.id,
						u.callback_query.id,
						u.callback_query.data ?? "",
					);
				}
			} catch (e) {
				console.error("处理 update 失败:", e.message);
			}
		}
		if (j.result?.length) {
			try {
				writeFileSync(OFFSET_FILE, String(offset));
			} catch {}
		}
	} catch (e) {
		console.error(new Date().toISOString(), "poll error:", e.message);
	}
}

console.log(`bot bridge 启动 | chatId 白名单: ${CHAT_ID} | offset: ${offset}`);
(async () => {
	while (true) {
		await poll();
		await sleep(300);
	}
})();

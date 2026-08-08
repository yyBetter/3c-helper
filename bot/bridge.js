#!/usr/bin/env node
/**
 * 3C Helper — Telegram bot 桥（v2：HTML 富消息 + 表情反应）
 *
 * 职责（纯传话 + 回调分发，不解析语义）：
 * 1. 长轮询接收用户消息 → 校验白名单 → 表情反应确认 → 触发 collector 任务（pi-reactor emit）
 * 2. 处理按钮回调（callback_query）：已登录后继续
 * 3. 反馈写入 experience.md（偏好沉淀）
 * 4. 所有消息使用 HTML parse_mode，手机端富文本渲染
 *
 * 运行：node bot/bridge.js（常驻进程）
 */
import { readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
	esc,
	confirmTpl,
	rejectTpl,
	statusQueryTpl,
	boardTpl,
	healthTpl,
	alertTpl,
	fmtTokens,
	fmtTime,
} from "./format.js";

// Windows 下 execFile 调 .cmd 需 shell:true
const exec = (cmd, args) =>
	promisify(execFile)(cmd, args, process.platform === "win32" ? { shell: true } : {});
const HOME = homedir();
const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT = dirname(__dirname);
const REACTOR = join(HOME, ".pi", "agent", "npm", "node_modules", ".bin", "pi-reactor");
const PREFLIGHT = join(PROJECT, "ops", "preflight.sh");
const CHAT_LOG = join(PROJECT, "ops", "telegram-chat.log"); // 对话日志（复盘用）

// ---- 对话日志：记录 Telegram 消息（用户指令 + 机器人回复），可复盘 ----
function logChat(direction, text) {
	try {
		appendFileSync(CHAT_LOG, `${new Date().toISOString()} [${direction}] ${String(text).slice(0, 300).replace(/\n/g, " ")}\n`);
	} catch {}
}
const MAX_BATCH = 10;
const DAILY_TOKEN_WARN = 50_000_000;
const DAILY_TOKEN_HARD = 100_000_000;

// ---- 跨平台 session 目录探测 ----
function getSessionDir() {
	const sessionsRoot = join(HOME, ".pi", "agent", "sessions");
	if (!existsSync(sessionsRoot)) return null;
	const encoded = PROJECT.replace(/[/\\]/g, "-").replace(/:/g, "-");
	for (const c of [`-${encoded}-`, `--${encoded}--`, `-${encoded}--`, `--${encoded}-`]) {
		if (existsSync(join(sessionsRoot, c))) return join(sessionsRoot, c);
	}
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

/**
 * 对用户消息打 emoji 反应
 * @param {number} chatId
 * @param {number} messageId
 * @param {string} emoji — Telegram 支持的表情（失败静默忽略）
 */
async function react(chatId, messageId, emoji) {
	try {
		await fetch(`${API}/setMessageReaction`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				chat_id: chatId,
				message_id: messageId,
				reaction: [{ type: "emoji", emoji }],
			}),
		});
	} catch { /* 反应失败不影响主流程 */ }
}

/**
 * 发 HTML 消息（parse_mode 固定 HTML）
 */
async function sendHtml(chatId, text, extra = {}) {
	logChat("🤖", text);
	return api("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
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
		// execFile 在非零退出码时抛异常；真正的错误 JSON 在 e.stdout
		try {
			const parsed = JSON.parse(String(e.stdout ?? "").trim());
			if (parsed?.errors) return parsed;
		} catch {}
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

// ---- 系统健康检查 ----
async function getSystemHealth() {
	const pf = await preflight();
	const tokens = await getTodayTokens();
	const tokenStr = fmtTokens(tokens);
	let chrome = "❓", reactor = "✅ <b>运行中</b>";
	try {
		const r = await fetch(`http://localhost:9222/json/version`);
		const j = await r.json();
		chrome = `✅ <b>正常</b> (${esc(j.Browser ?? "?")})`;
	} catch {
		chrome = "🔴 <b>不可达</b>";
	}
	try {
		await exec(REACTOR, ["status"]);
	} catch {
		reactor = "🔴 <b>不可达</b>";
	}
	const tokenStatus =
		tokens > DAILY_TOKEN_HARD ? "🔴 硬上限"
		: tokens > DAILY_TOKEN_WARN ? "⚠️ 接近上限"
		: "✅ 正常";
	return healthTpl({
		chrome,
		reactor,
		tokens: tokenStr,
		tokenStatus,
		preflightOk: pf.ok,
		preflightErrors: pf.errors,
	});
}

// ---- 触发任务 ----
async function emitTask(taskText) {
	await exec(REACTOR, ["emit", "--agent", "collector", "--task", taskText, "--notify", "telegram"]);
}

function buildTask(userText) {
	return (
		`用户通过 Telegram 发出指令：${userText}\n` +
		`请按 AGENTS.md 任务模型判断任务类型（更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N / 清理采集失败项）并执行，按报告规范输出（Markdown 卡片 + emoji 状态）。先读 experience.md 与 knowledge/。\n` +
		`【强制约束】单批次不超过 ${MAX_BATCH} 件。如果用户要求 N>${MAX_BATCH}，只做第一批 ${MAX_BATCH} 件并在报告中说明剩余数量。\n` +
		`【最终输出约束】任务结束时：完整报告必须通过 progress_notify（mode=report）推送给用户；你的最终回复（会作为任务通知再次推送到 Telegram）只写一行简短摘要（≤80 字，如「✅ 认领编辑完成 4/8，报告已推送」），不要重复报告全文，避免用户收到两条重复消息。`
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

// ---- 任务状态查询 ----
// 读 current_task.json 提取当前任务信息（类型/进度/目标/耗时），供状态查询与忙时拒绝复用
// D3 修复：加 fileStatus 字段（running/completed/unreadable/missing），防止读到半截 JSON 时误判为"无任务"
async function currentTaskInfo() {
	const info = { taskType: null, progress: null, target: null, startTime: null, elapsedMin: null, fileStatus: "missing" };
	try {
		const raw = readFileSync(join(PROJECT, "current_task.json"), "utf8");
		const ct = JSON.parse(raw);
		info.fileStatus = ct?.status === "running" ? "running" : "completed";
		if (ct?.type && ct?.status === "running") {
			const nameMap = { trend_update: "更新趋势", collect: "选品采集", claim_edit: "认领编辑", claim_edit_verify: "认领编辑", full_goal: "完整目标", sourcing: "选品采集" };
			info.taskType = nameMap[ct.type] ?? ct.type;
			info.progress = ct.progress ?? null;
			info.target = ct.target ?? null;
			// ⚠️ 2026-08-07 修复：文件字段是 started_at（下划线），原读 startedAt 永远拿不到
			if (ct.started_at) {
				info.startTime = fmtTime(ct.started_at);
				info.elapsedMin = Math.round((Date.now() - new Date(ct.started_at).getTime()) / 60000);
			}
		}
	} catch {
		// JSON 解析失败 = 文件可能正在写入（半截），标记为 unreadable 而非"无任务"
		info.fileStatus = "unreadable";
	}
	return info;
}

async function getTaskStatus() {
	try {
		const { stdout } = await exec(REACTOR, ["status"]);
		const m = stdout.match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
		const running = m ? Number(m[2]) : 0;

		// 尝试读 current_task.json 的结构化进度
		const ci = await currentTaskInfo();
		const { taskType, progress, target, startTime, elapsedMin } = ci;

		// 读最近日志获取进展文本
		const dir = getSessionDir();
		let recentTexts = [];
		if (dir) {
			const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
			const latest = files[0];
			if (latest) {
				const lines = readFileSync(join(dir, latest), "utf8").trim().split("\n");
				for (let i = lines.length - 1; i >= 0 && recentTexts.length < 2; i--) {
					try {
						const d = JSON.parse(lines[i]);
						const content = d?.message?.content;
						if (Array.isArray(content)) {
							for (const c of content) {
								if (c?.type === "text" && c.text?.trim()) {
									const t = c.text.trim();
									if (t.length < 15) continue;
									if (/Script ran|Latest page snapshot|^```|^\{"|^uid=|Snapshot of/.test(t)) continue;
									recentTexts.push(t.slice(0, 130));
								}
							}
						}
					} catch { /* skip */ }
				}
			}
		}
		return statusQueryTpl({ running: true, taskType, progress, target, startTime, elapsedMin, recentTexts });
	} catch (e) {
		return `⚠️ 查询失败：<code>${esc(String(e.message).slice(0, 100))}</code>`;
	}
}

// ---- 任务看板 ----
async function getTaskBoard() {
	try {
		const { stdout: statusOut } = await exec(REACTOR, ["status"]);
		const qm = statusOut.match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
		const pending = qm ? Number(qm[1]) : 0;
		const running = qm ? Number(qm[2]) : 0;
		const { stdout: runsOut } = await exec(REACTOR, ["runs", "--limit", "6"]);
		const lines = runsOut.trim().split("\n").filter(Boolean);
		const parse = (l) => {
			// 实测格式（2026-08-07）：
			//   ok   #33 collector 2954619t  2026-08-07T07:54:03.732Z  <sid>
			//   intr #34 collector 2026-08-07T08:22:55.349Z  <sid>   （中断行无 token，下一行为错误详情）
			const m = l.match(/^(live|ok|failed|interrupted|intr)\s+#(\d+)\s+(\S+)\s+(?:\(running\s+([^)]+)\)|(\d+)t\s+)?(\S+)?/);
			if (!m) return null;
			return { state: m[1] === "intr" ? "interrupted" : m[1], job: m[2], agent: m[3], time: m[6], dur: m[4] || (m[5] ? `${m[5]}t` : "") };
		};
		const items = lines.map(parse).filter(Boolean);
		return boardTpl({ running, pending, items });
	} catch (e) {
		return `⚠️ 看板查询失败：<code>${esc(String(e.message).slice(0, 100))}</code>`;
	}
}

// ─── 表情反应路由 ───

/**
 * 根据用户消息内容选择 emoji 反应
 */
function pickReaction(text, isBusy, preflightFailed) {
	const t = text.trim();
	if (preflightFailed) return "🤔";
	if (isBusy) return "🤷"; // 🤷‍♂️ 可能在某些端不显示，用 🤷
	if (/^(进度|进展|状态|在干嘛|干嘛呢|progress|status)/i.test(t)) return "👀";
	if (/^(任务|看板|谁在干活|队列|board|tasks?$)/i.test(t)) return "👀";
	if (/^(系统|健康|健康检查|health|system|体检)/i.test(t)) return "👀";
	// 默认：收到任务指令
	return "🔥";
}

// ---- 消息处理 ----
async function handleText(chatId, text, messageId) {
	if (chatId !== CHAT_ID) {
		console.log(`忽略未授权消息 from ${chatId}`);
		return;
	}
	logChat("🧑", text);

	// ── 查询类指令 ──
	if (/^(进度|进展|状态|在干嘛|干嘛呢|progress|status)/i.test(text.trim())) {
		await react(chatId, messageId, "👀");
		await sendHtml(chatId, await getTaskStatus());
		return;
	}
	if (/^(任务|看板|谁在干活|队列|board|tasks?$)/i.test(text.trim())) {
		await react(chatId, messageId, "👀");
		await sendHtml(chatId, await getTaskBoard());
		return;
	}
	if (/^(系统|健康|健康检查|health|system|体检)/i.test(text.trim())) {
		await react(chatId, messageId, "👀");
		await sendHtml(chatId, await getSystemHealth());
		return;
	}

	// ── 忙时拒绝（带当前任务信息 + 查询引导）──
	// D3 修复：双居判断 -- isBusy() 主判 + current_task.json 安全网
	// isBusy() 查 reactor 队列；current_task.json 覆盖 emit gap（任务已提交但 reactor 还没开始跑）和文件竞态（读到半截 JSON）
	const ci = await currentTaskInfo();
	const busy = await isBusy();
	if (busy || ci.fileStatus === "running" || ci.fileStatus === "unreadable") {
		await react(chatId, messageId, "🤷");
		await sendHtml(chatId, rejectTpl(ci));
		return;
	}

	// ── 前置门禁 ──
	const pf = await preflight();
	if (!pf.ok) {
		await react(chatId, messageId, "🤔");
		const errs = (pf.errors || ["未知错误"]).map((e) => esc(e)).join("\n");
		await sendHtml(
			chatId,
			alertTpl({
				emoji: "🚧",
				title: "环境检查未通过，任务未启动",
				body: errs,
				hint: "修复后重试，或发「系统」查看详细状态。",
			}),
		);
		return;
	}

	// ── 闲聊过滤（2026-08-07 用户需求）：不像任务的指令不触发任务 ──
	const TASK_RE = /(采集|认领|编辑|趋势|清理|完整目标|上货|补货|采\d|认领\d|编辑\d|目标\s*\d|做\s*\d|来\s*\d)/i;
	if (!TASK_RE.test(text)) {
		await react(chatId, messageId, "🤔");
		await sendHtml(
			chatId,
			"我是任务助手～<b>我能干的活</b>：\n" +
				"📊 更新趋势\n📦 采集 N 件（如「采集 20」）\n✏️ 认领编辑 N 件（如「认领编辑 10」）\n🗑 清理采集失败\n\n" +
				"查询：进度 / 任务 / 系统\n（闲聊我不会触发任务的哦）",
		);
		return;
	}

	// ── Token 预算 ──
	const todayTokens = await getTodayTokens();
	if (todayTokens > DAILY_TOKEN_HARD) {
		await react(chatId, messageId, "🤔");
		await sendHtml(
			chatId,
			alertTpl({
				emoji: "🔴",
				title: "今日 Token 已达硬上限",
				body: `已消耗 ${fmtTokens(todayTokens)}，拒绝新任务。\n明天自动重置，或联系管理员手动重置。`,
			}),
		);
		return;
	}

	// ── 确认 + 启动 ──
	await react(chatId, messageId, "🔥");

	let tokenWarning = "";
	if (todayTokens > DAILY_TOKEN_WARN) {
		tokenWarning = `⚠️ 今日已消耗 <b>${fmtTokens(todayTokens)}</b>，注意控制。`;
	}

	const numMatch = text.match(/(\d+)/);
	let batchWarning = "";
	if (numMatch && Number(numMatch[1]) > MAX_BATCH) {
		batchWarning = `📌 目标 <b>${esc(numMatch[1])}</b> 件超过单批次上限 <b>${MAX_BATCH}</b>，本批先做 <b>${MAX_BATCH}</b> 件，完成后发「继续」补齐。`;
	}

	await sendHtml(chatId, confirmTpl({ taskText: text, batchWarning, tokenWarning }));

	try {
		await emitTask(buildTask(text));
		console.log(`[${new Date().toISOString()}] 已触发任务: ${text.slice(0, 80)}`);
	} catch (e) {
		await sendHtml(
			chatId,
			alertTpl({
				emoji: "❌",
				title: "任务启动失败",
				body: String(e.message).slice(0, 200),
			}),
		);
	}
}

// ---- 回调处理 ----
async function handleCallback(chatId, callbackId, data) {
	await api("answerCallbackQuery", { callback_query_id: callbackId, text: "收到" });
	if (chatId !== CHAT_ID) return;

	if (data === "feedback:good" || data === "feedback:bad") {
		appendFeedback(data === "good" ? "👍 满意" : "👎 有问题");
		await sendHtml(chatId, "📝 <b>反馈已记录</b>，会用于优化后续执行。");
		return;
	}
	if (data === "logged_in") {
		// 用户已处理登录问题，继续任务
		if (await isBusy()) {
			await sendHtml(chatId, rejectTpl());
			return;
		}
		const pf = await preflight();
		if (!pf.ok) {
			const errs = (pf.errors || ["未知错误"]).map((e) => esc(e)).join("\n");
			await sendHtml(
				chatId,
				alertTpl({
					emoji: "🚧",
					title: "环境检查仍未通过",
					body: errs,
					hint: "修复后重试。",
				}),
			);
			return;
		}
		await sendHtml(chatId, confirmTpl({ taskText: "继续上一个任务" }));
		try {
			await emitTask("继续执行上一个任务（参照 reports.md 最近报告的任务类型与目标，从中断处继续）");
		} catch (e) {
			await sendHtml(
				chatId,
				alertTpl({
					emoji: "❌",
					title: "继续失败",
					body: String(e.message).slice(0, 200),
				}),
			);
		}
		return;
	}
}

// ---- 长轮询 ----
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
					await handleText(u.message.chat.id, u.message.text, u.message.message_id);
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

console.log(`bot bridge v2 启动 | chatId 白名单: ${CHAT_ID} | offset: ${offset} | HTML 模式`);

// ---- 自动进度推送（固定间隔，用户硬需求 2026-08-07）----
// 任务运行时每 PROGRESS_INTERVAL_MS 自动推送一条进度（同消息编辑，不刷屏）。
const PROGRESS_INTERVAL_MS = 3 * 60 * 1000; // 3 分钟
const PROGRESS_TTL_MS = 30 * 60 * 1000; // 30 分钟内编辑同一条
const BRIDGE_STATE_FILE = join(HOME, ".pi-reactor", "progress-state-bridge.json");

async function pushAutoProgress() {
	try {
		const busy = await isBusy();
		if (!busy) return; // 无任务不推送
		// 去重：Agent 的 progress_notify 刚发过（60 秒内）则跳过，避免重复消息
		try {
			const st = JSON.parse(readFileSync(join(HOME, ".pi-reactor", "progress-state.json"), "utf8"));
			if (st?.ts && Date.now() - st.ts < 60_000) return;
		} catch {}
		const status = await getTaskStatus();
		if (!status.startsWith("🔧")) return;
		const body = status.replace(/（完成后自动推送报告）/g, "");
		// 统一 HTML 风格 + 写入对话日志（与其它消息一致，避免“不同人在说话”）
		await sendHtml(CHAT_ID, body);
	} catch (e) {
		console.error("自动进度推送失败:", e.message);
	}
}

// ---- 失败诊断：新失败的 run 自动提取错误 + session 尾部推 Telegram ----
let lastRunId = 0;

async function checkFailedRuns() {
	let stdout;
	try { ({ stdout } = await exec(REACTOR, ["runs", "--limit", "5"])); } catch { return; }
	const lines = stdout.split("\n");
	for (let i = 0; i < lines.length; i++) {
		// CLI 输出中断为 intr 简写
		const m = lines[i].match(/^(?:FAIL|failed|interrupted|intr)\s+#(\d+)/);
		if (!m) continue;
		const id = Number(m[1]);
		if (id <= lastRunId) continue;
		// 错误详情：下一行缩进文本，或本行截取
		const detail = lines[i + 1]?.startsWith(" ")
			? lines[i + 1].trim()
			: lines[i].replace(/^FAIL\s+#\d+\s+\S+\s+\S+\s*/, "") || "未知";
		// session 日志尾部：最后几条 Agent 文本动作
		const sid = lines[i].match(/[0-9a-f-]{36}/)?.[0];
		let tail = "";
		if (sid) {
			const dir = getSessionDir();
			// 文件名 = 时间戳_<sid>.jsonl，按 sid 匹配
			const sf = dir && readdirSync(dir).find((f) => f.endsWith(".jsonl") && f.includes(sid));
			if (sf) {
				for (const l of readFileSync(join(dir, sf), "utf8").trim().split("\n").slice(-8).reverse()) {
					if (tail.length > 200) break;
					try {
						for (const c of JSON.parse(l)?.message?.content ?? [])
							if (c?.type === "text" && c.text?.length > 15 && !/^```|Snapshot|uid=|Script ran/.test(c.text))
								tail += `• ${c.text.trim().slice(0, 100)}\n`;
					} catch {}
				}
			}
		}
		await sendHtml(CHAT_ID,
			`❌ <b>任务失败</b> #${id}\n原因：${esc(detail.slice(0, 150))}${tail ? `\n\n最后动作：\n${esc(tail)}` : ""}`);
	}
	// 只对已完成的 run 推进 lastRunId（live 的不算，等它出结果）
	for (const l of lines)
		if (/^(?:ok|FAIL|failed|interrupted|intr)\s+#(\d+)/.test(l))
			lastRunId = Math.max(lastRunId, Number(l.match(/#(\d+)/)?.[1] ?? 0));
}

setInterval(async () => {
	await checkFailedRuns();
	await pushAutoProgress();
}, PROGRESS_INTERVAL_MS);

// 启动时初始化 lastRunId，避免对旧失败发告警
;(async () => {
	try {
		const { stdout } = await exec(REACTOR, ["runs", "--limit", "3"]);
		for (const l of stdout.split("\n"))
			if (/^(?:ok|FAIL|failed|interrupted|intr)\s+#(\d+)/.test(l))
				lastRunId = Math.max(lastRunId, Number(l.match(/#(\d+)/)?.[1] ?? 0));
	} catch {}
})();

(async () => {
	while (true) {
		await poll();
		await sleep(300);
	}
})();

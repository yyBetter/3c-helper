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
import { readFileSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const HOME = process.env.HOME || "/Users/shawn";
const PROJECT = "/Users/shawn/Project/3c-helper";
const REACTOR = `${HOME}/.pi/agent/npm/node_modules/.bin/pi-reactor`;

// ---- 配置读取 ----
function readJson(p) {
	try {
		return JSON.parse(readFileSync(p, "utf8"));
	} catch {
		return null;
	}
}
const cred = readJson(`${HOME}/.pi-reactor/credentials.json`);
const sinks = readJson(`${HOME}/.pi-reactor/sinks.json`);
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

// ---- 触发任务 ----
async function emitTask(taskText) {
	await exec(REACTOR, ["emit", "--agent", "collector", "--task", taskText, "--notify", "telegram"]);
}

function buildTask(userText) {
	return (
		`用户通过 Telegram 发出指令：${userText}\n` +
		`请按 AGENTS.md 任务模型判断任务类型（更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N / 清理采集失败项）并执行，按报告规范输出（Markdown 卡片 + emoji 状态）。先读 experience.md 与 knowledge/。`
	);
}

// ---- 反馈沉淀 ----
function appendFeedback(text) {
	try {
		const fp = `${PROJECT}/experience.md`;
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
		const dir = `${HOME}/.pi/agent/sessions/--Users-shawn-Project-3c-helper--`;
		const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
		const latest = files[0];
		if (!latest) return "🔧 任务执行中（无法读取日志）";
		const lines = readFileSync(`${dir}/${latest}`, "utf8").trim().split("\n");
		// 提取最近 2 条业务性文本（过滤技术噪音）
		const texts = [];
		for (let i = lines.length - 1; i >= 0 && texts.length < 2; i--) {
			try {
				const d = JSON.parse(lines[i]);
				const content = d?.message?.content;
				if (Array.isArray(content)) {
					for (const c of content) {
						if (c?.type === "text" && c.text?.trim()) {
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
			const ct = JSON.parse(readFileSync(`${PROJECT}/current_task.json`, "utf8"));
			if (ct?.type && ct?.status === "running") {
				const nameMap = { trend_update: "更新趋势", collect: "选品采集", claim_edit: "认领编辑", full_goal: "完整目标", sourcing: "选品采集" };
				progressLine = `📊 ${nameMap[ct.type] ?? ct.type} ${ct.progress ?? 0}/${ct.target ?? "?"}\n`;
			}
		} catch {}
		const recent = texts.length ? "• " + texts.join("\n• ") : "（正在处理页面，稍后再问）";
		return `🔧 任务执行中…\n${progressLine}📈 最近进展：\n${recent}\n\n（完成后自动推送报告）`;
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
	if (await isBusy()) {
		await api("sendMessage", { chat_id: chatId, text: "🔧 有任务正在执行中，完成后我会推送报告，请稍后再发指令。" });
		return;
	}
	await api("sendMessage", { chat_id: chatId, text: "✅ 指令已收到，任务已启动，完成后推送报告。" });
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
const OFFSET_FILE = `${HOME}/.pi-reactor/bot-offset.txt`;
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

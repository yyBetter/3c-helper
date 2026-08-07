/**
 * progress-notify — 3C Helper 进度通知扩展（v3：报告模式带按钮）
 *
 * 给 Agent 注册 `progress_notify` 工具：
 * - mode=progress（默认）：阶段性进度，30 分钟内同一条消息滚动更新（editMessageText）
 * - mode=report：最终报告，总是发新消息并带操作按钮（🔁 重试 / ▶️ 继续 / 👍 / 👎），
 *   按钮回调由 bot 桥（bot/bridge.js）处理
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const _home = homedir();
const STATE_FILE = join(_home, ".pi-reactor", "progress-state.json");
const CRED_FILE = join(_home, ".pi-reactor", "credentials.json");
const SINKS_FILE = join(_home, ".pi-reactor", "sinks.json");
const TTL_MS = 30 * 60 * 1000; // 30 分钟内编辑同一条，之后发新消息

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

function getBotToken() {
	const d = readJson(CRED_FILE);
	return d?.telegram?.botToken ?? null;
}

function getChatId() {
	const d = readJson(SINKS_FILE);
	if (!d) return null;
	for (const v of Object.values(d.sinks ?? {})) {
		if (v?.kind === "telegram" && v?.chatId) return v.chatId;
	}
	return null;
}

export default function (pi) {
	pi.registerTool({
		name: "progress_notify",
		label: "进度通知",
		description:
			"向用户发送一条简短的进度消息（推送到 Telegram）。用于任务执行中的分阶段汇报：任务开始、每个大步骤完成（如搜索完成/已采 N 件/回读核对中）、任务收尾。消息要求：简短（200 字以内）、带 emoji 开头、一行或两行。30 分钟内的进度会原地更新同一条消息，不会刷屏。禁止用此工具发送最终完整报告（最终报告作为任务最终输出文本返回，会自动格式化推送）。",
		parameters: {
			type: "object",
			properties: {
				message: { type: "string", description: "消息内容。progress 模式 ≤200 字；report 模式为完整报告正文（Markdown）" },
				mode: { type: "string", enum: ["progress", "report"], description: "progress=阶段进度（默认，同一条滚动更新）；report=最终报告（新消息+操作按钮）" },
			},
			required: ["message"],
		},
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const mode = params?.mode === "report" ? "report" : "progress";
			const msg = String(params?.message ?? "").trim().slice(0, 4000);
			if (!msg) {
				return { content: [{ type: "text", text: "空消息，未发送" }], details: {} };
			}
			const token = getBotToken();
			const chatId = getChatId();
			if (!token || !chatId) {
				return {
					content: [{ type: "text", text: "⚠️ 无法读取 bot token 或 chatId，进度未发送" }],
					details: { token: !!token, chatId: !!chatId },
				};
			}

			let state = { messageId: null, chatId: null, ts: 0 };
			try {
				if (existsSync(STATE_FILE)) state = JSON.parse(readFileSync(STATE_FILE, "utf8"));
			} catch { /* 状态文件损坏则发新消息 */ }

			const canEdit = state?.messageId && state?.chatId === chatId && Date.now() - (state?.ts ?? 0) < TTL_MS;

			if (canEdit) {
				const r = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ chat_id: chatId, message_id: state.messageId, text: msg }),
				});
				const j = await r.json();
				if (j.ok) {
					return { content: [{ type: "text", text: `✅ 进度已更新：${msg}` }], details: { mode: "edited", sent: msg } };
				}
				// 编辑失败（消息过期/被删）→ 落到发新消息
			}

			const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(
					mode === "report"
						? {
								chat_id: chatId,
								text: msg,
								disable_web_page_preview: true,
								reply_markup: {
									inline_keyboard: [
										[
											{ text: "🔁 重试", callback_data: "retry" },
											{ text: "▶️ 继续补齐", callback_data: "continue" },
										],
										[
											{ text: "👍 满意", callback_data: "feedback:good" },
											{ text: "👎 有问题", callback_data: "feedback:bad" },
										],
									],
								},
							}
						: { chat_id: chatId, text: msg, disable_web_page_preview: true },
				),
			});
			const j = await r.json();
			if (j.ok) {
				try {
					writeFileSync(
						STATE_FILE,
						JSON.stringify({ messageId: j.result.message_id, chatId, ts: Date.now() }),
					);
				} catch { /* 状态写失败不影响发送 */ }
				return { content: [{ type: "text", text: `✅ 进度已发送：${msg}` }], details: { mode: "sent", sent: msg } };
			}
			return {
				content: [{ type: "text", text: `⚠️ 进度发送失败：${String(j.description ?? "unknown")}` }],
				details: { error: j },
			};
		},
	});
}

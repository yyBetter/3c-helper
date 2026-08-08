/**
 * progress-notify — 3C Helper 进度通知扩展（v5：结构化事件流 + bridge 自动生成进度）
 *
 * 给 Agent 注册 `progress_notify` 工具：
 * - mode=progress（默认）：阶段性进度，30 分钟内同一条消息滚动更新（editMessageText）
 * - mode=report：最终报告（新消息，无按钮——用户反馈按钮没意义）
 *
 * v5 变更（Telegram 同步优化）：
 * - 每次调用把消息文本落盘到 STATE_FILE 的 events 数组（结构化事件流，最近 5 条），
 *   bridge 的自动进度推送读事件流生成统一模板消息，不再从 session 日志尾部猜进展
 * - 直发行为保留：progress 关键节点（风控/异常）即时可见；report 任务结束直发
 * - v4 内容保留：parse_mode HTML / md2html / startTs 耗时追踪 / 去按钮
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { md2html, divider, fmtDuration } from "../bot/format.js";

const _home = homedir();
const __dirname = dirname(fileURLToPath(import.meta.url));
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
			"向用户发送一条进度消息（推送到 Telegram）。用于任务执行中的分阶段汇报：任务开始、每个大步骤完成（如搜索完成/已采 N 件/回读核对中）、任务收尾。\n\n" +
			"消息要求：简短（200 字以内）、带 emoji 开头。\n30 分钟内的进度会原地更新同一条消息，不会刷屏。\n\n" +
			"⚠️ 禁止用此工具发送最终完整报告——最终报告用 mode=report。\n\n" +
			"## 格式要求\n\n" +
			"你可以用以下 Markdown 语法，系统会自动转为 Telegram 富文本（加粗/列表/链接等）：\n" +
			"- **文字** 加粗\n" +
			"- `文字` 行内代码\n" +
			"- [文字](链接) 超链接\n" +
			"- ## 小标题\n" +
			"- - 列表项\n" +
			"- > 引用/注意事项\n\n" +
			"## progress 模式示例\n\n" +
			"```\n" +
			"🔧 选品采集 · 进行中\n" +
			"已搜索关键词「iPhone 17 手机壳」，提取 15 个候选链接\n" +
			"准备提交店小秘采集\n" +
			"```\n\n" +
			"## report 模式示例\n\n" +
			"```\n" +
			"## 📊 选品采集报告\n" +
			"🎯 目标 20 · ✅ 完成 20\n" +
			"\n" +
			"## 📦 来源分布\n" +
			"- 1688: 12 件\n" +
			"- 52HQB: 8 件\n" +
			"\n" +
			"## 🔗 抽查（3/20）\n" +
			"1. [iPhone 17 磁吸壳](https://detail.1688.com/offer/xxx.html)\n" +
			"2. [AirPods 耳机壳](https://detail.1688.com/offer/yyy.html)\n" +
			"```\n\n" +
			"报告结构固定为卡片：标题（📊 + 任务类型）→ 🎯 目标/实际 → 分节要点列表 → 差距原因/异常 → 🔗 抽查链接。" +
			"禁止用 Markdown 表格（会被转成难读的键值行）——一律用列表；禁止贴原始日志；标题用 ## 不用 #。" +
			"耗时和 token 消耗会自动附加到报告末尾，不需要你写。",
		parameters: {
			type: "object",
			properties: {
				message: {
					type: "string",
					description:
						"消息内容。可用 Markdown 语法（**加粗** / [链接](url) / ## 标题 / - 列表 / > 引用）。" +
						"progress 模式 ≤200 字；report 模式为完整报告正文。",
				},
				mode: {
					type: "string",
					enum: ["progress", "report"],
					description:
						"progress=阶段进度（默认，同一条滚动更新）；report=最终报告（新消息）",
				},
			},
			required: ["message"],
		},
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const mode = params?.mode === "report" ? "report" : "progress";
			const raw = String(params?.message ?? "").trim().slice(0, 4000);
			if (!raw) {
				return { content: [{ type: "text", text: "空消息，未发送" }], details: {} };
			}

			// Markdown → HTML
			const html = md2html(raw);

			const token = getBotToken();
			const chatId = getChatId();
			if (!token || !chatId) {
				return {
					content: [{ type: "text", text: "⚠️ 无法读取 bot token 或 chatId，进度未发送" }],
					details: { token: !!token, chatId: !!chatId },
				};
			}

			// ── 读取 state（含 startTs 追踪任务开始时间 + events 事件流）──
			let state = { messageId: null, chatId: null, ts: 0, startTs: 0, events: [] };
			try {
				if (existsSync(STATE_FILE)) state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, "utf8")) };
			} catch { /* 状态文件损坏则发新消息 */ }
			if (!Array.isArray(state.events)) state.events = [];

			const now = Date.now();
			// ⚠️ 2026-08-07 修复：startTs=0 也视为新任务（report 结束后已清零，避免 <30min 连续任务耗时虚高）
			const isStale = !state.messageId || state.chatId !== chatId || !state.startTs || now - (state.ts ?? 0) > TTL_MS;
			if (isStale) {
				state.startTs = now;
				// v5：新任务（或 30 分钟无更新）时清空旧事件流，避免跨任务污染（bridge 误读上任务进展）
				if (mode === "progress") state.events = [];
			}

			// ── 事件流：每次调用落盘一条结构化事件（bridge 自动进度推送的数据源）──
			// 事件文本截断到 200 字（progress 消息本身 ≤200 字；report 长报告只留摘要供桥展示）
			const event = { ts: now, mode, text: raw.slice(0, 200) };
			state.events = [...state.events, event].slice(-MAX_EVENTS);

			// ── report 模式：追加耗时统计 ──
			let finalHtml = html;
			if (mode === "report" && state.startTs) {
				const dur = fmtDuration(now - state.startTs);
				finalHtml = html + `\n\n${divider()}\n⏱ 耗时 <b>${dur}</b>`;
			}

			const canEdit =
				mode === "progress" &&
				state.messageId &&
				state.chatId === chatId &&
				now - (state.ts ?? 0) < TTL_MS;

			if (canEdit) {
				const r = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						chat_id: chatId,
						message_id: state.messageId,
						text: finalHtml,
						parse_mode: "HTML",
						disable_web_page_preview: true,
					}),
				});
				const j = await r.json();
				if (j.ok) {
					// 更新 ts 但保留 startTs；events 已在上方更新，一并持久化
					try {
						writeFileSync(
							STATE_FILE,
							JSON.stringify({ ...state, ts: now }),
						);
					} catch { /* ignore */ }
					return {
						content: [{ type: "text", text: `✅ 进度已更新：${raw.slice(0, 80)}` }],
						details: { mode: "edited" },
					};
				}
				// 编辑失败（消息过期/被删）→ 落到发新消息
			}

			// ── 发新消息 ──
			const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					chat_id: chatId,
					text: finalHtml,
					parse_mode: "HTML",
					disable_web_page_preview: true,
				}),
			});
			const j = await r.json();
			if (j.ok) {
				try {
					writeFileSync(
						STATE_FILE,
						JSON.stringify({
							messageId: j.result.message_id,
							chatId,
							ts: now,
							events: state.events,
							// ⚠️ 2026-08-07 修复：report = 任务结束，startTs 清零，下次 progress 视为新任务（防耗时跨任务污染）
							startTs: mode === "report" ? 0 : state.startTs || now,
						}),
					);
				} catch { /* ignore */ }
				return {
					content: [{ type: "text", text: `✅ ${mode === "report" ? "报告" : "进度"}已发送` }],
					details: { mode: "sent" },
				};
			}
			return {
				content: [{ type: "text", text: `⚠️ 发送失败：${String(j.description ?? "unknown")}` }],
				details: { error: j },
			};
		},
	});
}

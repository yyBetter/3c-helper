/**
 * format.js — 3C Helper Telegram 消息格式化模块
 *
 * 所有 Telegram 消息的 HTML 格化入口。
 * bridge.js 和 progress-notify.js 共用，确保一致的视觉风格。
 *
 * parse_mode 统一为 "HTML"（不用 MarkdownV2，转义地狱）。
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ─── HTML 转义 ───

/** 转义 HTML 特殊字符（< > &） */
export function esc(s) {
	return String(s ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

// ─── 视觉元件 ───

const DIVIDER = "━━━━━━━━━━━━━━━━";

/** 分隔线 */
export function divider() {
	return DIVIDER;
}

/**
 * 进度条（10 格 ▰/▱）
 * @returns {string} 如 "▰▰▰▰▰▱▱▱▱▱"
 */
export function progressBar(current, total) {
	const t = Math.max(1, Number(total) || 1);
	const c = Math.min(t, Math.max(0, Number(current) || 0));
	const filled = Math.round((c / t) * 10);
	return "▰".repeat(filled) + "▱".repeat(10 - filled);
}

/**
 * 时间戳格式化为 HH:MM
 */
export function fmtTime(ts) {
	const d = ts instanceof Date ? ts : new Date(ts);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * 毫秒转人类可读时长
 * @returns {string} 如 "12 分钟" / "1 小时 5 分钟"
 */
export function fmtDuration(ms) {
	const totalMin = Math.round(ms / 60000);
	if (totalMin < 1) return "不到 1 分钟";
	if (totalMin < 60) return `${totalMin} 分钟`;
	const h = Math.floor(totalMin / 60);
	const m = totalMin % 60;
	return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

// ─── Markdown → HTML 转换 ───

/**
 * 将 Agent 写的简易 Markdown 转为 Telegram HTML。
 *
 * 支持的语法：
 *   **bold**        → <b>bold</b>
 *   *italic*        → <i>italic</i>
 *   `code`          → <code>code</code>
 *   [text](url)     → <a href="url">text</a>
 *   ## heading      → <b>heading</b>（行级）
 *   - item / * item →   • item（行级）
 *   > quote         → <blockquote>quote</blockquote>（连续行合并）
 *   --- / ___       → 分隔线（行级）
 *
 * 策略：先全局 esc()，再在已转义的文本上做模式替换（markdown 语法字符不被 esc 影响）。
 */
export function md2html(text) {
	let s = esc(text);

	// ── 行级处理 ──
	const lines = s.split("\n");
	const out = [];
	let quoteBuf = [];
	let tableBuf = [];

	const flushQuote = () => {
		if (quoteBuf.length) {
			out.push("<blockquote>" + quoteBuf.join("\n") + "</blockquote>");
			quoteBuf = [];
		}
	};

	// 表格行: | a | b | → 紧凑键值行（Telegram HTML 不支持表格，转列表）
	const flushTable = () => {
		if (!tableBuf.length) return;
		const rows = tableBuf.map((l) =>
			l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim()),
		);
		// 跳过分隔行（|---|---|）与重复表头行
		let dataStart = 1;
		if (rows.length > 1 && rows[1].every((c) => /^:?-{2,}:?$/.test(c.replace(/\*/g, "")))) dataStart = 2;
		const headers = rows[0];
		for (let i = dataStart; i < rows.length; i++) {
			const cells = rows[i];
			if (cells.length === headers.length && cells.every((v, j) => v === headers[j])) continue; // 重复表头
			const parts = cells.map((v, j) => {
				const h = headers[j];
				if (h && h !== v && !/^-{2,}$/.test(h) && cells.length > 1) return `${inlineFmt(h)}: ${inlineFmt(v)}`;
				return inlineFmt(v);
			});
			out.push("  • " + parts.join(" · "));
		}
		tableBuf = [];
	};

	for (const raw of lines) {
		const line = raw;
		let m;

		// 表格: | a | b |（连续行收集，遇到非表格行 flush）
		if (/^\s*\|.*\|\s*$/.test(line)) {
			tableBuf.push(line);
			continue;
		}
		flushTable();

		// 标题: ## text / ### text
		if ((m = line.match(/^(#{2,4})\s+(.+)$/))) {
			flushQuote();
			out.push("\n<b>" + inlineFmt(m[2]) + "</b>");
			continue;
		}
		// 引用块: > text（esc 后 > 变 &gt;）
		if ((m = line.match(/^&gt;\s*(.*)$/))) {
			quoteBuf.push(inlineFmt(m[1]));
			continue;
		}
		// 分隔线: --- / ___
		if (/^[\-=]{3,}\s*$/.test(line)) {
			flushQuote();
			out.push(DIVIDER);
			continue;
		}
		// 列表项: - text / * text
		if ((m = line.match(/^[\-\*]\s+(.+)$/))) {
			flushQuote();
			out.push("  • " + inlineFmt(m[1]));
			continue;
		}
		// 编号列表: 1. text
		if ((m = line.match(/^(\d+)\.\s+(.+)$/))) {
			flushQuote();
			out.push(`  ${m[1]}. ` + inlineFmt(m[2]));
			continue;
		}
		// 空行
		if (!line.trim()) {
			flushQuote();
			out.push("");
			continue;
		}
		// 普通行
		flushQuote();
		out.push(inlineFmt(line));
	}
	flushTable();
	flushQuote();

	return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * 行内格式化（在已 esc 的文本上操作）。
 *
 * 注意：esc() 只转义 & < >，不影响 markdown 语法字符 * ` [ ] ( )
 */
function inlineFmt(s) {
	let r = s;

	// 链接: [text](url) — url 中的 &amp; 对 HTML href 是正确的
	r = r.replace(
		/\[([^\]]+)\]\(([^)]+)\)/g,
		(_, t, u) => `<a href="${u}">${t}</a>`,
	);

	// 加粗: **text**
	r = r.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

	// 行内代码: `text`
	r = r.replace(/`([^`]+)`/g, "<code>$1</code>");

	// 斜体: *text*（避开 ** 加粗）
	r = r.replace(/(^|[^*])\*(?!\*)([^*\n]+?)\*(?!\*)/g, "$1<i>$2</i>");

	return r;
}

// ─── bridge.js 用模板函数 ───

/**
 * 任务启动确认
 * @param {{taskText:string, batchWarning?:string, tokenWarning?:string}} data
 */
export function confirmTpl(data) {
	let msg = `✅ <b>环境检查通过 · 任务已启动</b>\n${DIVIDER}\n📌 <b>${esc(data.taskText)}</b>`;
	if (data.batchWarning) msg += `\n\n${data.batchWarning}`;
	if (data.tokenWarning) msg += `\n${data.tokenWarning}`;
	msg += `\n\n<i>完成后自动推送报告</i>`;
	return msg;
}

/**
 * 忙时拒绝（带当前任务信息 + 查询引导）
 * @param {{taskType?:string, progress?:number, target?:number, elapsedMin?:number}} data
 */
export function rejectTpl(data = {}) {
	let msg = `🔧 <b>有任务正在执行中</b>\n${DIVIDER}\n`;
	if (data.taskType) {
		msg += `📊 ${esc(data.taskType)}`;
		// ⚠️ 2026-08-08 修复：progress=0 时显示"进行中"，避免误导（agent 未更新 progress 时不再显示 0/N）
		if (data.progress != null && data.target) msg += data.progress > 0 ? ` <b>${data.progress}</b>/<b>${data.target}</b>` : ` <b>进行中</b>`;
		if (data.elapsedMin) msg += ` · ⏱ 已用 <b>${data.elapsedMin}</b> 分钟`;
		msg += "\n";
	} else if (data.fileStatus === "unreadable") {
		msg += "⏳ 任务状态读取中，请稍候\n";
	}
	msg += `完成后会自动推送报告。\n<i>发「进度」看详情 · 发「任务」看历史 · 发「系统」看健康</i>`;
	return msg;
}

/**
 * 进度查询结果（v2：进度条 + 当前进展分行）
 * @param {{running:boolean, taskType?:string, progress?:number, target?:number, startTime?:string, elapsedMin?:number, recentTexts?:string[]}} data
 */
export function statusQueryTpl(data) {
	if (!data.running) {
		return (
			`✅ <b>当前无任务在执行</b>\n${DIVIDER}\n` +
			`发指令即可开始：\n"采集 20" "更新趋势" "认领编辑 10"`
		);
	}
	let msg = `🔧 <b>${data.taskType ? esc(data.taskType) : "任务"} · 执行中</b>\n${DIVIDER}\n`;
	// 任务目标行 + 进度条（progress>0 显示 N/M 和 ▰▱；否则显示「进行中」）
	if (data.taskType && data.target) {
		const cur = Number(data.progress) || 0;
		if (cur > 0) {
			msg += `🎯 目标 <b>${esc(String(data.target))}</b> · ✅ 已完成 <b>${cur}</b>\n`;
			msg += `<code>${progressBar(cur, data.target)}</code> <b>${cur}</b>/<b>${esc(String(data.target))}</b>\n`;
		} else {
			msg += `🎯 目标 <b>${esc(String(data.target))}</b> · 进行中\n`;
		}
	}
	if (data.startTime) {
		msg += `🟢 开始 <b>${esc(data.startTime)}</b>`;
		if (data.elapsedMin) msg += ` · ⏱ 已用 <b>${data.elapsedMin}</b> 分钟`;
		msg += "\n";
	}
	if (data.recentTexts?.length) {
		msg += `\n📌 <b>当前进展：</b>\n`;
		for (const t of data.recentTexts) msg += `  • ${esc(t)}\n`;
	}
	msg += `\n<i>每 3 分钟自动更新 · 完成后推送报告</i>`;
	return msg;
}

/**
 * 任务看板
 * @param {{running:number, pending:number, items:Array<{state:string,job:string,agent:string,time:string,dur:string}>}} data
 */
export function boardTpl(data) {
	let msg = `📋 <b>任务看板</b>\n${DIVIDER}\n`;
	msg += data.running > 0
		? `🔧 <b>执行中</b>: ${data.running} 个\n`
		: `✅ <b>空闲：无任务执行</b>\n`;
	if (data.pending > 0) msg += `⏳ <b>排队中</b>: ${data.pending} 个\n`;
	msg += "\n";
	// token 可读化：2954619t → 3.0M；状态图标：interrupted → ⚠️
	const fmtDur = (d) => (d ? d.replace(/(\d+)t$/, (_, n) => fmtTokens(Number(n))) : d);
	const fmtT = (t) => (/^\d{4}-\d{2}-\d{2}T/.test(String(t ?? "")) ? fmtTime(t) : t); // ISO 时间戳 → HH:MM
	const iconFor = (st) => (st === "live" ? "🔧" : st === "ok" ? "✅" : st === "interrupted" ? "⚠️" : "❌");
	for (const it of data.items) {
		const tail = it.state === "live"
			? `运行中(${esc(it.dur)})`
			: it.dur ? esc(fmtDur(it.dur)) : esc(it.state);
		msg += `${iconFor(it.state)} #${esc(it.job)} ${esc(it.agent)} ${tail} · ${esc(fmtT(it.time))}\n`;
	}
	msg += `\n<i>发「进度」看详情 · 直接发指令派新任务</i>`;
	return msg;
}

/**
 * 系统健康检查
 * @param {{chrome:string, reactor:string, tokens:string, tokenStatus:string, preflightOk:boolean, preflightErrors?:string[]}} data
 */
export function healthTpl(data) {
	let msg = `🏥 <b>系统健康检查</b>\n${DIVIDER}\n`;
	msg += `🖥 Chrome: ${data.chrome}\n`;
	msg += `⚙️ Reactor: ${data.reactor}\n`;
	msg += `🤖 Bridge: ✅ <b>运行中</b>（自身）\n`;
	msg += `📊 Token: <b>${esc(data.tokens)}</b> ${data.tokenStatus}\n`;
	if (data.preflightOk) {
		msg += `\n✅ <b>前置检查通过</b>`;
	} else {
		msg += `\n⚠️ <b>前置检查未通过：</b>\n`;
		for (const e of data.preflightErrors || ["未知错误"]) {
			msg += `  • ${esc(e)}\n`;
		}
	}
	msg += `\n\n<i>发指令即可开始任务</i>`;
	return msg;
}

/**
 * 异常告警
 * @param {{emoji?:string, title:string, body:string, hint?:string}} data
 */
export function alertTpl(data) {
	const emoji = data.emoji || "⚠️";
	let msg = `${emoji} <b>${esc(data.title)}</b>\n${DIVIDER}\n`;
	msg += `<blockquote>${esc(data.body)}</blockquote>`;
	if (data.hint) msg += `\n\n${esc(data.hint)}`;
	return msg;
}

// ─── Token 格式化 ───

/**
 * token 数 → 人类可读
 * 1234567 → "1.2M"
 */
export function fmtTokens(n) {
	const m = Number(n) / 1_000_000;
	if (m >= 1) return `${m.toFixed(1)}M`;
	const k = Number(n) / 1000;
	return `${Math.round(k)}K`;
}

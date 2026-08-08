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
import { readFileSync, writeFileSync, appendFileSync, readdirSync, existsSync, statSync, renameSync } from "node:fs";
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
import {
	SUGGESTED_BATCH,
	DAILY_TOKEN_WARN,
	DAILY_TOKEN_HARD,
	TASK_RE,
	buildTask,
	batchHintFor,
	isBusyFromStatus,
	queueCountsFromStatus,
	parseTodayTokens,
	buildReactorInvocation,
	saveOffsetAtomic,
	prepareUpdateProcessing,
	processUpdatesBatch,
	createProcessedTracker,
	acquireInstanceLock,
	releaseInstanceLock,
} from "../lib/bridge-core.js";

// Windows 安全执行（2026-08-08 定稿）：
// - 绝不 execFile 直接跑 .cmd（CreateProcess 无法执行批处理；cmd.exe /c 会按换行拆行截断多行
//   --task 并引入 shell 注入面）。
// - reactor 统一用 process.execPath 直接运行 pi-reactor 的 JS 入口（dist/cli.js），参数数组原样
//   传递、无 shell（buildReactorInvocation）。
// - bash 调用无 shell 直连 bash.exe（Git Bash 由 install.ps1 加入系统 PATH）。
const exec = (cmd, args) => promisify(execFile)(cmd, args);

/** reactor CLI 跨平台调用：process.execPath + dist/cli.js（Windows 解析失败即拒绝，不回退 .cmd） */
function reactorRun(args) {
	const inv = buildReactorInvocation(process.platform, process.execPath, REACTOR, args);
	if (!inv) {
		return Promise.reject(
			new Error("无法解析 pi-reactor JS 入口（dist/cli.js 缺失）——Windows 禁止回退 .cmd，请检查 pi install npm:pi-reactor"),
		);
	}
	return promisify(execFile)(inv.command, inv.args, inv.shell ? { shell: true } : {});
}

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

// ---- 队列状态（pending + running 都算忙；status 解析失败 fail closed 视为忙）----
async function isBusy() {
	try {
		const { stdout } = await reactorRun(["status"]);
		const busy = isBusyFromStatus(stdout);
		return busy === null ? true : busy; // 无法解析（如 CLI 输出格式变更）→ 视为忙，杜绝并发任务
	} catch {
		return false; // daemon 不可达：交给 preflight 给出准确诊断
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
		const { stdout } = await reactorRun(["status"]);
		return parseTodayTokens(stdout);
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
		await reactorRun(["status"]);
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
	await reactorRun(["emit", "--agent", "collector", "--task", taskText, "--notify", "telegram"]);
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
			// ⚠️ 2026-08-08 修复：started_at 可能为未来时间（agent 写入失误）→ 负数钳制为 0，避免显示负分钟
			if (ct.started_at) {
				info.startTime = fmtTime(ct.started_at);
				const elapsed = Math.round((Date.now() - new Date(ct.started_at).getTime()) / 60000);
				info.elapsedMin = elapsed > 0 ? elapsed : 0;
			}
		}
	} catch {
		// JSON 解析失败 = 文件可能正在写入（半截），标记为 unreadable 而非"无任务"
		info.fileStatus = "unreadable";
	}
	return info;
}

// ---- 事件流读取（v5 Telegram 同步优化）----
// Agent 每次 progress_notify 调用都会把消息落盘到 progress-state.json 的 events 数组。
// 这里取最近 limit 条 mode=progress 的事件作为"当前进展"——比从 session 日志尾部猜文本稳定得多。
const PROGRESS_STATE_FILE = join(HOME, ".pi-reactor", "progress-state.json");
function getAgentProgressEvents(limit = 2) {
	try {
		const st = JSON.parse(readFileSync(PROGRESS_STATE_FILE, "utf8"));
		if (!Array.isArray(st?.events)) return [];
		return st.events
			.filter((e) => e?.mode === "progress" && typeof e?.text === "string" && e.text.trim().length > 0)
			.slice(-limit)
			.map((e) => e.text.trim().slice(0, 130));
	} catch {
		return []; // 文件不存在/损坏/旧版无 events → 调用方走 session 日志兑底
	}
}

async function getTaskStatus() {
	try {
		const { stdout } = await reactorRun(["status"]);
		const running = queueCountsFromStatus(stdout)?.running ?? 0;

		// 尝试读 current_task.json 的结构化进度
		const ci = await currentTaskInfo();
		const { taskType, progress, target, startTime, elapsedMin } = ci;

		// 读最近进展：优先 Agent progress_notify 落盘的事件流（v5），无则从 session 日志兑底
		const dir = getSessionDir();
		let recentTexts = getAgentProgressEvents(2);
		if (!recentTexts.length && dir) {
			const files = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().reverse();
			const latest = files[0];
			if (latest) {
				const lines = readFileSync(join(dir, latest), "utf8").trim().split("\n");
				for (let i = lines.length - 1; i >= 0 && recentTexts.length < 2; i--) {
					try {
						const d = JSON.parse(lines[i]);
						// ⚠️ 2026-08-08 修复：只取 assistant 的 text 内容（跳过 toolResult/思考），并过滤浏览器工具输出噪音
						if (d?.message?.role !== "assistant") continue;
						const content = d?.message?.content;
						if (Array.isArray(content)) {
							for (const c of content) {
								if (c?.type === "text" && c.text?.trim()) {
									const t = c.text.trim();
									if (t.length < 15) continue;
									if (/Script ran|Latest page snapshot|^```|^\{"|^uid=|Snapshot of|Successfully (clicked|navigated|pressed|typed|wrote)|## Pages \d+:|\[Image:|Network requests|tool call|browser_/.test(t)) continue;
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
		const { stdout: statusOut } = await reactorRun(["status"]);
		const qc = queueCountsFromStatus(statusOut);
		const pending = qc?.pending ?? 0;
		const running = qc?.running ?? 0;
		const { stdout: runsOut } = await reactorRun(["runs", "--limit", "6"]);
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
	// TASK_RE 覆盖客户手册全部入口：含「今天完成 100 个」「继续」等（lib/bridge-core.js）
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

	const batchWarning = batchHintFor(text);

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
// 报告按钮已移除（v4），callback_query 不再触发。保留空函数防止未处理回调报错。
async function handleCallback(chatId, callbackId, data) {
	await api("answerCallbackQuery", { callback_query_id: callbackId, text: "收到" });
	// 无按钮发出，无回调需要处理
}

// ---- 长轮询（offset 原子写 + update_id 幂等，2026-08-08 修复）----
// 处理顺序：先推进 offset 并原子持久化（tmp+rename），再处理该 update。
// 效果：emit 成功后即使进程崩溃，offset 已越过该 update_id，重启不会重放同一条消息（消除重放窗口）；
// 同批重复投递由 processedTracker（内存 Set + 原子持久化 lastDone）幂等去重。代价：处理中途崩溃会丢
// 这一条消息（at-most-once），用户重发即可，fail closed 优先保证不重复触发任务。
const OFFSET_FILE = join(HOME, ".pi-reactor", "bot-offset.txt");
const PROCESSED_FILE = join(HOME, ".pi-reactor", "bot-processed.json");
const processedTracker = createProcessedTracker(PROCESSED_FILE);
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
		const batch = await processUpdatesBatch({
			offsetFile: OFFSET_FILE,
			updates: j.result || [],
			currentOffset: offset,
			seen: (id) => processedTracker.seen(id),
			handle: async (u) => {
				// update_id 幂等：同批重复投递 / 上次处理到一半崩溃后重启的兜底去重（seen 已在上层处理）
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
					const doneState = processedTracker.done(u.update_id);
					if (!doneState.persisted) {
						console.error(`[tracker] 幂等状态持久化失败（${PROCESSED_FILE}）——不谎称持久成功；重启后该 update 可能被重投（offset 已越过，正常不会）`);
					}
				} catch (e) {
					console.error("处理 update 失败:", e.message);
				}
			},
		});
		offset = batch.offset;
		if (batch.aborted) {
			// issue（v0.2.1 定稿）：offset 持久化失败必须中止整批，后续 update 一律不处理——
			// 避免后一个保存成功把 offset 越过失败项导致其永久丢失；等 Telegram 重投。
			console.error(`[offset] 原子持久化失败，中止本轮 poll（已处理 ${batch.processed} 条）：${batch.reason}`);
		}
	} catch (e) {
		console.error(new Date().toISOString(), "poll error:", e.message);
	}
}

// ---- 日志轮转：启动时检查日志大小，超 1MB 重命名归档 ----
function rotateLog(filePath, maxSize = 1_000_000) {
	try {
		const stat = statSync(filePath);
		if (stat.size > maxSize) {
			renameSync(filePath, filePath.replace(/\.log$/, "") + ".old.log");
			console.log(`日志轮转: ${filePath} -> ${filePath.replace(/\.log$/, "")}.old.log`);
		}
	} catch { /* 文件不存在或无法重命名，忽略 */ }
}
rotateLog(CHAT_LOG);
rotateLog("/tmp/bot-bridge.log");

console.log(`bot bridge v2 启动 | chatId 白名单: ${CHAT_ID} | offset: ${offset} | HTML 模式`);

// ---- 跨进程单实例锁（防双 bridge → getUpdates Conflict，2026-08-08 D21 事故复盘）----
// 原子创建 + PID 存活检查 + stale 锁恢复 + 退出清理；获取失败（另一实例存活）→ 直接退出，fail closed。
const BRIDGE_LOCK_DIR = join(HOME, ".pi-reactor", "bot-bridge.lock");
{
	const lock = acquireInstanceLock(BRIDGE_LOCK_DIR);
	if (!lock.ok) {
		console.error(`[单实例锁] ${lock.reason}——拒绝启动，请先停止已有 bridge 进程（ps aux | grep bridge.js）`);
		process.exit(1);
	}
	const releaseLock = () => releaseInstanceLock(BRIDGE_LOCK_DIR, { pid: process.pid });
	process.on("exit", releaseLock);
	process.on("SIGINT", () => { releaseLock(); process.exit(130); });
	process.on("SIGTERM", () => { releaseLock(); process.exit(143); });
	console.log(`[单实例锁] 已持有（pid ${lock.pid}）`);
}

// ---- 自动进度推送（固定间隔，用户硬需求 2026-08-07）----
// 任务运行时每 PROGRESS_INTERVAL_MS 自动推送一条进度。
// ⚠️ v5 修复（Telegram 同步优化）：原实现只定义了 BRIDGE_STATE_FILE 却从未使用，
// 导致每 3 分钟 sendMessage 发一条新消息刷屏。现改为编辑同一条消息（30 分钟 TTL 内滚动更新）。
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
		const body = status;
		// v5：优先编辑同一条消息（30 分钟 TTL），超时/无记录才发新消息
		const now = Date.now();
		let bridgeState = null;
		try { bridgeState = JSON.parse(readFileSync(BRIDGE_STATE_FILE, "utf8")); } catch {}
		const canEdit =
			bridgeState?.messageId &&
			bridgeState.chatId === CHAT_ID &&
			now - (bridgeState.ts ?? 0) < PROGRESS_TTL_MS;
		const payload = canEdit
			? { chat_id: CHAT_ID, message_id: bridgeState.messageId, text: body, parse_mode: "HTML", disable_web_page_preview: true }
			: { chat_id: CHAT_ID, text: body, parse_mode: "HTML", disable_web_page_preview: true };
		const j = await api(canEdit ? "editMessageText" : "sendMessage", payload);
		if (j.ok) {
			logChat("🤖", body);
			try {
				// 编辑响应 result 也含 message_id，但稳妥起见编辑时保留原 id
				writeFileSync(
					BRIDGE_STATE_FILE,
					JSON.stringify({
						messageId: canEdit ? bridgeState.messageId : j.result?.message_id,
						chatId: CHAT_ID,
						ts: now,
					}),
				);
			} catch {}
		}
	} catch (e) {
		console.error("自动进度推送失败:", e.message);
	}
}

// ---- 失败诊断：新失败的 run 自动提取错误 + session 尾部推 Telegram ----
let lastRunId = 0;

// ⚠️ 2026-08-08 修复：产物已落地（收尾断连 ≠ 真失败，见 experience.md 教训）→ 不判失败
// 判定依据：current_task.json 已 completed，或 session 尾部出现完成标志
function workLanded(tail) {
	try {
		const ct = JSON.parse(readFileSync(join(PROJECT, "current_task.json"), "utf8"));
		if (ct?.status === "completed") return true;
	} catch { /* 读不到则靠 tail 判断 */ }
	return !!tail && /(任务完成|完成 ✅|全部完成|全链路执行完毕|已发送|报告已推送|最终报告|final report|全部达标)/i.test(tail);
}

async function checkFailedRuns() {
	let stdout;
	try { ({ stdout } = await reactorRun(["runs", "--limit", "5"])); } catch { return; }
	const lines = stdout.split("\n");
	for (let i = 0; i < lines.length; i++) {
		// CLI 输出格式（实测 2026-08-08）：
		//   FAIL #51 collector crash 16854353t  2026-08-08T05:21:08.834Z  <sid>
		//        Connection error.
		//   FAIL #50 collector provider_error 15522581t  2026-08-08T04:51:08.237Z  <sid>
		//        terminated
		const m = lines[i].match(/^(?:FAIL|failed|interrupted|intr)\s+#(\d+)\s+(\S+)\s+(\S+)(?:\s+(\d+)t)?\s*(\S+)?\s*([0-9a-f-]{36})?/);
		if (!m) continue;
		const id = Number(m[1]);
		if (id <= lastRunId) continue;
		const reason = m[3] || "未知";
		// 错误详情：下一行缩进文本（errorSummary）优先，否则用 reason
		const detail = lines[i + 1]?.startsWith(" ")
			? lines[i + 1].trim()
			: reason;
		// session 日志尾部：最后几条 Agent 完成动作（只取 assistant 的 text，跳过工具输出）
		const sid = m[6];
		let tail = "";
		if (sid) {
			const dir = getSessionDir();
			// 文件名 = 时间戳_<sid>.jsonl，按 sid 匹配
			const sf = dir && readdirSync(dir).find((f) => f.endsWith(".jsonl") && f.includes(sid));
			if (sf) {
				for (const l of readFileSync(join(dir, sf), "utf8").trim().split("\n").slice(-10).reverse()) {
					if (tail.length > 200) break;
					try {
						const d = JSON.parse(l);
						if (d?.message?.role !== "assistant") continue;
						for (const c of d.message.content ?? [])
							if (c?.type === "text" && c.text?.trim().length > 15 && !/^```|Snapshot|uid=|Script ran|Successfully (clicked|navigated|pressed|typed)/.test(c.text))
								tail += `• ${c.text.trim().slice(0, 100)}\n`;
					} catch {}
				}
			}
		}
		// ⚠️ 2026-08-08 修复：产物已落地 → 发"中断"而非"失败"，避免误导（run #40/#42/#45/#48/#50 均为收尾断连误报）
		const landed = workLanded(tail);
		const head = landed
			? `⚠️ <b>任务中断</b> #${id}（产物已落地，非真失败）\n原因：${esc(detail.slice(0, 150))}`
			: `❌ <b>任务失败</b> #${id}\n原因：${esc(detail.slice(0, 150))}`;
		await sendHtml(CHAT_ID, head + (tail ? `\n\n最后动作：\n${esc(tail)}` : ""));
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
		const { stdout } = await reactorRun(["runs", "--limit", "3"]);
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

// 飞书通知模块（替代 telegram-notify.js）
// 通过本机已登录的 lark-cli 发送文本/图片消息，复用 WorkBuddy 飞书登录态，不自行管理密钥。
// 接口对齐 telegram-notify.js：sendFeishuMessage / sendFeishuPhoto，返回值含 ok/sent/deduped/messageId/error。
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LARK_CLI = process.env.LARK_CLI || "lark-cli";
const CONFIG_FILE = join(ROOT, "config", "feishu.local.json");
const HOME = process.env.FEISHU_HOME || join(homedir(), ".3c-helper-feishu");
const ALERT_STATE_FILE = join(HOME, "feishu-alert-state.json");
const ALERT_LOCK_DIR = join(HOME, ".feishu-alert-state.lock");
const TMP_DIR = join(ROOT, ".feishu-tmp");
const REQUEST_TIMEOUT_MS = 15_000;
const STATE_RETENTION_MS = 24 * 60 * 60 * 1000;

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

// 目标会话配置：优先 config/feishu.local.json，其次环境变量。
function feishuConfig() {
	const cfg = readJson(CONFIG_FILE) || {};
	const chatId = cfg.chatId || process.env.FEISHU_CHAT_ID || null;
	const idType = cfg.idType || process.env.FEISHU_ID_TYPE || (chatId?.startsWith("ou_") ? "user" : "chat");
	// 默认以 bot 身份发送（scope im:message.send_as_bot，已具备）；as=user 需额外授权 im:message.send_as_user。
	const as = cfg.as || process.env.FEISHU_AS || "bot";
	return { chatId: chatId || null, idType, as };
}

function readAlertState(now = Date.now()) {
	const state = readJson(ALERT_STATE_FILE);
	const alerts = state?.alerts && typeof state.alerts === "object" ? state.alerts : {};
	return Object.fromEntries(
		Object.entries(alerts).filter(([, ts]) => Number.isFinite(Number(ts)) && now - Number(ts) < STATE_RETENTION_MS),
	);
}

function writeAlertState(alerts) {
	mkdirSync(HOME, { recursive: true });
	const tmp = `${ALERT_STATE_FILE}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify({ alerts }), "utf8");
	renameSync(tmp, ALERT_STATE_FILE);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireStateLock() {
	mkdirSync(HOME, { recursive: true });
	for (let attempt = 0; attempt < 50; attempt++) {
		try {
			mkdirSync(ALERT_LOCK_DIR);
			return true;
		} catch {
			try {
				if (Date.now() - statSync(ALERT_LOCK_DIR).mtimeMs > 30_000) rmSync(ALERT_LOCK_DIR, { recursive: true, force: true });
			} catch { /* another process released it */ }
			await sleep(20);
		}
	}
	return false;
}

async function withStateLock(fn) {
	const locked = await acquireStateLock();
	try {
		return await fn();
	} finally {
		if (locked) rmSync(ALERT_LOCK_DIR, { recursive: true, force: true });
	}
}

async function reserveAlert(dedupeKey, cooldownMs) {
	if (!dedupeKey || !cooldownMs) return { reserved: false, deduped: false, reservedAt: 0 };
	return withStateLock(async () => {
		const now = Date.now();
		const alerts = readAlertState(now);
		const previous = Number(alerts[dedupeKey] || 0);
		if (previous && now - previous < cooldownMs) {
			return { reserved: false, deduped: true, reservedAt: previous };
		}
		alerts[dedupeKey] = now;
		writeAlertState(alerts);
		return { reserved: true, deduped: false, reservedAt: now };
	});
}

async function releaseReservation(dedupeKey, reservedAt) {
	if (!dedupeKey || !reservedAt) return;
	await withStateLock(async () => {
		const alerts = readAlertState();
		if (Number(alerts[dedupeKey]) === Number(reservedAt)) {
			delete alerts[dedupeKey];
			writeAlertState(alerts);
		}
	});
}

// 调用 lark-cli 发送。返回 { ok, messageId?, error? }
function larkSend({ idType, as, contentFlag, contentValue, idempotencyKey }) {
	const args = ["im", "+messages-send", `--${idType === "user" ? "user-id" : "chat-id"}`, feishuConfig().chatId, `--as`, as];
	if (contentFlag) args.push(contentFlag, contentValue);
	if (idempotencyKey) args.push("--idempotency-key", String(idempotencyKey).slice(0, 50));
	const r = spawnSync(LARK_CLI, args, {
		encoding: "utf8",
		timeout: REQUEST_TIMEOUT_MS,
		env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: "1", LARKSUITE_CLI_NO_SKILLS_NOTIFIER: "1" },
	});
	const out = (r.stdout || "").trim();
	// 成功信封：stdout 含 {"ok":true,...}；失败信封在 stderr。
	let ok = false;
	let messageId = null;
	try {
		const parsed = JSON.parse(out);
		ok = parsed?.ok === true;
		messageId = parsed?.data?.message_id || parsed?.message_id || null;
	} catch {
		ok = false;
	}
	if (!ok && r.status === 0 && /message_id/.test(out)) { ok = true; }
	return { ok, messageId, raw: out, stderr: (r.stderr || "").slice(0, 400) };
}

/** 发送一条飞书消息；dedupeKey+cooldownMs 跨进程防重复。 */
export async function sendFeishuMessage({ text, parseMode, disableWebPagePreview, dedupeKey, cooldownMs = 0 }) {
	const raw = String(text ?? "").trim().slice(0, 4000);
	if (!raw) return { ok: false, sent: false, error: "empty-message" };
	const { chatId, idType, as } = feishuConfig();
	if (!chatId) return { ok: false, sent: false, error: "feishu-config-missing" };

	const reservation = await reserveAlert(dedupeKey, cooldownMs);
	if (reservation.deduped) return { ok: true, sent: false, deduped: true };

	const contentFlag = parseMode === "markdown" ? "--markdown" : "--text";
	const result = larkSend({ idType, as, contentFlag, contentValue: raw, idempotencyKey: dedupeKey });
	if (!result.ok) {
		await releaseReservation(dedupeKey, reservation.reservedAt);
		return { ok: false, sent: false, error: result.stderr || result.raw || "lark-cli-failed" };
	}
	return { ok: true, sent: true, deduped: false, messageId: result.messageId };
}

/** 发送一张 base64 PNG/JPEG；用于 1688 滑块验证截图。caption 作为后续文本发送。 */
export async function sendFeishuPhoto({ base64, caption = "", mediaType = "image/png", dedupeKey, cooldownMs = 0 }) {
	if (!base64) return { ok: false, sent: false, error: "empty-photo" };
	const { chatId, idType, as } = feishuConfig();
	if (!chatId) return { ok: false, sent: false, error: "feishu-config-missing" };

	const reservation = await reserveAlert(dedupeKey, cooldownMs);
	if (reservation.deduped) return { ok: true, sent: false, deduped: true };

	mkdirSync(TMP_DIR, { recursive: true });
	const ext = mediaType === "image/jpeg" ? "jpg" : "png";
	const tmpFile = join(TMP_DIR, `slider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
	let sent = false;
	let messageId = null;
	let error = null;
	try {
		writeFileSync(tmpFile, Buffer.from(base64, "base64"));
		const result = larkSend({ idType, as, contentFlag: "--image", contentValue: `./.feishu-tmp/${tmpFile.split("/").pop()}` });
		sent = result.ok;
		messageId = result.messageId;
		if (!sent) error = result.stderr || result.raw || "lark-cli-image-failed";
	} catch (e) {
		error = String(e?.message || e);
	}
	try { rmSync(tmpFile, { force: true }); } catch { /* ignore */ }

	if (sent && caption) {
		const cap = await sendFeishuMessage({ text: caption, dedupeKey: dedupeKey ? `${dedupeKey}-cap` : undefined, cooldownMs: 0 });
		if (!cap.ok) error = error || cap.error;
	}
	if (!sent) {
		await releaseReservation(dedupeKey, reservation.reservedAt);
		return { ok: false, sent: false, error };
	}
	return { ok: true, sent: true, deduped: false, messageId };
}

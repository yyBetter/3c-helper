import {
	readFileSync,
	writeFileSync,
	renameSync,
	mkdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REACTOR_HOME = process.env.PI_REACTOR_HOME || join(homedir(), ".pi-reactor");
const CRED_FILE = join(REACTOR_HOME, "credentials.json");
const SINKS_FILE = join(REACTOR_HOME, "sinks.json");
const ALERT_STATE_FILE = join(REACTOR_HOME, "telegram-alert-state.json");
const ALERT_LOCK_DIR = join(REACTOR_HOME, ".telegram-alert-state.lock");
const TELEGRAM_API_BASE = (process.env.PI_TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = 8_000;
const STATE_RETENTION_MS = 24 * 60 * 60 * 1000;

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
}

function telegramConfig() {
	const credentials = readJson(CRED_FILE);
	const sinks = readJson(SINKS_FILE);
	const token = credentials?.telegram?.botToken;
	const sink = Object.values(sinks?.sinks ?? {}).find(
		(value) => value?.kind === "telegram" && value?.chatId,
	);
	return { token: token || null, chatId: sink?.chatId || null };
}

function readAlertState(now = Date.now()) {
	const state = readJson(ALERT_STATE_FILE);
	const alerts = state?.alerts && typeof state.alerts === "object" ? state.alerts : {};
	return Object.fromEntries(
		Object.entries(alerts).filter(([, ts]) => Number.isFinite(Number(ts)) && now - Number(ts) < STATE_RETENTION_MS),
	);
}

function writeAlertState(alerts) {
	mkdirSync(REACTOR_HOME, { recursive: true });
	const tmp = `${ALERT_STATE_FILE}.${process.pid}.tmp`;
	writeFileSync(tmp, JSON.stringify({ alerts }), "utf8");
	renameSync(tmp, ALERT_STATE_FILE);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireStateLock() {
	mkdirSync(REACTOR_HOME, { recursive: true });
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

async function telegramFetch(token, method, init) {
	try {
		const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
			...init,
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		const data = await response.json().catch(() => ({}));
		return { ok: Boolean(response.ok && data.ok), data, status: response.status };
	} catch (error) {
		return { ok: false, data: {}, status: 0, error: String(error?.message || error) };
	}
}

/** 发送一条新的 Telegram 消息；dedupeKey+cooldownMs 可跨进程防重复。 */
export async function sendTelegramMessage({
	text,
	parseMode,
	disableWebPagePreview = true,
	dedupeKey,
	cooldownMs = 0,
}) {
	const raw = String(text ?? "").trim().slice(0, 4000);
	if (!raw) return { ok: false, sent: false, error: "empty-message" };
	const { token, chatId } = telegramConfig();
	if (!token || !chatId) return { ok: false, sent: false, error: "telegram-config-missing" };

	const reservation = await reserveAlert(dedupeKey, cooldownMs);
	if (reservation.deduped) return { ok: true, sent: false, deduped: true };

	const body = {
		chat_id: chatId,
		text: raw,
		disable_web_page_preview: disableWebPagePreview,
	};
	if (parseMode) body.parse_mode = parseMode;
	const result = await telegramFetch(token, "sendMessage", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!result.ok) {
		await releaseReservation(dedupeKey, reservation.reservedAt);
		return {
			ok: false,
			sent: false,
			error: result.error || result.data?.description || `telegram-http-${result.status}`,
		};
	}
	return { ok: true, sent: true, deduped: false, messageId: result.data?.result?.message_id };
}

/** 发送一张 base64 PNG/JPEG；用于验证码页面截图。 */
export async function sendTelegramPhoto({
	base64,
	caption = "",
	mediaType = "image/png",
	dedupeKey,
	cooldownMs = 0,
}) {
	if (!base64) return { ok: false, sent: false, error: "empty-photo" };
	const { token, chatId } = telegramConfig();
	if (!token || !chatId) return { ok: false, sent: false, error: "telegram-config-missing" };

	const reservation = await reserveAlert(dedupeKey, cooldownMs);
	if (reservation.deduped) return { ok: true, sent: false, deduped: true };

	const form = new FormData();
	form.set("chat_id", String(chatId));
	form.set("caption", String(caption).slice(0, 1024));
	form.set("photo", new Blob([Buffer.from(base64, "base64")], { type: mediaType }), mediaType === "image/jpeg" ? "1688-slider.jpg" : "1688-slider.png");
	const result = await telegramFetch(token, "sendPhoto", { method: "POST", body: form });
	if (!result.ok) {
		await releaseReservation(dedupeKey, reservation.reservedAt);
		return {
			ok: false,
			sent: false,
			error: result.error || result.data?.description || `telegram-http-${result.status}`,
		};
	}
	return { ok: true, sent: true, deduped: false, messageId: result.data?.result?.message_id };
}

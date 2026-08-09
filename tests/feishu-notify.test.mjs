/**
 * 飞书通知契约测试（替代原 tests/slider-alert.test.mjs 的 Telegram 版本）。
 *
 * 覆盖：1688 滑块告警走的两条路径——sendFeishuMessage（文本/Markdown）与 sendFeishuPhoto（截图），
 * 以及跨进程去重锁（同 dedupeKey 在冷却期内不得重复发送）。
 * 手法：用桩脚本顶替 lark-cli（LARK_CLI 环境变量），记录每次调用的 argv，不产生真实飞书流量。
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 生成一个记录 argv 并返回成功信封的 lark-cli 桩。 */
function makeLarkStub(dir) {
	const logFile = join(dir, "calls.log");
	const stub = join(dir, "lark-cli-stub.sh");
	// 每次调用把 argv 压成一行写入日志（消息正文可能含换行，必须先折行再落盘，否则行计数错乱）
	writeFileSync(
		stub,
		`#!/bin/sh\nprintf '%s' "$*" | tr '\\n' ' ' >> ${JSON.stringify(logFile)}\nprintf '\\n' >> ${JSON.stringify(logFile)}\nN=$(wc -l < ${JSON.stringify(logFile)} | tr -d ' ')\nprintf '{"ok":true,"data":{"message_id":"om_test_%s"}}' "$N"\n`,
		"utf8",
	);
	chmodSync(stub, 0o755);
	const calls = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean) : []);
	return { stub, calls };
}

test("飞书告警：文本发送 / Markdown 报告 / 同 key 冷却期去重 / 图片截图", async () => {
	const dir = mkdtempSync(join(tmpdir(), "3c-helper-feishu-"));
	const { stub, calls } = makeLarkStub(dir);

	process.env.LARK_CLI = stub;
	process.env.FEISHU_HOME = join(dir, "state");
	process.env.FEISHU_CHAT_ID = process.env.FEISHU_CHAT_ID || "ou_test_stub";
	process.env.FEISHU_ID_TYPE = "user";
	process.env.FEISHU_AS = "bot";

	try {
		const { sendFeishuMessage, sendFeishuPhoto } = await import(`../lib/feishu-notify.js?test=${Date.now()}`);

		// 1) 普通文本
		const first = await sendFeishuMessage({ text: "🚧 1688 搜索风控（滑块验证码）", dedupeKey: "slider-1688", cooldownMs: 60_000 });
		assert.equal(first.ok, true);
		assert.equal(first.sent, true);
		assert.equal(calls().length, 1);
		assert.match(calls()[0], /im \+messages-send/, "应调用 lark-cli 的发消息子命令");
		assert.match(calls()[0], /--text/, "普通文本应走 --text");
		assert.match(calls()[0], /--as bot/, "默认以 bot 身份发送（user 身份缺 scope）");

		// 2) 同 dedupeKey 在冷却期内不得重复发送
		const dup = await sendFeishuMessage({ text: "🚧 1688 搜索风控（滑块验证码）", dedupeKey: "slider-1688", cooldownMs: 60_000 });
		assert.equal(dup.deduped, true);
		assert.equal(dup.sent, false);
		assert.equal(calls().length, 1, "同一滑块在冷却期内不应重复提醒");

		// 3) Markdown 报告走 --markdown
		const md = await sendFeishuMessage({ text: "## 📊 任务报告\n- 目标：10 件", parseMode: "markdown" });
		assert.equal(md.sent, true);
		assert.match(calls()[1], /--markdown/, "Markdown 报告应走 --markdown");

		// 4) 图片：走 --image，且发完清理临时文件
		const photo = await sendFeishuPhoto({
			base64: Buffer.from("fake-png").toString("base64"),
			caption: "slider",
			dedupeKey: "photo-test",
			cooldownMs: 60_000,
		});
		assert.equal(photo.sent, true);
		assert.match(calls()[2], /--image/, "截图应走 --image");
		assert.match(calls()[2], /\.feishu-tmp\//, "--image 必须传相对路径（lark-cli 限制）");
		const leftovers = existsSync(join(ROOT, ".feishu-tmp")) ? readdirSync(join(ROOT, ".feishu-tmp")).filter((f) => f.startsWith("slider-")) : [];
		assert.deepEqual(leftovers, [], "发送后不得残留临时截图文件");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		delete process.env.LARK_CLI;
		delete process.env.FEISHU_HOME;
		delete process.env.FEISHU_ID_TYPE;
		delete process.env.FEISHU_AS;
	}
});

test("飞书告警：空消息 / 缺配置时 fail closed，不调用 CLI", async () => {
	const dir = mkdtempSync(join(tmpdir(), "3c-helper-feishu-neg-"));
	const { stub, calls } = makeLarkStub(dir);
	process.env.LARK_CLI = stub;
	process.env.FEISHU_HOME = join(dir, "state");

	try {
		const { sendFeishuMessage, sendFeishuPhoto } = await import(`../lib/feishu-notify.js?test=${Date.now()}-neg`);
		const empty = await sendFeishuMessage({ text: "   " });
		assert.equal(empty.ok, false);
		assert.equal(empty.error, "empty-message");

		const noPhoto = await sendFeishuPhoto({ base64: "" });
		assert.equal(noPhoto.ok, false);
		assert.equal(noPhoto.error, "empty-photo");

		assert.equal(calls().length, 0, "参数非法时不得调用 lark-cli");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		delete process.env.LARK_CLI;
		delete process.env.FEISHU_HOME;
	}
});

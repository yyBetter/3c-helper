import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";

function startTelegramStub(requests) {
	const server = createServer((req, res) => {
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => {
			requests.push({ url: req.url, body: Buffer.concat(chunks).toString("utf8") });
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, result: { message_id: requests.length } }));
		});
	});
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => resolve(server));
	});
}

test("1688 slider result auto-alerts, dedupes, and blocks agent drag", async () => {
	const requests = [];
	const reactorHome = mkdtempSync(join(tmpdir(), "3c-helper-alert-"));
	writeFileSync(join(reactorHome, "credentials.json"), JSON.stringify({ telegram: { botToken: "fake-token" } }));
	writeFileSync(join(reactorHome, "sinks.json"), JSON.stringify({ sinks: { telegram: { kind: "telegram", chatId: "123" } } }));
	const server = await startTelegramStub(requests);
	const address = server.address();
	process.env.PI_REACTOR_HOME = reactorHome;
	process.env.PI_TELEGRAM_API_BASE = `http://127.0.0.1:${address.port}`;

	try {
		const handlers = {};
		let progressTool;
		const pi = {
			on(name, handler) { handlers[name] = handler; },
			registerTool(definition) { progressTool = definition; },
		};
		const { default: registerProgressNotify } = await import(`../extensions/progress-notify.js?test=${Date.now()}`);
		registerProgressNotify(pi);

		const sliderResult = {
			toolName: "browser_navigate_page",
			input: { pageId: 7, url: "https://s.1688.com/selloffer/offer_search.htm" },
			content: [{ type: "text", text: "RootWebArea 验证码拦截 https://s.1688.com/_____tmd_____/punish 请拖动下方滑块完成验证" }],
		};
		await handlers.tool_result(sliderResult);
		assert.equal(requests.length, 1);
		assert.match(requests[0].url, /sendMessage$/);
		assert.match(requests[0].body, /1688/);

		await handlers.tool_result(sliderResult);
		assert.equal(requests.length, 1, "同一滑块在冷却期内不应重复提醒");

		const blocked = await handlers.tool_call({ toolName: "browser_drag", input: { pageId: 7 } });
		assert.equal(blocked?.block, true);
		assert.match(blocked?.reason || "", /人工处理/);

		const alertResult = await progressTool.execute("alert-1", { message: "🚧 测试独立告警", mode: "alert" });
		assert.match(alertResult.content[0].text, /独立告警已发送/);
		assert.equal(requests.length, 2, "显式 alert 必须发送新消息，不能编辑旧消息");
		assert.match(requests[1].url, /sendMessage$/);

		const { sendTelegramPhoto } = await import("../lib/telegram-notify.js");
		const photo = await sendTelegramPhoto({
			base64: Buffer.from("fake-png").toString("base64"),
			caption: "slider",
			dedupeKey: "photo-test",
			cooldownMs: 60_000,
		});
		assert.equal(photo.sent, true);
		assert.equal(requests.length, 3);
		assert.match(requests[2].url, /sendPhoto$/);
	} finally {
		await new Promise((resolve) => server.close(resolve));
		rmSync(reactorHome, { recursive: true, force: true });
		delete process.env.PI_REACTOR_HOME;
		delete process.env.PI_TELEGRAM_API_BASE;
	}
});

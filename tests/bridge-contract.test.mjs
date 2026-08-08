/**
 * Bridge 契约测试：指令识别（TASK_RE）、忙判定（pending+running）、批次契约、
 * Windows reactor 启动参数构造（execPath + dist/cli.js，无 shell / 无 .cmd，多行 --task 原样保留）、
 * offset 原子写、update_id 幂等。
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync, utimesSync, mkdir } from "node:fs";
import { spawn } from "node:child_process";
import { promisify } from "node:util";
const runChild = promisify(spawn);
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
	SUGGESTED_BATCH,
	DAILY_TOKEN_WARN,
	DAILY_TOKEN_HARD,
	TASK_RE,
	isBusyFromStatus,
	queueCountsFromStatus,
	parseTodayTokens,
	resolveReactorCliJs,
	buildReactorInvocation,
	buildTask,
	batchHintFor,
	saveOffsetAtomic,
	createProcessedTracker,
	acquireInstanceLock,
	releaseInstanceLock,
	prepareUpdateProcessing,
	processUpdatesBatch,
} from "../lib/bridge-core.js";

test("TASK_RE 覆盖客户手册指令（今天完成 100 个 / 继续 / 常规指令），不误命中闲聊", () => {
	for (const cmd of ["今天完成 100 个", "继续", "采集 20", "认领编辑 10", "认领 20 编辑 20", "完整目标 1000", "更新趋势", "清理采集失败", "目标 500", "做 30", "来 5 个"]) {
		assert.equal(TASK_RE.test(cmd), true, `应命中: ${cmd}`);
	}
	for (const chat of ["你好", "谢谢", "在吗", "哈哈哈"]) {
		assert.equal(TASK_RE.test(chat), false, `不应命中闲聊: ${chat}`);
	}
});

test("isBusy 同时检查 pending 与 running；解析失败 fail closed（null）", () => {
	assert.equal(isBusyFromStatus("queue   0 pending · 0 running"), false);
	assert.equal(isBusyFromStatus("queue   1 pending · 0 running"), true);
	assert.equal(isBusyFromStatus("queue   0 pending · 1 running"), true);
	assert.equal(isBusyFromStatus("queue   3 pending · 2 running"), true);
	assert.equal(isBusyFromStatus("未知格式输出"), null, "无法解析应返回 null（调用方按忙处理）");
	assert.deepEqual(queueCountsFromStatus("queue   2 pending · 1 running"), { pending: 2, running: 1 });
	assert.equal(parseTodayTokens("today   6 runs · 61523665 tokens (no cap)"), 61523665);
});

test("批次契约：C14——本 run 只执行首批 ≤10 件，报告剩余；发「继续」才下一批", () => {
	assert.equal(SUGGESTED_BATCH, 10);
	assert.ok(DAILY_TOKEN_WARN > 0 && DAILY_TOKEN_HARD > DAILY_TOKEN_WARN);
	const task = buildTask("采集 200");
	assert.match(task, /只执行首批最多 10 件/);
	assert.match(task, /报告/);
	assert.match(task, /「继续」才执行下一批/);
	const hint = batchHintFor("采集 200");
	assert.match(hint, /只执行首批最多 10 件/);
	assert.match(hint, /「继续」才做下一批/);
	assert.equal(batchHintFor("采集 5"), "");
	assert.equal(batchHintFor("更新趋势"), "");
});

test("buildTask：包含断点检查提示；「继续」指令附带续跑提示", () => {
	const task = buildTask("继续");
	assert.match(task, /断点检查/);
	const normal = buildTask("采集 20");
	assert.doesNotMatch(normal, /用户指令是「继续」/);
});

test("resolveReactorCliJs：从 npm 布局解析 dist/cli.js；buildReactorInvocation Windows 无 shell/无 .cmd/多行保留", () => {
	const dir = mkdtempSync(join(tmpdir(), "reactor-fixture-"));
	const pkgDir = join(dir, "pi-reactor");
	mkdirSync(join(pkgDir, "dist"), { recursive: true });
	writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "pi-reactor", bin: { "pi-reactor": "./dist/cli.js" } }));
	writeFileSync(join(pkgDir, "dist", "cli.js"), "#!/usr/bin/env node\n");
	const reactorBin = join(dir, ".bin", "pi-reactor");
	try {
		const cliJs = resolveReactorCliJs(reactorBin);
		assert.ok(cliJs && cliJs.endsWith("cli.js"), `应解析到 cli.js: ${cliJs}`);

		// Windows：execPath + dist/cli.js，无 shell、无 .cmd
		const multiLineTask = "用户通过 Telegram 发出指令：采集 20\n第二行约束\n第三行";
		const inv = buildReactorInvocation("win32", "C:\\node.exe", reactorBin, ["emit", "--agent", "collector", "--task", multiLineTask, "--notify", "telegram"]);
		assert.ok(inv, "Windows 不应返回 null（禁止回退 .cmd）");
		assert.equal(inv.shell, false);
		assert.equal(inv.command, "C:\\node.exe");
		assert.equal(inv.args[0], cliJs);
		assert.equal(inv.args[5], multiLineTask, "多行 --task 必须作为单个 argv 原样传递");
		assert.ok(!inv.args.some((a) => /\.cmd$/i.test(a)), "不得出现 .cmd");

		// Mac 同构
		const mac = buildReactorInvocation("darwin", "/usr/local/bin/node", reactorBin, ["status"]);
		assert.equal(mac.command, "/usr/local/bin/node");
		assert.equal(mac.args[1], "status");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("resolveReactorCliJs 缺失时：Windows 返回 null（fail closed），Mac 回退 bin", () => {
	const missing = join(tmpdir(), "no-such-pi-reactor", ".bin", "pi-reactor");
	assert.equal(buildReactorInvocation("win32", "C:\\node.exe", missing, ["status"]), null);
	const mac = buildReactorInvocation("darwin", "/usr/local/bin/node", missing, ["status"]);
	assert.equal(mac.command, missing);
	assert.equal(mac.shell, false);
});

test("saveOffsetAtomic：tmp+rename 原子写，无 .tmp 残留", () => {
	const dir = mkdtempSync(join(tmpdir(), "offset-"));
	const file = join(dir, "bot-offset.txt");
	try {
		saveOffsetAtomic(file, 42);
		assert.equal(readFileSync(file, "utf8"), "42");
		assert.equal(existsSync(file + ".tmp"), false, "不应残留 .tmp");
		saveOffsetAtomic(file, 99);
		assert.equal(readFileSync(file, "utf8"), "99");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("createProcessedTracker：update_id 幂等 + 跨实例持久化（done 返回 {first, persisted}）", () => {
	const dir = mkdtempSync(join(tmpdir(), "processed-"));
	const file = join(dir, "bot-processed.json");
	try {
		const t1 = createProcessedTracker(file);
		assert.equal(t1.seen(1), false);
		assert.deepEqual(t1.done(1), { first: true, persisted: true });
		assert.equal(t1.seen(1), true);
		assert.deepEqual(t1.done(1), { first: false, persisted: true }, "重复 done first=false");
		t1.done(5);
		// 新实例（模拟重启）：lastDone 持久化 → 旧 id 不再处理
		const t2 = createProcessedTracker(file);
		assert.equal(t2.seen(1), true);
		assert.equal(t2.seen(5), true);
		assert.equal(t2.seen(6), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("C13: 跨进程单实例锁——原子创建/存活拦截/stale 恢复/释放", () => {
	const dir = mkdtempSync(join(tmpdir(), "instance-lock-"));
	const lock = join(dir, "bot-bridge.lock");
	try {
		// 首次获取：成功
		const a = acquireInstanceLock(lock, { pid: process.pid });
		assert.equal(a.ok, true);
		assert.equal(readFileSync(join(lock, "pid"), "utf8"), String(process.pid));
		// 第二实例（持有者存活）：拒绝（防双 bridge）
		const b = acquireInstanceLock(lock, { pid: process.pid + 1000 });
		assert.equal(b.ok, false);
		assert.equal(b.holderPid, process.pid);
		assert.equal(existsSync(join(lock, "pid")), true, "存活锁不得被破坏");
		// 释放后可重新获取
		assert.equal(releaseInstanceLock(lock), true);
		const c = acquireInstanceLock(lock, { pid: process.pid });
		assert.equal(c.ok, true);
		releaseInstanceLock(lock);
		// stale 锁（持有 pid 已死）→ 自动恢复
		mkdirSync(lock);
		writeFileSync(join(lock, "pid"), "999999999");
		const d = acquireInstanceLock(lock, { pid: process.pid });
		assert.equal(d.ok, true, "stale 锁应自动恢复");
		releaseInstanceLock(lock);
		// 清理后目录不存在
		assert.equal(existsSync(lock), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue 5+3: 非持有者 release 拒绝；持有者释放成功；孤儿锁（缺失/损坏 pid）遵守 grace", () => {
	const dir = mkdtempSync(join(tmpdir(), "lock-release-"));
	const lock = join(dir, "bot-bridge.lock");
	const oldTimeSec = (Date.now() - 10_000) / 1000; // utimesSync 数字参数按秒
	try {
		// 持有者 A（测试进程自身）
		const a = acquireInstanceLock(lock, { pid: process.pid });
		assert.equal(a.ok, true);
		// 非持有者 B 释放 → 拒绝，锁仍在
		assert.equal(releaseInstanceLock(lock, { pid: process.pid + 1 }), false, "非持有者释放必须被拒绝");
		assert.equal(existsSync(lock), true, "非持有者释放不得删除锁");
		// 持有者释放 → 成功
		assert.equal(releaseInstanceLock(lock, { pid: process.pid }), true);
		assert.equal(existsSync(lock), false);
		// 孤儿锁（pid 缺失）：grace 内拒绝删除（可能在初始化），超 grace 才清理
		mkdirSync(lock);
		assert.equal(releaseInstanceLock(lock, { pid: process.pid + 1 }), false, "无 pid 孤儿锁 grace 内不得删除");
		assert.equal(existsSync(lock), true);
		utimesSync(lock, oldTimeSec, oldTimeSec);
		assert.equal(releaseInstanceLock(lock, { pid: process.pid + 1 }), true, "无 pid 孤儿锁超 grace 允许清理");
		assert.equal(existsSync(lock), false);
		// 损坏 pid（非数字）：不得当作有效持有者卡死（Number('bad')=NaN bug），按孤儿锁 grace 规则
		mkdirSync(lock);
		writeFileSync(join(lock, "pid"), "garbage-not-a-pid");
		assert.equal(releaseInstanceLock(lock, { pid: process.pid + 1 }), false, "损坏 pid 孤儿锁 grace 内不得删除");
		utimesSync(lock, oldTimeSec, oldTimeSec);
		assert.equal(releaseInstanceLock(lock, { pid: process.pid + 1 }), true, "损坏 pid 孤儿锁超 grace 允许清理");
		assert.equal(existsSync(lock), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue 5: stale 锁并发认领——两个进程同时抢 stale 锁，恰一个成功（无互相删除新锁）", async () => {
	const dir = mkdtempSync(join(tmpdir(), "lock-race-"));
	const lock = join(dir, "bot-bridge.lock");
	const libUrl = new URL("../lib/bridge-core.js", import.meta.url).href;
	// 子进程：等待 start 门闩文件 → 并发抢 stale 锁 → 赢家写 acquired 并持有 2s（覆盖对方重试窗口）；
	// 输家写 blocked 后退出。marker 文件用于确定性断言（不依赖进程退出码时序）。
	const childCode = `
import("${libUrl}").then(async (m) => {
	const lock = process.argv[1];
	const marker = process.argv[2];
	const gate = process.argv[3];
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const { readFileSync, writeFileSync, existsSync } = await import("node:fs");
	// 等 start 门闩，保证两个进程同时发起竞争
	for (let i = 0; i < 200 && !existsSync(gate); i++) await sleep(10);
	const r = m.acquireInstanceLock(lock);
	if (!r.ok) {
		writeFileSync(marker, "blocked");
		process.exit(1);
	}
	writeFileSync(marker, "acquired");
	// 持有 2s：确保对方的 stale 重试发生在持有期内（观察到存活持有者 → blocked）
	await sleep(3000); // 持有 3s：覆盖对方重试与冷启动延迟窗口
	process.exit(0);
});
`;
	const runOne = (marker) =>
		new Promise((resolve) => {
			const child = spawn(process.execPath, ["--input-type=module", "-e", childCode, lock, marker, join(dir, "start.gate")], { stdio: "ignore" });
			child.on("error", () => resolve({ status: 1 }));
			child.on("exit", (code) => resolve({ status: code }));
		});
	try {
		for (let round = 0; round < 3; round++) {
			rmSync(lock, { recursive: true, force: true });
			mkdirSync(lock);
			writeFileSync(join(lock, "pid"), "999999999"); // stale：持有 pid 已死
			const marker0 = join(dir, `m0-${round}.txt`);
			const marker1 = join(dir, `m1-${round}.txt`);
			const gate = join(dir, `start-${round}.gate`);
			rmSync(gate, { force: true });
			const procsPromise = Promise.all([runOne(marker0), runOne(marker1)]);
			// 等两个子进程都就绪（各自已开始轮询门闩），再放行竞争
			await sleep(500);
			writeFileSync(gate, "go");
			const procs = await procsPromise;
			const markers = [marker0, marker1].map((f) => { try { return readFileSync(f, "utf8"); } catch { return "none"; } });
			const acquired = markers.filter((m) => m === "acquired").length;
			const blocked = markers.filter((m) => m === "blocked").length;
			assert.equal(acquired, 1, `第 ${round + 1} 轮：恰一个进程获得锁（实际 acquired=${acquired} markers=${markers.join(",")}）`);
			assert.equal(blocked, 1, `第 ${round + 1} 轮：另一进程必须被存活持有者拦截（blocked=${blocked}）`);
			assert.equal(procs.filter((p) => p.status === 0).length, 1, "恰一个子进程成功退出");
			rmSync(lock, { recursive: true, force: true });
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("P0-3: 空 pid 新锁在 grace 期内视为 busy（防偷锁）；超过 grace 才原子接管", () => {
	const dir = mkdtempSync(join(tmpdir(), "lock-grace-"));
	const lock = join(dir, "bot-bridge.lock");
	const oldTimeSec = (Date.now() - 10_000) / 1000; // utimesSync 数字参数按秒
	try {
		// 1) 空 pid 新锁（无 pid 文件）+ grace 内 → busy（可能是正在写 pid 的新锁）
		mkdirSync(lock);
		const fresh = acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 });
		assert.equal(fresh.ok, false, "空 pid 新鲜锁在 grace 内必须视为忙");
		assert.match(fresh.reason, /grace/, "必须说明 grace 语义");
		assert.equal(existsSync(lock), true, "不得删掉正在初始化的锁");
		// 2) 超过 grace 的空 pid 锁 → 原子接管
		utimesSync(lock, oldTimeSec, oldTimeSec);
		const staleTakeover = acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 });
		assert.equal(staleTakeover.ok, true, "超过 grace 的空 pid 孤儿锁可接管");
		assert.equal(readFileSync(join(lock, "pid"), "utf8"), String(process.pid), "接管后 pid 归新持有者");
		releaseInstanceLock(lock, { pid: process.pid });
		// 3) 损坏 pid（非数字）同样走 grace
		mkdirSync(lock);
		writeFileSync(join(lock, "pid"), "garbage-not-a-pid");
		assert.equal(acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 }).ok, false, "损坏 pid 在 grace 内视为忙");
		utimesSync(lock, oldTimeSec, oldTimeSec);
		assert.equal(acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 }).ok, true, "损坏 pid 超 grace 可接管");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("P0-3: 8 进程并发抢全新锁——恰 1 成功，7 被拦（稳定快速）", async () => {
	const dir = mkdtempSync(join(tmpdir(), "lock-race8-"));
	const lock = join(dir, "bot-bridge.lock"); // 初始不存在：8 进程同时发起竞争
	const libUrl = new URL("../lib/bridge-core.js", import.meta.url).href;
	const childCode = `
import("${libUrl}").then(async (m) => {
	const lock = process.argv[1];
	const gate = process.argv[2];
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const { existsSync } = await import("node:fs");
	for (let i = 0; i < 200 && !existsSync(gate); i++) await sleep(10);
	const r = m.acquireInstanceLock(lock);
	if (!r.ok) process.exit(1);
	await sleep(800); // 持有窗口，确保输家观察到存活持有者
	process.exit(0);
});
`;
	const runOne = () =>
		new Promise((resolve) => {
			const child = spawn(process.execPath, ["--input-type=module", "-e", childCode, lock, join(dir, "start.gate")], { stdio: "ignore" });
			child.on("error", () => resolve({ status: 1 }));
			child.on("exit", (code) => resolve({ status: code }));
		});
	try {
		for (let round = 0; round < 3; round++) {
			rmSync(lock, { recursive: true, force: true });
			const gate = join(dir, `start-${round}.gate`);
			rmSync(gate, { force: true });
			const procsPromise = Promise.all(Array.from({ length: 8 }, () => runOne()));
			await sleep(300);
			writeFileSync(gate, "go");
			const procs = await procsPromise;
			const wins = procs.filter((p) => p.status === 0).length;
			assert.equal(wins, 1, `第 ${round + 1} 轮：8 进程并发抢锁应恰 1 成功（实际 ${wins}）`);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue 5: prepareUpdateProcessing——offset 原子持久化失败即 fail closed（不处理/不 emit）", () => {
	const dir = mkdtempSync(join(tmpdir(), "offset-fail-"));
	try {
		// 正常：可处理，offset 前进
		const ok = prepareUpdateProcessing({ offsetFile: join(dir, "offset.txt"), updateId: 42, currentOffset: 10 });
		assert.equal(ok.ok, true);
		assert.equal(ok.offset, 43);
		assert.equal(readFileSync(join(dir, "offset.txt"), "utf8"), "43");
		// 故障注入：offsetFile 所在目录不存在 → 持久化失败 → 必须 ok:false（调用方跳过该 update）
		const bad = prepareUpdateProcessing({ offsetFile: join(dir, "no-such-dir", "offset.txt"), updateId: 42, currentOffset: 10 });
		assert.equal(bad.ok, false, "持久化失败必须 fail closed");
		assert.ok(bad.reason.length > 0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("issue 5: tracker 持久化失败不得谎称持久成功（done 返回 persisted:false）", () => {
	const dir = mkdtempSync(join(tmpdir(), "tracker-fail-"));
	try {
		// 正常：persisted:true
		const t1 = createProcessedTracker(join(dir, "ok.json"));
		assert.deepEqual(t1.done(7), { first: true, persisted: true });
		assert.equal(t1.done(7).first, false, "重复 done 的 first=false");
		// 故障注入：父目录不存在 → rename 失败 → persisted:false
		const t2 = createProcessedTracker(join(dir, "no-such-dir", "x.json"));
		assert.deepEqual(t2.done(8), { first: true, persisted: false }, "落盘失败必须 persisted:false");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("item2: processUpdatesBatch——首项 offset 持久化失败立即中止整批，后续 update 不处理", async () => {
	const dir = mkdtempSync(join(tmpdir(), "batch-fail-"));
	try {
		const badOffsetFile = join(dir, "no-such-dir", "offset.txt"); // 持久化必失败
		const seen = new Set();
		let handled = [];
		const res = await processUpdatesBatch({
			offsetFile: badOffsetFile,
			updates: [{ update_id: 1 }, { update_id: 2 }],
			currentOffset: 0,
			seen: (id) => seen.has(id),
			handle: async (u) => handled.push(u.update_id),
		});
		assert.equal(res.aborted, true, "首项失败必须中止整批");
		assert.equal(res.processed, 0, "不得处理任何 update");
		assert.deepEqual(handled, [], "第二项也不得处理（避免 offset 越过失败项导致永久丢失）");
		assert.equal(res.offset, 0, "offset 不得前进");

		// 成功路径：两项都处理
		const okFile = join(dir, "offset.txt");
		handled = [];
		const ok = await processUpdatesBatch({
			offsetFile: okFile,
			updates: [{ update_id: 1 }, { update_id: 2 }],
			currentOffset: 0,
			seen: (id) => seen.has(id),
			handle: async (u) => handled.push(u.update_id),
		});
		assert.equal(ok.aborted, false);
		assert.equal(ok.processed, 2);
		assert.deepEqual(handled, [1, 2]);
		assert.equal(ok.offset, 3);
		assert.equal(readFileSync(okFile, "utf8"), "3");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("item2(锁): pid=0/非正整数不得当作有效持有者——acquire/release 均按孤儿锁+grace 处理", () => {
	const dir = mkdtempSync(join(tmpdir(), "lock-pid0-"));
	const lock = join(dir, "bot-bridge.lock");
	const oldTimeSec = (Date.now() - 10_000) / 1000;
	try {
		// 1) pid 文件为 "0"：fresh → acquire 视为孤儿（grace 内 busy），不得立即绕 grace 接管
		mkdirSync(lock);
		writeFileSync(join(lock, "pid"), "0");
		const fresh = acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 });
		assert.equal(fresh.ok, false, "pid=0 新鲜锁不得立即接管（视为孤儿走 grace）");
		assert.match(fresh.reason, /grace/, "必须按 grace 语义视为忙");
		// 2) 过期后 → 可接管
		utimesSync(lock, oldTimeSec, oldTimeSec);
		assert.equal(acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 }).ok, true, "pid=0 过期孤儿锁可接管");
		// 3) release：pid=0 的锁，非持有者(即便传 pid=0) fresh → 拒绝；过期 → 清理
		rmSync(lock, { recursive: true, force: true });
		mkdirSync(lock);
		writeFileSync(join(lock, "pid"), "0");
		assert.equal(releaseInstanceLock(lock, { pid: 0, now: Date.now(), graceMs: 5000 }), false, "pid=0 孤儿锁 grace 内不得释放");
		utimesSync(lock, oldTimeSec, oldTimeSec);
		assert.equal(releaseInstanceLock(lock, { pid: 0, now: Date.now(), graceMs: 5000 }), true, "pid=0 孤儿锁超 grace 可清理");
		// 4) 负值/超安全整数同样非持有者
		for (const bad of ["-1", String(Number.MAX_SAFE_INTEGER + 1)]) {
			rmSync(lock, { recursive: true, force: true });
			mkdirSync(lock);
			writeFileSync(join(lock, "pid"), bad);
			const fr = acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 });
			assert.equal(fr.ok, false, `pid=${bad} 新鲜锁按孤儿处理（busy）`);
			assert.match(fr.reason, /grace/);
			utimesSync(lock, oldTimeSec, oldTimeSec);
			assert.equal(acquireInstanceLock(lock, { pid: process.pid, now: Date.now(), graceMs: 5000 }).ok, true, `pid=${bad} 过期可接管`);
		}
		// 5) 调用方 pid 必须为安全正整数：pid=0 / 超安全整数直接拒绝（fail fast），且不得创建锁
		const zeroPath = join(dir, "zero-lock");
		const zero = acquireInstanceLock(zeroPath, { pid: 0 });
		assert.equal(zero.ok, false);
		assert.match(zero.reason, /pid 非法/);
		assert.equal(existsSync(zeroPath), false, "pid=0 不得创建锁目录");
		const unsafePid = Number.MAX_SAFE_INTEGER + 1;
		const unsafePath = join(dir, "unsafe-lock");
		const unsafe = acquireInstanceLock(unsafePath, { pid: unsafePid });
		assert.equal(unsafe.ok, false, "超安全整数 pid 必须拒绝（否则写出解析器视为非法的 pid，自己持有却无法释放/被当孤儿）");
		assert.match(unsafe.reason, /pid 非法/);
		assert.equal(existsSync(unsafePath), false, "超安全整数 pid 不得创建锁目录");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

/**
 * 任务解析契约测试：指令识别（TASK_RE）、批次契约（首批 ≤10）、buildTask 断点提示、
 * 状态原子写（tmp+rename，无残留）。
 *
 * 历史：原 tests/bridge-contract.test.mjs（pi bot 桥时代）；2026-08-09 迁移到飞书 + WorkBuddy 后，
 * reactor 启动参数构造 / 队列忙判定 / update_id 幂等 / 跨进程单实例锁等 pi 专属逻辑随 bot 桥一并删除，
 * 只保留任务解析这一层纯逻辑。
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SUGGESTED_BATCH, TASK_RE, buildTask, batchHintFor, saveStateAtomic } from "../lib/task-parse.js";

test("TASK_RE 覆盖客户手册指令（今天完成 100 个 / 继续 / 常规指令），不误命中闲聊", () => {
	for (const cmd of ["今天完成 100 个", "继续", "采集 20", "认领编辑 10", "认领 20 编辑 20", "完整目标 1000", "更新趋势", "清理采集失败", "目标 500", "做 30", "来 5 个"]) {
		assert.equal(TASK_RE.test(cmd), true, `应命中: ${cmd}`);
	}
	for (const chat of ["你好", "谢谢", "在吗", "哈哈哈"]) {
		assert.equal(TASK_RE.test(chat), false, `不应命中闲聊: ${chat}`);
	}
});

test("批次契约：C14——本 run 只执行首批 ≤10 件，报告剩余；发「继续」才下一批", () => {
	assert.equal(SUGGESTED_BATCH, 10);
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

test("buildTask：飞书口径 + 断点检查提示；「继续」指令附带续跑提示", () => {
	const task = buildTask("继续");
	assert.match(task, /断点检查/);
	assert.match(task, /飞书/, "任务描述应说明指令来自飞书");
	assert.doesNotMatch(task, /Telegram/i, "不得残留 Telegram 口径");
	const normal = buildTask("采集 20");
	assert.doesNotMatch(normal, /用户指令是「继续」/);
	assert.match(normal, /feishu-report\.mjs/, "最终输出约束应指向飞书报告脚本");
});

test("saveStateAtomic：tmp+rename 原子写，无 .tmp 残留；支持字符串与对象", () => {
	const dir = mkdtempSync(join(tmpdir(), "task-parse-"));
	try {
		const f = join(dir, "state.json");
		saveStateAtomic(f, "123");
		assert.equal(readFileSync(f, "utf8"), "123");
		assert.equal(existsSync(`${f}.tmp`), false, "不得残留 .tmp");

		saveStateAtomic(f, { last_msg_id: "om_abc", n: 7 });
		const parsed = JSON.parse(readFileSync(f, "utf8"));
		assert.equal(parsed.last_msg_id, "om_abc");
		assert.equal(parsed.n, 7);
		assert.equal(existsSync(`${f}.tmp`), false, "不得残留 .tmp");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

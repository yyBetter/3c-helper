/**
 * bridge 纯逻辑（无网络/无长轮询副作用，便于单元测试）
 *
 * 契约（2026-08-08 定稿，AGENTS.md / README / 客户手册 / HANDOFF 口径一致）：
 * - 批次：bot 桥（Telegram）触发任务，单批建议 ≤ SUGGESTED_BATCH 件；超出由 Agent 按 AGENTS.md
 *   软目标原则分批执行并在报告中说明进度（非硬拦截）；reactor 直发任务不受此限（已验证 60 件/批）。
 * - 忙判定：isBusy 同时看 pending 与 running；status 无法解析时 fail closed（视为忙）。
 * - 指令识别：TASK_RE 覆盖客户手册全部入口（含「今天完成 100 个」「继续」）。
 * - Windows 执行：绝不 execFile 直接跑 .cmd（CreateProcess 无法执行批处理，且 cmd.exe /c 会按换行
 *   拆行截断多行 --task 并引入注入面）；统一用 process.execPath 直接运行 pi-reactor 的 JS 入口
 *   （dist/cli.js），参数数组原样传递，无 shell 无注入。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

export const SUGGESTED_BATCH = 10; // bot 桥单批上限（AGENTS.md「单批上限」：本 run 只执行首批 ≤10 件）
export const DAILY_TOKEN_WARN = 50_000_000;
export const DAILY_TOKEN_HARD = 100_000_000;

/** 指令识别：客户手册指令表 + 「今天完成 100 个」+「继续」都能命中；闲聊不命中 */
export const TASK_RE =
	/(继续|采集|认领|编辑|趋势|清理|完整目标|上货|补货|采\s*\d|认领\s*\d|编辑\s*\d|完成\s*\d|目标\s*\d|做\s*\d|来\s*\d|今天完成)/i;

/**
 * 解析 pi-reactor status 输出 → 忙/闲。
 * 实测格式：`queue   0 pending · 0 running`
 * 返回：true/false；无法解析返回 null（调用方按 fail closed 处理）。
 */
export function isBusyFromStatus(stdout) {
	const m = String(stdout ?? "").match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
	if (!m) return null;
	return Number(m[1]) > 0 || Number(m[2]) > 0;
}

/** 解析队列计数；无法解析返回 null。 */
export function queueCountsFromStatus(stdout) {
	const m = String(stdout ?? "").match(/queue\s+(\d+)\s+pending\s*·\s*(\d+)\s+running/);
	if (!m) return null;
	return { pending: Number(m[1]), running: Number(m[2]) };
}

/** 解析今日 token 消耗（`today   6 runs · 61523665 tokens (no cap)`）。 */
export function parseTodayTokens(stdout) {
	const m = String(stdout ?? "").match(/(\d+)\s+tokens/);
	return m ? Number(m[1]) : 0;
}

/**
 * 解析 pi-reactor 的 JS 入口（bin 指向 dist/cli.js，Node ≥22 可直接用 process.execPath 运行）。
 * @param {string} reactorBin 形如 <npm-root>/node_modules/.bin/pi-reactor 的 bin 路径
 * @returns {string|null} dist/cli.js 绝对路径；解析失败返回 null（调用方回退 Mac bin 直接执行）
 */
export function resolveReactorCliJs(reactorBin) {
	if (!reactorBin) return null;
	const pkgDir = join(dirname(reactorBin), "..", "pi-reactor");
	const pkgPath = join(pkgDir, "package.json");
	try {
		if (existsSync(pkgPath)) {
			const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
			const bin = pkg?.bin?.["pi-reactor"];
			if (typeof bin === "string") {
				const js = join(pkgDir, bin);
				if (existsSync(js)) return js;
			}
		}
	} catch {
		/* 解析失败走兜底 */
	}
	const direct = join(pkgDir, "dist", "cli.js");
	return existsSync(direct) ? direct : null;
}

/**
 * 构造跨平台 reactor 调用。Windows 与 Mac 统一：
 * [process.execPath, <dist/cli.js>, ...args] —— 无 shell、无 .cmd、参数原样传递。
 * 解析失败时：Windows 返回 null（禁止回退 .cmd，由调用方报错）；Mac 回退直接执行 bin
 * （Mac bin 是带 shebang 的可执行文件）。
 */
export function buildReactorInvocation(platform, execPath, reactorBin, args) {
	const cliJs = resolveReactorCliJs(reactorBin);
	if (cliJs) return { command: execPath, args: [cliJs, ...args], shell: false };
	if (platform === "win32") return null;
	return { command: reactorBin, args, shell: false };
}

/** 生成任务描述（批次契约：本 run 只执行首批 ≤10 件，报告剩余；用户发「继续」才做下一批）。 */
export function buildTask(userText) {
	const isContinue = /继续/.test(String(userText ?? "").trim());
	const continueHint = isContinue
		? "用户指令是「继续」：先按 AGENTS.md 断点检查（读 current_task.json + 店小秘实际状态 + reports.md 最近一条）判断上次任务做到哪一步，只做剩余部分，不重跑已完成的环节，最后按报告规范汇报。\n"
		: "";
	return (
		`用户通过 Telegram 发出指令：${userText}\n` +
		"请按 AGENTS.md 任务模型判断任务类型（更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N / 清理采集失败项）并执行，按报告规范输出（Markdown 卡片 + emoji 状态）。先读 experience.md 与 knowledge/。\n" +
		continueHint +
		`【批次契约】本 run 只执行首批最多 ${SUGGESTED_BATCH} 件（bot 桥单批上限，AGENTS.md 口径一致）；若目标 N>${SUGGESTED_BATCH}，执行完首批 ${SUGGESTED_BATCH} 件后停止并在报告中写明剩余件数，用户发「继续」才执行下一批。reactor 直发任务不受此限（已验证 60 件/批）。实际执行数按 AGENTS.md 软目标原则判断（实时查池子/可采量），不硬凑不虚报。\n` +
		"【最终输出约束】任务结束时：完整报告必须通过 progress_notify（mode=report）推送给用户；你的最终回复（会作为任务通知再次推送到 Telegram）只写一行简短摘要（≤80 字，如「✅ 认领编辑完成 4/8，报告已推送」），不要重复报告全文，避免用户收到两条重复消息。"
	);
}

function escNum(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** 批次提示（>SUGGESTED_BATCH 时给出“首批 ≤10 + 继续下一批”说明；否则空串）。 */
export function batchHintFor(text, suggestedBatch = SUGGESTED_BATCH) {
	const numMatch = String(text ?? "").match(/(\d+)/);
	if (!numMatch) return "";
	const n = Number(numMatch[1]);
	if (Number.isFinite(n) && n > suggestedBatch) {
		return `📌 目标 <b>${escNum(numMatch[1])}</b> 件：本 run 只执行首批最多 ${suggestedBatch} 件，完成后报告剩余件数，发「继续」才做下一批。`;
	}
	return "";
}

/** offset 原子写：先写 tmp 再 rename，避免半截文件导致重复拉取。 */
export function saveOffsetAtomic(file, offset) {
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, String(offset), "utf8");
	renameSync(tmp, file);
}

/**
 * issue 5（v0.2.1 修复）：推进 offset 前必须先原子持久化成功，失败即 fail closed。
 * 返回 { ok:true, offset } 可处理该 update；{ ok:false, reason } 表示不得处理/不得 emit，等待重投。
 */
export function prepareUpdateProcessing({ offsetFile, updateId, currentOffset }) {
	const next = Math.max(Number(currentOffset) || 0, Number(updateId) + 1);
	try {
		saveOffsetAtomic(offsetFile, next);
		return { ok: true, offset: next };
	} catch (e) {
		return { ok: false, offset: Number(currentOffset) || 0, reason: String(e?.message || e) };
	}
}

/**
 * 处理一个 getUpdates 批次（v0.2.1 三路复验修复）：
 * 任一 update 的 offset 原子持久化失败 → 立即中止整批（后续 update 一律不处理，避免后一个
 * 保存成功把 offset 越过失败项导致其永久丢失——与“等待重投”语义一致）。
 * @param {object} opts { offsetFile, updates, currentOffset, seen, handle }
 * @returns {Promise<{ offset, processed, aborted, reason? }>}
 */
export async function processUpdatesBatch({ offsetFile, updates, currentOffset, seen, handle }) {
	let offset = Number(currentOffset) || 0;
	let processed = 0;
	for (const u of Array.isArray(updates) ? updates : []) {
		const prep = prepareUpdateProcessing({ offsetFile, updateId: u.update_id, currentOffset: offset });
		if (!prep.ok) {
			return { offset, processed, aborted: true, reason: prep.reason };
		}
		offset = prep.offset;
		if (seen && seen(u.update_id)) continue;
		if (handle) await handle(u);
		processed++;
	}
	return { offset, processed, aborted: false };
}

/** 进程存活检查（跨平台）：pid 不存在/无权限 → false。 */
export function isProcessAlive(pid) {
	const p = Number(pid);
	if (!Number.isInteger(p) || p <= 0) return false;
	try {
		process.kill(p, 0);
		return true;
	} catch (e) {
		return e?.code === "EPERM"; // 存在但无权限 → 仍视为存活
	}
}

/**
 * 跨进程单实例锁（防双 bridge：getUpdates Conflict 事故，2026-08-08 D21）。
 * v0.2.1 加固：
 *   - stale 锁恢复用原子 rename 认领（CAS）：并发时只有 rename 成功的一方接管，不会互删新锁；
 *   - v0.2.1 三路复验修复（P0-3）：首次 mkdir 与写 pid 之间存在窗口——竞争者会把“空 pid 新锁”
 *     当 stale 偷走。现在 pid 缺失/损坏的锁在 grace 期内一律视为 busy（可能是正在初始化的新锁）；
 *     只有超过 grace 才允许原子 rename 接管；
 *   - release 只允许锁持有 PID（或 pid 缺失/损坏且已超 grace 的孤儿锁）删除，非持有者拒绝。
 * 返回 { ok, pid?, existed?, holderPid?, reason? }；ok=false 时调用方必须退出。
 */
export function acquireInstanceLock(lockDir, { pid = process.pid, now = Date.now(), graceMs = 5000 } = {}) {
	const pidFile = join(lockDir, "pid");
	try {
		mkdirSync(lockDir); // 排他：已存在则抛 EEXIST
		try {
			// 新调用方 pid 必须为安全正整数（Number.isSafeInteger：1..MAX_SAFE_INTEGER）。
			// 否则会写出一个本锁解析器视为非法的 pid（解析器拒绝 >MAX_SAFE），导致自己持有却无法释放/被当孤儿。
			if (!Number.isSafeInteger(Number(pid)) || Number(pid) <= 0) {
				rmSync(lockDir, { recursive: true, force: true });
				return { ok: false, reason: `pid 非法（${String(pid)}）——锁持有者必须是安全正整数（1..${Number.MAX_SAFE_INTEGER}）` };
			}
			writeFileSync(pidFile, String(pid), "utf8");
		} catch {
			rmSync(lockDir, { recursive: true, force: true });
			return { ok: false, reason: "锁目录创建后写入 pid 失败" };
		}
		return { ok: true, pid };
	} catch (e) {
		if (e?.code !== "EEXIST") return { ok: false, reason: String(e?.message || e) };
		// 锁已存在：读持有者 PID（仅接受正整数；0/负值/超安全整数/非数字/缺失/损坏 → holder=null，按孤儿锁处理）
		let holder = null;
		try {
			const raw = readFileSync(pidFile, "utf8").trim();
			if (/^\d+$/.test(raw)) {
				const n = Number(raw);
				if (Number.isInteger(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER) holder = n;
			}
		} catch {
			/* pid 文件缺失/损坏 → holder=null */
		}
		let age = 0;
		try {
			age = now - statSync(lockDir).mtimeMs;
		} catch {
			/* stat 失败（目录刚被删）→ 直接重试 */
			return acquireInstanceLock(lockDir, { pid, now, graceMs });
		}
		if (holder == null) {
			// pid 缺失/损坏：grace 期内视为 busy（可能是正在写 pid 的新锁），禁止当 stale 偷走
			if (age < graceMs) {
				return {
					ok: false,
					existed: true,
					reason: `锁正在初始化（pid 缺失/损坏，age=${Math.max(0, Math.round(age))}ms < grace ${graceMs}ms）——视为忙`,
				};
			}
		} else if (isProcessAlive(holder)) {
			return { ok: false, existed: true, holderPid: holder, reason: `另一个 bridge 实例正在运行（pid ${holder}）` };
		}
		// stale：持有者已死 或 超过 grace 的孤儿锁 → 原子 rename 认领（CAS）
		const claimPath = `${lockDir}.stale-${pid}-${now}-${Math.random().toString(36).slice(2, 8)}`;
		try {
			renameSync(lockDir, claimPath);
		} catch (e2) {
			// 对方已认领/清理 → 重试（下一个 mkdir 竞争决定唯一持有者）
			return acquireInstanceLock(lockDir, { pid, now, graceMs });
		}
		rmSync(claimPath, { recursive: true, force: true });
		return acquireInstanceLock(lockDir, { pid, now, graceMs });
	}
}

/**
 * 释放单实例锁（退出清理）。只允许锁持有 PID 删除；
 * pid 缺失/损坏（孤儿锁）：仅超 grace 允许清理（避免删掉正在初始化的新锁）。
 * @returns {boolean} 是否成功释放（非持有者 / grace 内孤儿锁返回 false）
 */
export function releaseInstanceLock(lockDir, { pid = process.pid, now = Date.now(), graceMs = 5000 } = {}) {
	try {
		let holder = null;
		try {
			// 只把正整数解析为 holder：Number("bad")=NaN 与 pid=0/负值/超安全整数都不得当作有效持有者
			const raw = readFileSync(join(lockDir, "pid"), "utf8").trim();
			if (/^\d+$/.test(raw)) {
				const n = Number(raw);
				if (Number.isInteger(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER) holder = n;
			}
		} catch {
			/* pid 缺失 → 孤儿锁 */
		}
		if (holder != null && Number(holder) !== Number(pid)) return false; // 他人锁不得删
		if (holder == null) {
			// 孤儿锁（pid 缺失/损坏）：grace 内可能正在初始化 → 拒绝删除；超 grace 才允许清理
			try {
				const age = now - statSync(lockDir).mtimeMs;
				if (age < graceMs) return false;
			} catch {
				return false;
			}
		}
		rmSync(lockDir, { recursive: true, force: true });
		return true;
	} catch {
		return false;
	}
}

/** 幂等状态：记录已处理 update_id（内存 Set + 原子持久化，跨重启去重）。 */
export function createProcessedTracker(file) {
	let maxDone = 0;
	try {
		if (existsSync(file)) {
			const st = JSON.parse(readFileSync(file, "utf8"));
			maxDone = Number(st?.lastDone) || 0;
		}
	} catch {
		maxDone = 0;
	}
	const recent = new Set();
	const MAX_RECENT = 1000;
	function persist() {
		try {
			const tmp = `${file}.tmp`;
			writeFileSync(tmp, JSON.stringify({ lastDone: maxDone }), "utf8");
			renameSync(tmp, file);
			return true;
		} catch {
			return false; // 持久化失败必须如实上报（issue 5：不得谎称持久成功）
		}
	}
	return {
		/** 该 update_id 是否已处理过（幂等判断） */
		seen(id) {
			return Number(id) <= maxDone || recent.has(Number(id));
		},
		/**
		 * 处理完成后标记。返回 { first, persisted }：
		 * first=false 表示重复；persisted=false 表示落盘失败（重启后该 update 可能被重投，offset 已越过时不会）。
		 */
		done(id) {
			const n = Number(id);
			if (n <= maxDone) return { first: false, persisted: true };
			maxDone = n;
			recent.add(n);
			if (recent.size > MAX_RECENT) {
				const oldest = recent.values().next().value;
				recent.delete(oldest);
			}
			return { first: true, persisted: persist() };
		},
		lastDone() {
			return maxDone;
		},
	};
}

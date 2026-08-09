/**
 * 任务解析纯逻辑（无网络/无副作用，便于单元测试）
 *
 * 契约（2026-08-09 飞书 + WorkBuddy 迁移后口径，AGENTS.md / README / 客户手册 / HANDOFF 一致）：
 * - 批次：飞书指令轮询自动化触发的任务，单批建议 ≤ SUGGESTED_BATCH 件；超出由 Agent 按 AGENTS.md
 *   软目标原则分批执行并在报告中说明进度（非硬拦截）；在 WorkBuddy 对话里直接下发的任务不受此限
 *   （已验证 60 件/批一次完成）。
 * - 指令识别：TASK_RE 覆盖客户手册全部入口（含「今天完成 100 个」「继续」）。
 *
 * 消费方：WorkBuddy automation「3c-helper · 飞书指令轮询」——把飞书消息文本解析成任务描述。
 */
import { writeFileSync, renameSync } from "node:fs";

/** 飞书触发单批上限（AGENTS.md「单批上限」：本 run 只执行首批 ≤10 件）。 */
export const SUGGESTED_BATCH = 10;

/** 指令识别：客户手册指令表 +「今天完成 100 个」+「继续」都能命中；闲聊不命中。 */
export const TASK_RE =
	/(继续|采集|认领|编辑|趋势|清理|完整目标|上货|补货|采\s*\d|认领\s*\d|编辑\s*\d|完成\s*\d|目标\s*\d|做\s*\d|来\s*\d|今天完成)/i;

/** 生成任务描述（批次契约：本 run 只执行首批 ≤10 件，报告剩余；用户发「继续」才做下一批）。 */
export function buildTask(userText) {
	const isContinue = /继续/.test(String(userText ?? "").trim());
	const continueHint = isContinue
		? "用户指令是「继续」：先按 AGENTS.md 断点检查（读 current_task.json + 店小秘实际状态 + reports.md 最近一条）判断上次任务做到哪一步，只做剩余部分，不重跑已完成的环节，最后按报告规范汇报。\n"
		: "";
	return (
		`用户通过飞书发出指令：${userText}\n` +
		"请按 AGENTS.md 任务模型判断任务类型（更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N / 清理采集失败项）并执行，按报告规范输出（Markdown 卡片 + emoji 状态）。先读 experience.md 与 knowledge/。\n" +
		continueHint +
		`【批次契约】本 run 只执行首批最多 ${SUGGESTED_BATCH} 件（飞书触发单批上限，AGENTS.md 口径一致）；若目标 N>${SUGGESTED_BATCH}，执行完首批 ${SUGGESTED_BATCH} 件后停止并在报告中写明剩余件数，用户发「继续」才执行下一批。在 WorkBuddy 对话里直接下发的任务不受此限（已验证 60 件/批）。实际执行数按 AGENTS.md 软目标原则判断（实时查池子/可采量），不硬凑不虚报。\n` +
		"【最终输出约束】任务结束时：完整报告必须通过 scripts/feishu-report.mjs 推送给用户；你的最终回复只写一行简短摘要（≤80 字，如「✅ 认领编辑完成 4/8，报告已推送」），不要重复报告全文，避免用户收到两条重复消息。"
	);
}

/** 批次提示（>SUGGESTED_BATCH 时给出「首批 ≤10 + 继续下一批」说明；否则空串）。飞书 Markdown 口径。 */
export function batchHintFor(text, suggestedBatch = SUGGESTED_BATCH) {
	const numMatch = String(text ?? "").match(/(\d+)/);
	if (!numMatch) return "";
	const n = Number(numMatch[1]);
	if (Number.isFinite(n) && n > suggestedBatch) {
		return `📌 目标 **${numMatch[1]}** 件：本 run 只执行首批最多 ${suggestedBatch} 件，完成后报告剩余件数，发「继续」才做下一批。`;
	}
	return "";
}

/**
 * 状态原子写：先写 tmp 再 rename，避免半截文件被读到（飞书轮询游标 / current_task.json 同理）。
 * @param {string} file 目标文件绝对路径
 * @param {string|object} value 字符串直接写；对象按 JSON 序列化
 */
export function saveStateAtomic(file, value) {
	const tmp = `${file}.tmp`;
	const body = typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`;
	writeFileSync(tmp, body, "utf8");
	renameSync(tmp, file);
}

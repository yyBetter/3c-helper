/**
 * progress-notify — 3C Helper 进度通知扩展
 *
 * 给 Agent 注册 `progress_notify` 工具：任务执行中向用户 Telegram
 * 发送简短的阶段性进度消息（通过 pi-reactor notify CLI）。
 *
 * 用法（Agent 侧）：每完成一个阶段调用一次，消息 <200 字、带 emoji、
 * 单行或两行。最终报告不要用此工具（作为任务最终输出返回即可）。
 */
export default function (pi) {
	pi.registerTool({
		name: "progress_notify",
		label: "进度通知",
		description:
			"向用户发送一条简短的进度消息（推送到 Telegram）。用于任务执行中的分阶段汇报：任务开始、每个大步骤完成（如搜索完成/已采 N 件/回读核对中）、任务收尾。消息要求：简短（200 字以内）、带 emoji 开头、一行或两行。禁止用此工具发送最终完整报告（最终报告作为任务最终输出文本返回，会自动格式化推送）。",
		parameters: {
			type: "object",
			properties: {
				message: { type: "string", description: "进度消息内容（≤200 字，如：'🔍 正在 1688 搜索「手机壳」'）" },
			},
			required: ["message"],
		},
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const msg = String(params?.message ?? "").trim().slice(0, 500);
			if (!msg) {
				return { content: [{ type: "text", text: "空消息，未发送" }], details: {} };
			}
			const { stdout, code } = await pi.exec(
				"/Users/shawn/.pi/agent/npm/node_modules/.bin/pi-reactor",
				["notify", "--sink", "telegram", msg],
			);
			if (code === 0) {
				return { content: [{ type: "text", text: `✅ 进度已发送：${msg}` }], details: { sent: msg } };
			}
			return {
				content: [{ type: "text", text: `⚠️ 进度发送失败(code=${code})：${String(stdout).slice(0, 200)}` }],
				details: { error: String(stdout).slice(0, 200) },
			};
		},
	});
}

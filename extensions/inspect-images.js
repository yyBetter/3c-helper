/**
 * inspect-images — 3C Helper 商品图识别扩展（"眼睛"）
 *
 * 给 Agent 注册 `inspect_images` 工具：批量识别商品主图，
 * 用于找品筛选（类型/风格/质量/IP风险/审美分/店铺建议）。
 *
 * 通道：opencode-go / minimax-m3（视觉，价格最低）— https://opencode.ai/zen/go/v1/chat/completions
 * 凭证：~/.pi/agent/auth.json 的 opencode-go.key（2026-08-07 实测可用，单图 ~600 token）
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ENDPOINT = "https://opencode.ai/zen/go/v1/chat/completions";
const MODEL = "minimax-m3";

function getApiKey() {
	try {
		const d = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "auth.json"), "utf8"));
		return d?.["opencode-go"]?.key ?? null;
	} catch {
		return null;
	}
}

export default function (pi) {
	pi.registerTool({
		name: "inspect_images",
		label: "商品图识别",
		description:
			"批量识别商品主图（一次 1-10 张），返回每张图的结构化判断：商品类型（手机壳/手机/耳机壳/挂件/其他）、风格（可爱/简约/科技/其他）、主图质量（清晰/模糊）、IP风险（是/否）、审美分（1-5）、店铺建议（彩家/潮殼/无）。用于找品采集前的筛选（IP 商品、手机整机、低质图在提交前拦截）。",
		parameters: {
			type: "object",
			properties: {
				images: {
					type: "array",
					items: { type: "string" },
					description: "商品主图 URL 列表（1-10 张，https 开头）",
				},
				extra: {
					type: "string",
					description: "可选：额外的判断要求（如：重点看是否可爱风格）",
				},
			},
			required: ["images"],
		},
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			const urls = (Array.isArray(params?.images) ? params.images : []).filter((u) => typeof u === "string" && u.startsWith("http")).slice(0, 10);
			if (!urls.length) {
				return { content: [{ type: "text", text: "无有效图片 URL，未识别" }], details: {} };
			}
			const key = getApiKey();
			if (!key) {
				return { content: [{ type: "text", text: "⚠️ 无法读取 opencode-go API key（~/.pi/agent/auth.json）" }], details: {} };
			}
			const extra = params?.extra ? `\n额外要求：${params.extra}` : "";
			const content = [
				{
					type: "text",
					text:
						`逐张分析以下商品主图（严格按图片顺序）。每张图输出一行 JSON：` +
						`{"类型":"手机壳|手机|耳机壳|挂件|其他","风格":"可爱|简约|科技|其他","质量":"清晰|模糊","IP风险":"是|否","审美分":1-5,"店铺建议":"彩家|潮殼|无"}` +
						`。类型为"手机"或 IP风险为"是"或审美分低于 3 的要特别标注[拦截]。${extra}`,
				},
				...urls.map((url) => ({ type: "image_url", image_url: { url } })),
			];
			try {
				const r = await fetch(ENDPOINT, {
					method: "POST",
					headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
					body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content }], max_tokens: 1500 }),
				});
				const j = await r.json();
				const text = j?.choices?.[0]?.message?.content;
				if (!text) {
					return { content: [{ type: "text", text: `⚠️ 识别失败：${JSON.stringify(j).slice(0, 300)}` }], details: {} };
				}
				return {
					content: [{ type: "text", text: `📷 识别 ${urls.length} 张图：\n${text}` }],
					details: { count: urls.length },
				};
			} catch (e) {
				return { content: [{ type: "text", text: `⚠️ 识别异常：${String(e.message).slice(0, 200)}` }], details: {} };
			}
		},
	});
}

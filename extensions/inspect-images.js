/**
 * inspect-images — 3C Helper 商品图识别扩展（"眼睛"）
 *
 * 给 Agent 注册 `inspect_images` 工具：批量识别商品主图，
 * 用于找品筛选（类型/风格/质量/IP风险/审美分/店铺建议）。
 *
 * 通道：opencode-go / minimax-m3（视觉，价格最低）— https://opencode.ai/zen/go/v1/chat/completions
 * 凭证：~/.pi/agent/auth.json 的 opencode-go.key（2026-08-07 实测可用，单图 ~600 token）
 *
 * 2026-08-07 优化（A+D）：扩展内部解析模型输出并做筛选决策，
 * content 只返回精简结论（通过/拦截/无法解析），完整 URL 放 details。
 * 主 agent 不再背负逐张图的 JSON 分析结果，显著降低上下文膨胀。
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

/** 取对象字段，兼容中英文 key */
function pick(o, ...keys) {
	for (const k of keys) {
		if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
	}
	return undefined;
}

/**
 * 逐行解析 JSON 对象。模型可能先输出 <think> 思维链/解释再输出 JSON 行：
 * 只要有效 JSON 行数 >= 期望数，思维链噪音静默丢弃；不足时才报告缺失行。
 * 返回 { rows, missing, diagTexts }，missing > 0 时 diagTexts 提供前几条非 JSON 行供诊断。
 */
function parseRows(text, expectedCount) {
	const rows = [];
	const nonJsonLines = [];
	const lines = String(text ?? "").split("\n");
	for (const line of lines) {
		const t = line.trim();
		if (!t) continue;
		const m = t.match(/\{.*\}/);
		if (m) {
			try {
				const o = JSON.parse(m[0]);
				if (o && typeof o === "object") {
					rows.push(o);
					continue;
				}
			} catch {
				/* fallthrough */
			}
		}
		nonJsonLines.push(t.slice(0, 80));
	}
	const missing = Math.max(0, expectedCount - rows.length);
	return { rows: rows.slice(0, expectedCount), missing, diagTexts: missing ? nonJsonLines.slice(0, 5) : [] };
}

/** 过滤决策：拦截 = 手机整机 / IP 风险 / 审美分<3 / 主图模糊 */
function decide(o) {
	const reasons = [];
	const type = String(pick(o, "类型", "type", "Type") ?? "");
	const ip = String(pick(o, "IP风险", "IP风险风险", "IP", "ipRisk", "ip") ?? "").trim();
	const score = Number(pick(o, "审美分", "score", "aestheticScore"));
	const quality = String(pick(o, "质量", "quality", "Quality") ?? "").trim();
	if (type === "手机") reasons.push("手机整机");
	if (ip === "是" || ip === "Y" || ip === "yes" || ip === "Yes") reasons.push("IP风险");
	if (!Number.isNaN(score) && score > 0 && score < 3) reasons.push("审美分" + score);
	if (quality === "模糊" || quality === "模糊/低清") reasons.push("主图模糊");
	return reasons;
}

export default function (pi) {
	pi.registerTool({
		name: "inspect_images",
		label: "商品图识别",
		description:
			"批量识别商品主图（一次 1-10 张），返回筛选结论：通过 / 拦截（手机整机、IP风险、审美分<3、主图模糊）/ 无法解析。拦截项按传入顺序给出序号与原因；通过的图片 = 传入列表中未被拦截的。用于找品采集前的筛选（IP 商品、手机整机、低质图在提交前拦截）。",
		parameters: {
			type: "object",
			properties: {
				images: {
					type: "array",
					items: { type: "string" },
					description: "商品主图 URL 列表（1-10 张，https 开头），返回的拦截序号按此顺序",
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
						`逐张分析以下商品主图（严格按图片顺序）。每张图必须输出且仅输出一行 JSON 对象。不要输出任何解释、分析过程、思考或 markdown 代码块，直接输出 JSON 行：` +
						`{"类型":"手机壳|手机|耳机壳|挂件|其他","风格":"可爱|简约|科技|其他","质量":"清晰|模糊","IP风险":"是|否","审美分":1-5,"店铺建议":"彩家|潮殼|无"}${extra}`,
				},
				...urls.map((url) => ({ type: "image_url", image_url: { url } })),
			];
			try {
				const r = await fetch(ENDPOINT, {
					method: "POST",
					headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
					body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content }], max_tokens: 3000 }),
				});
				const j = await r.json();
				const text = j?.choices?.[0]?.message?.content;
				if (!text) {
					return { content: [{ type: "text", text: `⚠️ 识别失败：${JSON.stringify(j).slice(0, 300)}` }], details: {} };
				}

				// ---- 解析 + 筛选决策（A+D：不把逐张 JSON 分析结果交给主 agent） ----
				const { rows, missing, diagTexts } = parseRows(text, urls.length);
				const blocked = [];
				const passedUrls = [];
				for (let i = 0; i < urls.length; i++) {
					const row = rows[i];
					if (!row) continue; // 行数不足，交给 failed 兜底
					const reasons = decide(row);
					if (reasons.length) blocked.push({ index: i + 1, url: urls[i], reasons });
					else passedUrls.push(urls[i]);
				}
				const total = urls.length;
				const parts = [`✅ ${total} 张图筛选完成: 通过 ${passedUrls.length} | 拦截 ${blocked.length}`];
				if (blocked.length) {
					parts.push(`🚫 拦截: ${blocked.map((b) => `#${b.index}(${b.reasons.join(",")})`).join(" ")}`);
				}
				if (missing > 0) {
					parts.push(`⚠️ 缺少 ${missing} 行判定，需人工核对对应序号商品`);
				}
				return {
					content: [{ type: "text", text: parts.join("\n") }],
					details: {
						count: total,
						passedCount: passedUrls.length,
						blockedCount: blocked.length,
						missing,
						passedUrls,
						blocked,
						diagTexts,
					},
				};
			} catch (e) {
				return { content: [{ type: "text", text: `⚠️ 识别异常：${String(e.message).slice(0, 200)}` }], details: {} };
			}
		},
	});
}

#!/usr/bin/env node
// 飞书报告推送：从 stdin / 位置参数 / --file 读 Markdown，经 lib/feishu-notify.js 推送到飞书。
// 用法：
//   echo "**报告**" | node scripts/feishu-report.mjs
//   node scripts/feishu-report.mjs "标题" "markdown 正文"
//   node scripts/feishu-report.mjs --file report.md
// 环境变量：FEISHU_DEDUPE_KEY（去重键）、FEISHU_CHAT_ID / FEISHU_ID_TYPE / FEISHU_AS（覆盖目标）
import { readFileSync } from "node:fs";
import { sendFeishuMessage } from "../lib/feishu-notify.js";

function readInput() {
  const fi = process.argv.indexOf("--file");
  if (fi !== -1 && process.argv[fi + 1]) {
    return readFileSync(process.argv[fi + 1], "utf8");
  }
  const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (positional.length >= 2) {
    return `## ${positional[0]}\n\n${positional.slice(1).join("\n\n")}`;
  }
  if (positional.length === 1) {
    return positional[0];
  }
  if (!process.stdin.isTTY) {
    return readFileSync(0, "utf8");
  }
  return "";
}

const content = (readInput() || "").trim();
if (!content) {
  console.error("feishu-report: 无输入（stdin / 参数 / --file 均空）");
  process.exit(2);
}

// 飞书 markdown 单条上限约 4096 字符，留余量截断。
const TRUNC = 3800;
let body = content;
if (body.length > TRUNC) {
  body = body.slice(0, TRUNC) + "\n\n…（报告过长已截断，完整版见工作区 reports.md）";
}

const dedupeKey = process.env.FEISHU_DEDUPE_KEY || `report-${Date.now()}`;
const r = await sendFeishuMessage({ text: body, parseMode: "markdown", dedupeKey });
if (!r.ok) {
  console.error("feishu-report FAILED:", JSON.stringify(r));
  process.exit(1);
}
console.log("feishu-report OK:", r.messageId);

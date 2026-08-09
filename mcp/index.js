#!/usr/bin/env node
/**
 * 3c-helper MCP server（交付版 v0.2.1）
 *
 * 作用：把已固化的店小秘操作配方封装成 MCP 工具，Agent 一次调用完成一个环节，
 * 不再每次读 SOP 文本 + 自己拼 JS。登录态复用：通过 CDP 连接工作浏览器（Canary 9222），
 * 在店小秘页面上下文执行 fetch（自动带 cookie）。
 *
 * 传输：stdio，newline-delimited JSON-RPC（MCP 标准）。
 * 安全（2026-08-08 定稿）：
 *   - 写环节（认领/编辑）前置门禁：店铺配置必须来自 config/stores.local.json（无则回退
 *     config/stores.json 模板），且 shopIdStr 必须为数字（占位/示例配置一律拒绝，fail closed）；
 *   - dxm_claim_and_verify 的 shopIdStr 必须属于配置中的店铺；
 *   - dxm_edit_batch 的折扣必须与草稿实际 shopId 对应配置一致；
 *   - 回读对账纯逻辑在 lib/mcp-verify.js（可单测），禁止误报成功。
 */
import { createInterface } from "node:readline";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sendFeishuMessage, sendFeishuPhoto } from "../lib/feishu-notify.js";
import { storesConfigStatus, claimVerified, cleanupCleared, deltaBeforeAfter, deltaAfterBefore } from "../lib/mcp-verify.js";
import { buildEditBatchExpression } from "../lib/edit-batch.js";

const SERVER_INFO = { name: "3c-helper", version: "0.2.1" };
const CDP_HTTP = "http://localhost:9222";
const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = dirname(__dirname);

/** 店铺配置加载：优先本地实例 config/stores.local.json，无则回退仓库模板 config/stores.json。 */
function loadStores() {
	const localPath = join(PROJECT_ROOT, "config", "stores.local.json");
	if (existsSync(localPath)) {
		try {
			return JSON.parse(readFileSync(localPath, "utf8"));
		} catch {
			/* 本地文件损坏则回退模板 */
		}
	}
	return JSON.parse(readFileSync(join(PROJECT_ROOT, "config", "stores.json"), "utf8"));
}

/** 店铺配置门禁：缺失/占位/描述文件缺失或为空 → throw（写环节 fail closed）。 */
function assertStoresReady() {
	const stores = loadStores();
	const status = storesConfigStatus(stores, {
		fileExists: (f) => f && existsSync(join(PROJECT_ROOT, f)),
		fileContentLength: (f) => {
			try {
				return readFileSync(join(PROJECT_ROOT, f), "utf8").trim().length;
			} catch {
				return 0;
			}
		},
	});
	if (status.status !== "ok") {
		throw new Error(`店铺配置未就绪：${status.reason}（运行 node scripts/init.mjs 配置 config/stores.local.json）`);
	}
	return stores;
}



// ─────────────────── CDP 桥（连工作浏览器，复用登录态） ───────────────────

async function findPage(urlIncludes) {
  const res = await fetch(`${CDP_HTTP}/json`);
  if (!res.ok) throw new Error(`工作浏览器不可达（${CDP_HTTP}/json）`);
  const pages = await res.json();
  return pages.find((p) => p.type === "page" && p.url.includes(urlIncludes)) || null;
}

async function findDxmPage() {
  // ⚠️ 多 dianxiaomi 页面时优先采集页（2026-08-08 实测：草稿箱页残留会导致工具跑错页面）
  const res = await fetch(`${CDP_HTTP}/json`);
  const pages = (await res.json()).filter((p) => p.type === "page" && p.url.includes("dianxiaomi.com"));
  const page = pages.find((p) => p.url.includes("productCrawl")) || pages[0];
  if (!page) throw new Error("未找到店小秘页面：请确认工作浏览器已打开店小秘且已登录");
  return page;
}

/** 通用页面连接：优先复用已开页面，没有则新开 tab（src_search_* 用） */
async function withPage(urlIncludes, fn) {
  let page = await findPage(urlIncludes);
  if (!page) {
    const r = await fetch(`${CDP_HTTP}/json/new?url=about:blank`, { method: "PUT" });
    if (!r.ok) throw new Error(`开新标签失败（${CDP_HTTP}/json/new）`);
    page = await r.json();
  }
  const ws = await connectWs(page.webSocketDebuggerUrl);
  try {
    return await fn(ws);
  } finally {
    try { ws.close(); } catch {}
  }
}

function connectWs(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error("CDP WebSocket 连接超时"));
    }, timeoutMs);
    ws.onopen = () => { clearTimeout(timer); resolve(ws); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP WebSocket 连接失败")); };
  });
}

function cdpCall(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++cdpCall._id;
    const handler = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== id) return;
      ws.removeEventListener("message", handler);
      if (msg.error) reject(new Error(`${method} 失败: ${msg.error.message}`));
      else resolve(msg.result);
    };
    ws.addEventListener("message", handler);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
cdpCall._id = 0;

/** 在店小秘页面上下文执行 JS（awaitPromise + returnByValue），每次调用独立连接 */
async function evaluate(expression) {
  return withDxmPage((ws) => evaluateOn(ws, expression));
}

/** 单连接内执行 JS（多步骤场景复用同一条连接） */
async function evaluateOn(ws, expression) {
  const r = await cdpCall(ws, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "未知异常";
    throw new Error(`页面脚本异常: ${String(d).slice(0, 300)}`);
  }
  return r.result.value;
}

/** 建一条店小秘页面连接，执行完自动关闭 */
async function withDxmPage(fn) {
  const page = await findDxmPage();
  const ws = await connectWs(page.webSocketDebuggerUrl);
  try {
    return await fn(ws);
  } finally {
    try { ws.close(); } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 真实点击（isTrusted，antd 菜单/弹窗必需）：按文本找元素 → Input.dispatchMouseEvent */
async function clickByText(ws, text, clickCount = 1) {
  const found = await evaluateOn(ws, `(() => {
    const els = Array.from(document.querySelectorAll('button, li, [role="menuitem"], [role="tab"], span, div, a'));
    const el = els.find(e => e.textContent.trim() === ${JSON.stringify(text)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (!found) return false;
  await cdpCall(ws, "Input.dispatchMouseEvent", { type: "mousePressed", x: found.x, y: found.y, button: "left", clickCount });
  await cdpCall(ws, "Input.dispatchMouseEvent", { type: "mouseReleased", x: found.x, y: found.y, button: "left", clickCount });
  return true;
}

// ─────────────────── 工具实现 ───────────────────

const TOOLS = [
  {
    name: "dxm_pool_status",
    description:
      "读取店小秘采集箱实时计数（只读，无副作用）。返回：全部/未认领/已认领/采集失败/采集中数量 + 站点草稿总数。" +
      "用途：任务开始前的池子基线（决定可认领量）、采集/认领/清理后的增量回读对账。" +
      "注意：页面 tab 计数可能滞后，以本工具返回为准；某字段为 null 表示接口字段变化，需报告异常。",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async run() {
      return evaluate(`(async () => {
        const q = new URLSearchParams({ pageNo:'1', pageSize:'50', state:'all', collectStatus:'CLAIM_TAB', site:'all' });
        const c = await fetch('/api/crawl/count.json?' + q, { credentials:'include' }).then(r => r.json());
        const i = await fetch('/api/crawl/index.json', {
          method:'POST', credentials:'include',
          headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ state:'no', pageNo:'1', pageSize:'50' })
        }).then(r => r.json());
        return {
          all: c.data?.state?.all ?? null,
          no: c.data?.state?.no ?? null,
          claimed: c.data?.state?.claimed ?? null,
          failed: c.data?.collectStatus?.FAILED_TAB ?? null,
          collecting: c.data?.collectStatus?.COLLECTING ?? null,
          index_no: i.data?.stat?.no ?? null,
          drafts: i.data?.shopeeDraftNum ?? null,
          ts: Date.now()
        };
      })()`);
    },
  },
  {
    name: "dxm_collect",
    description:
      "向店小秘提交一批商品链接进行采集（写操作：会真实增加采集箱商品）。内部自动轮询直到完成（最长 2 分钟），并回读采集箱计数基线（写前 stat_before / 写后 stat_after / no_delta）。" +
      "返回：成功数/失败数（含前 5 条失败原因）/重复数 + 写前写后基线对账。" +
      "适用：1688 链接（detail.1688.com/offer/<id>.html）。52HQB 不支持链接采集（必现 unsupported crawl url），勿传入。" +
      "常见失败原因：'unsupported crawl url'=链接平台不支持；'跳过采集/已存在相同链接'=重复商品（非真失败，去重拦截）。" +
      "⚠️ 对账规则：重复链接会'成功但未增量'，判断实际新增以 no_delta（写后 no − 写前 no）为准。",
    inputSchema: {
      type: "object",
      properties: {
        urls: {
          type: "array",
          items: { type: "string" },
          description: "商品链接数组，每项一条 1688 detail 链接",
        },
      },
      required: ["urls"],
    },
    async run({ urls }) {
      if (!Array.isArray(urls) || urls.length === 0) throw new Error("urls 不能为空");
      if (urls.length > 100) throw new Error("单批不超过 100 条，请分批调用");
      return evaluate(`(async () => {
        const deltaAfterBefore = ${deltaAfterBefore.toString()};
        const urls = ${JSON.stringify(urls)};
        // 0) 写前基线（crawl/count.json）
        const q = new URLSearchParams({ pageNo:'1', pageSize:'50', state:'all', collectStatus:'CLAIM_TAB', site:'all' });
        const c0 = await fetch('/api/crawl/count.json?' + q, { credentials:'include' }).then(r => r.json());
        const body = new URLSearchParams({ urls: urls.join('\\n'), repeatCheck: '1', oneKeyPubliush: '' });
        const res = await fetch('/api/crawl/crawl.json', {
          method:'POST', credentials:'include',
          headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
          body
        }).then(r => r.json());
        const uuid = res.data;
        if (!uuid) return { submitted: false, error: res.msg || '提交失败（无 uuid）', raw: res, stat_before: { all: c0.data?.state?.all ?? null, no: c0.data?.state?.no ?? null } };
        let done = null;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 3000));
          const p = await fetch('/api/checkProcess.json', {
            method:'POST', credentials:'include',
            headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ uuid })
          }).then(r => r.json());
          // ⚠️ 完成判定（2026-08-08 实测修正）：响应结构是 p.data.processMsg（非 p.processMsg），
          //    processMsg.code 可能为 0 或 1，msg 含「已成功采集N条,失败:M」汇总即完成
          const pm = p.data?.processMsg;
          const msg = pm?.msg || '';
          if (msg.includes('成功') && msg.includes('条')) { done = pm; break; }
          if (pm && (pm.code === 0 || pm.code === 1) && (pm.data?.bor || pm.data?.failNum !== undefined)) { done = pm; break; }
        }
        // 5) 写后回读（基线对比）
        const c1 = await fetch('/api/crawl/count.json?' + q, { credentials:'include' }).then(r => r.json());
        const bor = done?.data?.bor || {};
        return {
          submitted: true,
          success: bor.successList?.length ?? null,
          fail: bor.failList?.length ?? null,
          failSample: (bor.failList || []).slice(0, 5).map(f => typeof f === 'string' ? f.slice(0, 80) : JSON.stringify(f).slice(0, 120)),
          duplicate: done?.data?.RepeatCrawlList?.length ?? null,
          duplicateIds: (done?.data?.RepeatCrawlList || []).slice(0, 10).map(x => x.productId),
          msg: (done?.msg || '').replaceAll('<br/>', ' ').slice(0, 120),
          timeout: done === null,
          stat_before: { all: c0.data?.state?.all ?? null, no: c0.data?.state?.no ?? null },
          stat_after: { all: c1.data?.state?.all ?? null, no: c1.data?.state?.no ?? null },
          no_delta: deltaAfterBefore(c0.data?.state?.no, c1.data?.state?.no)
        };
      })()`);
    },
  },
  {
    name: "dxm_claim_and_verify",
    description:
      "批量认领未认领商品到指定店铺（写操作：会真实生成站点草稿），认领后自动回读对账。" +
      "参数 ids = 未认领商品的 collect record idStr（333968434192xxxxx 格式，从 dxm_pool_status 对应列表或页面行内「编辑」链接 id 取，不是 52HQB 商品 ID）；shopIdStr 从 config/stores.local.json（无则回退 stores.json 模板）读取，且必须属于配置中的店铺（非配置内 idStr 直接拒绝）。" +
      "内部流程：读认领前 stat → batchCollectMoreShop 提交 → checkProcess 轮询 → 等 3 秒（stat 滞后坑）→ 读认领后 stat。" +
      "⚠️ 对账规则：timeout 或 no_delta/claimed_delta 与 ids 数量不一致时返回 verified:false（禁止误报成功、禁止重试）——先调 dxm_pool_status 或用 getByProductId 确认哪些未认领（D7 经验：凭 stat 重试会生成重复草稿）。" +
      "认领即生成 Shopee 站点草稿，后续用 dxm_verify_drafts 定位。",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "collect record idStr 列表（逗号可拼接，一次最多 50 条）",
        },
        shopIdStr: {
          type: "string",
          description: "目标店铺 idStr（config/stores.local.json 的 shopIdStr 字段，无则回退 stores.json 模板）",
        },
      },
      required: ["ids", "shopIdStr"],
    },
    async run({ ids, shopIdStr }) {
      if (!Array.isArray(ids) || ids.length === 0) throw new Error("ids 不能为空");
      if (ids.length > 50) throw new Error("单批不超过 50 条，请分批调用");
      if (!shopIdStr) throw new Error("shopIdStr 不能为空（从 config/stores.local.json 读）");
      // 安全门禁：店铺配置必须就绪（非占位模板），且 shopIdStr 必须属于配置中的店铺
      const stores = assertStoresReady();
      if (!stores.some((s) => String(s.shopIdStr).trim() === String(shopIdStr).trim())) {
        throw new Error(
          `shopIdStr ${shopIdStr} 不属于配置中的店铺（可选：${stores.map((s) => `${s.name}=${s.shopIdStr}`).join(", ")}）`,
        );
      }
      const raw = await evaluate(`(async () => {
        const deltaBeforeAfter = ${deltaBeforeAfter.toString()};
        const deltaAfterBefore = ${deltaAfterBefore.toString()};
        const ids = ${JSON.stringify(ids)};
        const shopIdStr = ${JSON.stringify(shopIdStr)};
        // 1) 认领前 stat
        const idx = async () => (await fetch('/api/crawl/index.json', {
          method:'POST', credentials:'include',
          headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ state:'no', pageNo:'1', pageSize:'1' })
        }).then(r => r.json()));
        const before = await idx();
        const sb = before.data?.stat || {};
        // 2) 批量认领
        const obj = JSON.stringify({ shopee: shopIdStr });
        const body = new URLSearchParams({ repetition:'0', ids: ids.join(','), obj, isNew:'2' });
        const res = await fetch('/api/crawl/batchCollectMoreShop.json', {
          method:'POST', credentials:'include',
          headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
          body
        }).then(r => r.json());
        const uuid = res.data;
        if (!uuid) return { submitted: false, code: res.code, msg: res.msg || '无 uuid', stat_before: sb };
        // 3) 轮询完成（认领秒级同步，拿到 processMsg 即完成，最多 12s）
        let done = null;
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 2000));
          const p = await fetch('/api/checkProcess.json', {
            method:'POST', credentials:'include',
            headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ uuid })
          }).then(r => r.json());
          const pm = p.data?.processMsg;
          if (pm) { done = pm; break; }
        }
        // 4) 等 3 秒（stat 滞后坑 D7）
        await new Promise(r => setTimeout(r, 3000));
        // 5) 认领后 stat
        const after = await idx();
        const sa = after.data?.stat || {};
        return {
          submitted: true,
          code: res.code,
          msg: (done?.msg || res.msg || '').replaceAll('<br/>', ' ').slice(0, 120),
          timeout: done === null,
          stat_before: { no: sb.no ?? null, claimed: sb.claimed ?? null, drafts: before.data?.shopeeDraftNum ?? null },
          stat_after: { no: sa.no ?? null, claimed: sa.claimed ?? null, drafts: after.data?.shopeeDraftNum ?? null },
          no_delta: deltaBeforeAfter(sb.no, sa.no),
          claimed_delta: deltaAfterBefore(sb.claimed, sa.claimed)
        };
      })()`);
      // 对账判定（纯逻辑，lib/mcp-verify.js）：timeout / delta 不一致 → verified:false
      const verdict = claimVerified({
        timeout: raw?.timeout,
        code: raw?.code,
        noDelta: raw?.no_delta,
        claimedDelta: raw?.claimed_delta,
        idsLength: ids.length,
      });
      return { ...raw, verified: verdict.verified, verifyNote: verdict.reason || undefined };
    },
  },
  {
    name: "dxm_verify_drafts",
    description:
      "草稿定位与就绪探测（只读，无副作用）。两种用法：\n" +
      "1) 不传 ids：拉草稿箱最新 N 条（pageList API，含标题/创建时间/店铺），用于认领后定位新生成的草稿、核对认领范围；\n" +
      "2) 传 ids：对指定草稿编辑 id 逐个探测是否就绪（edit.json 返回 product 即就绪；只返回 isVip/无 product = 异步生成未就绪，需先导航编辑页 UI 触发生成）。\n" +
      "⚠️ id 权威来源：草稿箱页面每行「编辑」链接（a[href*=/web/shopeeSite/edit?id=]），pageList 返回的 id 与编辑页有效 id 存在 ±1 漂移，不可直接用于编辑。" +
      "⚠️ pageList 只认 GET query（POST form 返回空）。",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "可选：待探测的草稿编辑 id 列表（≤20 个，探测限速 300ms/个）",
        },
        limit: {
          type: "number",
          description: "可选：拉取最新草稿条数（默认 10，最大 50）",
        },
      },
    },
    async run({ ids, limit }) {
      const n = Math.min(Math.max(Number(limit) || 10, 1), 50);
      if (ids && ids.length > 20) throw new Error("探测 ids 不超过 20 个");
      const probeIds = Array.isArray(ids) ? ids : null;
      return evaluate(`(async () => {
        const probeIds = ${JSON.stringify(probeIds)};
        const n = ${n};
        // 1) 草稿列表（只认 GET query）
        const r = await fetch('/api/shopeeProduct/pageList.json?dxmState=draft&shopId=-1&pageNo=1&pageSize=' + n, { credentials:'include' }).then(r => r.json());
        const list = (r.data?.page?.list || r.data?.list || []).map(x => ({
          id: String(x.id),
          name: (x.name || '').slice(0, 60),
          time: x.createTime || x.time || null,
          shopId: x.shopId != null ? String(x.shopId) : null
        }));
        // 2) 就绪探测
        const ready = [];
        for (const id of probeIds || []) {
          try {
            const e = await fetch('/api/shopeeProduct/edit.json?id=' + id, { credentials:'include' }).then(r => r.json());
            ready.push({ id, ready: !!e.data?.product, code: e.code });
          } catch (err) { ready.push({ id, ready: false, err: String(err).slice(0, 60) }); }
          await new Promise(r2 => setTimeout(r2, 300));
        }
        return { totalSize: r.data?.page?.totalSize ?? r.data?.totalSize ?? null, latest: list, ready };
      })()`);
    },
  },
  {
    name: "dxm_cleanup_failed",
    description:
      "清空采集箱「采集失败」tab 的全部失败项（写操作：批量删除失败记录）。" +
      "内部流程：切采集失败 tab → 全选 → 真实点击批量操作 → 批量删除 → 确认 → 回读计数。" +
      "用途：任务开始前清理残留失败项（避免污染计数），或采集后清理 unsupported 失败。" +
      "失败原因：unsupported crawl url=链接平台不支持（52HQB 必现，删了不影响）；跳过采集/已存在相同链接=去重拦截（删了不影响已入库商品）。" +
      "若失败计数为 0，返回 cleared=false 不做任何操作。",
    inputSchema: { type: "object", properties: {} },
    async run() {
      const raw = await withDxmPage(async (ws) => {
        // 0) 关闭可能遮挡的弹窗（自动采集完成提示等，2026-08-08 实测：弹窗遮罩挡批量操作按钮）
        await evaluateOn(ws, `(async () => {
          const closeBtns = Array.from(document.querySelectorAll('.ant-modal button'))
            .filter(b => /关闭|知道了|完成|确定/.test(b.textContent.trim()));
          for (const b of closeBtns) b.click();
          await new Promise(r => setTimeout(r, 800));
          return closeBtns.length;
        })()`);
        // 1) 读失败计数 + 切 tab
        const before = await evaluateOn(ws, `(async () => {
          const texts = Array.from(document.querySelectorAll('div, span, li, a'))
            .map(el => el.textContent?.replace(/\\s+/g, ' ').trim() || '')
            .filter(t => /^采集失败\\((\\d+)\\)$/.test(t));
          const tab = [...new Set(texts)][0];
          if (!tab) return { failed: 0, tabFound: false };
          const n = Number(tab.match(/\\((\\d+)\\)/)[1]);
          // 点击该 tab
          const el = Array.from(document.querySelectorAll('div, span, li, a')).find(e => e.textContent.replace(/\\s+/g, ' ').trim() === tab);
          if (el) el.click();
          await new Promise(r => setTimeout(r, 1500));
          return { failed: n, tabFound: true };
        })()`);
        if (!before.tabFound || before.failed === 0) {
          return { cleared: false, failed_before: before.failed ?? 0, reason: before.tabFound ? '无失败项' : '未找到采集失败 tab' };
        }
        // 2) 全选表头 checkbox
        const selected = await evaluateOn(ws, `(async () => {
          const cb = document.querySelector('th input[type="checkbox"], .vxe-table--header input[type="checkbox"]');
          if (!cb) return false;
          cb.click();
          await new Promise(r => setTimeout(r, 800));
          return (document.body.textContent.match(/已选\\s*\\d+\\s*条/) || [''])[0] || '已选(无提示)';
        })()`);
        // 3) 真实点击「批量操作」
        const menuOk = await clickByText(ws, '批量操作');
        if (!menuOk) return { cleared: false, failed_before: before.failed, reason: '未找到批量操作按钮' };
        await new Promise(r => setTimeout(r, 500));
        // 4) 点「批量删除」菜单项
        const delOk = await clickByText(ws, '批量删除');
        if (!delOk) return { cleared: false, failed_before: before.failed, reason: '未找到批量删除菜单项' };
        await new Promise(r => setTimeout(r, 500));
        // 5) 确认弹窗「确 定」
        const okBtn = await evaluateOn(ws, `(() => {
          const els = Array.from(document.querySelectorAll('.ant-modal-footer button, .ant-modal-confirm-btns button, button'));
          const el = els.find(b => (b.textContent || '').replace(/\\s+/g, '').includes('确定'));
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return r.width ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null;
        })()`);
        if (okBtn) {
          await cdpCall(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: okBtn.x, y: okBtn.y, button: 'left', clickCount: 1 });
          await cdpCall(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: okBtn.x, y: okBtn.y, button: 'left', clickCount: 1 });
        }
        await new Promise(r => setTimeout(r, 1500));
        // 6) 回读
        const after = await evaluateOn(ws, `(() => {
          const texts = Array.from(document.querySelectorAll('div, span, li, a'))
            .map(el => el.textContent?.replace(/\\s+/g, ' ').trim() || '')
            .filter(t => /^采集失败\\((\\d+)\\)$/.test(t));
          const t = [...new Set(texts)][0];
          const n = t ? Number(t.match(/\\((\\d+)\\)/)[1]) : null;
          const toast = (document.body.textContent.match(/删除成功|删除失败|成功！?/) || [''])[0];
          return { failed_after: n, toast, selected: ${JSON.stringify(selected)} };
        })()`);
        // 7) 返回原始事实；cleared 由 Node 端 cleanupCleared() 判定（必须点到确认且计数下降）
        return { confirm_clicked: !!okBtn, failed_before: before.failed, ...after };
      });
      const verdict = cleanupCleared({
        confirmClicked: raw?.confirm_clicked,
        failedBefore: raw?.failed_before,
        failedAfter: raw?.failed_after,
      });
      if (verdict.cleared) return { ...raw, cleared: true };
      return { ...raw, cleared: false, partial: verdict.partial === true, reason: verdict.reason || raw?.reason || '删除未确认生效' };
    },
  },
  {
    name: "dxm_collected_ids",
    description:
      "预取店小秘采集箱已采商品的来源 ID 池（只读，无副作用）。翻 5 页「全部」tab 收集：1688 offerId + 52HQB 商品 ID。" +
      "用途：找品粗筛前必调（D19 教训——52HQB 不知道哪些采过，isCollect 不可靠，只有店小秘知道），结果传给 src_search_1688 / src_search_52hqb 的 excludeIds 做机械过滤，避免点进详情页才发现重复。" +
      "注意：覆盖近期 ~250 条（重复主要发生在近期）；更早的极端场景可能漏，最终仍以 dxm_collect 服务端去重为准。",
    inputSchema: { type: "object", properties: {} },
    async run() {
      return withDxmPage(async (ws) => {
        return evaluateOn(ws, `(async () => {
          // 切「全部」tab
          const tabs = Array.from(document.querySelectorAll('div, span, li, a'))
            .map(el => ({ el, t: el.textContent?.replace(/\\s+/g, ' ').trim() || '' }))
            .filter(x => /^全部\\((\\d+)\\)$/.test(x.t));
          if (tabs[0]) tabs[0].el.click();
          await new Promise(r => setTimeout(r, 1500));
          const collected = { '52hqb': new Set(), '1688': new Set() };
          for (let p = 0; p < 5; p++) {
            const rows = document.querySelectorAll('tr.vxe-body--row');
            rows.forEach(tr => {
              tr.querySelectorAll('a[href*="52hqb.com/good/"], a[href*="detail.1688.com"]').forEach(a => {
                const m52 = a.href.match(/52hqb\\.com\\/good\\/(\\d+)/);
                const m16 = a.href.match(/detail\\.1688\\.com\\/offer\\/(\\d+)/);
                if (m52) collected['52hqb'].add(m52[1]);
                if (m16) collected['1688'].add(m16[1]);
              });
            });
            const next = document.querySelector('.vxe-pager--next-btn');
            if (!next || next.disabled) break;
            next.click();
            await new Promise(r => setTimeout(r, 1500));
          }
          return {
            '1688': Array.from(collected['1688']),
            '52hqb': Array.from(collected['52hqb']),
            counts: { '1688': collected['1688'].size, '52hqb': collected['52hqb'].size }
          };
        })()`);
      });
    },
  },
  {
    name: "dxm_draft_ids",
    description:
      "草稿权威编辑 id 定位（只读，无副作用）。输入 dxm_verify_drafts / pageList 返回的草稿 id，逐个在 ±1~±3 范围内探测 edit.json，返回 ready 的权威编辑 id（SOP 实测漂移 ±1~±3 无规律）。" +
      "⚠️ 草稿 id 超过 JS 安全整数（2^53），工具内部用 BigInt 运算，禁止外部先转 Number。探测限速 250ms/次。" +
      "返回每件 {pageListId, authorityId, name, shopId, delta}；全部漂移范围未命中 → found:false（异步生成未就绪，需 UI 触发生成后再探测）。",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "pageList/verify_drafts 返回的草稿 id（字符串），≤30 个",
        },
      },
      required: ["ids"],
    },
    async run({ ids }) {
      if (!Array.isArray(ids) || ids.length === 0) throw new Error("ids 不能为空");
      if (ids.length > 30) throw new Error("单批不超过 30 个");
      return evaluate(`(async () => {
        const ids = ${JSON.stringify(ids)};
        const results = [];
        for (const id of ids) {
          let found = null;
          for (const delta of [0, 1, -1, 2, -2, 3, -3]) {
            const probe = (BigInt(id) + BigInt(delta)).toString();
            try {
              const r = await fetch('/api/shopeeProduct/edit.json?id=' + probe, { credentials: 'include' }).then(r => r.json());
              const p = r.data?.product;
              if (p) { found = { authorityId: probe, name: (p.name || '').slice(0, 60), shopId: p.shopId != null ? String(p.shopId) : null, delta }; break; }
            } catch (e) {}
            await new Promise(r2 => setTimeout(r2, 250));
          }
          results.push({ pageListId: id, ...(found || { found: false }) });
        }
        return results;
      })()`);
    },
  },
  {
    name: "src_search_1688",
    description:
      "1688 搜索提取候选（只读，无副作用）。内部用 GBK 表单提交法搜索（UTF-8 直构会乱码），提取结果页商品卡片并标准化链接，按 offerId 去重。" +
      "返回 items：{url(标准 detail.1688.com/offer/<id>.html), title, img(主图), price(最低档)}。" +
      "用途：找品环节第一步（趋势关键词 → 候选池）；Agent 随后用自身多模态视觉看 img 主图做眼睛筛选，再用 dxm_collect 提交。" +
      "参数 excludeIds：已采 offerId 列表（dxm_collected_ids 预取）→ 机械过滤；同主图近重复只留第一条。" +
      "⚠️ 搜索风控：单次调用 1 页；连续换关键词间隔 ≥30s、并行 ≤2 标签。检测到滑块后工具会在返回 blocked=true 前自动发送飞书独立告警+截图，10min 去重；禁止自动拖动，可改用详情页相关区或 52HQB。",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "中文搜索关键词（如：iPhone 17 磁吸手机壳）" },
        maxPages: { type: "number", description: "可选：翻页数（默认 1，最大 3；翻页=整页导航较慢）" },
        excludeIds: {
          type: "array",
          items: { type: "string" },
          description: "可选：已采 1688 offerId 列表（dxm_collected_ids 返回的 1688 数组），命中即过滤",
        },
      },
      required: ["keyword"],
    },
    async run({ keyword, maxPages, excludeIds }) {
      if (!keyword) throw new Error("keyword 不能为空");
      const pages = Math.min(Math.max(Number(maxPages) || 1, 1), 3);
      const excl = new Set((excludeIds || []).map(String));
      return withPage("1688.com", async (ws) => {
        // 1) 导航 1688 首页（表单提交法需同源页面）
        await cdpCall(ws, "Page.navigate", { url: "https://www.1688.com/" });
        await sleep(4500);
        // 2) GBK 表单提交（页面内 acceptCharset=gbk，避免 Node 侧 GBK 编码）
        await evaluateOn(ws, `(async () => {
          const form = document.createElement('form');
          form.action = 'https://s.1688.com/selloffer/offer_search.htm';
          form.method = 'get';
          form.acceptCharset = 'gbk';
          const inp = document.createElement('input');
          inp.name = 'keywords';
          inp.value = ${JSON.stringify(keyword)};
          form.appendChild(inp);
          document.body.appendChild(form);
          form.submit();
          return true;
        })()`);
        await sleep(6000);
        // 3) 风控检测（1688 搜索端点有滑块拦截，触发后 10min 冷却）
        const risk = await evaluateOn(ws, `(() => {
          const u = location.href;
          const body = (document.body?.innerText || '').slice(0, 1200);
          const slider = !!document.querySelector('.nc_scale, .btn_slide, #nc_1_wrapper, [class*="baxia"]');
          const prompt = /(?:请按住|请拖动).*滑块|验证码拦截|验证失败，点击框体重试/.test(body);
          const punish = u.includes('punish') || u.includes('_____tmd_____') || u.includes('x5secdata');
          return { url: u.slice(0, 240), punish, slider, prompt, title: document.title || '' };
        })()`);
        if (risk.punish || risk.slider || risk.prompt) {
          // 先发文字告警，再尝试截图；即使截图或后续 Agent 断线，用户也已收到独立消息。
          const alert = await sendFeishuMessage({
            text: [
              '🚧 需要人工处理',
              '1688 搜索触发滑块验证。',
              '关键词：' + keyword,
              '请打开工作浏览器完成验证；自动拖动已禁用。',
              '若 5 分钟内未处理，请转 52HQB 或其他可用来源继续。'
            ].join('\\n'),
            dedupeKey: '1688-slider',
            cooldownMs: 10 * 60 * 1000,
          });
          let photo = { ok: false, sent: false, skipped: true };
          if (alert.ok && alert.sent) {
            try {
              const screenshot = await cdpCall(ws, 'Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
              photo = await sendFeishuPhoto({
                base64: screenshot.data,
                caption: '1688 滑块验证页面 · 请在工作浏览器手动完成',
                dedupeKey: '1688-slider-photo',
                cooldownMs: 10 * 60 * 1000,
              });
            } catch (error) {
              photo = { ok: false, sent: false, error: String(error?.message || error) };
            }
          }
          return {
            ok: false,
            blocked: true,
            riskControl: true,
            reason: '1688_slider',
            keyword,
            action: 'manual_required_or_fallback',
            retryAfterSeconds: 600,
            alertSent: Boolean(alert.ok && (alert.sent || alert.deduped)),
            alertStatus: alert.sent ? 'sent' : alert.deduped ? 'deduped' : 'failed',
            photoSent: Boolean(photo.sent),
            message: alert.ok
              ? '1688 搜索风控触发（滑块验证码）；飞书已通知或处于去重冷却。请人工处理，或转 52HQB，10 分钟内勿自动重试。'
              : '1688 搜索风控触发（滑块验证码）；飞书告警发送失败：' + String(alert.error || 'unknown') + '。请立即人工处理或转 52HQB。',
          };
        }
        // 4) 提取 + 翻页
        let all = [];
        for (let p = 0; p < pages; p++) {
          const res = await evaluateOn(ws, `(() => {
            const cards = Array.from(document.querySelectorAll('a.search-offer-wrapper.search-offer-item'));
            const items = cards.map(a => {
              const href = a.href || '';
              const id = (href.match(/offerId=(\\d+)/) || [])[1];
              if (!id) return null;
              const title = (a.querySelector('.offer-title-row')?.textContent || '').trim();
              const img = a.querySelector('img.main-img');
              return {
                url: 'https://detail.1688.com/offer/' + id + '.html',
                title,
                img: (img && (img.currentSrc || img.src)) || null,
                price: (a.querySelector('[class*="price"]')?.textContent || '').trim().slice(0, 40)
              };
            }).filter(Boolean);
            const seen = new Set();
            return items.filter(i => !seen.has(i.url) && seen.add(i.url));
          })()`);
          all = all.concat(res);
          if (p < pages - 1) {
            const ok = await evaluateOn(ws, `(() => {
              const target = ${String(p + 2)};
              const el = Array.from(document.querySelectorAll('div.fui-page-item')).find(d => d.textContent.trim() === String(target));
              if (!el) return false;
              el.click();
              return true;
            })()`);
            if (!ok) break;
            await sleep(5000);
          }
        }
        // 4) 已采池过滤 + 主图去重
        const seenImg = new Set();
        const filtered = all.filter(i => {
          const offerId = i.url.match(/offer\/(\d+)/)?.[1];
          if (excl.size && offerId && excl.has(offerId)) return false;
          if (i.img && seenImg.has(i.img)) return false;
          if (i.img) seenImg.add(i.img);
          return true;
        });
        return { keyword, pages, total: all.length, filtered: filtered.length, excluded: all.length - filtered.length, items: filtered };
      });
    },
  },
  {
    name: "src_search_52hqb",
    description:
      "52HQB 搜索提取候选（只读，无副作用）。读取 NUXT 数据（一次 60 条/页），返回 {id, url, title, img, price, isCopyright}。" +
      "用途：找品环节 1688 的补充通道（或 1688 风控时的替代）；Agent 随后用自身多模态视觉看主图做眼睛筛选；52HQB 采集走详情页按钮（dxm_collect 不支持 52HQB 链接）。" +
      "参数 excludeIds：已采 52HQB 商品 ID 列表 → 机械过滤；isCopyright=1 已在工具内标记（IP 风险，Agent 应拒绝）；同主图去重。" +
      "⚠️ 翻页 SPA 更新（li.ant-pagination-item），间隔 ≥2s。",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "搜索关键词（UTF-8 编码即可）" },
        maxPages: { type: "number", description: "可选：翻页数（默认 1，最大 3）" },
        excludeIds: {
          type: "array",
          items: { type: "string" },
          description: "可选：已采 52HQB 商品 ID 列表（dxm_collected_ids 返回的 52hqb 数组），命中即过滤",
        },
      },
      required: ["keyword"],
    },
    async run({ keyword, maxPages, excludeIds }) {
      if (!keyword) throw new Error("keyword 不能为空");
      const pages = Math.min(Math.max(Number(maxPages) || 1, 1), 3);
      const excl = new Set((excludeIds || []).map(String));
      return withPage("52hqb.com", async (ws) => {
        await cdpCall(ws, "Page.navigate", { url: "https://www.52hqb.com/list/new?key=" + encodeURIComponent(keyword) });
        await sleep(5000);
        let all = [];
        for (let p = 0; p < pages; p++) {
          const res = await evaluateOn(ws, `(() => {
            const gl = window.__NUXT__?.pinia?.goodList;
            if (!gl || !Array.isArray(gl.goodsList)) return { items: [], ready: false };
            return {
              ready: true,
              items: gl.goodsList.map(g => ({
                id: String(g.id),
                url: 'https://www.52hqb.com/good/' + g.id,
                title: (g.title || '').trim(),
                img: g.imageUrl || g.thumbUrl || null,
                price: g.price != null ? String(g.price) : null,
                isCopyright: !!g.isCopyright
              }))
            };
          })()`);
          if (!res.ready) break;
          all = all.concat(res.items);
          if (p < pages - 1) {
            const ok = await evaluateOn(ws, `(() => {
              const target = ${String(p + 2)};
              const li = Array.from(document.querySelectorAll('li.ant-pagination-item')).find(x => x.textContent.trim() === String(target));
              if (!li) return false;
              li.querySelector('a')?.click();
              return true;
            })()`);
            if (!ok) break;
            await sleep(3000);
          }
        }
        const seenImg = new Set();
        const filtered = all.filter(i => {
          if (excl.size && excl.has(i.id)) return false;
          if (i.img && seenImg.has(i.img)) return false;
          if (i.img) seenImg.add(i.img);
          return true;
        });
        return { keyword, pages, total: all.length, filtered: filtered.length, excluded: all.length - filtered.length, items: filtered };
      });
    },
  },
  {
    name: "src_collect_52hqb",
    description:
      "52HQB 商品按钮采集到店小秘（写操作：会真实增加采集箱商品）。52HQB 不支持链接采集（dxm_collect 对 52hqb URL 必现 unsupported crawl url），只能走详情页按钮——本工具导航 52HQB 详情页，依赖店小秘助手扩展（须装在工作浏览器 profile，见 ensure-work-browser skill）注入采集弹窗，点「确认采集」并回读。" +
      "参数 ids：52HQB 商品 ID（数字，从 src_search_52hqb 的 items[].id 取）。逐个导航采集（每个约 8-12s，扩展注入 + 弹窗 + 采集）。" +
      "返回：每条 {id, status, detail} + 店小秘 no 增量对账（no_before/no_after/no_delta）。status: collected=新采入库 / duplicate=已采去重（modal「查看已采集数据」+ no_delta=0）/ failed / ext_not_ready（扩展未注入）。" +
      "⚠️ 依赖扩展：详情页无 .dxm-modal（店小秘助手扩展未装/失效）→ status=ext_not_ready；按 ensure-work-browser skill 装扩展后重试。" +
      "⚠️ 去重：duplicate 不算失败；no_delta（写后 no − 写前 no）才是实际入库数。",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "52HQB 商品 ID 数组（src_search_52hqb 返回的 id）",
        },
      },
      required: ["ids"],
    },
    async run({ ids }) {
      if (!Array.isArray(ids) || ids.length === 0) throw new Error("ids 不能为空");
      if (ids.length > 20) throw new Error("单批不超过 20 条（逐个导航采集较慢，请分批）");

      // 0) 店小秘 no 基线
      const readNo = () =>
        withDxmPage((ws) =>
          evaluateOn(ws, `(async () => {
            const q = new URLSearchParams({ pageNo:'1', pageSize:'50', state:'all', collectStatus:'CLAIM_TAB', site:'all' });
            const c = await fetch('/api/crawl/count.json?' + q, { credentials:'include' }).then(r => r.json());
            return c.data?.state?.no ?? null;
          })()`),
        );
      const noBefore = await readNo();

      // 1) 逐个导航采集
      const results = [];
      for (const id of ids) {
        const noBeforeI = await readNo();
        const r = await withPage("52hqb.com", async (ws) => {
          await cdpCall(ws, "Page.enable");
          await cdpCall(ws, "Page.navigate", { url: `https://www.52hqb.com/good/${id}` });
          // 等 dxm-ready（扩展注入）
          let ready = false;
          for (let i = 0; i < 15; i++) {
            await sleep(1000);
            ready = await evaluateOn(ws, `document.documentElement.className.includes('dxm-ready')`);
            if (ready) break;
          }
          if (!ready) return { id: String(id), blocked: "ext_not_ready", initState: null, clicked: false, btnText: "dxm-ready 超时" };
          // 找底部悬浮组件的可见采集按钮 + 初始状态
          // ⚠️ 勿读 .dxm-modal / .dxm-category-crawl-modal-body：是扩展隐藏模板（visibility:hidden，永远在 DOM），命中不代表真实状态（见 sops/52hqb.md L27）。真实信号 = 可见悬浮按钮文案。
          const findBtn = `(() => {
            const btns = Array.from(document.querySelectorAll('button, a, [role="button"]'));
            const vis = (t) => { const e = btns.find(e => (e.textContent||'').trim()===t && e.offsetParent!==null); if (!e) return null; const r=e.getBoundingClientRect(); const s=getComputedStyle(e); return (r.width>20&&r.height>10&&s.visibility!=='hidden'&&s.display!=='none') ? e : null; };
            if (vis('开始采集')) return { state: 'ready' };
            if (vis('查看已采集数据')) return { state: 'already' };
            if (btns.find(e => /重复采集/.test((e.textContent||'').trim()) && e.offsetParent!==null)) return { state: 'repeat' };
            return null;
          })()`;
          const init = await evaluateOn(ws, findBtn);
          if (!init) return { id: String(id), blocked: "ext_not_ready", initState: null, clicked: false, btnText: "无可见采集按钮" };
          if (init.state !== "ready") return { id: String(id), initState: init.state, clicked: false, btnText: init.state === "repeat" ? "重复采集" : "查看已采集数据" };
          // scrollIntoView + element.click()：CDP 坐标点击受视口/遮挡影响不可靠，实测 scrollIntoView + JS click 有效（2026-08-09）
          await evaluateOn(ws, `(() => { const btns = Array.from(document.querySelectorAll('button, a, [role="button"]')); const e = btns.find(e => (e.textContent||'').trim()==='开始采集' && e.offsetParent!==null); if (e) e.scrollIntoView({block:'center'}); return !!e; })()`);
          await sleep(800);
          await evaluateOn(ws, `(() => { const btns = Array.from(document.querySelectorAll('button, a, [role="button"]')); const e = btns.find(e => (e.textContent||'').trim()==='开始采集' && e.offsetParent!==null); if (e) e.click(); return !!e; })()`);
          // 轮询采集组件按钮文案（开始采集 → 采集中... → 采集成功 / 查看已采集数据）
          let btnText = "开始采集";
          for (let i = 0; i < 16; i++) {
            await sleep(1500);
            btnText = await evaluateOn(ws, `(() => {
              const btns = Array.from(document.querySelectorAll('button, a, [role="button"]'));
              const t = btns.filter(e => e.offsetParent!==null).map(e => (e.textContent||'').trim()).find(t => /采集成功|查看已采集数据|重复采集|采集中/.test(t) && t.length<15);
              return t || '开始采集';
            })()`);
            if (/采集成功|查看已采集数据|重复采集/.test(btnText)) break;
          }
          return { id: String(id), initState: "ready", clicked: true, btnText };
        });
        const noAfterI = await readNo();
        const delta = (noAfterI ?? 0) - (noBeforeI ?? 0);
        // ⚠️ status 以店小秘 no 增量为准（SOP sops/52hqb.md L26：按钮文案「查看已采集数据」可能出现在采集成功后，不可靠）
        let status;
        if (r.blocked === "ext_not_ready") status = "ext_not_ready";
        else if (delta > 0) status = "collected";
        else if (!r.clicked) status = "duplicate";
        else status = "failed";
        results.push({ id: String(id), status, delta, btnText: r.btnText, initState: r.initState });
      }

      // 2) 店小秘 no 增量
      const noAfter = await readNo();
      return {
        results,
        no_before: noBefore,
        no_after: noAfter,
        no_delta: deltaAfterBefore(noBefore, noAfter),
        collected: results.filter((r) => r.status === "collected").map((r) => r.id),
        duplicates: results.filter((r) => r.status === "duplicate").map((r) => r.id),
        failed: results.filter((r) => r.status === "failed" || r.status === "ext_not_ready").map((r) => r.id),
      };
    },
  },
  {
    name: "trend_autocomplete",
    description:
      "谷歌趋势扩词（只读，免 token）。输入 3C 配件基础词（如 手机壳 / airpods 保护套），返回 autocomplete 建议词（title/type/mid）。" +
      "用途：趋势任务第一步——用基础词扩出候选关键词池（每词前 5 建议，合并去重），再逐个喂 trend_explore 读时间线。" +
      "注意：需在 trends.google.com 同源上下文（工具自动导航）；返回 topics 为空 = 该词无建议。",
    inputSchema: {
      type: "object",
      properties: {
        keywords: {
          type: "array",
          items: { type: "string" },
          description: "基础词数组（≤8 个），如 ['手机壳','airpods 保护套']",
        },
      },
      required: ["keywords"],
    },
    async run({ keywords }) {
      if (!Array.isArray(keywords) || keywords.length === 0) throw new Error("keywords 不能为空");
      if (keywords.length > 8) throw new Error("单批不超过 8 个基础词");
      return withPage("trends.google.com", async (ws) => {
        // 确保在 trends 同源页面
        const cur = await evaluateOn(ws, "location.hostname");
        if (!String(cur).includes("trends.google.com")) {
          await cdpCall(ws, "Page.navigate", { url: "https://trends.google.com/trends/explore?geo=TW" });
          await sleep(5000);
        }
        const res = await evaluateOn(ws, `(async () => {
          const kws = ${JSON.stringify(keywords)};
          async function ac(kw) {
            const r = await fetch('/trends/api/autocomplete/' + encodeURIComponent(kw) + '?hl=en-US&tz=-480', { credentials: 'include' });
            const t = await r.text();
            const j = JSON.parse(t.replace(/^\\)\]\}',?\s*/, ''));
            return (j.default?.topics || []).map(x => ({ title: x.title, type: x.type, mid: x.mid }));
          }
          const out = {};
          for (const kw of kws) {
            try { out[kw] = await ac(kw); } catch (e) { out[kw] = []; }
          }
          return out;
        })()`);
        return res;
      });
    },
  },
  {
    name: "trend_explore",
    description:
      "谷歌趋势关键词时间线 + 相关词读取（只读）。导航 explore 页后监听页面自调的 widgetdata 网络响应（页面自调 200 稳定；手动 fetch 必 429 勿试）。" +
      "返回：timeline 52 周逐周值（含 hasData 标记——⚠️ hasData=false 是无数据占位不是真 0，分析前必须过滤）、related TOP/RISING 相关词、region 地区分布。" +
      "用途：趋势任务核心数据源；Agent 拿到数据后做近 8 周 vs 前 8 周均值对比、峰值分析，产出找品方向。" +
      "⚠️ 每词一次导航+监听（约 8-15s）；关键词控制在 8-15 个；并行多页会触发 recaptcha，保持单页串行。",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "查询词（如：iPhone 17 手機殼），可带逗号多词对比" },
      },
      required: ["keyword"],
    },
    async run({ keyword }) {
      if (!keyword) throw new Error("keyword 不能为空");
      return withPage("trends.google.com", async (ws) => {
        const events = [];
        const handler = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.method) events.push(msg);
          } catch {}
        };
        ws.addEventListener("message", handler);
        try {
          await cdpCall(ws, "Network.enable");
          const url = "https://trends.google.com/trends/explore?geo=TW&q=" + encodeURIComponent(keyword);
          await cdpCall(ws, "Page.navigate", { url });
          // 轮询 widgetdata 响应（最多 25s）
          const wanted = { multiline: null, related: [], geo: null };
          const deadline = Date.now() + 25000;
          while (Date.now() < deadline) {
            for (const ev of events) {
              if (ev.method === "Network.responseReceived" && ev.params?.response?.status === 200) {
                const u = ev.params.response.url || "";
                if (u.includes("widgetdata/multiline") && !wanted.multiline) wanted.multiline = ev.params.requestId;
                // ⚠️ 页面可能发多个 relatedsearches（entity 版/query 版），全部收集后合并取含 query 的
                if (u.includes("widgetdata/relatedsearches")) wanted.related.push(ev.params.requestId);
                if (u.includes("widgetdata/comparedgeo") && !wanted.geo) wanted.geo = ev.params.requestId;
              }
            }
            if (wanted.multiline && wanted.related.length > 0) break;
            await sleep(1000);
          }
          const strip = (s) => s.replace(/^\)\]\}',?\s*/, "");
          const read = async (rid) => {
            if (!rid) return null;
            try {
              const b = await cdpCall(ws, "Network.getResponseBody", { requestId: rid });
              const j = JSON.parse(strip(b.body));
              return j;
            } catch (e) { return null; }
          };
          const multi = await read(wanted.multiline);
          const geo = await read(wanted.geo);
          const timeline = (multi?.default?.timelineData || []).map((d) => ({
            t: d.formattedAxisTime,
            v: d.value?.[0] ?? null,
            hasData: !!d.hasData,
            partial: !!d.isPartial,
          }));
          // 合并所有 relatedsearches 响应，取含 query 的 rankedKeyword
          const q = (k) => (typeof k === "object" && k) ? (k.query || k.title || k.topic || null) : (typeof k === "string" ? k : null);
          const relTop = [];
          const relRising = [];
          for (const rid of wanted.related) {
            const related = await read(rid);
            const ranked = related?.default?.rankedList || [];
            for (const k of ranked[0]?.rankedKeyword || []) {
              if (!relTop.some((x) => x.query === q(k))) relTop.push({ query: q(k), value: k.value, formatted: k.formattedValue });
            }
            for (const k of ranked[1]?.rankedKeyword || []) {
              if (!relRising.some((x) => x.query === q(k))) relRising.push({ query: q(k), formatted: k.formattedValue });
            }
          }
          const region = (geo?.default?.geoMapData || []).slice(0, 5).map((g) => ({ region: g.geoName, value: g.value }));
          return {
            keyword,
            timeline,  // 52 周；⚠️ hasData=false 需过滤
            related: { top: relTop, rising: relRising },
            region,
            raw: { multiline: !!wanted.multiline, related: !!wanted.related, geo: !!wanted.geo, timedOut: !wanted.multiline }
          };
        } finally {
          ws.removeEventListener("message", handler);
        }
      });
    },
  },
  {
    name: "trend_tiktok_status",
    description:
      "TikTok 创意中心可用性探测（只读）。导航 creativecenter/trends 检查登录墙：返回 {loggedIn: true/false, url}。" +
      "用途：趋势任务第一步——TikTok 未登录则按异常策略跳过（记录即可，不硬闯），只用谷歌趋势。",
    inputSchema: { type: "object", properties: {} },
    async run() {
      return withPage("tiktok.com", async (ws) => {
        await cdpCall(ws, "Page.navigate", { url: "https://ads.tiktok.com/business/creativecenter/trends/pc/en" });
        await sleep(6000);
        const st = await evaluateOn(ws, `(() => {
          const u = location.href;
          const body = (document.body?.textContent || '').slice(0, 300);
          return {
            url: u.slice(0, 100),
            redirected: !u.includes('creativecenter/trends'),
            hasLogin: u.includes('/login') || /log\s*in|sign\s*in/i.test(body),
            hasData: /trend|video|hashtag/i.test(body)
          };
        })()`);
        return {
          loggedIn: !st.redirected && !st.hasLogin,
          ...st,
          note: st.redirected || st.hasLogin ? '未登录（登录墙），按趋势异常策略跳过该来源' : '可用',
        };
      });
    },
  },
  {
    name: "dxm_edit_batch",
    description:
      "批量编辑草稿并保存（写操作：真实保存到 Shopee 站点草稿箱）。" +
      "decisions 每件 = 编辑决策：{id: 草稿编辑 id（dxm_verify_drafts 返回的权威 id）, title: A 前缀标题（≤55 字）, price/promo: 标价/促销价整数, brand: 适用品牌, disc: 店铺折扣 ID（config/stores.local.json 的 discountId；必须与草稿实际 shopId 对应配置一致，否则该件拒绝）, cat: 类目修正或 null 保持原类目}。" +
      "内部流程：每件读 edit.json → 直构 45 字段保存 JSON（标题/SKU=AI/价格/促销/品牌/描述追加店铺文案/折扣/库存重量补默认）→ zip deflate → POST add.json → 保存后立即回读对比（只报差异）。" +
      "先做入口校验（标题长度/价格数字/promo<price/缺品牌缺折扣 → 直接拒绝），不合法件返回 problems 不执行。" +
      "限速 800ms/件；返回每件 {code, msg, verify: OK|DIFF, diffs}；回读至少覆盖类目/标题/SKU/品牌/描述/折扣/所有变种价格+促销。" +
      "⚠️ 基底必须来自目标商品自己（禁止跨商品复用保存 JSON）；变种 id 用 edit.json 原值；attributes 已兜底 null 字符串。" +
      "返回后必须再用 dxm_verify_drafts 或页面回读做整体核对（写后验证）。",
    inputSchema: {
      type: "object",
      properties: {
        decisions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              price: { type: "string" },
              promo: { type: "string" },
              brand: { type: "string" },
              disc: { type: "string" },
              cat: { type: ["string", "null"] },
            },
            required: ["id", "title", "price", "promo", "brand", "disc"],
          },
          description: "LLM 批量决策输出（每件一行对象）",
        },
        onlyId: {
          type: "string",
          description: "可选：只重试该 id 的单件",
        },
      },
      required: ["decisions"],
    },
    async run({ decisions, onlyId }) {
      if (!Array.isArray(decisions) || decisions.length === 0) throw new Error("decisions 不能为空");
      if (decisions.length > 20) throw new Error("单批不超过 20 件，请拆批");
      // 入口校验（Node 端，省往返）
      const problems = [];
      for (const d of decisions) {
        const errs = [];
        if (!d.id) errs.push("缺 id");
        if (!d.title || String(d.title).length > 60) errs.push("标题空/超限(" + String(d.title || "").length + ")");
        if (!/^\d+$/.test(String(d.price ?? ""))) errs.push("price 非数字");
        if (!/^\d+$/.test(String(d.promo ?? ""))) errs.push("promo 非数字");
        if (Number(d.promo) >= Number(d.price)) errs.push("promo>=price");
        if (!d.brand) errs.push("缺品牌");
        if (!d.disc) errs.push("缺折扣");
        if (errs.length) problems.push({ id: d.id, errs });
      }
      if (problems.length) {
        return { rejected: true, problems };
      }
      // 店铺配置注入（Node 端读 stores.local.json 优先，无则回退 stores.json 模板；占位配置在写环节被 assertStoresReady 拦截）
      const stores = assertStoresReady();
      const shops = {};
      for (const s of stores) {
        // v0.2.1 加固：描述文件必须存在且非空，读取失败不得静默——编辑写环节 fail closed
        let desc = "";
        try {
          desc = readFileSync(join(PROJECT_ROOT, s.descriptionFile), "utf8").trim();
        } catch (e) {
          throw new Error(`店铺 ${s.name} 的描述文案读取失败（${s.descriptionFile}）：${String(e.message || e).slice(0, 120)}——编辑必须 fail closed`);
        }
        if (!desc) {
          throw new Error(`店铺 ${s.name} 的描述文案为空（${s.descriptionFile}）——编辑必须 fail closed`);
        }
        shops[String(s.shopIdStr)] = { name: s.name, desc, discountId: s.discountId };
      }
      const expr = buildEditBatchExpression({ shops, decisions, onlyId });
      return evaluate(expr);
    },
  },
];

// ─────────────────── MCP stdio 传输（newline-delimited JSON-RPC） ───────────────────

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Map(); // 异步工具调用 → 响应延迟写

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  const { id, method, params } = req;

  try {
    switch (method) {
      case "initialize":
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion || "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        });
        break;

      case "notifications/initialized":
      case "initialized":
        break; // 无响应

      case "ping":
        send({ jsonrpc: "2.0", id, result: {} });
        break;

      case "tools/list":
        send({
          jsonrpc: "2.0",
          id,
          result: {
            tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          },
        });
        break;

      case "tools/call": {
        const tool = TOOLS.find((t) => t.name === params?.name);
        if (!tool) {
          send({ jsonrpc: "2.0", id, error: { code: -32602, message: `未知工具: ${params?.name}` } });
          break;
        }
        // 异步执行：完成后再写响应（stdio 行协议允许乱序）
        pending.set(id, true);
        try {
          const result = await tool.run(params?.arguments || {});
          send({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result, null, 2) }],
              isError: false,
            },
          });
        } catch (e) {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: `工具执行失败: ${String(e.message || e).slice(0, 500)}` }],
              isError: true,
            },
          });
        } finally {
          pending.delete(id);
        }
        break;
      }

      default:
        send({ jsonrpc: "2.0", id, error: { code: -32601, message: `未知方法: ${method}` } });
    }
  } catch (e) {
    send({ jsonrpc: "2.0", id, error: { code: -32603, message: String(e.message || e).slice(0, 300) } });
  }
});

process.stderr.write(`[3c-helper MCP] 启动 (${SERVER_INFO.version})，工具: ${TOOLS.map((t) => t.name).join(", ")}\n`);

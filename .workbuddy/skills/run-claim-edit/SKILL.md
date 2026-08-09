---
name: run-claim-edit
description: 3C Helper「认领编辑 N」任务编排（飞书/WorkBuddy 指令「认领 N」「编辑 N」「认领 N 编辑 N」触发）。固定步骤：断点检查 → 读 store_profiles（本地实例优先）定店铺匹配 → dxm_pool_status 基线 → dxm_claim_and_verify 批量认领（shopIdStr 必须属于 stores.local.json）→ dxm_draft_ids 草稿定位（±1~±3 漂移/重复映射处理）→ 按 editing_rules 全字段编辑决策（标题 A 前缀 50-55 字 9 道门禁/SKU=AI/类目/品牌/描述防重追加/折扣按店铺/价格 9 结尾公式）→ dxm_edit_batch 批量保存 → 独立回读核对（描述用特征词判定，不信任 <p> 精确匹配）→ 报告。编辑决策按 editing_rules.md 执行，工具只做定位/提交/回读。不要在没有认领编辑任务时加载本 skill。
agent_created: true
---

# 认领编辑（run-claim-edit）

> 目的：固化认领→编辑→回读编排，防漏店铺匹配、草稿 id 漂移、描述误判等已知坑。编辑规则以 `knowledge/defaults/editing_rules.md` 为权威（全字段规则），操作细节以 `sops/edit-template.md` / `claim-page-map.md` 为参照。

## 0. 前置（必做）

1. **断点检查**（AGENTS.md 强制）：读 `current_task.json` + `reports.md` 最近一条 + `dxm_pool_status` 实际池子。
   - 最常见的断点 = 「已认领但未编辑」：草稿数 > 编辑数 → `dxm_draft_ids` 定位已就绪草稿，跳过认领直接进编辑。
2. **读规则**：
   - `knowledge/local/store_profiles.md`（本地实例优先；无则回退 `knowledge/defaults/store_profiles.md` 通用模板）——**认领匹配店铺用**
   - `knowledge/defaults/editing_rules.md`——**编辑决策必守**（标题公式/门禁/SKU/品牌/描述防重/折扣/价格公式）
   - `experience.md`「认领」「编辑」教训（stat 滞后/漂移/回读字段名）
3. **读池子基线**：`dxm_pool_status` → 未认领/已认领/草稿 计数；池子只有 X → 做 min(N, X)，报告说明。

## 1. 认领（店铺匹配 + 批量提交）

1. **匹配店铺**：按 `store_profiles.md` 关键词归属表批量分类（标题/变种名规则匹配）；待定件按店铺画像（定位/用户群/偏好）判断；仍无法确定 → 人工待定，不猜。
2. `dxm_claim_and_verify` 批量认领：`ids[]` = collect record idStr（⚠️ 不是 52HQB 商品 ID），`shopIdStr` **必须属于 `config/stores.local.json` 配置**（工具门禁，否则拒绝）。
3. **对账口径**：verified:false（delta 与 ids 不一致）**先别重试**——认领后页面 stat 滞后是已知坑。用权威 `dxm_pool_status` 稳定值复核（no 降/claimed 升/drafts 升 对齐），确认后再继续。

## 2. 草稿定位（权威编辑 id）

- `dxm_draft_ids`：pageList id → 权威编辑 id（±1~±3 漂移探测，BigInt 防精度丢失）。
- ⚠️ pageList id 可能重复映射两件草稿（漂移碰撞）→ `edit.json` 邻近 id 探测（±2~±3）按标题片段匹配补出另一件。
- id 超 JS 安全整数：禁止对 id 做算术，用字符串。

## 3. 编辑决策（批量，按 editing_rules.md 全字段）

**批量读**：`dxm_edit_batch` 或等价只读路径取每件**决策最小字段**（id/name/categoryId/shopId/成本/变种列表/描述特征词/变种数/itemSku）——禁止把全量 edit.json 贴进 LLM（上下文会爆）。成本从 edit.json `sourcePriceUsdMin` ×6.74 ≈ CNY（或采集箱货源价，与搜索卡片价交叉验证）。

**决策字段（LLM 一次决策 N 件，只输出 JSON 数组，无解释）**：

| 字段 | 规则（editing_rules.md 为准，此处速查） |
|---|---|
| 标题 | `A 前缀 + 钩子(8-16字) + 型号组(确定性三段式) + 品类词 + 最多2个功能/材质`；**50-55 字硬区间**（服务端计数偏大 1-4）；9 道门禁全过（长度/禁词/繁体/品牌格式/型号反向覆盖/系列前缀一次/钩子非空/A 前缀/禁同义堆砌）；禁 `/`；未来型号不进标题 |
| Parent SKU | 固定 `AI`（变种 SKU 不动） |
| 类目 | 手机壳=100490 修正（100275 镜头类/100279/100487/100491 等错类目要改）；非手机壳类目（表壳/挂绳/耳机壳）不改类目 |
| 品牌 | 按实际品牌（attributes 100488 Applicable Mobile Brand）；默认值不可信必核对；无法确定 → 暂停报告 |
| 描述 | 原描述末尾追加店铺文案（`config/stores.local.json` descriptionFile）；**防重**：完整块已存在或特征词（新品不斷/下標須知/免運等）≥2 → 跳过 |
| 折扣 | 按草稿实际 shopId 对应店铺的 discountId（stores.local.json）；先折扣后价格 |
| 价格 | 公式：净收率 0.65；(成本+4.5+利润20)×5÷0.65 → 标价 9 结尾向上进位；(成本+4.5+利润15)×5÷0.65 → 促销价 9 结尾就近；促销 < 标价；变种全部一致 |
| 库存/重量 | 每行非空：580 / 0.2 / 16×8×5（认领默认值并非总非空） |

**入口校验**：提交前校验全部决策（id 非空/标题 ≤55/promo<price/品牌/折扣齐全），不合规先改决策再提，省失败重试往返。

## 4. 批量保存 + 回读（写后验证）

- `dxm_edit_batch` 一次提交全部决策；工具内置入口校验与逐件回读。
- **回读判定**：
  - 标题（A 前缀 50-55）/itemSku=AI/品牌（attributes 的 Applicable Mobile Brand）/折扣/全部变种价格+促销 → 逐项对比无差异。
  - **描述 DIFF 是已知误报**（工具按 `<p>` 块匹配，服务端保存时转 `\n`）：判定描述是否落盘用**特征词 ≥2**（新品不斷/下標須知/免運等按店铺文案），不要用 `<p>` 精确匹配。
- 工具超时 ≠ 失败：先抽查回读确认（code=0 + 字段一致）再决定是否重试，勿盲目重试造成重复草稿。
- 最终对账：`dxm_pool_status` 稳定值（drafts 增量对齐）。

## 5. 报告（固定结构）

```
📊 任务报告 · 认领编辑 N  目标：N 件 · 实际：M 件
- 店铺分布（哪家店认领/编辑了多少）
- 关键数据（认领对账数字/保存成功数/回读差异数）
- 差距原因（池子不足/匹配待定/保存失败件）
- 异常清单（stat 滞后/漂移/描述误报/超时等，注明已核实）
- 🔗 抽查链接（3-5 条：店小秘编辑页 URL id=<草稿编辑id>）
```

- 经 `scripts/feishu-report.mjs` 推送；进度消息经 `lib/feishu-notify.js`（开始/认领前/认领后/编辑前/回读前/结束 ≥4 次）。
- 批次契约：飞书触发 ≤10/批；WorkBuddy 对话直发不限。跨批进度记 `current_task.json`（原子写 tmp+mv）。

## 6. 收尾

- 更新 `experience.md`：新坑/新有效步骤写回（带分类标签）。
- 发现新页面结构/接口行为 → 写回 `edit-page-map.md` / `claim-page-map.md` 踩坑区，并按 verification-checklist 分级跑回归。

## 相关引用

- 规则（权威）：`knowledge/defaults/editing_rules.md`；店铺匹配：`knowledge/local/store_profiles.md`
- 操作参照：`sops/edit-template.md`（批量四段/草稿定位/回读）、`sops/claim-page-map.md`、`sops/dianxiaomi.md`（兑底排查）
- 工具：`dxm_pool_status` / `dxm_claim_and_verify` / `dxm_draft_ids` / `dxm_edit_batch` / `dxm_verify_drafts`（MCP 3c-helper）
- 上游 skill：`resume-task`（断点检查）

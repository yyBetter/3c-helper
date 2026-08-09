---
name: run-full-goal
description: 3C Helper「完整目标 N」顶层编排（飞书/WorkBuddy 指令「完整目标 N」「今天完成 N 个」「目标 N」触发）。编排两阶段：先采集补足到目标、再认领编辑到目标，进度跨批次累计（current_task.json），本 run 只做剩余部分。本 skill 是任务骨架：断点检查（resume-task）→ 采集阶段（run-collection 的步骤）→ 认领编辑阶段（run-claim-edit 的步骤）→ 批次契约（飞书触发 ≤10/批，对话直发不限）→ 进度消息 + 最终报告（report_sent 判据）。业务细节不在此重复，按阶段引用对应 skill。不要在没有完整目标任务时加载本 skill。
agent_created: true
---

# 完整目标 N（run-full-goal）

> 目的：四类任务中最复杂的骨架——「先采集补足 N，再认领编辑 N」的两阶段 + 跨批累计 + 批次契约 + 汇报判据，一次固化，避免每次现场拼 AGENTS.md 多节规则。

## 0. 任务语义

- **目标 = 认领编辑完成数**（两阶段口径一致）：先采集补足 N 件候选，再认领编辑 N 件。
- 进度跨批次累计（`current_task.json`：type/target/progress/status），「继续」接着跑。
- 软目标原则：N 是期望，实际按池子/可采量判断，报告永远说明 目标 N / 实际 M / 差距原因。

## 1. 断点检查（强制，先做）

按 `resume-task` skill 三分支判定：

- **A 已干完没报告** → 补发报告（见 §6 report_sent 判据），不重跑。
- **B 干了一半** → 用店小秘实际状态定位断点，**只做剩余**：已采集跳过采集、已认领跳过认领、已编辑跳过编辑。
  - 判定数字：未认领池增量 = 已采集数；已认领池/草稿数 = 已认领数。
- **C 无记录** → 新建 `current_task.json`（原子写：tmp + mv），从头执行。

## 2. 阶段一 · 采集补足

按 `run-collection` skill 执行（读 sourcing_rules/sourcing_logic → 预取已采池 → 搜索粗筛眼睛 → dxm_collect → 回读）。

- **补足数量 = 目标 N − 已认领编辑数**（跨批时减已完成的），不是每次从 N 重算。
- 采集不足（饱和/风控）→ 做多少算多少，**不强凑**；差距进报告。

## 3. 阶段二 · 认领编辑

按 `run-claim-edit` skill 执行（店铺匹配认领 → 草稿定位 → 全字段编辑决策 → 批量保存 → 回读核对）。

- 认领数量 = min(目标剩余, 未认领池量)；编辑 = 已认领件全编，或按目标剩余截断。
- 回读必做：认领对账（dxm_pool_status 稳定值）+ 编辑七字段回读（描述用特征词判定）。

## 4. 批次契约（单批上限）

| 触发渠道 | 单批上限 | 行为 |
|---|---|---|
| 飞书指令轮询自动化 | **≤10 件/批**（`lib/task-parse.js` SUGGESTED_BATCH 硬限） | 执行完首批即停，报告写明 目标/首批实际/剩余件数，用户发「继续」才下一批 |
| WorkBuddy 对话直发 | 不限（已验证 60 件/批） | 按软目标一次做（可分批但不断链） |

- 跨批进度：每批完成更新 `current_task.json`（type/target/progress 累计/status=in_progress），原子写。
- 全部完成 → status=completed + notes 留摘要，保留供查看。

## 5. 进度消息（强制）

- 每完成一个阶段**必须**发飞书进度消息（`lib/feishu-notify.js`）：开始 / 采集完成（含净增数）/ 认领完成（含对账数）/ 编辑完成 / 回读核对 / 结束，至少 4 次。
- 禁止只靠任务输出汇报——用户实时可见性靠进度消息。

## 6. 最终报告（固定结构 + 判据）

```
📊 任务报告 · 完整目标 N  目标：N 件 · 实际：M 件
- 📦 来源分布 / 关键数据（采集净增 + 认领对账 + 编辑回读）
- ⚠️ 差距原因
- 异常清单
- 🔗 抽查链接（3-5 条代表性商品）
```

- 经 `scripts/feishu-report.mjs` 推送；报告开头必须写断点检查结论（分支 + 依据数字）。
- **report_sent 判据（2026-08-09 教训）**：`status=completed` 时，`reports.md 有报告` 与 `report_sent=true` **同时满足**才算已汇报；只要 report_sent=false 就补推飞书（补推前先 `dxm_pool_status` 只读核对数字仍真实），推完原子写 report_sent=true。
- 报告末尾可带操作提示（如「回复「继续」可补采」）。

## 7. 收尾

- 报告追加 `reports.md`（固定格式 + 抽查链接）；更新 `experience.md`（新坑写回，带分类标签）。
- 并发约束：执行中有新指令 → 回复「有任务进行中（类型）」并拒绝；失败不自动重试，告警等用户指示。

## 相关引用

- 断点：`resume-task` skill；采集：`run-collection` skill；认领编辑：`run-claim-edit` skill
- 批次契约：`lib/task-parse.js`（SUGGESTED_BATCH=10，有测试守护）
- 报告/进度：`scripts/feishu-report.mjs`、`lib/feishu-notify.js`、AGENTS.md「交互模型」

---
name: memory-dream
description: 3C Helper 记忆整理任务（每天 00:15 定时触发，或用户说「整理记忆」「做梦」时）。把 experience.md 从情景记忆提炼为语义记忆：逐条检查（SOP 去重/时效性/冗余压缩/重复合并）→ 查最近失败 run 提炼新教训 → 15KB 硬上限归档 → archive 容量管理 → 推送整理报告。权威步骤见 knowledge/memory-dream.md，本 skill 是触发与执行编排。只整理 experience.md 与 experience-archive.md，不碰 SOP/AGENTS.md，不做任何浏览器/采集/认领/编辑操作。不要在没有整理需求时加载本 skill。
agent_created: true
---

# 记忆整理（memory-dream）

> 目的：让"遗忘机制"真正执行（D6 修复项）——experience.md 只留"未来可消费"的语义记忆，原始调试细节回 archive。执行规范以 `knowledge/memory-dream.md` 为权威，本 skill 固化触发与步骤顺序。

## 0. 触发

- 每日 00:15 WorkBuddy 定时自动化（trigger `memory-dream`）
- 用户说「整理记忆 / 做梦 / 清理经验」

## 1. 现状检查

- 读 `experience.md`，记录当前大小（字节）——报告用「旧 N KB → 新 M KB」。

## 2. 逐条检查（对每条教训按优先级执行）

| 检查 | 动作 | 结果 |
|---|---|---|
| A. SOP 去重 | 核心信息在 `knowledge/defaults/sops/` 已有完整步骤？ | 是 → 归档到 experience-archive.md（SOP 是权威源，不重复） |
| B. 时效性 | 描述的状态还成立吗？来源状态变了没？ | 过期 → 直接删除（唯一允许删除的例外）或标注 ⚠️ 待验证 |
| C. 冗余压缩 | 超过 3 行？ | 压缩为 1-3 行核心结论（细节在 run 历史或 SOP） |
| D. 重复合并 | 与另一条说的是同一件事？ | 合并为一条 |

> 新写回的教训带分类标签（调错工具/参数错/上下文膨胀/页面改版/接口变更/环境故障/网关网络，见 verification-checklist.md）——整理时若发现带标签可帮助判断时效（接口变更类最易过期）。

## 3. 查最近失败 run

- 来源：WorkBuddy 自动化运行历史（飞书轮询 / 每日趋势 / 记忆整理 三个自动化）——只关注 failed/interrupted。
- 每条失败判定：新类型（experience.md 没有）→ 提炼 1-3 行教训追加；已知 → 不重复。
- 失败已恢复且状态已变的旧条目 → 按检查 B 处理。

## 4. 硬上限与 archive 管理

- experience.md > 15KB → 按教训时间排序，强制归档最旧 N 条到 archive 直到 ≤15KB；「来源状态」「历史方向」只保留最近 2 条。
- experience-archive.md > 50KB → 删除最旧一半（archive 是历史记录，不永久保留）。

## 5. 报告推送

```
🌙 记忆整理完成
- 归档 X 条 | 精简 Y 条 | 新增 Z 条教训
- experience.md: 旧 N KB -> 新 M KB
- archive: A 条（B KB）
```

- 写入 `reports.md` + 经 `scripts/feishu-report.mjs` 推送飞书。
- 若内容变化小（如 <0.5KB 变化），可只写 reports.md 不推送飞书，避免噪音——由 Agent 按实际判断，报告说明。

## 6. 约束（边界）

- **不碰** `knowledge/defaults/sops/` 和 `AGENTS.md`
- **不做** 浏览器操作、采集、认领、编辑商品
- **不删除** 条目内容（仅移动/压缩），唯一例外 = 检查 B 判定已过期
- 原子写约定：experience.md / archive 修改建议先写 tmp 再 mv（与其他状态文件同约定）

## 相关引用

- 权威规范：`knowledge/memory-dream.md`（步骤细节以它为准，本 skill 与其同步演进）
- 失败分类标签：`knowledge/verification-checklist.md`
- 报告：`scripts/feishu-report.mjs`、`reports.md`

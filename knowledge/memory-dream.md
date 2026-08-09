# 记忆整理任务（做梦模式）

> 此文件是"做梦"任务的执行规范。trigger `memory-dream` 每天凌晨 00:15 触发，agent 读此文件并按步骤执行。

## 执行步骤

### 1. 读 experience.md，记录当前大小（字节）

### 2. 逐条检查"教训"部分的每一条

对每条教训执行以下检查（按优先级）：

**检查 A：SOP 去重**
- 这条教训的核心信息，在 `knowledge/defaults/sops/` 对应文件里已经有完整步骤了吗？
- 如果 SOP 里已有完整步骤 -> 归档此条到 experience-archive.md（SOP 是权威源，experience.md 不重复）
- 如果 SOP 里没有 -> 保留

**检查 B：时效性验证**
- 这条教训描述的状态还成立吗？
- 来源状态（谷歌趋势/52HQB/1688/TikTok/店小秘）有没有变化？
- 如果已过期或状态已变 -> 标注"⚠️ 待验证"或删除

**检查 C：冗余压缩**
- 这条教训超过 3 行吗？
- 超过 -> 压缩为 1-3 行核心结论（细节在 run 历史或 SOP 里）

**检查 D：重复合并**
- 和另一条教训说的是同一件事吗？
- 是 -> 合并为一条

### 3. 查最近的运行失败（WorkBuddy 自动化运行历史 + 项目日志）

> 原 pi 时代的 `reactor_runs` 工具与 `~/.pi/agent/sessions/` 已随 pi 切流删除，改用 WorkBuddy 自动化运行历史。

- **只关注 failed/interrupted 的运行**
- 失败来源：WorkBuddy 自动化运行历史（飞书轮询 / 每日趋势两个自动化）
- 对失败的运行：找失败原因（出错消息 / 超时 / 非零退出）
- 判断：这是新类型的失败（experience.md 里没有的教训）还是已知的？
- 新失败 -> 提炼为 1-3 行教训追加到 experience.md
- 已知失败 -> 不重复

### 4. 硬上限检查

- 如果经过以上步骤后 experience.md 仍超过 15KB：
  - 按"教训"条目的时间排序（最旧的优先）
  - 强制归档最旧的 N 条到 experience-archive.md，直到 ≤15KB
  - "来源状态"和"历史方向"只保留最近 2 条

### 5. experience-archive.md 管理

- 如果 experience-archive.md 超过 50KB：删除最旧的一半（archive 是历史记录，不需要永久保留全部）

### 6. 推送报告

整理摘要写入 reports.md 并推送飞书（经 scripts/feishu-report.mjs）：
```
🌙 记忆整理完成
- 归档 X 条 | 精简 Y 条 | 新增 Z 条教训
- experience.md: 旧 N KB -> 新 M KB
- archive: A 条（B KB）
```

## 约束

- **不碰** `knowledge/defaults/sops/` 和 `AGENTS.md`（只整理 experience.md 和 experience-archive.md）
- **不做** 浏览器操作、采集、认领、编辑商品
- **不删除** experience.md 中的条目内容，只移动到 archive（保留可追溯性）
- 唯一例外：检查 B 判定"已过期"的条目可以直接删除（不是归档）

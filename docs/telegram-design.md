# Telegram 富消息设计文档

> 日期：2026-08-07 · 状态：已确认，实施中
> 更新：2026-08-07 纳入用户反馈（开始时间 / 耗时+token / 去按钮 / 趋势来源 / 继续按钮 / 表情反应）
> 更新：2026-08-08 Telegram 同步优化（v5）：进度内容模板化 + bridge 自动生成 + 刷屏修复

## 一、问题诊断

### 现状

三个发送通道（progress_notify 扩展 / reactor sink / bot 桥）**全部发纯文本**：
- `sendMessage` / `editMessageText` 调用 **没有一个设 `parse_mode`**
- 没有 `sendPhoto`、`sendMediaGroup` 等富媒体调用
- AGENTS.md 定义了 Markdown 报告卡片，但格式符号在手机上原样显示

### 用户体验

手机上看到的是一坨带 `##`、`**`、`-` 的纯文字，无法区分标题/正文/链接/状态。

## 二、设计原则

1. **HTML 优先，不用 MarkdownV2** — MarkdownV2 需要转义 18+ 个特殊字符（`. ! - ( ) ~` 等），商品标题/价格里到处都是，极易报错。HTML 只需转义 `< > &`，可控
2. **一套模板，两处复用** — `bot/format.js` 共享格式化模块，bridge 和 progress-notify 都引用
3. **手机优先** — 每条消息在手机一屏内可读（≤ 4096 字符），超长自动拆分
4. **视觉分层** — 用 emoji + HTML 标签 + Unicode 分隔线构建视觉层次，不依赖 Telegram 不支持的功能

## 三、通知类型全览

| 类型 | 触发场景 | 发送方式 | parse_mode | 按钮 | 图片 |
|---|---|---|---|---|---|
| 任务进度 | Agent 执行中阶段汇报 | editMessageText（滚动） | HTML | ❌ | ❌ |
| 任务报告 | 任务完成后最终推送 | sendMessage | HTML | ❌ ~~去按钮~~ | 可选（趋势报告） |
| 交互确认 | bot 桥收到指令后回复 | sendMessage | HTML | ❌ | ❌ |
| 状态查询 | 用户发"进度/看板/系统" | sendMessage | HTML | ❌ | ❌ |
| 异常告警 | 环境失败/登录过期/风控 | sendMessage | HTML | ✅ 已登录/重试 | 可选（截图） |
| 趋势速报 | 趋势更新结果 | sendMessage + sendMediaGroup | HTML | ❌ | ✅ 热品缩略图 |

## 四、视觉规范

### 4.1 parse_mode

统一使用 `"HTML"`。HTML 转义函数：

```javascript
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
```

### 4.2 HTML 标签使用

| 标签 | 用途 | 示例 |
|---|---|---|
| `<b>` | 关键数字、状态词 | `<b>20</b> 件` |
| `<i>` | 辅助说明 | `<i>约 12 分钟</i>` |
| `<code>` | SKU、ID、技术值 | `<code>SKU-A001</code>` |
| `<blockquote>` | 异常详情、注意事项块 | `<blockquote>⚠️ 2件IP风险已拦截</blockquote>` |
| `<a href="">` | 商品链接 | `<a href="url">iPhone 17 磁吸壳</a>` |

### 4.3 Emoji 状态系统

| Emoji | 含义 |
|---|---|
| 🔧 | 进行中 |
| ✅ | 完成 / 通过 |
| ⚠️ | 警告 / 部分完成 |
| ❌ | 失败 |
| 🚧 | 需人工介入 |
| 📊 | 报告标题 |
| 📦 | 采集 |
| ✏️ | 编辑 |
| 📈 | 趋势 |
| 🏥 | 系统 |
| 🔗 | 链接 |
| 💰 | 价格 |
| ⏱ | 时间 |
| 🎯 | 目标 |
| 📌 | 当前步骤 |

### 4.4 分隔线

使用 Unicode 全角分隔线（比 Markdown `---` 更可控）：

```
━━━━━━━━━━━━━━━━
```

### 4.5 进度条

10 格 `▰` / `▱`：

```
▰▰▰▰▰▰▰▱▱▱  15/20
```

## 五、模板设计（含手机 Mockup）

### 5.1 任务进度（progress 模式，v5 自动生成）

```
🔧 完整目标 · 执行中
━━━━━━━━━━━━━━━━
🎯 目标 <b>60</b> · ✅ 已完成 <b>20</b>
▰▰▰▱▱▱▱▱▱▱  <b>20</b>/<b>60</b>
🟢 开始 <b>15:19</b> · ⏱ 已用 <b>11</b> 分钟

📌 当前进展：
  • 新增 2 个磁吸支架候选（含标题+主图）
  • 1688 风控滑块，已转 52HQB 补足

每 3 分钟自动更新 · 完成后推送报告
```

> v5 变更（2026-08-08）：进度消息由 **bridge 自动生成**（`statusQueryTpl` 模板 + 实时数据），不再从 session 日志尾部猜进展。
> 数据源：Agent 每次 `progress_notify` 调用把消息落盘到 `progress-state.json` 的 `events` 事件流（最近 5 条），bridge 读最近 2 条 progress 事件作为「当前进展」。
> 修复：bridge 自动推送原实现每 3 分钟发新消息刷屏 → 改为编辑同一条（30 分钟 TTL）。
> 无事件流时回退 session 日志兑底。

### 5.2 选品采集报告

```
📊 <b>选品采集报告</b>
━━━━━━━━━━━━━━━━
🎯 目标 <b>20</b> · ✅ 完成 <b>20</b>
⏱ 耗时 <b>15</b> 分钟 · 📊 消耗 <b>2.3M</b> tokens

📦 <b>来源分布</b>
  • 1688: <b>12</b> 件
  • 52HQB: <b>8</b> 件

💰 <b>价格带</b>
  • 最低 ¥<b>2.95</b> · 最高 ¥<b>18.50</b>
  • 均价 ¥<b>7.20</b>

<blockquote>⚠️ <b>2 件 IP 风险已拦截</b>（Sanrio / Disney 联名）</blockquote>

🔗 <b>抽查（3/20）</b>
  ① <a href="https://detail.1688.com/offer/xxx.html">iPhone 17 磁吸壳</a>
  ② <a href="https://detail.1688.com/offer/yyy.html">AirPods Pro 耳机壳</a>
  ③ <a href="https://www.52hqb.com/good/zzz">马卡龙硅胶壳</a>
```

> 用户反馈：(a) 报告需要耗时和 token 消耗；(b) 去掉重试/继续/点赞按钮（没意义）

### 5.3 认领编辑报告

```
📊 <b>认领编辑报告</b>
━━━━━━━━━━━━━━━━
🎯 目标 <b>10</b> · ✅ 完成 <b>8</b> · ⚠️ 差距 <b>2</b>

🏪 <b>店铺分配</b>
  • 彩家: <b>5</b> 件
  • 潮殼: <b>3</b> 件

<blockquote>🚧 <b>2 件转人工</b>：标题超 60 字（52HQB 全系型号）
  • 商品 #13299975
  • 商品 #13297745</blockquote>

🔗 <b>抽查（3/8）</b>
  ① <a href="https://dianxiaomi.com/.../edit?id=xxx">磁吸支架壳</a> → 彩家
  ② <a href="https://dianxiaomi.com/.../edit?id=yyy">液态硅胶壳</a> → 潮殼
  ③ <a href="https://dianxiaomi.com/.../edit?id=zzz">蜂窝散热壳</a> → 彩家
```

### 5.4 趋势速报（含图片）

```
📈 <b>趋势速报 · 3C 配件</b>
━━━━━━━━━━━━━━━━
🗓 2026-08-07

📡 <b>数据来源</b>
  • 谷歌趋势 TW: autocomplete API ✅
  • TikTok 创意中心: ⚠️ 需登录（已跳过）

🎯 <b>找品策略</b>
  聚焦 iPhone 17 新机型 + 卡通联名耳机壳，
  避开 IP 风险商品，优先跨境可发货源

🔥 <b>热门方向</b>
  ① iPhone 17 MagSafe 磁吸壳 ↑<b> Breakout</b>
  ② Chiikawa 联名 AirPods 壳 ↑<b>+180%</b>
  ③ Apple Watch 10 表壳 ↑<b>+90%</b>

💎 <b>新兴机会</b>
  • 折叠支架壳（三星 Z Fold 7）
  • 凯夫拉纹理壳（高端线）

<i>下方附 3 张热品缩略图</i>
```

紧接 `sendMediaGroup` 发送 3 张商品主图。

> 用户反馈：补充数据来源渠道和找品策略

### 5.5 交互确认

```
✅ 环境检查通过 · 任务已启动
━━━━━━━━━━━━━━━━
📌 <b>采集 20 件</b>
⏱ 预计 <b>15</b> 分钟完成
完成后自动推送报告
```

批量限制时：
```
📌 目标 <b>200</b> 件超过单批次上限 <b>10</b>
本批先做 <b>10</b> 件，完成后发「继续」补齐
```

### 5.6 状态查询 · 任务看板

```
📋 <b>任务看板</b>
━━━━━━━━━━━━━━━━
🔧 <b>执行中</b>: 1 个

  🔧 #142 collector  运行中(12t) · 15:38
  ✅ #141 collector  ok · 8t · 14:20
  ✅ #140 collector  ok · 15t · 13:05
  ❌ #139 collector  failed · 3t · 12:00

发「进度」看详情 · 直接发指令派新任务
```

### 5.7 状态查询 · 系统健康

```
🏥 <b>系统健康检查</b>
━━━━━━━━━━━━━━━━
🖥 Chrome: ✅ <b>正常</b> (v128.0)
⚙️ Reactor: ✅ <b>运行中</b>
🤖 Bridge: ✅ <b>运行中</b>
📊 Token: <b>12.3M</b> / 100M ✅

<i>发指令即可开始任务</i>
```

### 5.8 异常告警 · 登录态过期

```
🚧 <b>需要人工操作</b>
━━━━━━━━━━━━━━━━
⚠️ TikTok 创意中心需要登录

任务已暂停，请在电脑上完成登录后点下方按钮。

[✅ 已登录，继续任务]
```

> 用户反馈：遇到问题并解决后，允许继续往下进行

### 5.9 异常告警 · 环境检查失败

```
❌ <b>环境检查未通过</b>
━━━━━━━━━━━━━━━━
<blockquote>
  • Chrome 调试端口不可达
  • Reactor daemon 未运行
</blockquote>

修复后重试，或发「系统」查看详细状态
```

## 六、技术架构

### 6.1 新增共享模块 `bot/format.js`

```
bot/
  bridge.js          # 现有，改造引用 format.js
  format.js          # 新增：HTML 格式化 + 消息模板
extensions/
  progress-notify.js  # 现有，改造引用 format.js
```

`format.js` 导出：

| 函数 | 用途 |
|---|---|
| `esc(s)` | HTML 转义 |
| `progressBar(current, total)` | 生成 `▰▰▰▱▱ N/M` |
| `divider()` | 返回分隔线 |
| `reportTemplate(data)` | 任务报告 → HTML 字符串 |
| `progressTemplate(data)` | 进度消息 → HTML 字符串 |
| `confirmTemplate(data)` | 确认消息 → HTML 字符串 |
| `healthTemplate(data)` | 系统健康 → HTML 字符串 |
| `boardTemplate(data)` | 任务看板 → HTML 字符串 |
| `alertTemplate(data)` | 异常告警 → HTML 字符串 |
| `splitMessage(html, maxLen)` | 超长拆分（按 section 边界） |

### 6.2 修改点

**`extensions/progress-notify.js`（v5）：**
- import `format.js`
- `sendMessage` / `editMessageText` 加 `parse_mode: "HTML"`
- `mode=report` 用 `reportTemplate()` 生成 HTML
- `mode=progress` 用 `progressTemplate()` 生成 HTML
- **v5：每次调用把消息文本写入 `progress-state.json` 的 `events` 事件流（最近 5 条，含 ts/mode/text），新任务开始时清空旧事件**

**`bot/bridge.js`（v5）：**
- import `format.js`
- 所有 `api("sendMessage", ...)` 加 `parse_mode: "HTML"`
- 各回复函数改用模板
- `emitTask` 成功确认 → `confirmTemplate()`
- `getTaskStatus` → `progressTemplate()` 风格
- `getTaskBoard` → `boardTemplate()`
- `getSystemHealth` → `healthTemplate()`
- preflight 失败 → `alertTemplate()`
- **v5：`getTaskStatus` 优先读事件流（`getAgentProgressEvents`），session 日志降级为兑底；`pushAutoProgress` 改为编辑同一条消息（30 分钟 TTL），修复每 3 分钟发新消息刷屏**

### 6.3 图片支持（Phase 2）

新增 `bot/format.js` 导出：

| 函数 | 用途 |
|---|---|
| `sendPhoto(token, chatId, url, caption)` | 单图 + HTML caption |
| `sendMediaGroup(token, chatId, urls, caption)` | 多图相册 |

趋势报告调用 `sendMediaGroup` 发送热品缩略图。

### 6.4 reactor sink 格式化（Phase 3）

reactor 内置 sink 发送任务 output 时目前是纯文本。可选方案：
- a) 在 progress_notify report 模式发送完整报告后，抑制 reactor sink 的重复推送
- b) 接受 reactor sink 纯文本作为 fallback，主渠道靠 progress_notify

推荐 a：progress_notify report 模式作为唯一富格式报告渠道，reactor sink 降级为纯文本 fallback（progress_notify 失败时兜底）。

## 七、实施分阶段

### 5.10 表情反应（用户消息 react）

Bot 收到用户消息后，对该消息打一个 emoji 反应（`setMessageReaction`）：

| 用户输入 | Bot 反应 | 含义 |
|---|---|---|
| 任务指令（采集/编辑/趋势…） | 🔥 | 收到，开干 |
| 进度/进展/状态 | 👀 | 正在查 |
| 任务/看板 | 📋 | 打开看板 |
| 系统/健康 | 🏥 | 体检中 |
| 任务执行中（新指令被拒） | 🤷‍♂️ | 没空，排队 |
| 环境检查失败 | 🤔 | 有问题 |

> 用户反馈：在对话消息上发表情功能

### Phase 1：格式化基础（核心，立即可见效果）

- [ ] 创建 `bot/format.js`（esc + md2html + 模板函数）
- [ ] progress-notify.js 接入 format + parse_mode HTML + 时长追踪 + 去按钮
- [ ] bridge.js 接入 format + parse_mode HTML + 表情反应
- 效果：所有现有消息立刻获得 HTML 渲染 + 手机可读

### Phase 2：富交互增强

- [ ] 进度条 emoji 可视化
- [ ] 报告链接用 `<a href>` 包裹（可点击）
- [ ] 报告模板按任务类型区分（采集/编辑/趋势/完整目标）
- [ ] 趋势报告支持 `sendMediaGroup` 推送热品图
- [ ] 超长消息自动拆分

### Phase 3：体验打磨

- [ ] 异常告警模板（登录过期/风控/token超限）
- [ ] 按钮交互增强（已登录 / 一键重试 / 反馈带文字输入）
- [ ] 进度消息加时间估算
- [ ] reactor sink 去重（progress_notify 成功则抑制）

## 八、风险与约束

| 风险 | 缓解 |
|---|---|
| HTML 转义遗漏导致消息发送失败 | 所有动态内容必须过 `esc()`；format.js 统一入口 |
| 消息超 4096 字符 | `splitMessage` 按 section 拆分 |
| 商品标题含 HTML 特殊字符 | esc() 兜底 |
| Telegram API 限速（30 msg/s） | 进度模式用 editMessageText（不新增消息） |
| 图片 URL 失效 | sendPhoto 失败时 fallback 为纯文本链接 |

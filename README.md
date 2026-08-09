# 3C Helper — Shopee 台湾 3C 配件自动化采集 Agent

> 在飞书（或 WorkBuddy 对话）发一条指令，Agent 完成 **趋势 → 找品 → 采集 → 认领 → 编辑 → 保存 → 报告** 全链路，无人值守，只处理异常。
> 本项目是全新独立项目，与旧 Shopee TW 配件工作流完全隔离（见 AGENTS.md「项目身份与隔离声明」）。

## 怎么用

用户在飞书（或 WorkBuddy 对话）直接发自然语言指令，飞书轮询自动化转交，Agent 理解并执行：

| 指令 | 任务 |
|---|---|
| `更新趋势` | 拉趋势来源 → 提炼找品方向 → 小报告 |
| `采集 200 个` | 新增候选进店小秘「未认领」池 |
| `认领 200 个` / `认领 200 编辑 200` | 认领 → 按编辑规范全字段编辑 → 保存为草稿 |
| `今天完成 1000 个` | 完整目标：先采集补足，再认领编辑，进度跨批累计 |
| `继续` | 断点续跑：先核对上次任务实际状态，只做剩余部分 |

N 是**软目标**：实际按现实判断（实时查池子/平台可采量），报告永远说明 目标 N / 实际 M / 差距原因。

> **批次契约（v0.2.1 定稿）**：飞书轮询自动化触发的任务，**本 run 只执行首批最多 10 件**，报告中写明剩余件数；用户发「继续」才执行下一批（AGENTS.md「单批上限」）。WorkBuddy 对话直发任务不受此限（已验证 60 件/批）。

## 架构 · 核心路径

Agent 的执行遵循「注入 → 拉取 → 执行闭环」三层模型：

```
┌─ 注入层 · 唯一自动加载 ─────────────────────────────────────────────┐
│  AGENTS.md 规则总纲                                                 │
│   · 任务模型（4 类软目标）· 边界（不发布/不付款）· 工具面            │
│   · SOP 读写规则：平台操作前 → 读 sops/<平台>.md                    │
│   · 页面地图优先：环节操作前 → 读 *-template.md（含 API 配方）       │
└───────────────────────────────┬────────────────────────────────────┘
                                │ 任务指令（飞书轮询转交）
                                ▼
┌─ 拉取层 · 按需读取（任务类型决定命中文件，不多读不读漏）──────────────┐
│  更新趋势     → trend-template.md（autocomplete API 扩词）          │
│  选品采集 N   → sourcing_rules + sourcing-template + dianxiaomi.md │
│  认领编辑 N   → editing_rules + store_profiles                     │
│              + dianxiaomi.md（认领配方）+ edit-template.md（编辑配方）│
│  完整目标 N   → 上两行组合 + current_task.json（跨批累计）           │
│  experience.md = 语义记忆（开头读/结束写，只存教训不存配方）          │
└───────────────────────────────┬────────────────────────────────────┘
                                ▼
┌─ 执行层 · 每环节同一模式（通道式：首选 + 回退，不是条件表）───────────┐
│  首选：接口直调（401ms）→ 算（AI 决策）→ 回读验证（强制）            │
│  接口失效 → 回退页面路径（page-map 定位）→ 修正或如实报告            │
│  差异/新坑 → 沉淀（踩坑入图回模板）→ 下次执行更准                    │
└─────────────────────────────────────────────────────────────────────┘
```

**设计原则：Agent 是 AI 不是程序。** 脚本只做传输（读接口/存接口/回读），内容决策（标题公式/品牌/描述/价格/店铺匹配）永远由 Agent 判断；接口参数过期就自然降档走页面路径，并把变化沉淀回模板。

## 认领编辑链路（示例路径）

```
指令 "认领编辑 N"
 ├─▶ experience.md       唤起教训（接口直调首选、批量优先）
 ├─▶ editing_rules.md    编辑规范（价格/SKU/禁区）
 ├─▶ store_profiles.md   店铺画像 → 匹配（本地 knowledge/local/ 优先）
 ├─▶ dianxiaomi.md       认领配方：index.json 读池 → batchCollectMoreShop 认领（210ms/批）
 ├─▶ 回读：stat.no 减少 / claimed 增加 ✅
 ├─▶ edit-template.md    ⚡ 读 edit.json → 算 → 存 add.json(zip) → 回读验（401ms/件）
 ├─▶ 回读：name/itemSku/价格 与预期一致 ✅（抽验 3-5 件）
 └─▶ 报告飞书（经 scripts/feishu-report.mjs，目标/实际/差距/抽查链接）→ reports.md 归档
```

## 目录结构

```
AGENTS.md                       规则总纲（唯一自动注入，一切执行依据）
HANDOFF.md / TODO.md            交接状态 / 待办
ARCHITECTURE.md                 设计决策（与 AGENTS.md 配套）
PERFORMANCE.md                  成本与性能数据
experience.md                   语义记忆（教训，执行开始读/结束写）
reports.md                      任务报告归档（目标/实际/差距/抽查链接）
current_task.json               完整目标进度（跨批累计）
knowledge/
  defaults/
    editing_rules.md            编辑规范（认领编辑时必守）
    sourcing_rules.md           找品规则（选品采集时必守）
    store_profiles.md           店铺画像（通用模板；客户专属在 knowledge/local/）
    descriptions/               店铺文案（编辑时追加）
    sops/                       平台操作 SOP
      dianxiaomi.md             店小秘平台 SOP（认领配方 · 采集 · 清理）
      <环节>-template.md        动作模板（步骤 + API 配方 + JS）
      <环节>-page-map.md        页面地图（控件定位，仅回退时读）
      TEMPLATE-STANDARD.md      四件套规范（地图/模板/JS/回读）
lib/
  task-parse.js                  任务解析（SUGGESTED_BATCH / buildTask / 原子写状态）
  feishu-notify.js               飞书通知（sendFeishuMessage / sendFeishuPhoto，跨进程去重）
scripts/
  feishu-report.mjs              飞书报告发送（终态卡片）
  init.mjs                       店铺配置初始化 + 占位门禁
  check.mjs                      统一离线检查入口（见「开发检查入口」）
```

## 基础设施

| 组件 | 说明 |
|---|---|
| WorkBuddy 桌面 App | 执行引擎 + 定时自动化（飞书轮询 / 每日趋势） |
| 飞书 | 交互通道（发指令 / 看进度 / 收报告），白名单 openId 在 config/feishu.local.json |
| 工作浏览器 Canary | 9222 端口，登录态持久（店小秘/52HQB/1688），MCP 经 CDP 复用 |
| MCP server（mcp/index.js） | 13 工具（采集/认领/编辑/清理/草稿/池子/找品/趋势），用户级 `~/.workbuddy/mcp.json` 注册（**注意不是 `.mcp.json`**，后者是 WorkBuddy 的 connector-proxy 聚合文件） |

## 文档导航

| 想看什么 | 去哪 |
|---|---|
| 规则与边界（必须遵守） | `AGENTS.md` |
| 设计决策 | `ARCHITECTURE.md` |
| 当前进度/待办 | `HANDOFF.md` + `TODO.md` |
| 成本与提速数据 | `PERFORMANCE.md` |
| 平台怎么操作（地图+模板） | `knowledge/defaults/sops/` |
| 历史踩坑 | `experience.md` |

## 开发检查入口（交付验收）

仓库统一检查（macOS / CI 均可离线运行，不依赖真实店小秘写操作）：

```bash
npm run check   # 或 node scripts/check.mjs
```

覆盖：JS/MJS 语法 · JSON 解析 · 现有测试（任务解析 / 飞书通知 / 编辑批量 / MCP 契约 / 隐私扫描 / 初始化门禁）· MCP tools/list=13 · 店铺配置占位门禁 · 任务解析契约（批次/TASK_RE/飞书口径）· 版本口径 · 隐私扫描 · `git diff --check`。

> ⚠️ 凭证一律走飞书本地实例（`config/feishu.local.json`，ignored），绝不写入本仓库；商品级数据不落地，店小秘是事实源。

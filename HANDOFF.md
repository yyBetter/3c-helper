# 交接文档（HANDOFF）

> 新对话交接用：读本文件 + AGENTS.md（自动加载）+ TODO.md + ARCHITECTURE.md，即可完整接手 3C Helper 项目。
> 最后更新：2026-08-07（晚）——当前主线：编辑接口直调提速

## 项目一句话

Shopee 台湾 3C 配件自动化 Agent：趋势 → 找品采集（1688/52HQB）→ 认领 → 全字段编辑 → 保存 → 报告。Telegram 交互（用户发指令/看进度/收报告），本地 pi-reactor 无人值守执行。

## 基础设施状态

| 组件 | 状态 | 怎么检查/启动 |
|---|---|---|
| pi-reactor daemon | ✅ 运行中（可重启） | `pi-reactor status`；启动：`nohup ~/.pi/agent/npm/node_modules/.bin/pi-reactor serve &`（注意 daemon.pid 是 JSON 格式） |
| Telegram bot 桥 | ✅ 运行中 | `ps aux \| grep bridge`；日志 /tmp/bot-bridge.log；启动：`node bot/bridge.js` |
| 工作浏览器 Canary | ✅ 运行中 | 9222 端口：`curl localhost:9222/json/version`；启动：`"/Applications/Google Chrome Canary.app/..." --remote-debugging-port=9222 --user-data-dir=$HOME/.chrome-agent` |
| **运维体系（ops/）** | ✅ 已部署 | `bash ops/install.sh`；详情见 `ops/README.md` |
| healthcheck | 每分钟 cron | launchd: `com.earendil.3c-helper.healthcheck` |
| daily-summary | 每天 22:00 | launchd: `com.earendil.3c-helper.daily-summary` |
| collector agent | 配置在 reactor | 模型 opencode-go/deepseek-v4-flash，**maxDuration 40min**，扩展：pi-browser-use + progress-notify + inspect-images |
| inspect-images 扩展 | ✅ A+D 优化已落地（2026-08-07 晚） | 内部做筛选决策，content 只返回精简结论（通过/拦截/缺少），完整 URL 在 details；主 agent 不再背负逐张 JSON，缓解上下文膨胀 |
| Telegram sink | chatId 8149146398 | token 存 /reactor secret |

## 关键配置/凭证位置

- bot token / API keys：`~/.pi-reactor/credentials.json`、`~/.pi/agent/auth.json`（不写入任何文档）
- 登录态：Canary 专用 profile（~/.chrome-agent），店小秘/52HQB/1688 已登录持久
- 火山 volcengine-ark：**用户计划停用，不要新增依赖**

## 任务模型（4 类，软目标）

```
更新趋势 / 选品采集 N / 认领编辑 N / 完整目标 N
用户指令 → bot 桥 → reactor emit（任务描述引导 Agent 读 AGENTS.md + 知识库）
```

## 关键规则速查

- 编辑：12 步模板（sops/edit-template.md）+ 页面地图（edit-page-map.md）；标题必带 A 前缀；成本从采集箱货源价格(CNY)；折扣按店铺（潮壳3/彩家3）；变种 SKU 不加 AI
- 找品：标题粗筛 + 眼睛筛选（inspect_images，minimax-m3；**返回已精简：通过/拦截/缺少，无逐张 JSON**）；IP 一律不碰；手机整机排除词
- 店铺分配：规则表优先（store_profiles.md）→ 眼睛兜底 → 人工
- 批量优先、页面地图优先、回读必做、不截图
- 单任务 ≤10 件（**20 件一次跑会超 2h maxDuration 失败**，2026-08-07 教训）
- 并发：单任务串行（reactor 队列保证）

## 常用操作

- 发任务：`reactor_emit(agent=collector, task=..., notify=telegram)`
- 查状态：reactor_status / reactor_runs；bot 桥支持用户发"任务/进度"
- 看 Agent 动作：tail 最新 session：`ls -t ~/.pi/agent/sessions/--Users-shawn-Project-3c-helper--/`
- 页面地图：knowledge/defaults/sops/*-page-map.md

## 待办（详见 TODO.md）

- 🔴 认领编辑剩余 12 件（分批 6+6）
- 🟡 Windows 跨平台 ✅ 代码+脚本已完成，真机验收待执行（scripts/install.ps1 + scripts/register-services.ps1）
- 🟡 全局测绘（采集/找品模板补全）
- 🟢 部署包 / 自动进度流 / 3 件补标题

## 注意

- 对话与 reactor 任务是两个独立会话——任务结果不会自动出现在对话里，需要主动查
- 用户 Telegram 可随时发指令/查进度（bot 桥白名单）
- 凭证绝不写入对话/文档

## 故障排查（2026-08-07 实战）

- **任务启动崩溃 MODULE_NOT_FOUND**：pi 更新/包管理清除了依赖链接。**修复：重启 daemon 带 NODE_PATH**（不要手动 ln -s 符号链接——pi 包管理会清掉）：
  ```
  NODE_PATH=/Users/shawn/.local/share/pi-node/node-v22.23.2-darwin-arm64/lib/node_modules \
  nohup ~/.pi/agent/npm/node_modules/.bin/pi-reactor serve &
  ```
- **pi 命令 broken**：`bin/pi` 是符号链接指向 pi-coding-agent，包没了就断。修复：`npm install -g @earendil-works/pi-coding-agent`（会装到 pi-node 环境）
- **opencode 网关 503**（Endpoint unavailable）：临时故障，等待重试即可（曾 6:18-6:24 故障）

## 运维体系（2026-08-07 部署）

- **四层防御**：基础设施自愈（launchd）+ 前置门禁（preflight.sh）+ 执行熔断（maxDuration 40min + 日 token 硬上限）+ 结构化监控（metrics.jsonl + 每日摘要）
- **安装**：`bash ops/install.sh`（一键安装所有 launchd 守护 + 定时任务）
- **Telegram 新增命令**：`系统`（环境健康检查）、`进度`（任务详情）、`任务`（看板）
- **关键阈值**（ops/config.sh 可调）：MAX_BATCH=10, MAX_DURATION_S=2400, DAILY_TOKEN_HARD=1亿
- **maxDuration 已从 2h 降为 40m**——防止单任务消耗 2 亿 token 失控
- **bridge 前置门禁**：emitTask 前调 preflight.sh，环境不通过不发任务（零 token 浪费）

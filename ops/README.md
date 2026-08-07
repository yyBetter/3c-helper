# 3C Helper 运维体系（ops/）

> 四层防御：基础设施自愈 + 前置门禁 + 执行熔断 + 结构化监控

## 架构总览

```
用户 Telegram 指令
       ↓
   Bot Bridge ──→ preflight.sh（环境门禁，零 token）
       ↓                ↓ 通过              ↓ 不通过
   reactor emit    开始任务           回复错误（不发任务）
       ↓
  Collector Agent（maxDuration 40min 熔断）
       ↓
   progress_notify（阶段进度推送）
       ↓
   最终报告（report 模式 + 操作按钮）

  healthcheck.sh（每分钟 cron）
       ↓ 状态变化
   Telegram 告警（恢复/故障）

  daily-summary.sh（每天 22:00 cron）
       ↓
   运行指标摘要推送
```

## 文件清单

| 文件 | 职责 | 触发方式 |
|---|---|---|
| `config.sh` | 共享配置（路径/阈值/告警函数） | 被其他脚本 source |
| `healthcheck.sh` | 检查 3 个核心进程 + token 消耗 | launchd 每 60 秒 |
| `preflight.sh` | 任务前置门禁（Chrome/daemon/token） | bot bridge emitTask 前调 |
| `metrics.sh` | 结构化指标采集 + 查询 | 手动/daily-summary 调 |
| `daily-summary.sh` | 每日运行摘要 | launchd 每天 22:00 |
| `install.sh` | 一键安装/卸载 | 手动 |
| `launchd/*.plist` | macOS 守护配置 | install.sh 安装 |
| `.state/` | 运行状态文件（健康检查状态/日志） | 自动 |

## 安装

```bash
bash ops/install.sh           # 安装
bash ops/install.sh --uninstall  # 卸载
```

安装后：
- pi-reactor daemon 和 bot bridge 崩溃自动重启
- healthcheck 每分钟运行，状态变化时 Telegram 告警
- daily-summary 每天 22:00 推送运行摘要

## Telegram 新增命令

| 指令 | 功能 |
|---|---|
| `系统` / `健康` | 查看环境健康状态（Chrome/Reactor/Bridge/Token） |
| `进度` | 查看正在执行的任务详情 |
| `任务` / `看板` | 查看任务看板 |

## 关键阈值（在 config.sh 调整）

| 参数 | 默认值 | 含义 |
|---|---|---|
| `MAX_BATCH` | 10 | 单批次最大件数 |
| `MAX_DURATION_S` | 2400 (40min) | 单任务最大时长（与 agent 配置同步） |
| `DAILY_TOKEN_WARN` | 5000万 | 日 token 告警阈值 |
| `DAILY_TOKEN_HARD` | 1亿 | 日 token 硬上限（超此拒绝新任务） |
| `HEALTHCHECK_INTERVAL` | 60 | 健康检查间隔（秒） |

## metrics.jsonl 格式

每行一个 JSON：
```json
{"ts":"2026-08-07T07:15:18","run_id":30,"outcome":"succeeded","tokens":13921,"error":null}
```

查询：
```bash
bash ops/metrics.sh collect           # 采集最新数据
bash ops/metrics.sh summary            # 今日摘要
bash ops/metrics.sh summary 2026-08-06 # 指定日期
bash ops/metrics.sh trend 7            # 最近 7 天趋势
```

## 故障排查

### healthcheck 频繁告警
- 检查 `ops/.state/healthcheck.log`（状态变化历史）
- 清空状态文件强制重报：`rm ops/.state/health-states.json`

### preflight 阻止任务
- 手动验证环境：`bash ops/preflight.sh`
- Chrome 不可达：启动 Chrome Canary 带 `--remote-debugging-port=9222`
- Token 超限：等待次日自动重置，或调整 `DAILY_TOKEN_HARD`

### launchd 任务不运行
- `launchctl list | grep 3c-helper` 检查加载状态
- 看 `/tmp/3c-helper-*.log` 日志
- 重新加载：`launchctl unload && launchctl load ~/Library/LaunchAgents/com.earendil.3c-helper.*.plist`

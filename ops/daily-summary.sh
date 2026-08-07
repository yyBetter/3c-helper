#!/bin/bash
# ============================================================
# daily-summary.sh — 3C Helper 每日运行摘要
#
# 每天定时执行（建议每天 22:00 或 23:00）。
# 汇总当天所有 run 的成功率/Token消耗/失败原因，
# 推送结构化摘要到 Telegram。
# ============================================================
set -euo pipefail
source "$(dirname "$0")/config.sh"

# 先采集最新数据
bash "$(dirname "$0")/metrics.sh" collect > /dev/null 2>&1 || true

# 生成摘要文本
today=$(date '+%Y-%m-%d')
summary_text=$(bash "$(dirname "$0")/metrics.sh" summary "$today" 2>/dev/null || echo "摘要生成失败")

# 从 reports.md 提取今日产出数据
production=""
if [[ -f "$PROJECT/reports.md" ]]; then
  today_reports=$(grep -A 5 "${today}" "$PROJECT/reports.md" 2>/dev/null | head -40 || true)
  if [[ -n "$today_reports" ]]; then
    production="

📦 今日产出:
$(echo "$today_reports" | grep -E "目标|实际|件" | head -10)"
  fi
fi

# 构建消息
message="📊 每日运行摘要 · ${today}
${summary_text}${production}

发「系统」查看当前环境状态
发「进度」查看正在执行的任务"

# 推送
send_alert "📊 每日运行摘要" "${message#📊 每日运行摘要 · ${today}
}"

echo "[$(date '+%Y-%m-%d %H:%M:%S')] 每日摘要已推送"

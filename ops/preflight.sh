#!/bin/bash
# ============================================================
# preflight.sh — 3C Helper 任务前置环境门禁
#
# Bot bridge 在 emitTask 前调用此脚本。
# 检查核心环境组件是否就绪。零 token 成本。
#
# 用法: ./preflight.sh
# 输出: JSON 格式结果
#   {"ok": true} 或 {"ok": false, "errors": ["Chrome 不可达", ...]}
# 退出码: 0=通过, 1=不通过
# ============================================================
set -euo pipefail
source "$(dirname "$0")/config.sh"

errors=()
checks_passed=0
checks_total=0

# 1. Chrome Canary 9222 可达
checks_total=$((checks_total + 1))
if curl -s --connect-timeout 3 "localhost:${CHROME_PORT}/json/version" 2>/dev/null | grep -q "Browser"; then
  checks_passed=$((checks_passed + 1))
else
  errors+=("Chrome Canary 端口 ${CHROME_PORT} 不可达——浏览器自动化无法执行")
fi

# 2. pi-reactor daemon 运行中
checks_total=$((checks_total + 1))
if $REACTOR status > /dev/null 2>&1; then
  checks_passed=$((checks_passed + 1))
else
  errors+=("pi-reactor daemon 不可达——任务无法调度")
fi

# 3. Bot bridge 自身运行中（自己就是 bridge 调的，但确认 daemon 端口可用）
# 跳过——bridge 调 preflight 时自身必然存活

# 4. 今日 token 未超硬上限
checks_total=$((checks_total + 1))
today_tokens=$(get_today_tokens 2>/dev/null || echo "0")
if [[ -z "$today_tokens" ]]; then today_tokens=0; fi
if (( today_tokens <= DAILY_TOKEN_HARD )); then
  checks_passed=$((checks_passed + 1))
else
  errors+=("今日 token 消耗已达硬上限（$(echo "scale=0; $today_tokens/1000000" | bc)M），请明天再跑")
fi

# 5. queue 没有卡住的任务（running 但超过 maxDuration）
checks_total=$((checks_total + 1))
running_count=$($REACTOR status 2>/dev/null | grep -oE '[0-9]+ running' | grep -oE '^[0-9]+' || echo "0")
if [[ -z "$running_count" ]]; then running_count=0; fi
if (( running_count <= 1 )); then
  checks_passed=$((checks_passed + 1))
else
  errors+=("队列有 ${running_count} 个任务在运行，可能卡住")
fi

# ---- 输出 JSON ----
if [[ ${#errors[@]} -eq 0 ]]; then
  echo '{"ok":true,"checks":"'$checks_passed'/'$checks_total'"}'
  exit 0
else
  # 构建 JSON 错误数组
  err_json=$(printf '%s\n' "${errors[@]}" | python3 -c "
import json,sys
lines=[l.strip() for l in sys.stdin if l.strip()]
print(json.dumps(lines, ensure_ascii=False))
")
  echo '{"ok":false,"checks":"'$checks_passed'/'$checks_total'","errors":'$err_json'}'
  exit 1
fi

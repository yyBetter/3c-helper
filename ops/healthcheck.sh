#!/bin/bash
# ============================================================
# healthcheck.sh — 3C Helper 基础设施健康检查
#
# Cron 每分钟执行。检查三个核心组件：
#   1. pi-reactor daemon（任务调度）
#   2. Telegram bot bridge（用户交互）
#   3. Chrome Canary 9222（浏览器自动化）
#
# 状态变化时发 Telegram 告警（不重复告警同一状态）。
# 恢复时也发通知。
# ============================================================
set -euo pipefail
source "$(dirname "$0")/config.sh"

# ---- 检查函数 ----

check_reactor() {
  # 检查 pi-reactor daemon 存活
  if $REACTOR status > /dev/null 2>&1; then
    local pid
    pid=$($REACTOR status 2>/dev/null | grep -oE 'pid [0-9]+' | grep -oE '[0-9]+')
    echo "up:${pid:-unknown}"
  else
    echo "down"
  fi
}

check_bridge() {
  # 检查 bot bridge 进程
  if pgrep -f "bot/bridge\.js" > /dev/null 2>&1; then
    local count
    count=$(pgrep -f "bot/bridge\.js" | wc -l | tr -d ' ')
    echo "up:${count}"
  else
    echo "down"
  fi
}

check_chrome() {
  # 检查 Chrome Canary 远程调试端口
  local resp
  resp=$(curl -s --connect-timeout 3 "localhost:${CHROME_PORT}/json/version" 2>/dev/null || true)
  if echo "$resp" | grep -q "Browser"; then
    local ver
    ver=$(echo "$resp" | python3 -c "import json,sys; print(json.load(sys.stdin).get('Browser','?'))" 2>/dev/null || echo "?")
    echo "up:${ver}"
  else
    echo "down"
  fi
}

check_daily_tokens() {
  # 检查今日 token 消耗
  local tokens
  tokens=$(get_today_tokens 2>/dev/null || echo "0")
  if [[ "$tokens" == "" ]]; then tokens=0; fi
  if (( tokens > DAILY_TOKEN_HARD )); then
    echo "hard_limit:${tokens}"
  elif (( tokens > DAILY_TOKEN_WARN )); then
    echo "warning:${tokens}"
  else
    echo "ok:${tokens}"
  fi
}

# ---- 主逻辑 ----

reactor_state=$(check_reactor)
bridge_state=$(check_bridge)
chrome_state=$(check_chrome)
token_state=$(check_daily_tokens)

# 构建整体状态摘要
overall="reactor:${reactor_state}|bridge:${bridge_state}|chrome:${chrome_state}|tokens:${token_state}"

# 逐项检查状态变化并发告警

# Reactor
reactor_ok=$(echo "$reactor_state" | grep -q "^up:" && echo true || echo false)
if state_changed "reactor" "$reactor_state"; then
  if [[ "$reactor_ok" == "true" ]]; then
    send_alert "✅ pi-reactor 恢复" "Daemon 已恢复运行（${reactor_state}）"
  else
    send_alert "🔴 pi-reactor 挂了" "Daemon 不可达，任务将无法调度。
修复：NODE_PATH=$NODE_PATH_VAL nohup $REACTOR serve &"
  fi
fi

# Bridge
bridge_ok=$(echo "$bridge_state" | grep -q "^up:" && echo true || echo false)
if state_changed "bridge" "$bridge_state"; then
  if [[ "$bridge_ok" == "true" ]]; then
    send_alert "✅ Bot Bridge 恢复" "Telegram 桥已恢复运行"
  else
    send_alert "🔴 Bot Bridge 挂了" "用户指令将无法接收。
修复：cd $PROJECT && nohup node bot/bridge.js > /tmp/bot-bridge.log 2>&1 &"
  fi
fi

# Chrome
chrome_ok=$(echo "$chrome_state" | grep -q "^up:" && echo true || echo false)
if state_changed "chrome" "$chrome_state"; then
  if [[ "$chrome_ok" == "true" ]]; then
    send_alert "✅ Chrome Canary 恢复" "浏览器自动化已恢复（${chrome_state}）"
  else
    send_alert "🔴 Chrome Canary 挂了" "端口 ${CHROME_PORT} 不可达，采集/编辑任务无法执行。
修复：启动 Chrome Canary 带 --remote-debugging-port=${CHROME_PORT}"
  fi
fi

# Token 告警（只在跨阈值变化时告）
if state_changed "tokens" "$token_state"; then
  if echo "$token_state" | grep -q "^hard_limit:"; then
    local_tokens=$(echo "$token_state" | cut -d: -f2)
    send_alert "🔴 日 Token 硬上限" "今日已消耗 $(echo "scale=1; $local_tokens/1000000" | bc 2>/dev/null || echo '?')M tokens。
Bot 桥将拒绝新任务直到明天。"
  elif echo "$token_state" | grep -q "^warning:"; then
    local_tokens=$(echo "$token_state" | cut -d: -f2)
    send_alert "⚠️ 日 Token 接近上限" "今日已消耗 $(echo "scale=1; $local_tokens/1000000" | bc 2>/dev/null || echo '?')M tokens"
  fi
fi

# 记录检查日志
echo "[$(date '+%Y-%m-%d %H:%M:%S')] ${overall}" >> "${STATE_DIR}/healthcheck.log"

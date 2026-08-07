#!/bin/bash
# ============================================================
# 3C Helper — 运维共享配置
# 所有 ops/ 脚本 source 此文件获取路径、阈值和告警函数。
# 安装后修改此文件即可调整全局参数，无需改其他脚本。
# ============================================================

# ---- 路径 ----
export PROJECT="/Users/shawn/Project/3c-helper"
export HOME_DIR="${HOME:-/Users/shawn}"
export REACTOR="${HOME_DIR}/.pi/agent/npm/node_modules/.bin/pi-reactor"
export METRICS_FILE="${PROJECT}/ops/metrics.jsonl"
export STATE_DIR="${PROJECT}/ops/.state"
export CRED_FILE="${HOME_DIR}/.pi-reactor/credentials.json"
export SINKS_FILE="${HOME_DIR}/.pi-reactor/sinks.json"
export NODE_PATH_VAL="${HOME_DIR}/.local/share/pi-node/node-v22.23.2-darwin-arm64/lib/node_modules"

# ---- 阈值 ----
export CHROME_PORT=9222
export MAX_BATCH=10                 # 单批次最大件数（bridge 强制）
export MAX_DURATION_S=2400          # 单任务最大时长 40min（agent 配置同步）
export DAILY_TOKEN_WARN=50000000    # 日 token 告警阈值（5000 万）
export DAILY_TOKEN_HARD=100000000   # 日 token 硬上限（1 亿，超此拒绝新任务）
export HEALTHCHECK_INTERVAL=60      # 健康检查间隔（秒）

mkdir -p "$STATE_DIR"

# ---- 读取 Telegram 凭证 ----
_get_bot_token() {
  python3 -c "
import json,sys
try:
  d=json.load(open('$CRED_FILE'))
  print(d.get('telegram',{}).get('botToken',''))
except: pass
" 2>/dev/null
}

_get_chat_id() {
  python3 -c "
import json
try:
  d=json.load(open('$SINKS_FILE'))
  for v in d.get('sinks',{}).values():
    if v.get('kind')=='telegram' and v.get('chatId'):
      print(v['chatId']); break
except: pass
" 2>/dev/null
}

# ---- 发送 Telegram 告警 ----
# 用法: send_alert "⚠️ 标题" "消息正文"
send_alert() {
  local title="${1:-告警}"
  local body="${2:-}"
  local token=$(_get_bot_token)
  local chat_id=$(_get_chat_id)

  if [[ -z "$token" || -z "$chat_id" ]]; then
    echo "[ALERT] 无法读取 Telegram 凭证，告警未发送: $title" >&2
    return 1
  fi

  local text="${title}
${body}"

  # 用 python3 安全构建 JSON payload
  local payload
  payload=$(printf '%s' "$text" | python3 -c "
import json, sys
msg = sys.stdin.read()[:4000]
print(json.dumps({'chat_id': '$chat_id', 'text': msg, 'disable_web_page_preview': True}))
" 2>/dev/null)

  if [[ -z "$payload" ]]; then
    echo "[ALERT] JSON 构建失败: $title" >&2
    return 1
  fi

  curl -s -X POST "https://api.telegram.org/bot${token}/sendMessage" \
    -H "Content-Type: application/json" \
    -d "$payload" \
    > /dev/null 2>&1

  echo "[ALERT] 已发送: $title"
}

# ---- 状态变化检测（避免重复告警）----
# 用法: state_changed "key" "new_value" → 返回 0=变化, 1=未变化
state_changed() {
  local key="$1" new_val="$2"
  local state_file="${STATE_DIR}/health-states.json"
  local old_val
  old_val=$(python3 -c "
import json
try:
  d=json.load(open('$state_file'))
  print(d.get('$key',''))
except: pass
" 2>/dev/null)

  if [[ "$old_val" != "$new_val" ]]; then
    python3 -c "
import json
d={}
try:
  d=json.load(open('$state_file'))
except: pass
d['$key']='$new_val'
json.dump(d,open('$state_file','w'),indent=2)
" 2>/dev/null
    return 0  # 变化
  fi
  return 1  # 未变化
}

# ---- 获取今日 token 消耗 ----
get_today_tokens() {
  $REACTOR status 2>/dev/null | grep -oE '[0-9]+ tokens' | head -1 | grep -oE '[0-9]+'
}

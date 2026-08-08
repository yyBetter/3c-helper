#!/bin/bash
# watchdog.sh - 每分钟巡检三进程，挂了发 Telegram，恢复也发
# ⚠️ 仅 macOS（依赖 python3 + pgrep + launchd）。Windows 用 NSSM 服务自愈（见 scripts/register-services.ps1）。

if [[ "$OSTYPE" != "darwin"* ]]; then
  echo "watchdog.sh 仅 macOS。Windows 部署请依赖 NSSM 服务自愈（见 scripts/register-services.ps1）。"
  exit 0
fi

STATE_DIR="$(dirname "$0")/.state"
mkdir -p "$STATE_DIR"

# Telegram 发送
TG() {
  local token chat_id
  token=$(python3 -c "import json;print(json.load(open('$HOME/.pi-reactor/credentials.json'))['telegram']['botToken'])" 2>/dev/null)
  chat_id=$(python3 -c "import json;d=json.load(open('$HOME/.pi-reactor/sinks.json'));print([v['chatId'] for v in d['sinks'].values() if v['kind']=='telegram'][0])" 2>/dev/null)
  [[ -z "$token" || -z "$chat_id" ]] && return 1
  curl -s -X POST "https://api.telegram.org/bot${token}/sendMessage" \
    -H "Content-Type: application/json" \
    -d "$(python3 -c "import json,sys;print(json.dumps({'chat_id':'$chat_id','text':sys.stdin.read()}))" <<< "$1")" \
    >/dev/null 2>&1
}

# 检查：存活时清告警标记，挂了时首次告警
CHK() {
  local name="$1" cmd="$2" fix="$3"
  if eval "$cmd" >/dev/null 2>&1; then
    [[ -f "$STATE_DIR/$name" ]] && { rm "$STATE_DIR/$name"; TG "✅ $name 已恢复"; }
  else
    [[ -f "$STATE_DIR/$name" ]] || { touch "$STATE_DIR/$name"; TG "🔴 $name 挂了

$fix"; }
  fi
}

R="$HOME/.pi/agent/npm/node_modules/.bin/pi-reactor"
N="$HOME/.local/share/pi-node/node-v22.23.2-darwin-arm64/lib/node_modules"

CHK "pi-reactor" "$R status" "NODE_PATH=$N $R serve &"
# ⚠️ 2026-08-08 修复：bot-bridge 不再手动拉起——launchd KeepAlive 已自动重启，手动拉起会导致双实例 → getUpdates Conflict → 消息丢失/错乱
# 只告警，恢复交给 launchd（com.earendil.3c-helper.bridge 的 KeepAlive 配置）
CHK "bot-bridge" "pgrep -f bot/bridge.js" "launchd 会自动重启（KeepAlive）；若长时间未恢复，手动: launchctl kickstart -k gui/$(id -u)/com.earendil.3c-helper.bridge"
CHK "Chrome-9222" "curl -s --connect-timeout 2 localhost:9222/json/version | grep Browser" "启动 Chrome Canary 带 --remote-debugging-port=9222"

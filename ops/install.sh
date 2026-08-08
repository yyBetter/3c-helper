#!/bin/bash
# install.sh — 装 launchd 守护（daemon + bridge 自愈 + watchdog 巡检）
LAUNCHD="$HOME/Library/LaunchAgents"
# ---- 动态探测路径（不硬编码，换机器/升级 pi 后自动适配）----
PROJ="$(cd "$(dirname "$0")/.." && pwd)"
# NODE_PATH：优先用 npm root -g，失败则 glob 匹配 pi-node 目录
NODE_PATH="$(npm root -g 2>/dev/null)"
if [[ -z "$NODE_PATH" || ! -d "$NODE_PATH" ]]; then
  NODE_PATH="$(echo "$HOME/.local/share/pi-node/node-"*/lib/node_modules 2>/dev/null | head -1)"
fi
# Node 二进制路径（bridge plist 需要）：优先 which node，失败则 glob pi-node
NODE_BIN="$(command -v node 2>/dev/null)"
if [[ -z "$NODE_BIN" ]]; then
  NODE_BIN="$(echo "$HOME/.local/share/pi-node/node-"*/bin/node 2>/dev/null | head -1)"
fi

# 生成 plist（不用模板文件，直接写——少一层间接）
write_plist() {
  local label="$1" program="$2" interval="$3" env="$4"
  cat > "$LAUNCHD/$label.plist" << PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array>
    $program
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>NODE_PATH</key><string>$NODE_PATH</string>
    <key>PATH</key><string>${NODE_BIN%/*}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  $( [[ -n "$interval" ]] && echo "<key>StartInterval</key><integer>$interval</integer>" )
  $( [[ -z "$interval" ]] && echo "<key>KeepAlive</key><dict><key>Crashed</key><true/><key>SuccessfulExit</key><false/></dict>" )
  <key>StandardOutPath</key><string>/tmp/${label}.log</string>
  <key>StandardErrorPath</key><string>/tmp/${label}-err.log</string>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
}

mkdir -p "$LAUNCHD"

# 停旧进程
pkill -f "bot/bridge.js" 2>/dev/null; sleep 1

# 写三个 plist
write_plist "com.earendil.3c-helper.reactor" \
  "<string>$HOME/.pi/agent/npm/node_modules/.bin/pi-reactor</string><string>serve</string><string>--daily-token-cap</string><string>300000000</string>" \
  "" ""

write_plist "com.earendil.3c-helper.bridge" \
  "<string>$NODE_BIN</string><string>$PROJ/bot/bridge.js</string>" \
  "" ""

write_plist "com.earendil.3c-helper.watchdog" \
  "<string>/bin/bash</string><string>$PROJ/ops/watchdog.sh</string>" \
  "60" ""

chmod +x "$PROJ"/ops/*.sh

# 加载
for label in com.earendil.3c-helper.reactor com.earendil.3c-helper.bridge com.earendil.3c-helper.watchdog; do
  launchctl unload "$LAUNCHD/$label.plist" 2>/dev/null
  launchctl load "$LAUNCHD/$label.plist"
  echo "✅ $label"
done

echo "完成。watchdog 每分钟巡检，daemon/bridge 崩溃自动重启。"
echo "卸载: launchctl unload ~/Library/LaunchAgents/com.earendil.3c-helper.*.plist"

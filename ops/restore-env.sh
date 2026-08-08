#!/bin/bash
# restore-env.sh - pi 环境手动修复脚本
#
# 当 preflight 自愈无法解决问题时，手动运行此脚本做完整修复：
#   1. 重装 pi-coding-agent（当前/最新版，不锁定版本）
#   2. 重启 daemon（带 NODE_PATH）
#   3. 验证
#
# 用法：bash ops/restore-env.sh
# 升级 pi 后也可用此脚本验证环境是否正常。

set -e

# ---- 动态探测路径 ----
NODE_PATH="$(npm root -g 2>/dev/null)"
if [[ -z "$NODE_PATH" || ! -d "$NODE_PATH" ]]; then
  NODE_PATH="$(echo "$HOME/.local/share/pi-node/node-"*/lib/node_modules 2>/dev/null | head -1)"
fi
REACTOR="$HOME/.pi/agent/npm/node_modules/.bin/pi-reactor"

echo "🔧 3C Helper 环境修复"
echo "  NODE_PATH: $NODE_PATH"
echo ""

# 1. 检查当前状态
CURRENT=$(pi --version 2>/dev/null || echo "broken")
echo "  当前 pi 版本: $CURRENT"

if [[ "$CURRENT" != "broken" ]] && NODE_PATH="$NODE_PATH" "$REACTOR" status >/dev/null 2>&1; then
  echo "  ✅ 环境正常，无需修复"
  exit 0
fi

# 2. 重装 pi-coding-agent（不指定版本，装当前/最新）
echo ""
echo "📦 重装 pi-coding-agent..."
npm install -g "@earendil-works/pi-coding-agent"
NEW_VERSION=$(pi --version 2>/dev/null || echo "unknown")
echo "  ✅ 安装完成: $NEW_VERSION"

# 3. 重启 daemon
echo ""
echo "🔄 重启 pi-reactor daemon..."
pkill -f "pi-reactor serve" 2>/dev/null; sleep 2
NODE_PATH="$NODE_PATH" nohup "$REACTOR" serve --daily-token-cap 300000000 > /tmp/pi-reactor-daemon.log 2>&1 &
sleep 3

# 4. 验证
if NODE_PATH="$NODE_PATH" "$REACTOR" status >/dev/null 2>&1; then
  echo "  ✅ daemon 已恢复 (pi $NEW_VERSION)"
  echo ""
  echo "完成。可通过 Telegram 发「系统」验证。"
else
  echo "  ❌ daemon 启动失败，检查日志："
  echo "  tail -20 /tmp/pi-reactor-daemon.log"
  exit 1
fi

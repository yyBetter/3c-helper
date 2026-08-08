#!/bin/bash
# restore-env.sh - pi 环境一键恢复（MODULE_NOT_FOUND 等崩溃后执行）
#
# 问题：pi 更新/包管理可能清除依赖链接，导致任务启动崩溃。
# 此脚本重装已知可用版本 + 重启 daemon。
#
# 用法：bash ops/restore-env.sh

set -e

# ---- 已知可用版本（D11 版本锁定）----
PI_VERSION="0.84.1"
NODE_VERSION="v22.23.2"

# ---- 动态探测路径 ----
NODE_PATH="$(npm root -g 2>/dev/null)"
if [[ -z "$NODE_PATH" || ! -d "$NODE_PATH" ]]; then
  NODE_PATH="$(echo "$HOME/.local/share/pi-node/node-"*/lib/node_modules 2>/dev/null | head -1)"
fi
REACTOR="$HOME/.pi/agent/npm/node_modules/.bin/pi-reactor"

echo "🔧 3C Helper 环境恢复"
echo "  pi 目标版本: $PI_VERSION"
echo "  NODE_PATH: $NODE_PATH"
echo ""

# 1. 检查当前状态
CURRENT=$(pi --version 2>/dev/null || echo "broken")
echo "  当前 pi 版本: $CURRENT"

if [[ "$CURRENT" == "$PI_VERSION" ]]; then
  echo "  ✅ 版本匹配，检查 daemon..."
  if NODE_PATH="$NODE_PATH" "$REACTOR" status >/dev/null 2>&1; then
    echo "  ✅ daemon 正常，无需恢复"
    exit 0
  fi
fi

# 2. 重装 pi-coding-agent
echo ""
echo "📦 重装 pi-coding-agent@$PI_VERSION..."
npm install -g "@earendil-works/pi-coding-agent@$PI_VERSION"
echo "  ✅ 安装完成"

# 3. 重启 daemon（带 NODE_PATH）
echo ""
echo "🔄 重启 pi-reactor daemon..."
pkill -f "pi-reactor serve" 2>/dev/null; sleep 2
NODE_PATH="$NODE_PATH" nohup "$REACTOR" serve > /tmp/pi-reactor-daemon.log 2>&1 &
sleep 3

# 4. 验证
if NODE_PATH="$NODE_PATH" "$REACTOR" status >/dev/null 2>&1; then
  echo "  ✅ daemon 已恢复"
  echo ""
  echo "完成。可通过 Telegram 发「系统」验证。"
else
  echo "  ❌ daemon 启动失败，检查日志："
  echo "  tail -20 /tmp/pi-reactor-daemon.log"
  exit 1
fi

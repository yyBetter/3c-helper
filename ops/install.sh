#!/bin/bash
# ============================================================
# install.sh — 3C Helper 运维体系一键安装
#
# 安装内容：
#   1. launchd 守护：pi-reactor daemon + bot bridge（崩溃自动重启）
#   2. launchd 定时：healthcheck（每分钟）+ daily-summary（每天 22:00）
#   3. 权限设置
#
# 用法: bash ops/install.sh
# 卸载: bash ops/install.sh --uninstall
# ============================================================
set -euo pipefail

PROJECT="/Users/shawn/Project/3c-helper"
LAUNCHD_SRC="${PROJECT}/ops/launchd"
LAUNCHD_DST="$HOME/Library/LaunchAgents"
NODE_BIN="$HOME/.local/share/pi-node/node-v22.23.2-darwin-arm64/bin/node"

PLISTS=(
  "com.earendil.3c-helper.pi-reactor"
  "com.earendil.3c-helper.bot-bridge"
  "com.earendil.3c-helper.healthcheck"
  "com.earendil.3c-helper.daily-summary"
)

# ---- 卸载 ----
if [[ "${1:-}" == "--uninstall" ]]; then
  echo "🗑  卸载 3C Helper 运维体系..."
  for plist in "${PLISTS[@]}"; do
    launchctl unload "${LAUNCHD_DST}/${plist}.plist" 2>/dev/null || true
    rm -f "${LAUNCHD_DST}/${plist}.plist"
    echo "  ✅ 已移除 ${plist}"
  done
  echo "卸载完成。进程需手动重启（如需）。"
  exit 0
fi

# ---- 前置检查 ----
echo "🔍 前置检查..."

if [[ ! -f "$NODE_BIN" ]]; then
  echo "❌ Node.js 未找到: $NODE_BIN"
  exit 1
fi
echo "  ✅ Node.js: $NODE_BIN"

if [[ ! -f "$PROJECT/bot/bridge.js" ]]; then
  echo "❌ 项目文件未找到: $PROJECT/bot/bridge.js"
  exit 1
fi
echo "  ✅ 项目目录: $PROJECT"

# 确认凭证存在
if [[ ! -f "$HOME/.pi-reactor/credentials.json" ]]; then
  echo "⚠️  凭证文件未找到: ~/.pi-reactor/credentials.json（告警功能将不可用）"
fi

mkdir -p "$LAUNCHD_DST"
mkdir -p "$PROJECT/ops/.state"

# ---- 停止旧的手动进程 ----
echo "🛑 停止旧的手动进程..."
pkill -f "bot/bridge.js" 2>/dev/null || true
sleep 1
echo "  ✅ 已停止旧 bridge"

# ---- 安装 launchd plists ----
echo "📦 安装 launchd 守护配置..."

for plist in "${PLISTS[@]}"; do
  src="${LAUNCHD_SRC}/${plist}.plist"
  dst="${LAUNCHD_DST}/${plist}.plist"

  if [[ ! -f "$src" ]]; then
    echo "  ⚠️  跳过（源文件不存在）: ${plist}"
    continue
  fi

  # 先 unload 旧的（如有）
  launchctl unload "$dst" 2>/dev/null || true

  # 复制并加载
  cp "$src" "$dst"
  launchctl load "$dst"
  echo "  ✅ 已安装并加载: ${plist}"
done

# ---- 设置脚本权限 ----
echo "🔐 设置脚本权限..."
chmod +x "$PROJECT"/ops/*.sh 2>/dev/null || true
echo "  ✅ 脚本权限已设置"

# ---- 验证 ----
echo ""
echo "📊 验证安装..."
sleep 3

echo "--- launchd 任务状态 ---"
for plist in "${PLISTS[@]}"; do
  status=$(launchctl list "$plist" 2>/dev/null && echo "✅ 运行中" || echo "❌ 未加载")
  echo "  ${plist}: $status"
done

echo ""
echo "--- 进程状态 ---"
if pgrep -f "pi-reactor serve" > /dev/null 2>&1; then
  echo "  ✅ pi-reactor daemon: 运行中"
else
  echo "  ⚠️  pi-reactor daemon: 未检测到（launchd 可能仍在启动中，等 10 秒再查）"
fi

if pgrep -f "bot/bridge.js" > /dev/null 2>&1; then
  echo "  ✅ bot bridge: 运行中"
else
  echo "  ⚠️  bot bridge: 未检测到（launchd 可能仍在启动中，等 10 秒再查）"
fi

if curl -s --connect-timeout 2 localhost:9222/json/version > /dev/null 2>&1; then
  echo "  ✅ Chrome Canary (9222): 可达"
else
  echo "  ⚠️  Chrome Canary (9222): 不可达（需手动启动）"
fi

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ 3C Helper 运维体系安装完成！"
echo ""
echo "功能清单："
echo "  • pi-reactor daemon — 崩溃自动重启"
echo "  • bot bridge — 崩溃自动重启"
echo "  • healthcheck — 每分钟检查 + 异常告警"
echo "  • daily-summary — 每天 22:00 推送运行摘要"
echo ""
echo "Telegram 新增命令："
echo "  • 发「系统」→ 查看环境健康状态"
echo "  • 发「进度」→ 查看正在执行的任务"
echo "  • 发「任务」→ 查看任务看板"
echo ""
echo "卸载: bash ops/install.sh --uninstall"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

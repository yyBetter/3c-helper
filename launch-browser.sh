#!/bin/bash
# ============================================================
# 3C Helper · 工作浏览器一键启动
# ------------------------------------------------------------
# 用独立的「工作目录」启动第二个 Chrome 实例，带着你复制好的
# 店小秘/1688/52HQB 登录态，并以 9222 调试端口运行。
# MCP 工具（Agent 干活用的）就靠连这个 9222 来复用登录态。
#
# 为什么是独立的第二个 Chrome，而不是你日常 Chrome？
#   Chrome 安全规则：要开调试端口(9222)必须用独立的非默认数据目录，
#   不能直接用你日常那个 Chrome 窗口。所以这里单独启一个：
#   - 工作 Chrome 用 ~/.chrome-work（已含登录态）+ 9222 → 给 Agent 用
#   - 你的日常 Chrome 照常用，互不干扰
#   两者都是"Chrome"，所以依然是"一个浏览器搞定"。
#
# 用法（任选其一）：
#   1) 双击本脚本（需要有可执行权限，已设好）
#   2) 终端运行：bash launch-browser.sh（工作目录=3c-helper 项目根）
#
# 说明：
#   - 若 9222 已就绪，脚本直接跳过（工作浏览器已在跑）。
#   - 本脚本【不会】动你的日常 Chrome，两者可同时开着。
# ============================================================

set -u

PORT=9222
USER_DATA_DIR="$HOME/.chrome-work"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
START_URL=""   # 想启动后自动打开某页可填，如 https://www.dianxiaomi.com

# 工具函数：给用户弹一眼提示
notify() {
  osascript -e "display notification \"$1\" with title \"3C Helper 工作浏览器\"" 2>/dev/null
}

echo "[1/4] 检查 ${PORT} 端口……"
if curl -s --max-time 2 "http://localhost:${PORT}/json/version" >/dev/null 2>&1; then
  echo "      ✓ 工作浏览器已在运行（${PORT} 就绪），无需重复启动。"
  notify "工作浏览器已在运行，无需重复启动"
  exit 0
fi

echo "[2/4] 检查工作目录登录态……"
if [ ! -f "$USER_DATA_DIR/Default/Cookies" ]; then
  echo "      ✗ 缺少登录态文件：$USER_DATA_DIR/Default/Cookies"
  notify "缺少登录态文件，请先初始化登录态"
  exit 1
fi
echo "      ✓ 登录态就位。"

echo "[3/4] 启动工作浏览器（${PORT}）……"
# nohup + 后台：保证窗口独立于终端存活；不杀你的日常 Chrome
nohup "$CHROME" \
  --remote-debugging-port="$PORT" \
  --user-data-dir="$USER_DATA_DIR" \
  --no-first-run --no-default-browser-check --no-service-autorun \
  >"$HOME/.chrome-work-launch.log" 2>&1 &

echo "[4/4] 等待调试端口就绪……"
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -s --max-time 2 "http://localhost:${PORT}/json/version" >/dev/null 2>&1; then
    echo "      ✓ 就绪！"
    break
  fi
  sleep 1
done

if curl -s --max-time 2 "http://localhost:${PORT}/json/version" >/dev/null 2>&1; then
  echo "+---------------------------------------------------------"
  echo "| ✅ 工作浏览器已就绪（${PORT}）。登录态已加载。"
  echo "| 你日常逛店小秘/1688/52HQB 也可在这个工作浏览器里进行。"
  echo "+---------------------------------------------------------"
  notify "工作浏览器已就绪（9222），可开始任务"
  if [ -n "$START_URL" ]; then
    open -a "Google Chrome" --args --user-data-dir="$USER_DATA_DIR" "$START_URL"
  fi
  exit 0
else
  echo "✗ 启动超时，日志：$HOME/.chrome-work-launch.log"
  notify "工作浏览器启动超时，请查看日志"
  exit 1
fi

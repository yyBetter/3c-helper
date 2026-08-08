#!/bin/bash
# preflight.sh - 任务前自检 + 自愈
#
# 检查 Chrome 9222 + reactor daemon。reactor 不可达时自动尝试修复：
#   1. 先尝试重启 daemon（带 NODE_PATH）
#   2. 仍失败 + MODULE_NOT_FOUND -> npm install 重装 pi（装当前/最新版）-> 再重启
#   3. 还不行 -> 报错给用户（人工介入）
#
# Chrome 不可达无法自动修复，直接报错。

# ---- 动态探测 NODE_PATH ----
NODE_PATH="$(npm root -g 2>/dev/null)"
if [[ -z "$NODE_PATH" || ! -d "$NODE_PATH" ]]; then
  NODE_PATH="$(echo "$HOME/.local/share/pi-node/node-"*/lib/node_modules 2>/dev/null | head -1)"
fi

REACTOR="$HOME/.pi/agent/npm/node_modules/.bin/pi-reactor"
errors=()

# ---- 平台检测（Windows 用 NSSM 服务管理，自愈方式不同）----
IS_WINDOWS=false
case "$OSTYPE" in
  msys*|mingw*|cygwin*|win32*) IS_WINDOWS=true ;;
esac

# 1. Chrome 检查（不可自动修复）
curl -s --connect-timeout 2 localhost:9222/json/version | grep -q Browser 2>/dev/null || errors+=("Chrome 9222 不可达（需手动启动工作浏览器）")

# 2. Reactor 检查 + 自愈
reactor_ok=false
if [ "$IS_WINDOWS" = true ]; then
  # Windows：daemon 由 NSSM 服务管理。只重启服务，禁止手动 nohup 拉起
  # （会与 NSSM 双 daemon 竞争，重演双 bridge getUpdates Conflict 事故）。
  svc=$(powershell.exe -NoProfile -Command "(Get-Service pi-reactor -ErrorAction SilentlyContinue).Status" 2>/dev/null | tr -d '\r\n')
  if [ "$svc" = "Running" ]; then
    reactor_ok=true
  else
    powershell.exe -NoProfile -Command "Start-Service pi-reactor -ErrorAction Stop" >/dev/null 2>&1
    sleep 3
    svc=$(powershell.exe -NoProfile -Command "(Get-Service pi-reactor -ErrorAction SilentlyContinue).Status" 2>/dev/null | tr -d '\r\n')
    if [ "$svc" = "Running" ]; then
      reactor_ok=true
    else
      errors+=("pi-reactor NSSM 服务不可用（Get-Service pi-reactor 检查；日志见项目目录 logs\\daemon-stderr.log）")
    fi
  fi
elif "$REACTOR" status >/dev/null 2>&1; then
  reactor_ok=true
else
  # 2a. 尝试重启 daemon
  # --daily-token-cap 300M：防失控（bridge 已有 100M 硬限，reactor 直发/cron 用 300M 允许一个 60 件全链路 + 做梦 + 小任务）
  pkill -f "pi-reactor serve" 2>/dev/null; sleep 2
  NODE_PATH="$NODE_PATH" nohup "$REACTOR" serve --daily-token-cap 300000000 > /tmp/pi-reactor-daemon.log 2>&1 &
  sleep 3

  if "$REACTOR" status >/dev/null 2>&1; then
    reactor_ok=true  # 自愈成功
  else
    # 2b. 检查是否 MODULE_NOT_FOUND -> 重装 pi
    daemon_log=$(tail -5 /tmp/pi-reactor-daemon.log 2>/dev/null)
    if echo "$daemon_log" | grep -q "MODULE_NOT_FOUND"; then
      npm install -g "@earendil-works/pi-coding-agent" >/dev/null 2>&1
      # 重启 daemon
      pkill -f "pi-reactor serve" 2>/dev/null; sleep 2
      NODE_PATH="$NODE_PATH" nohup "$REACTOR" serve --daily-token-cap 300000000 > /tmp/pi-reactor-daemon.log 2>&1 &
      sleep 3

      if "$REACTOR" status >/dev/null 2>&1; then
        reactor_ok=true  # 重装后自愈成功
      else
        errors+=("pi-reactor daemon 重装后仍无法启动（查看 /tmp/pi-reactor-daemon.log）")
      fi
    else
      errors+=("pi-reactor daemon 不可达（重启失败，查看 /tmp/pi-reactor-daemon.log）")
    fi
  fi
fi

if [[ ${#errors[@]} -eq 0 ]]; then
  echo '{"ok":true}'
  exit 0
fi
node -e "const e = process.argv.slice(1); console.log(JSON.stringify({ok:false, errors:e}))" "${errors[@]}"
exit 1

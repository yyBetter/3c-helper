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
  # ⚠️ 服务 Running 只是 Windows 服务层状态——必须再真实回读 pi-reactor status（daemon 本体可达），
  #    仅 Get-Service 通过不算数（服务已启动但 daemon 崩溃/配置错误时 Get-Service 仍显示 Running）。
  verify_real_status() {
    for _i in 1 2 3 4 5 6; do
      if "$REACTOR" status 2>/dev/null | grep -q "daemon  running"; then return 0; fi
      sleep 5
    done
    return 1
  }
  # 安全：已注册服务的 StartName 必须是受限账户（禁止 LocalSystem/LocalService/NetworkService，A2）。
  # v0.2.1 三路复验修复（issue 8）：两个服务都检查；检测到不安全账户后禁止随后的 Start-Service；
  # 已注册服务但 StartName 查询为空/失败 → fail closed（无法验证安全）。
  unsafe_start_name=false
  for svc_name in pi-reactor 3c-helper-bot; do
    svc_status=$(powershell.exe -NoProfile -Command "(Get-Service $svc_name -ErrorAction SilentlyContinue).Status" 2>/dev/null | tr -d '\r\n')
    if [ -z "$svc_status" ]; then
      continue  # 服务未注册，无需检查
    fi
    start_name=$(powershell.exe -NoProfile -Command "(Get-CimInstance Win32_Service -Filter \"Name='$svc_name'\" -ErrorAction SilentlyContinue).StartName" 2>/dev/null | tr -d '\r\n')
    if [ -z "$start_name" ]; then
      errors+=("$svc_name 已注册但 StartName 查询为空/失败——无法验证服务账户安全，fail closed")
      unsafe_start_name=true
      continue
    fi
    if echo "$start_name" | grep -qiE 'LocalSystem|LocalService|NetworkService'; then
      errors+=("$svc_name 服务以 $start_name 运行——违反安全策略，请先以管理员运行 scripts/register-services.ps1 完成受限账户迁移")
      unsafe_start_name=true
    fi
  done
  svc=$(powershell.exe -NoProfile -Command "(Get-Service pi-reactor -ErrorAction SilentlyContinue).Status" 2>/dev/null | tr -d '\r\n')
  if [ "$unsafe_start_name" = true ]; then
    # 检测到系统账户/无法验证的服务：禁止随后 Start-Service（避免把不安全的服务拉起）
    errors+=("检测到不安全服务账户——不尝试启动服务，请先完成受限账户迁移（scripts/register-services.ps1）")
  elif [ "$svc" = "Running" ]; then
    if verify_real_status; then
      reactor_ok=true
    else
      errors+=("pi-reactor 服务 Running 但 daemon 状态回读失败（logs\\daemon-stderr.log）——请以管理员检查服务/日志")
    fi
  else
    powershell.exe -NoProfile -Command "Start-Service pi-reactor -ErrorAction Stop" >/dev/null 2>&1
    sleep 3
    svc=$(powershell.exe -NoProfile -Command "(Get-Service pi-reactor -ErrorAction SilentlyContinue).Status" 2>/dev/null | tr -d '\r\n')
    if [ "$svc" = "Running" ] && verify_real_status; then
      reactor_ok=true
    else
      errors+=("pi-reactor NSSM 服务不可用或 daemon 状态回读失败（Get-Service + pi-reactor status 检查；日志见项目目录 logs\\daemon-stderr.log）")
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

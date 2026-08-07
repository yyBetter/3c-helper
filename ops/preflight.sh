#!/bin/bash
# preflight.sh — bridge 发任务前调，环境不通过就不发（零 token）
errors=()
curl -s --connect-timeout 2 localhost:9222/json/version | grep -q Browser 2>/dev/null || errors+=("Chrome 9222 不可达")
~/.pi/agent/npm/node_modules/.bin/pi-reactor status >/dev/null 2>&1 || errors+=("pi-reactor daemon 不可达")

if [[ ${#errors[@]} -eq 0 ]]; then
  echo '{"ok":true}'
  exit 0
fi
# Windows 无 python3——用 node 输出 JSON（node 必装；Git Bash 继承系统 PATH）
node -e "const e = process.argv.slice(1); console.log(JSON.stringify({ok:false, errors:e}))" "${errors[@]}"
exit 1

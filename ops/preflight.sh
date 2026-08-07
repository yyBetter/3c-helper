#!/bin/bash
# preflight.sh — bridge 发任务前调，环境不通过就不发（零 token）
errors=()
curl -s --connect-timeout 2 localhost:9222/json/version | grep -q Browser 2>/dev/null || errors+=("Chrome 9222 不可达")
~/.pi/agent/npm/node_modules/.bin/pi-reactor status >/dev/null 2>&1 || errors+=("pi-reactor daemon 不可达")

if [[ ${#errors[@]} -eq 0 ]]; then
  echo '{"ok":true}'
  exit 0
fi
python3 -c "import json,sys;print(json.dumps({'ok':False,'errors':sys.argv[1:]}))" "${errors[@]}"
exit 1

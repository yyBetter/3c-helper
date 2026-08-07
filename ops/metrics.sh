#!/bin/bash
# ============================================================
# metrics.sh — 3C Helper 结构化指标采集与查询
#
# 功能：
#   1. collect — 从 pi-reactor runs 提取最新数据写入 metrics.jsonl
#   2. summary [日期] — 汇总指定日期（默认今天）的运行指标
#   3. trend [N天] — 最近 N 天的趋势摘要
# ============================================================
set -euo pipefail
source "$(dirname "$0")/config.sh"

# ---- collect: 从 reactor runs 提取 ----
collect() {
  local runs_output
  runs_output=$($REACTOR runs --limit 50 2>/dev/null || echo "")

  # 用 Python 做全部解析（比 shell awk/sed 更可靠）
  python3 << 'PYEOF'
import json, re, subprocess, os, sys

PROJECT = os.environ.get("PROJECT", "/Users/shawn/Project/3c-helper")
METRICS_FILE = os.path.join(PROJECT, "ops", "metrics.jsonl")
REACTOR = os.environ.get("REACTOR", "")

# 已记录的最大 run_id
max_recorded = 0
if os.path.exists(METRICS_FILE):
    try:
        with open(METRICS_FILE) as f:
            for line in f:
                m = re.search(r'"run_id":(\d+)', line)
                if m:
                    max_recorded = max(max_recorded, int(m.group(1)))
    except:
        pass

runs_output = sys.stdin.read()
new_records = []

# 解析格式:
#   live #31 collector  2026-...  (running 7m42s)  session-id
#   ok   #30 collector 13921t  2026-...  session-id
#   FAIL #29 collector crash  2026-... 
#        error text (indented)
for line in runs_output.split('\n'):
    line = line.strip()
    if not line:
        continue

    # 跳过缩进的错误详情行
    if line[0] == ' ':
        continue

    # 匹配状态行
    m = re.match(r'^(live|ok|FAIL|failed|interrupted)\s+#(\d+)\s+(\S+)\s+(.*)', line)
    if not m:
        continue

    state, run_id_str, agent, rest = m.groups()
    run_id = int(run_id_str)

    # 跳过运行中
    if state == 'live':
        continue
    # 跳过已记录
    if run_id <= max_recorded:
        continue

    # 提取 tokens（格式: 13921t）
    tokens = 0
    tm = re.search(r'(\d+)t\b', rest)
    if tm:
        tokens = int(tm.group(1))

    # 提取时间戳
    ts = ''
    tsm = re.search(r'(\d{4}-\d{2}-\d{2}T[\d:]+)', rest)
    if tsm:
        ts = tsm.group(1)

    # 判断 outcome
    outcome_map = {
        'ok': 'succeeded',
        'FAIL': 'failed',
        'failed': 'failed',
        'interrupted': 'interrupted',
    }
    outcome = outcome_map.get(state, state)

    # 提取错误摘要
    error = None
    if outcome != 'succeeded':
        # crash / timeout / provider_error 等关键词
        if 'crash' in rest:
            error = 'crash'
        elif 'timeout' in rest.lower() or 'aborted' in rest.lower():
            error = 'timeout'
        elif '503' in rest or 'provider_error' in rest:
            error = 'provider_error'
        else:
            error = rest[:200]

    rec = {
        'ts': ts,
        'run_id': run_id,
        'outcome': outcome,
        'tokens': tokens,
        'error': error,
    }
    new_records.append(rec)

# 写入 JSONL
if new_records:
    with open(METRICS_FILE, 'a') as f:
        for rec in new_records:
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')

print(f"已采集 {len(new_records)} 条新记录 → {METRICS_FILE}")
PYEOF
}

# 使用环境变量传递 runs_output
collect_with_data() {
  local runs_output
  runs_output=$($REACTOR runs --limit 50 2>/dev/null || echo "")
  RUNS_OUTPUT="$runs_output" python3 << 'PYEOF'
import json, re, os, sys

PROJECT = os.environ.get("PROJECT", "/Users/shawn/Project/3c-helper")
METRICS_FILE = os.path.join(PROJECT, "ops", "metrics.jsonl")

max_recorded = 0
if os.path.exists(METRICS_FILE):
    try:
        with open(METRICS_FILE) as f:
            for line in f:
                m = re.search(r'"run_id":(\d+)', line)
                if m:
                    max_recorded = max(max_recorded, int(m.group(1)))
    except:
        pass

runs_output = os.environ.get("RUNS_OUTPUT", "")
new_records = []

for line in runs_output.split('\n'):
    line = line.strip()
    if not line or line[0] == ' ':
        continue

    m = re.match(r'^(live|ok|FAIL|failed|interrupted)\s+#(\d+)\s+(\S+)\s+(.*)', line)
    if not m:
        continue

    state, run_id_str, agent, rest = m.groups()
    run_id = int(run_id_str)

    if state == 'live' or run_id <= max_recorded:
        continue

    tokens = 0
    tm = re.search(r'(\d+)t\b', rest)
    if tm:
        tokens = int(tm.group(1))

    ts = ''
    tsm = re.search(r'(\d{4}-\d{2}-\d{2}T[\d:]+)', rest)
    if tsm:
        ts = tsm.group(1)

    outcome_map = {'ok': 'succeeded', 'FAIL': 'failed', 'failed': 'failed', 'interrupted': 'interrupted'}
    outcome = outcome_map.get(state, state)

    error = None
    if outcome != 'succeeded':
        if 'crash' in rest:
            error = 'crash'
        elif 'timeout' in rest.lower() or 'aborted' in rest.lower():
            error = 'timeout'
        elif '503' in rest or 'provider_error' in rest:
            error = 'provider_error'
        else:
            error = rest[:200]

    new_records.append({'ts': ts, 'run_id': run_id, 'outcome': outcome, 'tokens': tokens, 'error': error})

if new_records:
    with open(METRICS_FILE, 'a') as f:
        for rec in new_records:
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')

print(f"已采集 {len(new_records)} 条新记录 → {METRICS_FILE}")
PYEOF
}

# ---- summary: 汇总指定日期 ----
summary() {
  local date="${1:-$(date '+%Y-%m-%d')}"

  if [[ ! -f "$METRICS_FILE" ]]; then
    echo "📊 ${date} 指标摘要"
    echo "（无数据，请先运行: $0 collect）"
    return
  fi

  python3 << PYEOF
import json
from collections import Counter

date = "$date"
records = []
with open("$METRICS_FILE") as f:
    for line in f:
        line = line.strip()
        if not line: continue
        try:
            rec = json.loads(line)
            if rec.get('ts','').startswith(date):
                records.append(rec)
        except: pass

total = len(records)
succeeded = [r for r in records if r['outcome'] == 'succeeded']
failed = [r for r in records if r['outcome'] in ('failed','interrupted')]
total_tokens = sum(r.get('tokens',0) for r in records)

fail_reasons = Counter()
for r in failed:
    err = r.get('error','') or ''
    if '503' in err or 'Endpoint' in err or 'provider' in err:
        fail_reasons['Provider 503'] += 1
    elif 'MODULE_NOT_FOUND' in err or 'startup' in err or 'crash' in err:
        fail_reasons['启动崩溃'] += 1
    elif 'timeout' in err.lower() or 'aborted' in err.lower():
        fail_reasons['超时'] += 1
    else:
        fail_reasons['其他'] += 1

rate = f'{len(succeeded)/total*100:.0f}%' if total > 0 else 'N/A'
token_m = total_tokens / 1_000_000

print(f'📊 {date} 运行指标摘要')
print(f'━━━━━━━━━━━━━━━━━━')
print(f'总运行: {total} 次')
print(f'✅ 成功: {len(succeeded)} 次  ❌ 失败: {len(failed)} 次')
print(f'成功率: {rate}')
print(f'总 Token: {token_m:.1f}M')
if failed:
    print(f'失败原因:')
    for reason, count in fail_reasons.most_common():
        print(f'  • {reason}: {count}次')
print(f'━━━━━━━━━━━━━━━━━━')
PYEOF
}

# ---- trend: 最近 N 天趋势 ----
trend() {
  local days="${1:-7}"

  if [[ ! -f "$METRICS_FILE" ]]; then
    echo "（无数据）"
    return
  fi

  python3 << PYEOF
import json
from collections import defaultdict
from datetime import datetime

records = []
with open("$METRICS_FILE") as f:
    for line in f:
        line = line.strip()
        if not line: continue
        try: records.append(json.loads(line))
        except: pass

days = $days
today = datetime.now().date()
daily = defaultdict(lambda: {'total':0,'ok':0,'fail':0,'tokens':0})

for r in records:
    ts = r.get('ts','')[:10]
    if not ts: continue
    try:
        d = datetime.fromisoformat(ts).date()
        if (today - d).days > days: continue
        daily[ts]['total'] += 1
        if r['outcome'] == 'succeeded': daily[ts]['ok'] += 1
        else: daily[ts]['fail'] += 1
        daily[ts]['tokens'] += r.get('tokens',0)
    except: pass

print(f'📈 最近 {days} 天趋势')
print(f'日期         成功/总  成功率  Token')
print(f'━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
for ts in sorted(daily.keys(), reverse=True):
    d = daily[ts]
    rate = f"{d['ok']/d['total']*100:.0f}%" if d['total'] else 'N/A'
    tm = f"{d['tokens']/1_000_000:.1f}M"
    print(f"{ts}  {d['ok']:>2}/{d['total']:<2}    {rate:>4}   {tm:>6}")
PYEOF
}

# ---- 主入口 ----
case "${1:-summary}" in
  collect) collect_with_data ;;
  summary) summary "${2:-}" ;;
  trend) trend "${2:-7}" ;;
  *) echo "用法: $0 {collect|summary [日期]|trend [天数]}"; exit 1 ;;
esac

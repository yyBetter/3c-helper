---
name: ensure-work-browser
description: 确保 MCP 工具依赖的工作浏览器（localhost:9222 调试端口）就绪。触发场景——MCP 工具报「工作浏览器不可达 / 9222」、店小秘/52HQB/1688 登录态失效、或用户说「启动浏览器 / 登录过期 / 浏览器挂了 / 系统报浏览器异常」。引导跨平台（Mac / Windows）启动普通 Chrome 调试实例并验证登录态。常态任务不要加载本 skill——直接调 MCP 工具即可；只有工具不可用或登录态失效时才回到本 skill 排障/启动。
agent_created: true
---

# 工作浏览器就绪保障（ensure-work-browser）

> 目的：MCP 工具（`dxm_*` / `src_*` / `trend_*`）底层都通过 CDP 连 `localhost:9222` 复用工作浏览器登录态。9222 不可达或登录态失效时，MCP 整条链路瘫痪。本 skill 把「手工起 Chrome + 带对参数 + 查登录态」收敛成可执行步骤，**替代已删除的 `start-canary.ps1`**。

## 架构口径（重要，先记牢）

- **单一浏览器**：所有浏览器操作走 MCP → CDP → `localhost:9222`，全系统只有一个工作浏览器，**没有第二个**（pi 时代「pi-browser-use + Canary 双浏览器」问题已根治）。
- **浏览器种类**：**普通 Google Chrome**（不是 Canary；Canary 从未安装、也从未使用）。
- **工作 profile**：Mac `~/.chrome-work`；Windows `%USERPROFILE%\.chrome-work`。登录态落这里，跨会话持久。
- ⚠️ **历史口径作废**：旧文档（`ARCHITECTURE.md` / `WINDOWS-DESIGN.md` / 客户手册）若写「Chrome Canary」或 profile `~/.chrome-agent`，是 pi 时代残留口径，**一律以本 skill 为准**（普通 Chrome + `~/.chrome-work`）。

## 0. 何时用本 skill

| 触发 | 判定方向 |
|---|---|
| MCP 工具报「工作浏览器不可达」「9222」 | 9222 没起 → §1 探活 → §2 启动 |
| 采集/搜索返回 0 结果且页面显示「需要登录」 | 登录态失效 → §3 验证 → §4 重登 |
| 用户说「启动浏览器 / 登录过期 / 浏览器挂了」 | 按 §1 → §3 走一遍 |

> 常态任务**不要**主动触发本 skill——MCP 工具正常时直接用。

## 1. 探活 9222

**Mac**
```bash
curl -s --max-time 3 http://localhost:9222/json/version
```
**Windows（PowerShell）**
```powershell
try { (Invoke-RestMethod http://localhost:9222/json/version).Browser } catch { "UNREACHABLE" }
```

- 返回 `Chrome/xxx`（含 `Browser` 字段）→ **已就绪**，跳 §3 验登录态。
- 超时 / `UNREACHABLE` → §2 启动。

## 2. 启动工作浏览器（平台分支）

### Mac（已有启动脚本，首选）
```bash
bash launch-browser.sh   # 项目根，已含探活/启动/等就绪/缺登录态则退出提示
```
脚本逻辑：探活 9222 → 检查 `~/.chrome-work/Default/Cookies` → nohup 起 Chrome 带 `--remote-debugging-port=9222 --user-data-dir=$HOME/.chrome-work` → 等 9222 就绪。

脚本失效时的等价手动命令：
```bash
nohup "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --user-data-dir="$HOME/.chrome-work" \
  --no-first-run --no-default-browser-check --no-service-autorun \
  >"$HOME/.chrome-work-launch.log" 2>&1 &
```

### Windows（无 ps1，直接命令——这就是 start-canary.ps1 的替代）
```powershell
# 1) 探测 chrome.exe（系统级 / 用户级 两个常见位置）
$chrome = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) { throw "未找到 chrome.exe，请先安装 Google Chrome（普通版即可，无需 Canary）" }

# 2) 首次需确保工作 profile 目录存在
$profile = "$env:USERPROFILE\.chrome-work"
if (-not (Test-Path $profile)) { New-Item -ItemType Directory -Path $profile | Out-Null }

# 3) 带调试端口后台启动（独立窗口，不接管日常 Chrome）
Start-Process $chrome -ArgumentList @(
  "--remote-debugging-port=9222",
  "--user-data-dir=$profile",
  "--no-first-run","--no-default-browser-check"
)
```

启动后回到 §1 重新探活，确认 9222 就绪。

## 3. 验证登录态（9222 就绪后）

9222 通 ≠ 登录态有效。逐个确认店小秘 / 52HQB / 1688：

1. 看 9222 当前 tab：
   ```bash
   curl -s http://localhost:9222/json | grep -oE '"url": "[^"]*"'
   ```
2. 判定（URL 是否跳登录页）：
   - **店小秘** `dianxiaomi.com` → 登录页含 `login` / 未登录提示
   - **52HQB** `52hqb.com` → 页面 body 含「需要登录」即失效（⚠️ `src_search_52hqb` 未登录会**静默返回 0 结果**，不报错——见 `experience.md`，须主动查）
   - **1688** `1688.com` → 一般免登录可搜，登录态影响详情页

> 最快验证：直接调一个只读 MCP 工具（如 `dxm_pool_status`）看是否正常返回数据；返回异常/0 结果再深查登录态。

## 4. 登录态失效处理

9222 通但登录失效时：
1. 在工作浏览器里**逐站点手动登录**（店小秘 / 52HQB / 1688）。Agent 不代填账号密码（凭证不进系统）。
2. 登录态落 `~/.chrome-work`（Mac）/ `%USERPROFILE%\.chrome-work`（Windows）profile，持久。
3. 重登后回 §3 复验。
4. 首次部署 / 换机：profile **不能跨平台直拷**（含平台相关缓存/偏好），**全新重登**——店小秘 + 52HQB + 1688 + 店小秘助手扩展各登/装一次。

## 相关引用

- MCP 工具依赖：`AGENTS.md`「MCP 工具」节
- Mac 启动脚本：`launch-browser.sh`（项目根）
- 52HQB 登录态静默失效：`experience.md`
- Windows profile 迁移坑：`WINDOWS-DESIGN.md` §2.4（路径以本 skill 的 `~/.chrome-work` 为准）

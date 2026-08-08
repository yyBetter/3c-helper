<#
.SYNOPSIS
  3C Helper — Windows 一键安装脚本
.DESCRIPTION
  前置检查/安装 → pi + pi-reactor → 项目配置 → Canary → reactor 初始化 → NSSM 服务 → 登录提示 → 试跑验证
.NOTES
  以管理员权限运行（NSSM 需要装服务）
  PowerShell 5.1+ (Windows 10/11 自带)
#>

#Requires -Version 5.1
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"  # winget 进度条干扰输出

# ── 工具函数 ──────────────────────────────────────
function Write-Step  { param([string]$msg) Write-Host "`n[1] $msg" -ForegroundColor Cyan }
function Write-OK    { param([string]$msg) Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn  { param([string]$msg) Write-Host "  [!] $msg" -ForegroundColor Yellow }
function Write-Err   { param([string]$msg) Write-Host "  [X] $msg" -ForegroundColor Red }
function Write-Info  { param([string]$msg) Write-Host "  $msg" -ForegroundColor Gray }

function Test-Command {
	param([string]$name)
	return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

function Install-WithWinget {
	param([string]$packageId, [string]$displayName)
	if (Test-Command $displayName -or (Get-Command $displayName -ErrorAction SilentlyContinue)) {
		Write-OK "$displayName 已安装"
		return $true
	}
	Write-Info "正在安装 $displayName ($packageId) ..."
	try {
		winget install --id $packageId --accept-package-agreements --accept-source-agreements -h
		Write-OK "$displayName 安装完成"
		# 刷新 PATH
		$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
		            [System.Environment]::GetEnvironmentVariable("Path", "User")
		return $true
	} catch {
		Write-Err "$displayName 安装失败: $_"
		return $false
	}
}

# ── 全局变量 ──────────────────────────────────────
$PROJECT_DIR = $PSScriptRoot | Split-Path -Parent  # scripts/ 的上一级
if (-not (Test-Path (Join-Path $PROJECT_DIR "AGENTS.md"))) {
	# 如果不在项目目录内（比如直接下载的脚本），询问路径
	$PROJECT_DIR = Read-Host "请输入 3C Helper 项目目录的完整路径（如 C:\Users\$env:USERNAME\Project\3c-helper）"
}
Write-Info "项目目录: $PROJECT_DIR"

# ── 0. 管理员权限检查 ─────────────────────────────
Write-Step "检查管理员权限"
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
	Write-Warn "未以管理员身份运行——NSSM 服务注册步骤将跳过（可稍后手动执行）"
	$SKIP_NSSM = $true
} else {
	$SKIP_NSSM = $false
}

# ── 1. 前置依赖安装 ───────────────────────────────
Write-Step "检查/安装前置依赖"

# 1a. Git for Windows（提供 bash.exe，pi 硬要求 + git clone）
$gitOk = Install-WithWinget "Git.Git" "git"
if ($gitOk) {
	$bashPath = (Get-Command bash -ErrorAction SilentlyContinue)?.Source
	if ($bashPath) {
		Write-OK "bash 可用: $bashPath"
	} else {
		# 常见路径兜底
		$gitBash = "C:\Program Files\Git\bin\bash.exe"
		if (Test-Path $gitBash) {
			$env:Path = "C:\Program Files\Git\bin;$env:Path"
			Write-OK "bash 已加入 PATH: $gitBash"
		} else {
			Write-Err "找不到 bash.exe--请确认 Git for Windows 已正确安装"
			Write-Info "手动将 C:\Program Files\Git\bin 加入系统 PATH 后重试"
		}
	}
	# P1-4 修复：确保 Git\bin 在系统级 PATH（NSSM 服务进程不继承当前会话 PATH）
	$gitBinDir = "C:\Program Files\Git\bin"
	if (Test-Path $gitBinDir) {
		$systemPath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
		if ($systemPath -notlike "*$gitBinDir*") {
			[System.Environment]::SetEnvironmentVariable("Path", "$gitBinDir;$systemPath", "Machine")
			$env:Path = "$gitBinDir;$env:Path"
			Write-OK "Git\bin 已加入系统级 PATH（NSSM 服务可找到 bash.exe）"
		}
	}
}

# 1b. Node.js 22+（pi 需要）
$nodeOk = $false
if (Test-Command node) {
	$nodeVer = (node --version) -replace 'v', ''
	$nodeMajor = [int]($nodeVer -split '\.')[0]
	if ($nodeMajor -ge 22) {
		Write-OK "Node.js v$nodeVer 已安装"
		$nodeOk = $true
	} else {
		Write-Warn "Node.js v$nodeVer 版本过低（需要 22+），正在升级..."
	}
}
if (-not $nodeOk) {
	$nodeOk = Install-WithWinget "OpenJS.NodeJS.LTS" "node"
}

# 1c. Chrome Canary（工作浏览器）
$canaryPath = "$env:LOCALAPPDATA\Google\Chrome Canary\Application\chrome.exe"
if (Test-Path $canaryPath) {
	Write-OK "Chrome Canary 已安装"
} else {
	Install-WithWinget "Google.Chrome.Canary" "chrome"  # winget 包 ID 实测为 Google.Chrome.Canary（2026-08-08 修正）
	if (-not (Test-Path $canaryPath)) {
		Write-Warn "Chrome Canary 未自动安装，请从 https://www.google.com/chrome/canary/ 手动下载安装"
	}
}

# 1d. NSSM（服务管理）
$nssmOk = $false
if (-not $SKIP_NSSM) {
	if (Test-Command nssm) {
		Write-OK "NSSM 已安装"
		$nssmOk = $true
	} else {
		Write-Info "正在安装 NSSM..."
		try {
			winget install --id nssm --accept-package-agreements --accept-source-agreements -h 2>$null
			if (Test-Command nssm) { $nssmOk = $true; Write-OK "NSSM 安装完成" }
		} catch {}
		if (-not $nssmOk) {
			# winget 可能没有 nssm，手动下载
			Write-Info "winget 未找到 NSSM，尝试手动下载..."
			$nssmDir = "C:\Program Files\NSSM"
			$nssmZip = "$env:TEMP\nssm.zip"
			try {
				Invoke-WebRequest -Uri "https://nssm.cc/release/nssm-2.24.zip" -OutFile $nssmZip
				Expand-Archive -Path $nssmZip -DestinationPath "$env:TEMP\nssm-extract" -Force
				if (-not (Test-Path $nssmDir)) { New-Item -ItemType Directory -Path $nssmDir -Force | Out-Null }
				Copy-Item "$env:TEMP\nssm-extract\nssm-2.24\win64\nssm.exe" "$nssmDir\nssm.exe" -Force
				$env:Path = "$nssmDir;$env:Path"
				[System.Environment]::SetEnvironmentVariable("Path", "$nssmDir;" + [System.Environment]::GetEnvironmentVariable("Path", "Machine"), "Machine")
				$nssmOk = $true
				Write-OK "NSSM 安装完成: $nssmDir\nssm.exe"
			} catch {
				Write-Warn "NSSM 自动安装失败: $_"
				Write-Info "可从 https://nssm.cc/ 手动下载，解压后将 nssm.exe 放入 PATH"
			}
		}
	}
}

# ── 2. pi + pi-reactor 安装 ────────────────────────
Write-Step "安装 pi 和 pi-reactor"

if (-not (Test-Command pi)) {
	Write-Info "安装 pi..."
	npm install -g "@earendil-works/pi-coding-agent"
	# 刷新 PATH
	$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
	            [System.Environment]::GetEnvironmentVariable("Path", "User")
} else {
	Write-OK "pi 已安装"
}

if (Test-Command pi) {
	Write-Info "安装 pi-reactor 扩展..."
	try {
		pi install "npm:pi-reactor"
		Write-OK "pi-reactor 已安装"
	} catch {
		Write-Warn "pi install npm:pi-reactor 失败: $_"
		Write-Info "可稍后手动执行: pi install npm:pi-reactor"
	}

	Write-Info "安装 pi-browser-use 扩展（collector 浏览器工具，必需）..."
	try {
		pi install "npm:@amaster.ai/pi-browser-use"
		Write-OK "pi-browser-use 已安装"
	} catch {
		Write-Warn "pi install npm:@amaster.ai/pi-browser-use 失败: $_"
		Write-Info "可稍后手动执行: pi install npm:@amaster.ai/pi-browser-use"
	}

	Write-Info "安装 pi-mcp-adapter 扩展（MCP 配置加载器，MCP 工具必需）..."
	try {
		pi install "npm:pi-mcp-adapter"
		Write-OK "pi-mcp-adapter 已安装"
	} catch {
		Write-Warn "pi install npm:pi-mcp-adapter 失败: $_"
		Write-Info "可稍后手动执行: pi install npm:pi-mcp-adapter"
	}
} else {
	Write-Err "pi 命令不可用——npm 全局安装可能未加入 PATH"
	Write-Info "尝试找到 pi: $(npm config get prefix)\bin\pi"
}

# ── 2b. MCP server 配置（3c-helper，Windows 交付必需）──────────
Write-Step "配置 MCP server（3c-helper）"

# 2b.1 校验 MCP 依赖文件（git clone 必须完整：mcp/ + lib/ + .mcp.json）
$mcpFiles = @(
	(Join-Path $PROJECT_DIR "mcp\index.js"),
	(Join-Path $PROJECT_DIR "lib\telegram-notify.js"),
	(Join-Path $PROJECT_DIR ".mcp.json")
)
$mcpMissing = @()
foreach ($f in $mcpFiles) {
	if (Test-Path $f) { Write-OK "MCP 文件存在: $f" }
	else { $mcpMissing += $f; Write-Err "MCP 依赖缺失: $f" }
}
if ($mcpMissing.Count -gt 0) {
	Write-Warn "MCP 依赖不完整——请确认 git clone 完整（mcp/、lib/、.mcp.json 都在仓库内）。"
	Write-Warn "缺失时 MCP 工具（dxm_* / src_* / trend_*）不可用，Agent 将降级走 SOP 文本路径。"
} else {
	# .mcp.json 使用相对路径（mcp/index.js），依赖 pi/pi-reactor 以项目目录为 cwd 启动——
	# reactor agent 配置已带 --cwd $PROJECT_DIR，Windows 与 Mac 均成立，无需写死绝对路径。
	Write-OK "MCP server 入口就绪（.mcp.json 相对路径 + agent cwd=项目目录）"
}

# 2b.2 确保 pi-browser-use 连接工作浏览器（Canary 9222），而非自带 profile
# （自带 profile 无店小秘/52HQB/1688 登录态，且店小秘助手扩展不会注入）
$piSettingsPath = Join-Path $env:USERPROFILE ".pi\agent\settings.json"
if (Test-Path $piSettingsPath) {
	try {
		Copy-Item $piSettingsPath "$piSettingsPath.bak-3c-helper" -Force -ErrorAction SilentlyContinue
		$piSettings = Get-Content $piSettingsPath -Raw | ConvertFrom-Json
		$changed = $false
		if (-not $piSettings.'pi-browser-use') {
			$piSettings | Add-Member -NotePropertyName 'pi-browser-use' -NotePropertyValue ([PSCustomObject]@{})
			$changed = $true
		}
		$browserUse = $piSettings.'pi-browser-use'
		if ($browserUse.sessionMode -ne 'existing') {
			$browserUse | Add-Member -NotePropertyName 'sessionMode' -NotePropertyValue 'existing' -Force
			$changed = $true
		}
		if ($browserUse.browserUrl -ne 'http://localhost:9222') {
			$browserUse | Add-Member -NotePropertyName 'browserUrl' -NotePropertyValue 'http://localhost:9222' -Force
			$changed = $true
		}
		if ($changed) {
			$piSettings | ConvertTo-Json -Depth 10 | Set-Content $piSettingsPath -Encoding UTF8
			Write-OK "settings.json 已配置 pi-browser-use → existing / localhost:9222（备份 .bak-3c-helper）"
		} else {
			Write-OK "settings.json 的 pi-browser-use 已指向 Canary 9222"
		}
	} catch {
		Write-Warn "settings.json 更新失败: $_——安装完成后手动确认 pi-browser-use 指向 localhost:9222"
	}
} else {
	Write-Warn "找不到 pi settings.json（$piSettingsPath）——pi 首次启动后会自动生成；届时确认 pi-browser-use 指向 localhost:9222"
}

# ── 3. Chrome Canary 调试模式启动 ─────────────────
Write-Step "配置 Chrome Canary 工作浏览器"

$chromeProfile = "$env:USERPROFILE\.chrome-agent"
if (-not (Test-Path $chromeProfile)) {
	New-Item -ItemType Directory -Path $chromeProfile -Force | Out-Null
	Write-Info "已创建浏览器 profile 目录: $chromeProfile"
}

# 生成启动脚本
$startCanaryScript = Join-Path $PROJECT_DIR "scripts\start-canary.ps1"
@"
# 启动 Chrome Canary 调试模式（工作浏览器）
`$canary = "$env:LOCALAPPDATA\Google\Chrome Canary\Application\chrome.exe"
if (-not (Test-Path `$canary)) {
    Write-Host "Chrome Canary 未安装" -ForegroundColor Red
    exit 1
}
Start-Process `$canary -ArgumentList @(
    '--remote-debugging-port=9222',
    '--remote-allow-origins=*',
    "--user-data-dir=$chromeProfile"
)
Write-Host "Chrome Canary 已启动（调试端口 9222）" -ForegroundColor Green
Write-Host "请在浏览器中登录店小秘 / 52HQB / 1688（登录态会持久保存）" -ForegroundColor Yellow
"@ | Set-Content $startCanaryScript -Encoding UTF8
Write-OK "启动脚本已生成: $startCanaryScript"

# ── 4. reactor 配置初始化 ─────────────────────────
Write-Step "配置 pi-reactor（agent + sink + 凭证）"

Write-Host ""
Write-Host "需要以下信息（可从 @BotFather 获取 Telegram bot token）：" -ForegroundColor Yellow
Write-Host ""

$botToken = Read-Host "请输入 Telegram Bot Token（如 123456:ABC-DEF...）"
if (-not $botToken) { Write-Warn "未输入 bot token，稍后可用 /reactor secret 手动设置" }

$chatId = Read-Host "请输入授权用户的 Telegram Chat ID（如 8149146398）"
if (-not $chatId) { Write-Warn "未输入 chatId，稍后可用 reactor_config_set 手动设置" }

# ── reactor CLI 路径（Windows 下必须用 .cmd，PowerShell & 不解析 PATHEXT）──
$reactorBin = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor"
$reactorCmd = if (Test-Path "$reactorBin.cmd") { "$reactorBin.cmd" } else { $reactorBin }
if (-not (Test-Path $reactorCmd)) {
	Write-Warn "找不到 pi-reactor CLI: $reactorCmd（可稍后手动配置 reactor，见脚本注释）"
}

# 存储 bot token（凭证，值从 stdin 读，不落命令行）
if ($botToken) {
	Write-Info "存储 Telegram bot token..."
	try {
		$botToken | & $reactorCmd secret set telegram botToken 2>$null
		if ($LASTEXITCODE -eq 0) { Write-OK "Bot token 已存储" }
		else { Write-Warn "pi-reactor secret set 返回非零（$LASTEXITCODE）" }
	} catch {
		Write-Warn "pi-reactor secret 命令不可用，稍后手动执行: <token> | pi-reactor secret set telegram botToken"
	}
}

# 配置 sink（Telegram）
if ($chatId) {
	Write-Info "配置 Telegram sink..."
	try {
		& $reactorCmd sink add telegram --kind telegram --chat-id $chatId 2>$null
		if ($LASTEXITCODE -eq 0) { Write-OK "Sink 已配置" }
		else { Write-Warn "sink add 返回非零（$LASTEXITCODE）" }
	} catch {
		Write-Warn "sink 配置失败，稍后手动执行: pi-reactor sink add telegram --kind telegram --chat-id <id>"
	}
}

# 配置 agent（collector）
$piModulesPath = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules"
$browserExtPath = Join-Path $piModulesPath "@amaster.ai\pi-browser-use\dist\index.js"
$projectExtensions = @(
	(Join-Path $PROJECT_DIR "extensions\progress-notify.js"),
	(Join-Path $PROJECT_DIR "extensions\inspect-images.js")
)

# 检测 pi-browser-use 扩展路径
if (-not (Test-Path $browserExtPath)) {
	# 尝试通配符匹配
	$found = Get-ChildItem -Path $piModulesPath -Recurse -Filter "index.js" -ErrorAction SilentlyContinue |
		Where-Object { $_.FullName -match "pi-browser-use" } |
		Select-Object -First 1
	if ($found) { $browserExtPath = $found.FullName }
}

Write-Info "配置 collector agent..."
$agentArgs = @("agent", "add", "collector", "--cwd", $PROJECT_DIR, "--model", "opencode-go/deepseek-v4-flash", "--max-duration", "2h", "--thinking-level", "medium")
foreach ($ext in (@($browserExtPath) + $projectExtensions)) {
	if ($ext -and (Test-Path $ext)) { $agentArgs += @("--extension", $ext) }
	else { Write-Warn "扩展文件不存在，跳过: $ext" }
}
try {
	& $reactorCmd @agentArgs 2>$null
	if ($LASTEXITCODE -eq 0) { Write-OK "Agent 已配置" }
	else { Write-Warn "agent add 返回非零（$LASTEXITCODE）" }
} catch {
	Write-Warn "agent 配置失败，稍后手动执行:"
	Write-Info "  pi-reactor agent add collector --cwd <项目目录> --model opencode-go/deepseek-v4-flash --max-duration 2h --thinking-level medium --extension <pi-browser-use index.js> --extension <progress-notify.js> --extension <inspect-images.js>"
}

# ── 5. NSSM 服务注册 ──────────────────────────────
Write-Step "注册 Windows 服务"

# 检测 pi-node 路径（用于 NODE_PATH）
$piNodeDir = Get-ChildItem -Path "$env:USERPROFILE\.local\share\pi-node" -Directory -ErrorAction SilentlyContinue |
	Sort-Object Name -Descending | Select-Object -First 1
$nodePath = if ($piNodeDir) { Join-Path $piNodeDir.FullName "lib\node_modules" } else { "" }

# reactor CLI 路径复用第 4 步的 $reactorCmd（.cmd 优先，PowerShell & 不解析 PATHEXT）
if (-not $reactorCmd) {
	$reactorBin = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor"
	$reactorCmd = if (Test-Path "$reactorBin.cmd") { "$reactorBin.cmd" } else { $reactorBin }
}

if ($SKIP_NSSM -or -not $nssmOk) {
	Write-Warn "跳过 NSSM 服务注册（非管理员或 NSSM 未安装）"
	Write-Info "手动注册命令见 scripts/register-services.ps1"
} else {
	# 5a. pi-reactor daemon
	Write-Info "注册 pi-reactor daemon 服务..."

	# 生成 daemon 启动包装脚本（NSSM 调用）
	# 注意：NSSM 默认以 LocalSystem 运行，USERPROFILE 指向 systemprofile——
	# 必须显式设回部署用户，否则 node 的 os.homedir() 读到错误目录，
	# daemon 与 CLI 看到不同的 ~/.pi-reactor 配置（2026-08-08 修复）。
	$daemonWrapper = Join-Path $PROJECT_DIR "scripts\start-daemon.ps1"
	$envLines = @(
		"`$env:USERPROFILE = '$env:USERPROFILE'",
		"`$env:HOME = '$env:USERPROFILE'"
	)
	if ($nodePath) { $envLines += "`$env:NODE_PATH = '$nodePath'" }
	$envBlock = $envLines -join "`n"
	@"
# pi-reactor daemon 启动脚本（NSSM 调用）
$envBlock

& "$reactorCmd" serve
"@ | Set-Content $daemonWrapper -Encoding UTF8

	try {
		nssm stop pi-reactor 2>$null
		nssm remove pi-reactor confirm 2>$null
	} catch {}

	nssm install pi-reactor "powershell.exe" "-ExecutionPolicy Bypass -File `"$daemonWrapper`""
	nssm set pi-reactor AppDirectory $PROJECT_DIR
	nssm set pi-reactor AppStdout "$PROJECT_DIR\logs\daemon-stdout.log"
	nssm set pi-reactor AppStderr "$PROJECT_DIR\logs\daemon-stderr.log"
	nssm set pi-reactor AppRotateFiles 1
	nssm set pi-reactor AppRotateBytes 10485760
	nssm set pi-reactor Start SERVICE_AUTO_START

	if (-not (Test-Path "$PROJECT_DIR\logs")) { New-Item -ItemType Directory -Path "$PROJECT_DIR\logs" -Force | Out-Null }

	Start-Service pi-reactor
	Write-OK "pi-reactor daemon 服务已注册并启动"

	# 5b. bot bridge（同样走 wrapper：NSSM LocalSystem 需要 USERPROFILE 注入）
	Write-Info "注册 bot bridge 服务..."
	$bridgeWrapper = Join-Path $PROJECT_DIR "scripts\start-bridge.ps1"
	@"
# bot bridge 启动脚本（NSSM 调用）
`$env:USERPROFILE = '$env:USERPROFILE'
`$env:HOME = '$env:USERPROFILE'

Set-Location "$PROJECT_DIR"
node "bot\bridge.js"
"@ | Set-Content $bridgeWrapper -Encoding UTF8

	try {
		nssm stop 3c-helper-bot 2>$null
		nssm remove 3c-helper-bot confirm 2>$null
	} catch {}

	nssm install 3c-helper-bot "powershell.exe" "-ExecutionPolicy Bypass -File `"$bridgeWrapper`""
	nssm set 3c-helper-bot AppDirectory $PROJECT_DIR
	nssm set 3c-helper-bot AppStdout "$PROJECT_DIR\logs\bot-stdout.log"
	nssm set 3c-helper-bot AppStderr "$PROJECT_DIR\logs\bot-stderr.log"
	nssm set 3c-helper-bot AppRotateFiles 1
	nssm set 3c-helper-bot AppRotateBytes 10485760
	nssm set 3c-helper-bot Start SERVICE_AUTO_START
	nssm set 3c-helper-bot DependOnService pi-reactor

	Start-Service 3c-helper-bot
	Write-OK "bot bridge 服务已注册并启动"
}

# ── 6. 登录提示 ───────────────────────────────────
Write-Step "浏览器登录（手动操作）"

Write-Host ""
Write-Host @"
========================================
  请完成以下手动步骤：
========================================

1. 运行 scripts\start-canary.ps1 启动工作浏览器

2. 在浏览器中依次登录：
   - 店小秘: https://www.dianxiaomi.com
   - 52HQB: https://www.52hqb.com
   - 1688: https://www.1688.com
   （登录态会持久保存，后续自动复用）

3. 安装「店小秘助手」Chrome 扩展
   （Chrome Canary → 扩展程序 → Chrome 商店搜索安装）

4. 确认 API key：
   - opencode-go key（用于 deepseek-v4-flash 模型）
   编辑 %USERPROFILE%\.pi\agent\auth.json（新增条目：
   {"opencode-go":{"type":"api_key","key":"<你的key>"}}）
   或执行: <key> | pi-reactor secret set ...（pi 模型凭证走 auth.json）

========================================
"@ -ForegroundColor Yellow

Read-Host "完成登录后按 Enter 继续"

# ── 7. 试跑验证 ───────────────────────────────────
Write-Step "试跑验证"

Write-Host ""
Write-Host "选择验证任务：" -ForegroundColor Cyan
Write-Host "  1. 更新趋势（最轻量，~3-5 分钟）"
Write-Host "  2. 采集 5 件（验证采集链路）"
Write-Host "  3. 跳过（稍后通过 Telegram 测试）"
$choice = Read-Host "选择 (1/2/3)"

switch ($choice) {
	"1" {
		Write-Info "触发：更新趋势..."
		try {
			& $reactorCmd emit --agent collector --task "更新趋势：拉取趋势来源，提炼找品方向，产出小报告推 Telegram" --notify telegram
			if ($LASTEXITCODE -eq 0) { Write-OK "任务已触发，请关注 Telegram 收取报告" }
			else { Write-Err "触发失败（退出码 $LASTEXITCODE）" }
		} catch {
			Write-Err "触发失败: $_"
		}
	}
	"2" {
		Write-Info "触发：采集 5 件..."
		try {
			& $reactorCmd emit --agent collector --task "选品采集 5：新增 5 个候选进店小秘未认领区，筛后不足报告说明" --notify telegram
			if ($LASTEXITCODE -eq 0) { Write-OK "任务已触发，请关注 Telegram 收取报告" }
			else { Write-Err "触发失败（退出码 $LASTEXITCODE）" }
		} catch {
			Write-Err "触发失败: $_"
		}
	}
	default {
		Write-Info "已跳过。打开 Telegram 向 bot 发送「进度」即可测试连通性"
	}
}

# ── 完成 ──────────────────────────────────────────
Write-Step "安装完成"

Write-Host ""
Write-Host @"
========================================
  3C Helper Windows 安装完成！
========================================

常用操作：
  • 启动服务:   Start-Service pi-reactor; Start-Service 3c-helper-bot
  • 停止服务:   Stop-Service pi-reactor; Stop-Service 3c-helper-bot
  • 查看状态:   ~/.pi/agent/npm/node_modules/.bin/pi-reactor status
  • 查看日志:   Get-Content $PROJECT_DIR\logs\daemon-stderr.log -Tail 50
  • 启动浏览器: powershell -File $PROJECT_DIR\scripts\start-canary.ps1
  • 升级:       powershell -File $PROJECT_DIR\scripts\update.ps1
  • Telegram:   直接给 bot 发消息即可（如「更新趋势」「采集 20」）

提示: pi-reactor 命令不在系统 PATH，需写完整路径（如上），
或将其加入 PATH：$env:USERPROFILE\.pi\agent\npm\node_modules\.bin

日志目录: $PROJECT_DIR\logs\
项目目录: $PROJECT_DIR

========================================
"@ -ForegroundColor Green

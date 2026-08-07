<#
.SYNOPSIS
  3C Helper — 手动注册 Windows 服务（NSSM）
.DESCRIPTION
  如果 install.ps1 未以管理员身份运行，或 NSSM 当时不可用，
  可在后续以管理员身份单独运行此脚本注册 pi-reactor daemon 和 bot bridge 服务。
#>

#Requires -RunAsAdministrator
$ErrorActionPreference = "Stop"

$PROJECT_DIR = $PSScriptRoot | Split-Path -Parent
if (-not (Test-Path (Join-Path $PROJECT_DIR "AGENTS.md"))) {
	Write-Host "无法定位项目目录，请将此脚本放在项目的 scripts\ 子目录下" -ForegroundColor Red
	exit 1
}

# ── 检查 NSSM ──
if (-not (Get-Command nssm -ErrorAction SilentlyContinue)) {
	Write-Host "NSSM 未安装或不在 PATH 中" -ForegroundColor Red
	Write-Host "下载: https://nssm.cc/release/nssm-2.24.zip" -ForegroundColor Yellow
	Write-Host "解压后将 nssm.exe 放入 C:\Windows\System32\ 或其他 PATH 目录" -ForegroundColor Yellow
	exit 1
}

# ── 检测 pi-node 路径 ──
$piNodeDir = Get-ChildItem -Path "$env:USERPROFILE\.local\share\pi-node" -Directory -ErrorAction SilentlyContinue |
	Sort-Object Name -Descending | Select-Object -First 1
$nodePath = if ($piNodeDir) { Join-Path $piNodeDir.FullName "lib\node_modules" } else { "" }
$reactorBin = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor"
$reactorCmd = if (Test-Path "$reactorBin.cmd") { "$reactorBin.cmd" } else { $reactorBin }

if (-not (Test-Path $reactorCmd)) {
	Write-Host "找不到 pi-reactor: $reactorCmd" -ForegroundColor Red
	Write-Host "请确认已执行: pi install npm:pi-reactor" -ForegroundColor Yellow
	exit 1
}

# ── 日志目录 ──
$logDir = Join-Path $PROJECT_DIR "logs"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

# ── 1. pi-reactor daemon ──
Write-Host "`n[1/2] 注册 pi-reactor daemon..." -ForegroundColor Cyan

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

nssm stop pi-reactor 2>$null
nssm remove pi-reactor confirm 2>$null
nssm install pi-reactor "powershell.exe" "-ExecutionPolicy Bypass -File `"$daemonWrapper`""
nssm set pi-reactor AppDirectory $PROJECT_DIR
nssm set pi-reactor AppStdout "$logDir\daemon-stdout.log"
nssm set pi-reactor AppStderr "$logDir\daemon-stderr.log"
nssm set pi-reactor AppRotateFiles 1
nssm set pi-reactor AppRotateBytes 10485760
nssm set pi-reactor Start SERVICE_AUTO_START
Start-Service pi-reactor
Write-Host "  [OK] pi-reactor daemon 已注册并启动" -ForegroundColor Green

# ── 2. bot bridge（同样走 wrapper：NSSM LocalSystem 需要 USERPROFILE 注入）──
Write-Host "`n[2/2] 注册 bot bridge..." -ForegroundColor Cyan

$bridgeWrapper = Join-Path $PROJECT_DIR "scripts\start-bridge.ps1"
@"
# bot bridge 启动脚本（NSSM 调用）
`$env:USERPROFILE = '$env:USERPROFILE'
`$env:HOME = '$env:USERPROFILE'

Set-Location "$PROJECT_DIR"
node "bot\bridge.js"
"@ | Set-Content $bridgeWrapper -Encoding UTF8

nssm stop 3c-helper-bot 2>$null
nssm remove 3c-helper-bot confirm 2>$null
nssm install 3c-helper-bot "powershell.exe" "-ExecutionPolicy Bypass -File `"$bridgeWrapper`""
nssm set 3c-helper-bot AppDirectory $PROJECT_DIR
nssm set 3c-helper-bot AppStdout "$logDir\bot-stdout.log"
nssm set 3c-helper-bot AppStderr "$logDir\bot-stderr.log"
nssm set 3c-helper-bot AppRotateFiles 1
nssm set 3c-helper-bot AppRotateBytes 10485760
nssm set 3c-helper-bot Start SERVICE_AUTO_START
nssm set 3c-helper-bot DependOnService pi-reactor
Start-Service 3c-helper-bot
Write-Host "  [OK] bot bridge 已注册并启动" -ForegroundColor Green

# ── 验证 ──
Write-Host "`n服务状态:" -ForegroundColor Cyan
Get-Service pi-reactor, 3c-helper-bot | Format-Table Name, Status, StartType -AutoSize

Write-Host "`n完成！常用命令:" -ForegroundColor Green
Write-Host "  停止: Stop-Service pi-reactor; Stop-Service 3c-helper-bot"
Write-Host "  启动: Start-Service pi-reactor; Start-Service 3c-helper-bot"
Write-Host "  日志: Get-Content $logDir\daemon-stderr.log -Tail 50"

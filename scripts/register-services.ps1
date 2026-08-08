<#
.SYNOPSIS
  3C Helper — 手动注册 Windows 服务（NSSM，v0.2.1）
.DESCRIPTION
  install.ps1 会在需要服务时调用本脚本（以短生命周期子进程完成密码提示与注册）。
  也可单独以管理员运行，注册 pi-reactor daemon 和 bot bridge 服务。
  安全要求：
  - 服务必须以「当前部署用户」运行（nssm ObjectName = [WindowsIdentity]::GetCurrent().Name），
    禁止 LocalSystem——项目代码可由普通用户/Agent 修改，LocalSystem 运行 = 权限提升面；
  - 不接受其他用户（wrapper/HOME/CLI 均绑定当前 profile，路径/凭证错位防护）；
  - 密码仅在本短生命周期进程内使用（PowerShell 托管堆字符串无法真正“清零”，
    本脚本注册完成后立即 $svcPwd=$null 并 GC，随后退出进程，明文只短暂存在于本进程内存，
    绝不落盘/落日志/写配置）。
.NOTES
  需管理员权限运行（#Requires -RunAsAdministrator）。
  服务注册失败时回滚本轮创建的两个服务（避免半安装）。
#>

#Requires -RunAsAdministrator
#Requires -Version 5.1
$ErrorActionPreference = "Stop"

try {
	[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
	$OutputEncoding = [System.Text.Encoding]::UTF8
} catch { # 某些受限宿主可能不允许，忽略
}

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

# ── 服务运行账户（issue 9：完整 DOMAIN\User 身份；仅当前部署用户；拒绝其他身份）──
$svcAccount = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
Write-Host "服务运行账户：$svcAccount（当前部署用户完整身份，仅支持当前用户）" -ForegroundColor Cyan
Write-Host "密码提示将在此短生命周期进程内完成；注册完成后本进程立即退出，密码不落盘/不落日志。" -ForegroundColor Gray
$secPwd = Read-Host "  该用户的 Windows 登录密码" -AsSecureString
if ($secPwd.Length -eq 0) {
	Write-Host "未输入密码——无法以受限用户注册服务。" -ForegroundColor Red
	Write-Host "安全策略：禁止以 LocalSystem 运行项目代码（Agent 可改代码 → 权限提升）。本次不注册任何服务。" -ForegroundColor Red
	exit 1
}
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPwd)
$svcPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
[System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
$secPwd = $null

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

# ── 日志目录 + 包装脚本目录（ignored 实例状态目录）──
$logDir = Join-Path $PROJECT_DIR "logs"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$stateDir = Join-Path $PROJECT_DIR "ops\.state"
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Path $stateDir -Force | Out-Null }

# Start-Service 是 cmdlet：-ErrorAction Stop + try/catch + Get-Service Running 回读
function Start-ServiceChecked {
	param([string]$Name, [string]$LogTail)
	try {
		Start-Service $Name -ErrorAction Stop
	} catch {
		Write-Host "Start-Service $Name 失败: $_（查看 $LogTail）" -ForegroundColor Red
		return $false
	}
	for ($i = 0; $i -lt 6; $i++) {
		$svc = Get-Service $Name -ErrorAction SilentlyContinue
		if ($svc -and $svc.Status -eq "Running") { return $true }
		Start-Sleep -Seconds 5
	}
	Write-Host "$Name 启动后状态未达 Running（Get-Service 回读）——查看 $LogTail" -ForegroundColor Red
	return $false
}

# ── 注册两个服务（同一 $svcPwd；失败回滚本轮两个服务；finally 统一置空并 GC）──
try {
	# ── 1. pi-reactor daemon（带每日 token cap）──
	Write-Host "`n[1/2] 注册 pi-reactor daemon..." -ForegroundColor Cyan

	$daemonWrapper = Join-Path $stateDir "start-daemon.ps1"
	$envLines = @(
		"`$env:USERPROFILE = '$env:USERPROFILE'",
		"`$env:HOME = '$env:USERPROFILE'"
	)
	if ($nodePath) { $envLines += "`$env:NODE_PATH = '$nodePath'" }
	$envBlock = $envLines -join "`n"
	@"
# pi-reactor daemon 启动脚本（NSSM 调用）——本文件由 register-services.ps1 生成，位于忽略目录，不入库
$envBlock

# 每日 token cap 300M（与 Mac launchd/preflight 一致）
& "$reactorCmd" serve --daily-token-cap 300000000
"@ | Set-Content $daemonWrapper -Encoding UTF8

	nssm stop pi-reactor 2>$null
	nssm remove pi-reactor confirm 2>$null
	nssm install pi-reactor "powershell.exe" "-ExecutionPolicy Bypass -File `"$daemonWrapper`""
	if ($LASTEXITCODE -ne 0) { throw "nssm install pi-reactor 失败（$LASTEXITCODE）" }
	nssm set pi-reactor AppDirectory $PROJECT_DIR
	nssm set pi-reactor AppStdout "$logDir\daemon-stdout.log"
	nssm set pi-reactor AppStderr "$logDir\daemon-stderr.log"
	nssm set pi-reactor AppRotateFiles 1
	nssm set pi-reactor AppRotateBytes 10485760
	nssm set pi-reactor Start SERVICE_AUTO_START
	nssm set pi-reactor ObjectName $svcAccount $svcPwd
	if ($LASTEXITCODE -ne 0) { throw "nssm set pi-reactor ObjectName 失败（$LASTEXITCODE）" }
	if (-not (Start-ServiceChecked "pi-reactor" "$logDir\daemon-stderr.log")) { throw "pi-reactor 启动后未达 Running" }
	Write-Host "  [OK] pi-reactor daemon 已注册并启动（账户 $svcAccount，每日 token cap 300M）" -ForegroundColor Green

	# ── 2. bot bridge（第二个 ObjectName 仍用同一 $svcPwd，不得提前清空）──
	Write-Host "`n[2/2] 注册 bot bridge..." -ForegroundColor Cyan

	$bridgeWrapper = Join-Path $stateDir "start-bridge.ps1"
	@"
# bot bridge 启动脚本（NSSM 调用）——本文件由 register-services.ps1 生成，位于忽略目录，不入库
`$env:USERPROFILE = '$env:USERPROFILE'
`$env:HOME = '$env:USERPROFILE'

Set-Location "$PROJECT_DIR"
node "bot\bridge.js"
"@ | Set-Content $bridgeWrapper -Encoding UTF8

	nssm stop 3c-helper-bot 2>$null
	nssm remove 3c-helper-bot confirm 2>$null
	nssm install 3c-helper-bot "powershell.exe" "-ExecutionPolicy Bypass -File `"$bridgeWrapper`""
	if ($LASTEXITCODE -ne 0) { throw "nssm install 3c-helper-bot 失败（$LASTEXITCODE）" }
	nssm set 3c-helper-bot AppDirectory $PROJECT_DIR
	nssm set 3c-helper-bot AppStdout "$logDir\bot-stdout.log"
	nssm set 3c-helper-bot AppStderr "$logDir\bot-stderr.log"
	nssm set 3c-helper-bot AppRotateFiles 1
	nssm set 3c-helper-bot AppRotateBytes 10485760
	nssm set 3c-helper-bot Start SERVICE_AUTO_START
	nssm set 3c-helper-bot DependOnService pi-reactor
	nssm set 3c-helper-bot ObjectName $svcAccount $svcPwd
	if ($LASTEXITCODE -ne 0) { throw "nssm set 3c-helper-bot ObjectName 失败（$LASTEXITCODE）" }
	if (-not (Start-ServiceChecked "3c-helper-bot" "$logDir\bot-stderr.log")) { throw "3c-helper-bot 启动后未达 Running" }
	Write-Host "  [OK] bot bridge 已注册并启动（账户 $svcAccount）" -ForegroundColor Green
} catch {
	Write-Host "`n服务注册失败并回滚本轮创建的服务：$_" -ForegroundColor Red
	nssm remove 3c-helper-bot confirm 2>$null
	nssm remove pi-reactor confirm 2>$null
	Write-Host "已回滚 pi-reactor / 3c-helper-bot" -ForegroundColor Red
	exit 1
} finally {
	# issue 11：明文密码只在短生命周期进程内使用——置空 + GC 尽力而为（托管堆无法真正清零，本进程随后退出）
	if ($svcPwd) { $svcPwd = $null }
	$bstr = $null
	[GC]::Collect()
}

# ── 验证（含 StartName 检查；空 StartName 对已注册服务 fail closed，issue 8）──
Write-Host "`n服务状态:" -ForegroundColor Cyan
Get-Service pi-reactor, 3c-helper-bot | Format-Table Name, Status, StartType -AutoSize
foreach ($svcName in @("pi-reactor", "3c-helper-bot")) {
	$svcObj = Get-Service $svcName -ErrorAction SilentlyContinue
	if (-not $svcObj) { continue }   # 未注册，跳过
	$startName = (Get-CimInstance Win32_Service -Filter "Name='$svcName'" -ErrorAction SilentlyContinue).StartName
	Write-Host "  $svcName 运行账户: $startName" -ForegroundColor Gray
	if (-not $startName) {
		Write-Host "[X] $svcName 已注册但 StartName 查询为空——无法验证安全，fail closed" -ForegroundColor Red
		exit 1
	}
	if ($startName -match "LocalSystem|LocalService|NetworkService") {
		Write-Host "[X] $svcName 仍以 $startName 运行——违反安全策略，请重新注册" -ForegroundColor Red
		exit 1
	}
}

Write-Host "`n完成！常用命令:" -ForegroundColor Green
Write-Host "  停止: Stop-Service pi-reactor; Stop-Service 3c-helper-bot"
Write-Host "  启动: Start-Service pi-reactor; Start-Service 3c-helper-bot"
Write-Host "  日志: Get-Content $logDir\daemon-stderr.log -Tail 50"

<#
.SYNOPSIS
  3C Helper — Windows 一键升级脚本（v0.2.1）
.DESCRIPTION
  git fetch tags → 目标 tag 契约校验（node scripts/verify-upgrade.mjs：tag 存在 / manifest 合法 /
  tag==deliveryVersion / requires.files 逐项存在 / MCP 要件）→ 拒绝 dirty tracked 工作区（默认）→
  切换（detached）→ 重启服务（需管理员）→ 真实回读验证（pi-reactor status，非仅 Get-Service）。
  升级不触碰：~/.pi-reactor（凭证/sink/agent 配置）、~/.pi/agent/auth.json、
  ~/.chrome-agent（浏览器登录态）、config/stores.local.json（本地店铺配置）。
  回滚：用 -Tag 指定同系列含 MCP 的旧版本重跑（首个安全升级基线 = 0.2.1；旧 v0.2.0 不含本批
  修复，不再作为可直接回滚目标，脚本会按契约校验拒绝）。
.PARAMETER Tag
  目标版本 tag（如 v0.2.1）。缺省 = 自动取最新 tag。
.PARAMETER Force
  跳过所有确认；仍不绕过 dirty 工作区拒绝与契约校验（安全边界）。
.PARAMETER SkipServiceRestart
  仅切换代码并校验 checkout/manifest/文件契约，跳过服务重启与 daemon 回读；
  权限检查放行（非管理员也可用）。注意：不重启服务则新代码未生效。
.NOTES
  前置条件：
  1) 项目必须通过 git clone 安装（依赖 .git 与远程 tags）。
  2) 服务账户安全（A2）：若已注册 pi-reactor/3c-helper-bot 且 StartName 为
     LocalSystem/LocalService/NetworkService → fail closed，提示先运行受限账户迁移。
  3) 重启服务需要管理员权限；非管理员 + 未用 -SkipServiceRestart → 明确报错并不执行。
  4) 升级目标必须通过 scripts/verify-upgrade.mjs 契约校验；v0.1.0/v0.2.0 等
     缺 manifest/MCP 或版本不匹配的 tag 会被拒绝。
#>

#Requires -Version 5.1
param(
	[string]$Tag = "",
	[switch]$Force,
	[switch]$SkipServiceRestart
)
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

try {
	[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
	$OutputEncoding = [System.Text.Encoding]::UTF8
} catch { # 忽略 }

function Write-Step { param([string]$msg) Write-Host "`n[Step] $msg" -ForegroundColor Cyan }
function Write-OK   { param([string]$msg) Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn { param([string]$msg) Write-Host "  [!] $msg" -ForegroundColor Yellow }
function Write-Err  { param([string]$msg) Write-Host "  [X] $msg" -ForegroundColor Red }

# 全局失败标记：任何关键步骤失败 → 最终非零退出，不误报成功
$script:failed = $false
function Set-Failed {
	param([string]$msg)
	$script:failed = $true
	Write-Err $msg
}

# ── 项目目录（scripts/ 上一级）──
$PROJECT_DIR = $PSScriptRoot | Split-Path -Parent
if (-not (Test-Path (Join-Path $PROJECT_DIR "AGENTS.md"))) {
	Write-Err "无法定位项目目录，请将此脚本放在项目的 scripts\ 子目录下"
	exit 1
}
Set-Location $PROJECT_DIR

# ── 0. 权限与已注册服务检查 ──
Write-Step "检查权限与已注册服务"
$services = @("pi-reactor", "3c-helper-bot")
$registered = @($services | Where-Object { Get-Service $_ -ErrorAction SilentlyContinue })
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# A2：已注册服务的 StartName 安全检查（LocalSystem/LocalService/NetworkService → fail closed）
foreach ($svcName in $registered) {
	$startName = (Get-CimInstance Win32_Service -Filter "Name='$svcName'" -ErrorAction SilentlyContinue).StartName
	if ($startName -match "LocalSystem|LocalService|NetworkService") {
		Write-Err "已注册服务 $svcName 以 $startName 运行——违反安全策略（项目代码可由普通用户/Agent 修改）。"
		Write-Err "请先以管理员运行 scripts/register-services.ps1 完成受限账户迁移（当前部署用户 + 密码），再执行升级。"
		exit 1
	}
	# issue 8：已注册服务但 StartName 查询为空 → 无法验证安全，fail closed
	if (-not $startName) {
		Write-Err "已注册服务 $svcName 的 StartName 查询为空——无法验证服务账户安全，fail closed。"
		Write-Err "请以管理员检查服务状态（sc.exe qc $svcName）并确认非系统账户后再执行升级。"
		exit 1
	}
	Write-OK "$svcName 运行账户: $startName（受限账户，安全）"
}

if (-not $SkipServiceRestart) {
	if ($registered.Count -gt 0 -and -not $isAdmin) {
		Write-Err "检测到已注册服务：$($registered -join ', ')。重启服务需要管理员权限。"
		Write-Err "请以管理员身份重新运行，或加 -SkipServiceRestart 仅切换代码（但新代码不生效）。"
		exit 1
	}
	if ($registered.Count -gt 0) {
		Write-OK "管理员权限 OK，将重启服务：$($registered -join ', ')"
	} else {
		Write-Warn "未检测到 NSSM 服务——跳过服务重启"
	}
} else {
	Write-Warn "-SkipServiceRestart 已启用：跳过服务重启与 daemon 回读；仅切换代码并校验契约。注意：新代码未生效，需管理员重启服务。"
}

# ── 1. git 仓库检查 ──
Write-Step "检查 git 仓库"
if (-not (Test-Path ".git")) {
	Write-Err "项目不是 git 仓库——请确认是通过 git clone 安装（升级依赖 git 远程 tags）"
	exit 1
}
Write-OK "git 仓库存在"

# ── 2. 工作区检查（D17：默认拒绝 dirty tracked 工作区，不允许形成 tag+旧本地改动混合状态）──
Write-Step "检查工作区状态"
$dirty = git status --porcelain 2>$null
if ($dirty) {
	Write-Err "项目有未提交的本地改动，升级会形成「目标 tag + 旧本地改动」混合状态："
	git status --short | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }
	Write-Err "默认拒绝升级。请先提交/暂存或备份本地改动（config/stores.local.json 等忽略文件不受影响）。"
	Write-Err "（升级后任何 checkout 都会携带这些改动，契约校验会因版本混合而失败）"
	exit 1
}
Write-OK "工作区干净"

# ── 3. 拉取远程版本 ──
Write-Step "拉取远程 tags"
git fetch --tags origin 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
if ($LASTEXITCODE -ne 0) {
	Write-Err "git fetch 失败——检查网络连接与 GitHub 凭证"
	exit 1
}

$current = git describe --tags --exact-match 2>$null
if (-not $current) { $current = git describe --tags 2>$null }
if (-not $current) { $current = "(无 tag，HEAD=$(git rev-parse --short HEAD))" }

if (-not $Tag) {
	$Tag = (git tag --sort=-v:refname 2>$null | Select-Object -First 1)
}
if (-not $Tag) {
	Write-Err "仓库没有任何版本 tag——请先在发布侧打 tag 并推送"
	exit 1
}

Write-Host ""
Write-Host "  当前版本: $current"
Write-Host "  目标版本: $Tag"
Write-Host ""

$script:sameTag = ($current -eq $Tag)
if ($script:sameTag) {
	# issue 7：当前==目标（如 -SkipServiceRestart 后普通重跑）→ 跳过 checkout/文件校验，但仍需
	# 契约校验 + 服务重启 + 回读；不需要隐藏的 -Force。
	Write-OK "当前已是 $Tag——跳过 checkout，继续执行契约校验与服务重启/回读验证"
} elseif (-not $Force) {
	$yn = Read-Host "确认升级到 $Tag ? (y/N)"
	if ($yn -notmatch "^[yY]") { Write-Warn "已取消"; exit 1 }
}

# ── 3b. 目标版本契约校验（D17：verify-upgrade.mjs，纯 git 只读）──
Write-Step "目标版本契约校验（$Tag）"
$verifyOut = node (Join-Path $PROJECT_DIR "scripts\verify-upgrade.mjs") --tag $Tag --cwd $PROJECT_DIR 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) {
	Write-Err "目标版本契约校验失败（fail closed）："
	$verifyOut -split "`n" | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
	Write-Err "v0.1.0/v0.2.0 等缺 manifest/MCP 或 tag 与 deliveryVersion 不一致的版本不可作为升级/回滚目标；首个安全升级基线是 0.2.1。"
	exit 1
}
$verifyJson = $verifyOut | ConvertFrom-Json
Write-OK "目标版本契约通过（deliveryVersion=$($verifyJson.deliveryVersion)）"

# ── 4. 切换版本（detached HEAD；回滚=再次指定同系列通过契约的旧版本）──
if (-not $script:sameTag) {
	Write-Step "切换到 $Tag"
	git checkout --detach $Tag 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
	if ($LASTEXITCODE -ne 0) {
		Write-Err "checkout 失败——确认 tag 存在：git tag -l"
		exit 1
	}
	$nowTag = git describe --tags --exact-match 2>$null
	if ($nowTag) { Write-OK "已切换到 $nowTag" } else { Write-Warn "已切换（当前提交无精确 tag）" }
} else {
	$nowTag = $current
}

# ── 5. 关键文件校验（manifest 驱动：requires.files + requires.tests，避免硬编码列表漂移）──
Write-Step "校验关键文件（按当前 checkout 的 release-manifest requires.files + tests）"
$manifestNow = $null
try {
	$manifestNow = Get-Content (Join-Path $PROJECT_DIR "release-manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {}
if (-not $manifestNow -or -not $manifestNow.requires -or -not $manifestNow.requires.files) {
	Write-Err "当前 checkout 的 release-manifest.json 缺失或解析失败——无法按清单校验，fail closed"
	exit 1
}
$required = @($manifestNow.requires.files) + @($manifestNow.requires.tests)
$missing = @()
foreach ($f in $required) {
	if (-not (Test-Path (Join-Path $PROJECT_DIR $f))) { $missing += $f }
}
if ($missing.Count -gt 0) {
	Write-Err "升级包不完整（manifest 驱动，$($required.Count) 项），缺少: $($missing -join ', ')"
	Write-Warn "仓库停留在 $Tag 未回滚——如需回退请重新运行并指定通过契约的同系列旧版本"
	exit 1
}
Write-OK "关键文件齐全（manifest 驱动 $($required.Count) 项：requires.files + requires.tests）"

# ── 5b. 运行时依赖版本校验（issue 14：checkout 后、重启服务前；绝不带旧运行时启动新代码）──
Write-Step "运行时依赖版本校验（目标 manifest）"
$runtimeOut = node (Join-Path $PROJECT_DIR "scripts\verify-runtime.mjs") 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) {
	Write-Err "运行时依赖版本与目标 manifest 不匹配（fail closed，绝不带旧运行时启动新代码）："
	$runtimeOut -split "`n" | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
	Write-Err "请先运行 scripts/install.ps1 完成依赖安装/迁移（Node/pi/pi-reactor/pi-browser-use/pi-mcp-adapter 按 manifest 精确版本），再重试升级。"
	exit 1
}
Write-OK "运行时依赖校验通过（见上方 JSON：mismatches=[]）"
$runtimeOut -split "`n" | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }

# ── 6. 重启服务（管理员；A5：cmdlet 用 try/catch + Running 回读；失败即非零退出）──
if ($SkipServiceRestart) {
	Write-Warn "已跳过服务重启（-SkipServiceRestart）——注意新代码尚未生效，需管理员重启服务"
} else {
	Write-Step "重启服务"
	foreach ($svc in $services) {
		$svcObj = Get-Service $svc -ErrorAction SilentlyContinue
		if ($svcObj) {
			try {
				Restart-Service $svc -ErrorAction Stop
				Start-Sleep -Seconds 2
				$after = Get-Service $svc -ErrorAction SilentlyContinue
				if ($after.Status -ne "Running") {
					Set-Failed "$svc 重启后状态为 $($after.Status)——非运行中"
				} else {
					Write-OK "$svc 已重启（Running）"
				}
			} catch {
				Set-Failed "$svc 重启失败: $_"
			}
		} else {
			Write-Warn "服务 $svc 不存在（未注册？）——跳过"
		}
	}
}

# ── 7. 回读验证（真实 pi-reactor status，非仅 Get-Service；-SkipServiceRestart 时跳过）──
if (-not $SkipServiceRestart) {
	Write-Step "回读验证"
	$reactorCmd = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor.cmd"
	if (-not (Test-Path $reactorCmd)) { $reactorCmd = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor" }
	if (Test-Path $reactorCmd) {
		$daemonOk = $false
		for ($i = 1; $i -le 12; $i++) {
			$statusOut = (& $reactorCmd status 2>&1 | Out-String)
			if ($LASTEXITCODE -eq 0 -and $statusOut -match "daemon\s+running") {
				$daemonOk = $true
				$statusOut -split "`n" | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
				break
			}
			if ($i -lt 12) { Start-Sleep -Seconds 5 }
		}
		if ($daemonOk) {
			Write-OK "pi-reactor daemon 可达且运行中（真实 status 回读通过）"
		} else {
			Set-Failed "pi-reactor daemon 状态回读失败——服务可能仍在启动或启动失败，查看 logs\daemon-stderr.log"
		}
	} else {
		Set-Failed "找不到 pi-reactor CLI——daemon 无法验证，升级不视为成功"
	}
}

# ── 完成 ──
Write-Host ""
if ($script:failed) {
	Write-Err "========================================================"
	Write-Err "  升级未完全成功——存在失败步骤，请按上方 [X] 处理"
	Write-Err "========================================================"
	exit 1
}
if ($SkipServiceRestart) {
	Write-Warn "========================================================"
	Write-Warn "  代码已切换（$nowTag），但服务未重启——新代码尚未生效。"
	Write-Warn "  请以管理员运行本脚本（不带 -SkipServiceRestart）完成服务重启与回读。"
	Write-Warn "========================================================"
	exit 0
}
Write-Host "========================================================" -ForegroundColor Green
Write-Host "  升级完成！当前版本: $nowTag" -ForegroundColor Green
Write-Host ""
Write-Host "  回滚: powershell -File scripts\update.ps1 -Tag <通过契约校验的同系列旧版本（首个安全基线 0.2.1）>" -ForegroundColor Yellow
Write-Host "  版本列表: git tag -l" -ForegroundColor Yellow
Write-Host "========================================================" -ForegroundColor Green

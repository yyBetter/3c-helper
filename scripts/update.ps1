<#
.SYNOPSIS
  3C Helper — Windows 一键升级脚本
.DESCRIPTION
  git fetch tags → 版本对比 → 切换到目标 tag（detached）→ 校验关键文件
  → 重启服务 → 回读验证。
  升级不触碰：~/.pi-reactor（凭证/sink/agent 配置）、~/.pi/agent/auth.json、
  ~/.chrome-agent（浏览器登录态）——升级零影响。
  回滚：用 -Tag 指定旧版本重新运行即可。
.PARAMETER Tag
  目标版本 tag（如 v0.1.0）。缺省 = 自动取最新 tag。
.PARAMETER Force
  跳过所有确认（适合远程/无人值守执行）。
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\update.ps1
  powershell -ExecutionPolicy Bypass -File scripts\update.ps1 -Tag v0.1.0
  powershell -ExecutionPolicy Bypass -File scripts\update.ps1 -Force
.NOTES
  前置条件：项目必须通过 git clone 安装（本脚本依赖 .git 与远程 tags）。
  无需管理员权限（服务重启对当前用户启动的服务生效，NSSM 默认配置下可用）。
#>

#Requires -Version 5.1
param(
	[string]$Tag = "",
	[switch]$Force
)
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

function Write-Step { param([string]$msg) Write-Host "`n[Step] $msg" -ForegroundColor Cyan }
function Write-OK   { param([string]$msg) Write-Host "  [OK] $msg" -ForegroundColor Green }
function Write-Warn { param([string]$msg) Write-Host "  [!] $msg" -ForegroundColor Yellow }
function Write-Err  { param([string]$msg) Write-Host "  [X] $msg" -ForegroundColor Red }

# ── 项目目录（scripts/ 上一级）──
$PROJECT_DIR = $PSScriptRoot | Split-Path -Parent
if (-not (Test-Path (Join-Path $PROJECT_DIR "AGENTS.md"))) {
	Write-Err "无法定位项目目录，请将此脚本放在项目的 scripts\ 子目录下"
	exit 1
}
Set-Location $PROJECT_DIR

# ── 1. git 仓库检查 ──
Write-Step "检查 git 仓库"
if (-not (Test-Path ".git")) {
	Write-Err "项目不是 git 仓库——请确认是通过 git clone 安装（升级依赖 git 远程 tags）"
	exit 1
}
Write-OK "git 仓库存在"

# ── 2. 工作区检查 ──
Write-Step "检查工作区状态"
$dirty = git status --porcelain 2>$null
if ($dirty) {
	Write-Warn "项目有未提交的本地改动，升级可能冲突："
	git status --short | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }
	if (-not $Force) {
		$yn = Read-Host "`n继续升级？本地改动将可能丢失 (y/N)"
		if ($yn -notmatch "^[yY]") { Write-Warn "已取消"; exit 1 }
	}
} else {
	Write-OK "工作区干净"
}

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
	Write-Err "仓库没有任何版本 tag——请先在发布侧打 tag 并推送（git tag v0.1.0 && git push origin --tags）"
	exit 1
}

Write-Host ""
Write-Host "  当前版本: $current"
Write-Host "  目标版本: $Tag"
Write-Host ""

if ($current -eq $Tag -and -not $Force) {
	Write-OK "已是最新版本，无需升级"
	exit 0
}
if (-not $Force) {
	$yn = Read-Host "确认升级到 $Tag ? (y/N)"
	if ($yn -notmatch "^[yY]") { Write-Warn "已取消"; exit 1 }
}

# ── 4. 切换版本（detached HEAD，避免本地分支漂移；回滚=再次指定旧 tag）──
Write-Step "切换到 $Tag"
git checkout --detach $Tag 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
if ($LASTEXITCODE -ne 0) {
	Write-Err "checkout 失败——确认 tag 存在：git tag -l"
	exit 1
}
$nowTag = git describe --tags --exact-match 2>$null
if ($nowTag) { Write-OK "已切换到 $nowTag" } else { Write-Warn "已切换（当前提交无精确 tag）" }

# ── 5. 关键文件校验 ──
Write-Step "校验关键文件"
$required = @(
	"AGENTS.md",
	"bot\bridge.js",
	"bot\format.js",
	"extensions\progress-notify.js",
	"extensions\inspect-images.js",
	"knowledge\defaults\editing_rules.md",
	"knowledge\defaults\sourcing_rules.md",
	"scripts\install.ps1"
)
$missing = @()
foreach ($f in $required) {
	if (-not (Test-Path (Join-Path $PROJECT_DIR $f))) { $missing += $f }
}
if ($missing.Count -gt 0) {
	Write-Err "升级包不完整，缺少: $($missing -join ', ')"
	Write-Warn "仓库停留在 $Tag 未回滚——如需回退请重新运行并指定旧版本"
	exit 1
}
Write-OK "关键文件齐全（$($required.Count) 项）"

# ── 6. 重启服务 ──
Write-Step "重启服务"
foreach ($svc in @("pi-reactor", "3c-helper-bot")) {
	$svcObj = Get-Service $svc -ErrorAction SilentlyContinue
	if ($svcObj) {
		try {
			Restart-Service $svc -ErrorAction Stop
			Write-OK "$svc 已重启（$($svcObj.Status) → Running）"
		} catch {
			Write-Err "$svc 重启失败: $_"
		}
	} else {
		Write-Warn "服务 $svc 不存在（未注册？）——跳过"
	}
}

# ── 7. 回读验证 ──
Write-Step "回读验证"
$reactorCmd = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor.cmd"
if (-not (Test-Path $reactorCmd)) { $reactorCmd = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor" }
if (Test-Path $reactorCmd) {
	try {
		& $reactorCmd status 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Gray }
		Write-OK "pi-reactor daemon 可达"
	} catch {
		Write-Err "daemon 状态读取失败: $_（服务可能仍在启动，稍后重试）"
	}
} else {
	Write-Warn "找不到 pi-reactor CLI，跳过 daemon 验证"
}

# ── 完成 ──
Write-Host ""
Write-Host "========================================================" -ForegroundColor Green
Write-Host "  升级完成！当前版本: $nowTag" -ForegroundColor Green
Write-Host ""
Write-Host "  回滚: powershell -File scripts\update.ps1 -Tag <旧版本tag>" -ForegroundColor Yellow
Write-Host "  版本列表: git tag -l" -ForegroundColor Yellow
Write-Host "========================================================" -ForegroundColor Green

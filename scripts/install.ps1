<#
.SYNOPSIS
  3C Helper — Windows 一键安装脚本（v0.2.1）
.DESCRIPTION
  前置检查/安装（按 release-manifest.json 精确版本）→ pi + pi-reactor（版本校验）
  → 项目配置 → 店铺配置(init.mjs + 占位门禁) → Canary → reactor 初始化
  → NSSM 服务（当前部署用户运行，禁止 LocalSystem）→ 登录提示 → 试跑验证 → 完整/部分安装判定
.NOTES
  以管理员权限运行（NSSM 需要装服务）
  PowerShell 5.1+ (Windows 10/11 自带)
  编码：本脚本以 UTF-8 BOM 保存，PS 5.1 可正确解析中文；运行时输出统一切到 UTF-8。
  服务账户：仅支持“当前部署用户”（$env:USERNAME）——wrapper/HOME/CLI 都来自该用户，
  输入其他账户会导致路径/凭证错位（2026-08-08 v0.2.1 定稿，禁止输入其他 $svcUser）。
#>

#Requires -Version 5.1
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"  # winget 进度条干扰输出

# PS 5.1 中文输出编码策略：脚本文件为 UTF-8 BOM；运行时把控制台输出编码切到 UTF-8。
try {
	[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
	$OutputEncoding = [System.Text.Encoding]::UTF8
} catch { # 某些受限宿主可能不允许，忽略 }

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

# 退出码门禁：必需步骤失败 → throw（脚本非零退出），绝不静默继续
function Invoke-Checked {
	param([string]$Message, [scriptblock]$Script)
	& $Script
	if ($LASTEXITCODE -ne 0) {
		throw "$Message 失败（退出码 $LASTEXITCODE）"
	}
}

# 必需运行配置失败标记（A4：任一失败 → 最终宣告“部分安装未完成”并非零退出）
$script:configIssues = @()
function Add-ConfigIssue {
	param([string]$msg)
	$script:configIssues += $msg
	Write-Warn $msg
}

# winget 安装：$Required 为必需依赖时失败即抛错终止；可选依赖失败仅告警
function Install-WithWinget {
	param([string]$packageId, [string]$displayName, [bool]$Required = $false)
	if (Test-Command $displayName) {
		Write-OK "$displayName 已安装"
		return $true
	}
	Write-Info "正在安装 $displayName ($packageId) ..."
	& winget install --id $packageId --accept-package-agreements --accept-source-agreements -h
	if ($LASTEXITCODE -ne 0) {
		if ($Required) {
			throw "$displayName 安装失败（winget 退出码 $LASTEXITCODE）——必需依赖，终止安装"
		}
		Write-Warn "$displayName 安装失败（winget 退出码 $LASTEXITCODE）"
		return $false
	}
	Write-OK "$displayName 安装完成"
	$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
	            [System.Environment]::GetEnvironmentVariable("Path", "User")
	return $true
}

# 强制升级 winget 包（解决"已有旧版 node 但 Install-WithWinget 短路跳过升级"的问题）
function Update-WithWinget {
	param([string]$packageId, [string]$displayName)
	Write-Info "正在升级 $displayName ($packageId) ..."
	& winget install --id $packageId --accept-package-agreements --accept-source-agreements -h --force
	if ($LASTEXITCODE -ne 0) {
		throw "$displayName 升级失败（winget 退出码 $LASTEXITCODE）——必需依赖，终止安装"
	}
	$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
	            [System.Environment]::GetEnvironmentVariable("Path", "User")
	Write-OK "$displayName 升级完成"
}

# 版本比较：$current >= $min（形如 22.19.0）
function Test-VersionAtLeast {
	param([string]$current, [string]$min)
	$c = [int[]]($current -split '\.')
	$m = [int[]]($min -split '\.')
	for ($i = 0; $i -lt 3; $i++) {
		$cv = if ($i -lt $c.Count) { $c[$i] } else { 0 }
		$mv = if ($i -lt $m.Count) { $m[$i] } else { 0 }
		if ($cv -ne $mv) { return $cv -gt $mv }
	}
	return $true
}

# 读取已安装 npm/pi 包版本（package.json）
function Get-InstalledPkgVersion {
	param([string]$pkgJsonPath)
	try {
		$pkg = Get-Content $pkgJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
		return $pkg.version
	} catch { return "" }
}

# 店铺配置门禁（B7，v0.2.1 加固）：至少一家；shopIdStr 唯一且数字；discountId 非空数字；
# descriptionFile 存在且内容非空。任一不满足 → $false（禁止真实任务，fail closed）
function Test-StoresConfigReady {
	$localCfg = Join-Path $PROJECT_DIR "config\stores.local.json"
	$cfgPath = if (Test-Path $localCfg) { $localCfg } else { Join-Path $PROJECT_DIR "config\stores.json" }
	if (-not (Test-Path $cfgPath)) {
		Write-Warn "店铺配置文件不存在: $cfgPath"
		return $false
	}
	try {
		$stores = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
		if (-not $stores -or @($stores).Count -eq 0) {
			Write-Warn "店铺配置为空（至少需要一家店铺）"
			return $false
		}
		$seen = @{}
		foreach ($s in @($stores)) {
			$name = $s.name
			$sid = ([string]$s.shopIdStr).Trim()
			if (-not $sid -or $sid -notmatch '^\d{4,}$') {
				Write-Warn "店铺「$name」的 shopIdStr 非数字（示例/占位）: $sid"
				return $false
			}
			if ($seen.ContainsKey($sid)) {
				Write-Warn "店铺 shopIdStr 重复: $sid"
				return $false
			}
			$seen[$sid] = $true
			$disc = ([string]$s.discountId).Trim()
			if (-not $disc -or $disc -notmatch '^\d+$') {
				Write-Warn "店铺「$name」的 discountId 为空或非数字: $disc"
				return $false
			}
			$descPath = Join-Path $PROJECT_DIR $s.descriptionFile
			if (-not (Test-Path $descPath)) {
				Write-Warn "店铺「$name」的描述文案文件不存在: $($s.descriptionFile)"
				return $false
			}
			if ((Get-Item $descPath).Length -le 0) {
				Write-Warn "店铺「$name」的描述文案文件为空: $($s.descriptionFile)"
				return $false
			}
		}
		return $true
	} catch {
		Write-Warn "店铺配置解析失败: $_"
		return $false
	}
}

# Start-Service 是 cmdlet（不是外部命令）：用 -ErrorAction Stop + try/catch，
# 并真实 Get-Service Running 回读（最多 30s），不依赖 $LASTEXITCODE（A5）

# ── 全局变量 ──────────────────────────────────────
$PROJECT_DIR = $PSScriptRoot | Split-Path -Parent  # scripts/ 的上一级
if (-not (Test-Path (Join-Path $PROJECT_DIR "AGENTS.md"))) {
	$PROJECT_DIR = Read-Host "请输入 3C Helper 项目目录的完整路径（如 C:\Users\$env:USERNAME\Project\3c-helper）"
}
Write-Info "项目目录: $PROJECT_DIR"

# ── 0. 管理员权限检查 ─────────────────────────────
Write-Step "检查管理员权限"
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
	Write-Warn "未以管理员身份运行——NSSM 服务注册步骤将跳过（可稍后以管理员运行 scripts/register-services.ps1 补注册）"
	$SKIP_NSSM = $true
} else {
	$SKIP_NSSM = $false
}

# ── 0b. release-manifest 加载（A4/D16：解析失败 fail closed；版本契约唯一来源）──
Write-Step "读取 release-manifest.json（版本契约）"
$manifest = $null
try {
	$manifest = Get-Content (Join-Path $PROJECT_DIR "release-manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {}
if (-not $manifest -or -not $manifest.requires -or -not $manifest.requires.node -or -not $manifest.requires.node.minVersion) {
	Write-Err "release-manifest.json 缺失或解析失败（fail closed）"
	throw "release-manifest.json 无效——终止安装"
}
if (-not $manifest.deliveryVersion -or -not $manifest.mcp.tools) {
	Write-Err "release-manifest.json 字段不完整（deliveryVersion/mcp.tools）"
	throw "release-manifest.json 无效——终止安装"
}
$NODE_MIN = $manifest.requires.node.minVersion
$PI_EXT_MAP = @{}
foreach ($ext in @($manifest.requires.piExtensions)) {
	$PI_EXT_MAP[$ext.name] = $ext.version
}
$PI_VERSION = $PI_EXT_MAP["pi"]
$REACTOR_VERSION = $PI_EXT_MAP["pi-reactor"]
$BROWSER_USE_VERSION = $PI_EXT_MAP["@amaster.ai/pi-browser-use"]
$MCP_ADAPTER_VERSION = $PI_EXT_MAP["pi-mcp-adapter"]
if (-not $PI_VERSION -or -not $REACTOR_VERSION -or -not $BROWSER_USE_VERSION -or -not $MCP_ADAPTER_VERSION) {
	Write-Err "release-manifest.json 缺少 piExtensions 精确版本（禁止 latest）"
	throw "release-manifest.json 无效——终止安装"
}
Write-OK "manifest 校验通过（交付版本 $($manifest.deliveryVersion)，Node >= $NODE_MIN，pi=$PI_VERSION，pi-reactor=$REACTOR_VERSION，pi-browser-use=$BROWSER_USE_VERSION，pi-mcp-adapter=$MCP_ADAPTER_VERSION）"

# ── 1. 前置依赖安装 ───────────────────────────────
Write-Step "检查/安装前置依赖"

# 1a. Git for Windows（提供 bash.exe，pi 硬要求 + git clone）——必需依赖
$gitOk = Install-WithWinget "Git.Git" "git" -Required $true
$bashPath = (Get-Command bash -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if ($bashPath) {
	Write-OK "bash 可用: $bashPath"
} else {
	$gitBash = "C:\Program Files\Git\bin\bash.exe"
	if (Test-Path $gitBash) {
		$env:Path = "C:\Program Files\Git\bin;$env:Path"
		Write-OK "bash 已加入 PATH: $gitBash"
	} else {
		Write-Err "找不到 bash.exe——请确认 Git for Windows 已正确安装"
		Write-Info "手动将 C:\Program Files\Git\bin 加入系统 PATH 后重试"
	}
}
$gitBinDir = "C:\Program Files\Git\bin"
if (Test-Path $gitBinDir) {
	$systemPath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
	if ($systemPath -notlike "*$gitBinDir*") {
		[System.Environment]::SetEnvironmentVariable("Path", "$gitBinDir;$systemPath", "Machine")
		$env:Path = "$gitBinDir;$env:Path"
		Write-OK "Git\bin 已加入系统级 PATH（NSSM 服务可找到 bash.exe）"
	}
}

# 1b. Node.js >= $NODE_MIN（D18：最低 22.19.0）——必需依赖；旧版必须升级（不能短路跳过）
$nodeOk = $false
if (Test-Command node) {
	$nodeVer = (node --version) -replace 'v', ''
	if (Test-VersionAtLeast $nodeVer $NODE_MIN) {
		Write-OK "Node.js v$nodeVer 已安装（>= $NODE_MIN）"
		$nodeOk = $true
	} else {
		Write-Warn "Node.js v$nodeVer 版本过低（需要 >= $NODE_MIN），正在升级..."
		Update-WithWinget "OpenJS.NodeJS.LTS" "node"
		$newVer = (node --version) -replace 'v', ''
		if (-not (Test-VersionAtLeast $newVer $NODE_MIN)) {
			throw "Node.js 升级后仍为 v$newVer（需要 >= $NODE_MIN）——终止安装"
		}
		Write-OK "Node.js 已升级到 v$newVer"
		$nodeOk = $true
	}
} else {
	$nodeOk = Install-WithWinget "OpenJS.NodeJS.LTS" "node" -Required $true
}
if (-not $nodeOk) { throw "Node.js 安装失败——必需依赖，终止安装" }

# 1c. Chrome Canary（工作浏览器）——可选（缺失告警，可手动装）
$canaryPath = "$env:LOCALAPPDATA\Google\Chrome Canary\Application\chrome.exe"
if (Test-Path $canaryPath) {
	Write-OK "Chrome Canary 已安装"
} else {
	Install-WithWinget "Google.Chrome.Canary" "chrome" -Required $false
	if (-not (Test-Path $canaryPath)) {
		Write-Warn "Chrome Canary 未自动安装，请从 https://www.google.com/chrome/canary/ 手动下载安装"
	}
}

# 1d. NSSM（服务管理，仅管理员需要）——可选但服务注册必需
$nssmOk = $false
if (-not $SKIP_NSSM) {
	if (Test-Command nssm) {
		Write-OK "NSSM 已安装"
		$nssmOk = $true
	} else {
		Write-Info "正在安装 NSSM..."
		& winget install --id nssm --accept-package-agreements --accept-source-agreements -h 2>$null
		if ($LASTEXITCODE -eq 0 -and (Test-Command nssm)) {
			$nssmOk = $true
			Write-OK "NSSM 安装完成"
		} else {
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

# ── 2. pi + pi-reactor 安装（按 manifest 精确版本，D16）────────────────
Write-Step "安装 pi 和 pi-reactor（按 release-manifest 版本）"

$piModuleRoot = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules"

if (-not (Test-Command pi)) {
	Write-Info "安装 pi@$PI_VERSION ..."
	Invoke-Checked "npm install -g pi" { npm install -g "@earendil-works/pi-coding-agent@$PI_VERSION" }
	$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
	            [System.Environment]::GetEnvironmentVariable("Path", "User")
} else {
	Write-OK "pi 已安装（稍后校验版本）"
}

if (-not (Test-Command pi)) {
	Write-Err "pi 命令不可用——npm 全局安装可能未加入 PATH"
	throw "pi 不可用——必需依赖，终止安装"
}

# pi 版本校验（精确相等；D16）
$piVer = ((& pi --version 2>$null) | Select-Object -First 1).Trim()
if ($piVer -eq $PI_VERSION) {
	Write-OK "pi 版本校验通过: $piVer"
} else {
	Write-Warn "pi 版本非预期（得到 $piVer，期望 $PI_VERSION）——尝试强制重装"
	Invoke-Checked "npm install -g pi 重装" { npm install -g "@earendil-works/pi-coding-agent@$PI_VERSION" --force }
	$piVer2 = ((& pi --version 2>$null) | Select-Object -First 1).Trim()
	if ($piVer2 -ne $PI_VERSION) {
		throw "pi 版本仍非 $PI_VERSION（得到 $piVer2）——终止安装"
	}
}

# pi 扩展（pi-reactor / pi-browser-use / pi-mcp-adapter 均为 MCP 交付必需，精确版本 + 安装后校验）
$piExts = @(
	@{ Name = "pi-reactor"; Version = $REACTOR_VERSION; PkgJson = Join-Path $piModuleRoot "pi-reactor\package.json" },
	@{ Name = "@amaster.ai/pi-browser-use"; Version = $BROWSER_USE_VERSION; PkgJson = Join-Path $piModuleRoot "@amaster.ai\pi-browser-use\package.json" },
	@{ Name = "pi-mcp-adapter"; Version = $MCP_ADAPTER_VERSION; PkgJson = Join-Path $piModuleRoot "pi-mcp-adapter\package.json" }
)
foreach ($ext in $piExts) {
	$installed = Get-InstalledPkgVersion $ext.PkgJson
	if ($installed -eq $ext.Version) {
		Write-OK "$($ext.Name)@$installed 已安装"
		continue
	}
	Write-Info "安装 $($ext.Name)@$($ext.Version) ..."
	& pi install "npm:$($ext.Name)@$($ext.Version)"
	if ($LASTEXITCODE -ne 0) {
		throw "pi install $($ext.Name) 失败（退出码 $LASTEXITCODE）——必需依赖，终止安装"
	}
	$installed = Get-InstalledPkgVersion $ext.PkgJson
	if ($installed -ne $ext.Version) {
		throw "$($ext.Name) 安装后版本为 $installed，期望 $($ext.Version)——终止安装"
	}
	Write-OK "$($ext.Name)@$installed 安装并校验通过"
}

# ── 2b. MCP server 配置（3c-helper，Windows 交付必需）──────────
Write-Step "配置 MCP server（3c-helper）"

# 2b.1 校验 MCP 依赖文件（git clone 必须完整：mcp/ + lib/ + .mcp.json + release-manifest.json）
$mcpFiles = @(
	(Join-Path $PROJECT_DIR "mcp\index.js"),
	(Join-Path $PROJECT_DIR "lib\telegram-notify.js"),
	(Join-Path $PROJECT_DIR "lib\bridge-core.js"),
	(Join-Path $PROJECT_DIR "lib\mcp-verify.js"),
	(Join-Path $PROJECT_DIR "lib\upgrade-verify.js"),
	(Join-Path $PROJECT_DIR ".mcp.json"),
	(Join-Path $PROJECT_DIR "release-manifest.json")
)
$mcpMissing = @()
foreach ($f in $mcpFiles) {
	if (Test-Path $f) { Write-OK "MCP 文件存在: $f" }
	else { $mcpMissing += $f; Write-Err "MCP 依赖缺失: $f" }
}
if ($mcpMissing.Count -gt 0) {
	Write-Err "MCP 依赖不完整——请确认 git clone 完整。"
	throw "MCP 依赖缺失：$($mcpMissing -join ', ')——终止安装"
}

# 2b.2 店铺配置初始化（强制运行 init.mjs + 占位门禁，未配置真实店铺禁止进入真实任务）
Write-Step "初始化店铺配置（config/stores.local.json，不入库）"
Write-Host ""
Write-Host "以下将运行 node scripts/init.mjs 交互式配置店铺（名称 / 店小秘 idStr / 折扣 ID / 关键词）。" -ForegroundColor Yellow
Write-Host "配置写入 config/stores.local.json（本机实例数据，git 忽略）；仓库内的 config/stores.json 仅为示例模板。" -ForegroundColor Yellow
Write-Host ""
node (Join-Path $PROJECT_DIR "scripts\init.mjs")
if ($LASTEXITCODE -ne 0) {
	Write-Err "init.mjs 执行失败（退出码 $LASTEXITCODE）"
	throw "店铺配置初始化失败——终止安装"
}
if (-not (Test-StoresConfigReady)) {
	Write-Err "店铺配置未就绪（缺失/占位/折扣缺失/描述文件缺失或为空）——禁止进入真实任务"
	Write-Err "请重新运行 node scripts/init.mjs 填写真实店铺配置后重试"
	throw "店铺配置占位门禁未通过——终止安装"
}
Write-OK "店铺配置已就绪（唯一数字 idStr + 数字折扣 ID + 非空描述文案），可以进入真实任务"

# 2b.3 确保 pi-browser-use 连接工作浏览器（Canary 9222），而非自带 profile
# v0.2.1 二轮加固（issue 4）：settings.json 不存在时安全创建父目录 + 最小 JSON 再配置；
# 仅当解析损坏时才 fail closed（保留备份），不再因“首次运行文件不存在”必然 partial。
$piSettingsPath = Join-Path $env:USERPROFILE ".pi\agent\settings.json"
$piSettings = $null
if (-not (Test-Path $piSettingsPath)) {
	$settingsDir = Split-Path $piSettingsPath
	if (-not (Test-Path $settingsDir)) {
		New-Item -ItemType Directory -Path $settingsDir -Force | Out-Null
	}
	try {
		Set-Content $piSettingsPath -Encoding UTF8 -Value "{}"
		$piSettings = @{}
		Write-OK "settings.json 不存在，已安全创建最小配置（{}）"
	} catch {
		Add-ConfigIssue "settings.json 创建失败: $_——需手动确认 pi-browser-use 指向 localhost:9222"
	}
} else {
	try {
		Copy-Item $piSettingsPath "$piSettingsPath.bak-3c-helper" -Force -ErrorAction SilentlyContinue
		$piSettings = Get-Content $piSettingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
	} catch {
		# 解析损坏才 fail closed（备份已保留）
		Add-ConfigIssue "settings.json 解析失败（备份已保留 .bak-3c-helper）: $_——需手动确认 pi-browser-use 指向 localhost:9222"
	}
}
if ($null -ne $piSettings) {
	try {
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
		Add-ConfigIssue "settings.json 更新失败: $_——安装后需手动确认 pi-browser-use 指向 localhost:9222"
	}
}

# ── 3. Chrome Canary 调试模式启动 ─────────────────
Write-Step "配置 Chrome Canary 工作浏览器"

$chromeProfile = "$env:USERPROFILE\.chrome-agent"
if (-not (Test-Path $chromeProfile)) {
	New-Item -ItemType Directory -Path $chromeProfile -Force | Out-Null
	Write-Info "已创建浏览器 profile 目录: $chromeProfile"
}

# 生成启动脚本（放入 ignored 实例状态目录 ops\.state\，安装后仓库不 dirty）
$stateDir = Join-Path $PROJECT_DIR "ops\.state"
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Path $stateDir -Force | Out-Null }
$startCanaryScript = Join-Path $stateDir "start-canary.ps1"
@"
# 启动 Chrome Canary 调试模式（工作浏览器）——本文件由 install.ps1 生成，位于忽略目录，不入库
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
if (-not $botToken) { Add-ConfigIssue "未输入 bot token——任务无法通过 Telegram 触发，需稍后手动设置" }

$chatId = Read-Host "请输入授权用户的 Telegram Chat ID"
if (-not $chatId) { Add-ConfigIssue "未输入 chatId——Telegram 白名单未配置，需稍后手动设置" }

# ── reactor CLI 路径（Windows 下必须用 .cmd，PowerShell & 不解析 PATHEXT）──
$reactorBin = Join-Path $env:USERPROFILE ".pi\agent\npm\node_modules\.bin\pi-reactor"
$reactorCmd = if (Test-Path "$reactorBin.cmd") { "$reactorBin.cmd" } else { $reactorBin }
if (-not (Test-Path $reactorCmd)) {
	Write-Err "找不到 pi-reactor CLI: $reactorCmd"
	throw "pi-reactor CLI 缺失——必需运行配置，终止安装"
}

# 存储 bot token（凭证，值从 stdin 读，不落命令行）
if ($botToken) {
	Write-Info "存储 Telegram bot token..."
	$botToken | & $reactorCmd secret set telegram botToken 2>$null
	if ($LASTEXITCODE -ne 0) {
		Add-ConfigIssue "pi-reactor secret set 返回非零（$LASTEXITCODE）——bot token 未存储"
	} else {
		Write-OK "Bot token 已存储"
	}
}

# 配置 sink（Telegram）
if ($chatId) {
	Write-Info "配置 Telegram sink..."
	& $reactorCmd sink add telegram --kind telegram --chat-id $chatId 2>$null
	if ($LASTEXITCODE -ne 0) {
		Add-ConfigIssue "sink add 返回非零（$LASTEXITCODE）——Telegram 通知未配置"
	} else {
		Write-OK "Sink 已配置"
	}
}

# 配置 agent（collector）
$browserExtPath = Join-Path $piModuleRoot "@amaster.ai\pi-browser-use\dist\index.js"
$projectExtensions = @(
	(Join-Path $PROJECT_DIR "extensions\progress-notify.js"),
	(Join-Path $PROJECT_DIR "extensions\inspect-images.js")
)
if (-not (Test-Path $browserExtPath)) {
	$found = Get-ChildItem -Path $piModuleRoot -Recurse -Filter "index.js" -ErrorAction SilentlyContinue |
		Where-Object { $_.FullName -match "pi-browser-use" } |
		Select-Object -First 1
	if ($found) { $browserExtPath = $found.FullName }
}

Write-Info "配置 collector agent..."
# issue 10：必需 project extension（progress-notify / inspect-images）缺失不得 warn+skip——加入
# configIssues，由服务注册前门禁拦截；pi-browser-use 扩展缺失同样拦截。
$allExt = @(
	@{ Name = "pi-browser-use"; Path = $browserExtPath },
	@{ Name = "progress-notify"; Path = (Join-Path $PROJECT_DIR "extensions\progress-notify.js") },
	@{ Name = "inspect-images"; Path = (Join-Path $PROJECT_DIR "extensions\inspect-images.js") }
)
$agentArgs = @("agent", "add", "collector", "--cwd", $PROJECT_DIR, "--model", "opencode-go/deepseek-v4-flash", "--max-duration", "2h", "--thinking-level", "medium")
foreach ($ext in $allExt) {
	if ($ext.Path -and (Test-Path $ext.Path)) { $agentArgs += @("--extension", $ext.Path) }
	else { Add-ConfigIssue "必需扩展缺失: $($ext.Name)（$($ext.Path)）——collector agent 将缺少该能力" }
}
& $reactorCmd @agentArgs 2>$null
if ($LASTEXITCODE -ne 0) {
	Add-ConfigIssue "agent add 返回非零（$LASTEXITCODE）——collector agent 未配置"
} else {
	Write-OK "Agent 已配置"
}

# ── 4b. 服务注册前门禁（issue 4，v0.2.1 二轮加固）：任何必需 configIssues 非空 → 明确输出部分安装、非零退出，不注册服务。
# 控制流顺序：必需运行配置（token/chatId/secret/sink/agent/settings）必须先通过，才允许触碰 NSSM。
if ($script:configIssues.Count -gt 0) {
	Write-Err "======================================================"
	Write-Err "  ⚠️ 部分安装未完成（必需运行配置未就绪，未注册服务）"
	Write-Err "======================================================"
	foreach ($i in $script:configIssues) { Write-Err "  - $i" }
	Write-Warn "服务未注册（门禁拦截）。请修复上述问题后重新运行安装；已完成的代码/依赖/MCP 文件/店铺配置保留。"
	Write-Err "======================================================"
	exit 1
}
Write-OK "必需运行配置门禁通过（token/chatId/sink/agent/settings 均已就绪）——可注册服务"

# ── 5. NSSM 服务注册（委托短生命周期子进程 register-services.ps1；issue 9/11）──────────
Write-Step "注册 Windows 服务"

if ($SKIP_NSSM -or -not $nssmOk) {
	Add-ConfigIssue "NSSM 服务未注册（非管理员或 NSSM 不可用）——需之后以管理员运行 scripts/register-services.ps1 补注册后再验收"
} else {
	# issue 11：密码提示/注册在短生命周期子进程（register-services.ps1）内完成——明文密码只短暂存在于
	# 该子进程托管堆，注册完成后子进程立即退出（$svcPwd=$null + GC）；本进程不接触密码，
	# 杜绝“密码留在 install 长进程内存”风险。密码绝不落盘/落日志/写配置。
	# issue 9：服务账户 = [WindowsIdentity]::GetCurrent().Name（完整 DOMAIN\User），由子进程内部确定。
	Write-Info "调用 scripts/register-services.ps1（短生命周期子进程）注册服务..."
	$registerSvc = Join-Path $PSScriptRoot "register-services.ps1"
	& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $registerSvc
	if ($LASTEXITCODE -ne 0) {
		Add-ConfigIssue "register-services.ps1 注册失败（退出码 $LASTEXITCODE）——需排查后重新注册（禁止以 LocalSystem 运行项目代码）"
	} else {
		Write-OK "服务注册成功（账户为当前部署用户完整身份，见 register-services 输出）"
	}
}

# ── 6. 登录提示 ───────────────────────────────────
Write-Step "浏览器登录（手动操作）"

Write-Host ""
Write-Host @"
========================================
  请完成以下手动步骤：
========================================

1. 运行 ops\.state\start-canary.ps1 启动工作浏览器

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
			else { Write-Err "触发失败（退出码 $LASTEXITCODE）"; $script:trialFailed = $true }
		} catch {
			Write-Err "触发失败: $_"; $script:trialFailed = $true
		}
	}
	"2" {
		Write-Info "触发：采集 5 件..."
		try {
			& $reactorCmd emit --agent collector --task "选品采集 5：新增 5 个候选进店小秘未认领区，筛后不足报告说明" --notify telegram
			if ($LASTEXITCODE -eq 0) { Write-OK "任务已触发，请关注 Telegram 收取报告" }
			else { Write-Err "触发失败（退出码 $LASTEXITCODE）"; $script:trialFailed = $true }
		} catch {
			Write-Err "触发失败: $_"; $script:trialFailed = $true
		}
	}
	default {
		Write-Info "已跳过。打开 Telegram 向 bot 发送「进度」即可测试连通性"
	}
}
# issue 4：试跑 emit 非零/异常必须导致最终非零，不得在试跑失败时宣告完整安装
if ($script:trialFailed) {
	Add-ConfigIssue "试跑任务触发失败——任务链路未验证，不视为完整安装"
}

# ── 完成（A4：部分安装必须明确宣告并非零退出，不得宣告完整安装）──
Write-Step "安装结果判定"

$partialReasons = @()
if ($SKIP_NSSM) { $partialReasons += "服务未注册（非管理员或 NSSM 不可用）" }
if ($script:configIssues.Count -gt 0) { $partialReasons += "必需运行配置问题（见上方 [X]/[!]）" }

if ($partialReasons.Count -gt 0 -or $script:configIssues.Count -gt 0) {
	Write-Err "========================================================"
	Write-Err "  ⚠️ 部分安装未完成（不是完整安装）"
	Write-Err "========================================================"
	foreach ($r in $partialReasons) { Write-Err "  - $r" }
	foreach ($i in $script:configIssues) { Write-Err "  - $i" }
	Write-Warn "已完成的组件：代码/依赖/MCP 文件/店铺配置/浏览器脚本。"
	Write-Warn "未完成项处理：以管理员运行 scripts/register-services.ps1 补注册服务；按上方提示补齐配置后再验收。"
	Write-Err "========================================================"
	exit 1
}

Write-Host ""
Write-Host @"
========================================
  3C Helper Windows 安装完成（完整）！
========================================

常用操作：
  • 启动服务:   Start-Service pi-reactor; Start-Service 3c-helper-bot
  • 停止服务:   Stop-Service pi-reactor; Stop-Service 3c-helper-bot
  • 查看状态:   ~/.pi/agent/npm/node_modules/.bin/pi-reactor status
  • 查看日志:   Get-Content $PROJECT_DIR\logs\daemon-stderr.log -Tail 50
  • 启动浏览器: powershell -File $PROJECT_DIR\ops\.state\start-canary.ps1
  • 升级:       powershell -File $PROJECT_DIR\scripts\update.ps1
  • Telegram:   直接给 bot 发消息即可（如「更新趋势」「采集 20」）

提示: pi-reactor 命令不在系统 PATH，需写完整路径（如上），
或将其加入 PATH：$env:USERPROFILE\.pi\agent\npm\node_modules\.bin

日志目录: $PROJECT_DIR\logs\
项目目录: $PROJECT_DIR
店铺配置: config\stores.local.json（不入库；仓库 stores.json 仅为示例模板）

========================================
"@ -ForegroundColor Green
exit 0

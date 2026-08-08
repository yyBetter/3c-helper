# Windows 部署设计（WINDOWS-DESIGN）

> 3C Helper 在 Windows 上的部署方案。Mac 已验证，Windows 待真机验收。
> 原则：软件层适配 Windows，数据层与业务层完全不变。
>
> **代码跨平台化已完成（2026-08-07）**：bot/bridge.js + progress-notify.js 已改为 `os.homedir()` + `path.join()`，无硬编码路径。
> **安装脚本已完成**：`scripts/install.ps1`（一键）+ `scripts/register-services.ps1`（服务注册）。

## 1. 组件图（Windows 版）

```
┌─ 用户层：Telegram（与 Mac 完全相同）──────────────┐
├─ 软件层（Windows 适配点）                          │
│  ① pi 本体       → 需要 bash 环境（Git Bash 推荐） │
│  ② pi-reactor    → socket 走 named pipe（需实测）  │
│                  → 服务管理：NSSM / WinSW          │
│  ③ bot 桥/扩展   → 跨平台路径（os.homedir()）       │
│  ④ Chrome Canary → Windows 路径 + 调试启动         │
│  ⑤ install.ps1   → 一键安装脚本                    │
├─ 数据层（不变）────────────────────────────────────┤
│  %USERPROFILE%\.pi-reactor · .pi\agent · 项目目录   │
└─ 业务层（不变）：店小秘/52HQB/1688/登录态            │
```

## 2. 各组件 Windows 方案

### 2.1 bash 环境（pi 硬要求）

- pi 官方支持 Windows（docs/windows.md），但**要求 bash.exe 在 PATH**
- 推荐：**Git Bash**（随 Git for Windows 安装，最轻量）
- 备选：WSL（完整但重）；MSYS2
- 安装：`winget install Git.Git` 或官网安装包

### 2.2 pi-reactor daemon（服务管理）

- **socket**：pi-reactor 用 `daemon.sock`（Unix socket）——Node 22 在 Windows 自动映射 **named pipe**（Win10 1803+ 支持 AF_UNIX），预计可用，**真机必须实测**
- **服务管理**：pi-reactor 只提供 systemd/launchd 定义 → Windows 用：
  - **NSSM**（推荐）：`nssm install pi-reactor "powershell.exe" "-File <ops\.state\start-daemon.ps1>"`——开机自启 + 崩溃重启 + 日志；daemon wrapper 带每日 token cap（--daily-token-cap 300000000，与 Mac 一致）
  - **安全（2026-08-08 定稿）**：服务以**受限 Windows 用户**运行（nssm ObjectName = `[WindowsIdentity]::GetCurrent().Name` 完整 DOMAIN\User，**v0.2.1：仅支持当前部署用户**，拒绝其他身份——wrapper/HOME/CLI 均绑定当前 profile）；**禁止默认 LocalSystem** 运行项目代码（Agent/普通用户可改代码 → 权限提升面）。密码提示/注册在**短生命周期子进程 register-services.ps1** 内完成（install.ps1 委托调用）：明文密码只短暂存在于该子进程托管堆（无法真正清零，已如实说明），注册完成后子进程立即退出，绝不落盘/落日志/写配置。未提供密码 → fail closed，不注册服务
  - 或 **WinSW**（XML 配置的服务包装器）；或任务计划程序（schtasks，无崩溃重启，不推荐）

### 2.3 bot 桥 + 扩展（✅ 代码已跨平台化）

- ✅ `bot/bridge.js`：已改为 `os.homedir()` + `path.join()`，PROJECT 从 `__dirname` 推导，session 目录动态探测+扫描兜底。**执行方式（2026-08-08 定稿）**：不再 `execFile` 直跑 `.cmd`（CreateProcess 无法执行批处理，cmd.exe /c 会按换行拆行截断多行 --task 并引入注入面）——统一用 `process.execPath` 直接运行 `pi-reactor/dist/cli.js`，参数数组原样传递（无 shell 无注入）；bash 调用无 shell 直连 bash.exe（Git Bash）
- ✅ `extensions/progress-notify.js`：三处 `process.env.HOME` 已改为 `os.homedir()` + `path.join()`
- ✅ `extensions/inspect-images.js`：原生已用 `os.homedir()` + `path.join()`（无需改）
- bot 桥常驻：NSSM 注册（同 daemon）

### 2.4 Chrome Canary（工作浏览器）

- 路径：`%LOCALAPPDATA%\Google\Chrome Canary\Application\chrome.exe`
- 启动参数（同 Mac）：`--remote-debugging-port=9222 --remote-allow-origins=* --user-data-dir=C:\Users\<user>\.chrome-agent`
- 店小秘助手扩展：Canary 商店安装一次（登录态持久）

### 2.5 安装脚本（install.ps1）

```powershell
# 1. 前置检查/安装（winget）：Node 22+ · Git for Windows · Chrome Canary · NSSM（必需依赖失败即非零退出）
# 2. npm install -g pi && pi install npm:pi-reactor + pi-browser-use + pi-mcp-adapter
# 2b. 校验 MCP 三件套 + release-manifest；强制 node scripts/init.mjs 配置店铺并做占位门禁
# 3. git clone 3c-helper 项目
# 4. 启动 Canary（调试模式 + 专用目录）
# 5. 初始化：reactor agent/sink/secret（bot token/chatId）
# 6. NSSM 注册两个服务：pi-reactor daemon + bot 桥
# 7. 提示用户登录店小秘/52HQB/1688
# 8. 试跑验证：趋势 → 采集 → 认领编辑
```

### 2.6 其他

- cron 调度：pi-reactor 内部（croner），**与系统无关** ✅ 无需适配
- 编码：**脚本文件以 UTF-8 BOM 保存**（PS 5.1 无 BOM 按 ANSI 解析 → 中文乱码）；运行时 `[Console]::OutputEncoding` 切 UTF-8；生成文件用 `Set-Content -Encoding UTF8`；中文路径 NTFS 原生支持
- 凭证：`/reactor secret` 机制不变（0600 → Windows ACL）

## 3. 与 Mac 的差异对照

| 项 | Mac | Windows |
|---|---|---|
| bash | 自带 | Git Bash（需装） |
| daemon 服务 | launchd | NSSM/WinSW |
| socket | Unix socket | named pipe（实测） |
| Canary 路径 | /Applications/... | %LOCALAPPDATA%\... |
| 用户目录 | /Users/<user> | C:\Users\<user> |
| 安装 | install.sh | install.ps1 |

## 4. 实测清单（真机验收）

> 代码跨平台化 + 安装脚本已完成，以下为 Windows 真机需逐项验证的清单。

### 4.1 基础环境
- [ ] `scripts/install.ps1` 以管理员身份执行无致命错误
- [ ] Git Bash 在 PATH（`bash --version` 可用）
- [ ] Node.js 22+ 安装确认（`node --version`）
- [ ] pi 命令可用（`pi --version`）
- [ ] pi-reactor 扩展已安装（`pi-reactor status`）

### 4.2 pi-reactor 连通
- [ ] pi-reactor daemon 启动成功（NSSM 服务或手动 `pi-reactor serve`）
- [ ] **named pipe 连通**（daemon socket 在 Windows 自动映射 AF_UNIX）
- [ ] `pi-reactor status` 返回队列信息（非 connection error）
- [ ] `pi-reactor emit` 能触发任务

### 4.3 pi Agent 链路
- [ ] AGENTS.md 能被 pi 加载（bash 环境正常）
- [ ] pi-browser-use 扩展能启动浏览器
- [ ] browser_* 工具可用（take_snapshot / click / fill）
- [ ] progress_notify + inspect_images 扩展注册成功

### 4.4 Chrome Canary
- [ ] Canary 调试端口 9222 可连接（`curl localhost:9222/json/version`）
- [ ] 店小秘助手扩展安装并可注入按钮
- [ ] 店小秘/52HQB/1688 登录态持久（重启浏览器后保持）

### 4.5 服务管理
- [ ] NSSM 服务开机自启（重启后 pi-reactor + bot bridge 自动运行）
- [ ] bot bridge 长轮询正常（Telegram 发消息有回复）
- [ ] 服务崩溃后自动重启（kill 进程后观察 NSSM 恢复）

### 4.6 全链路
- [ ] 中文路径/UTF-8 全链路（报告内容无乱码）
- [ ] Telegram 发「进度」能读到 session 日志（session 目录探测生效）
- [ ] 试跑任务（更新趋势 或 采集 5）能完成并推送 Telegram 报告

## 5. 工作量

| 任务 | 量 | 状态 |
|---|---|---|---|
| 代码跨平台化（bot 桥/扩展路径） | ~30 分钟 | ✅ 已完成 |
| install.ps1 + register-services.ps1 | ~2 小时 | ✅ 已完成 + 修复（2026-08-08 七处 bug，见 DEPLOYMENT-WINDOWS.md §1.3） |
| update.ps1 一键升级 | ~1 小时 | ✅ 已完成（2026-08-08，git tag 升级/回滚） |
| 真机验收（含踩坑修复） | 1 天 | ⏳ 待执行（清单见 §4 + DEPLOYMENT-WINDOWS.md 阶段 3/4） |
| 用户文档（Windows 版使用说明） | 随部署包 | 📝 install.ps1 内含指引 |

## 6. Windows 部署快速指引

```powershell
# 1. 以管理员身份运行安装脚本
powershell -ExecutionPolicy Bypass -File scripts\install.ps1

# 2. 如果安装时未注册服务（非管理员），后续补注册
powershell -ExecutionPolicy Bypass -File scripts\register-services.ps1

# 3. 启动工作浏览器并登录
powershell -ExecutionPolicy Bypass -File scripts\start-canary.ps1

# 4. 通过 Telegram 发「进度」测试连通性
```

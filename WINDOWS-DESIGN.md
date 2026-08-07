# Windows 部署设计（WINDOWS-DESIGN）

> 3C Helper 在 Windows 上的部署方案。Mac 已验证，Windows 待真机验收。
> 原则：软件层适配 Windows，数据层与业务层完全不变。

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
  - **NSSM**（推荐）：`nssm install pi-reactor "node" "C:\...\pi-reactor serve"`——开机自启 + 崩溃重启 + 日志
  - 或 **WinSW**（XML 配置的服务包装器）
  - 或任务计划程序（schtasks，无崩溃重启，不推荐）

### 2.3 bot 桥 + 扩展（代码跨平台化）

- `bot/bridge.js` + `extensions/*.js` 硬编码了 `/Users/shawn/...` 和 `process.env.HOME`
  → 改造为 `os.homedir()` + `process.cwd()`/配置项（**不依赖系统，Mac 上同样运行**）
- bot 桥常驻：NSSM 注册（同 daemon）

### 2.4 Chrome Canary（工作浏览器）

- 路径：`%LOCALAPPDATA%\Google\Chrome Canary\Application\chrome.exe`
- 启动参数（同 Mac）：`--remote-debugging-port=9222 --remote-allow-origins=* --user-data-dir=C:\Users\<user>\.chrome-agent`
- 店小秘助手扩展：Canary 商店安装一次（登录态持久）

### 2.5 安装脚本（install.ps1）

```powershell
# 1. 前置检查/安装（winget）：Node 22.19+ · Git for Windows · Chrome Canary · NSSM
# 2. npm install -g pi && pi install npm:pi-reactor
# 3. git clone 3c-helper 项目
# 4. 启动 Canary（调试模式 + 专用目录）
# 5. 初始化：reactor agent/sink/secret（bot token/chatId）
# 6. NSSM 注册两个服务：pi-reactor daemon + bot 桥
# 7. 提示用户登录店小秘/52HQB/1688
# 8. 试跑验证：趋势 → 采集 → 认领编辑
```

### 2.6 其他

- cron 调度：pi-reactor 内部（croner），**与系统无关** ✅ 无需适配
- 编码：PowerShell 脚本 `chcp 65001`；文件 UTF-8；中文路径 NTFS 原生支持
- 凭证：`/reactor secret` 机制不变（0600 → Windows ACL）

## 3. 与 Mac 的差异对照

| 项 | Mac | Windows |
|---|---|---|
| bash | 自带 | Git Bash（需装） |
| daemon 服务 | launchd | NSSM/WinSW |
| socket | Unix socket | named pipe（实测） |
| Canary 路径 | /Applications/... | %LOCALAPPDATA%\... |
| 用户目录 | /Users/xx | C:\Users\xx |
| 安装 | install.sh | install.ps1 |

## 4. 实测清单（真机验收）

- [ ] pi-reactor named pipe 连通（daemon 启停/emit/通知）
- [ ] pi + Git Bash 完整链路（AGENTS.md 加载/扩展/浏览器工具）
- [ ] NSSM 服务：开机自启/崩溃重启/日志
- [ ] Canary 调试端口 + 店小秘助手扩展（Windows）
- [ ] bot 桥长轮询 + 回调（Windows）
- [ ] 中文路径/UTF-8 全链路
- [ ] 登录态持久（店小秘/52HQB/1688）

## 5. 工作量

| 任务 | 量 |
|---|---|
| 代码跨平台化（bot 桥/扩展路径） | ~30 分钟 |
| install.ps1 | ~2 小时 |
| 真机验收（含踩坑修复） | 1 天 |
| 用户文档（Windows 版使用说明） | 随部署包 |

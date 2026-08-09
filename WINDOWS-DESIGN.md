# Windows 部署设计（WINDOWS-DESIGN · 设计态/待真机验证）

> ⚠️ **设计态文档**：以下内容为「把 3C Helper 从 Mac 迁移到 Windows 跑在 WorkBuddy 下」的设计草案，**未经 Windows 真机验证**。Mac 是当前唯一验证环境。
> 原则：软件层适配 Windows，数据层与业务层完全不变。
> 相比 pi 时代，WorkBuddy 下 Windows 部署**大幅简化**——没有 pi 运行时、没有 NSSM 守护、没有 bot 桥进程，只剩 Node + Google Chrome + WorkBuddy 桌面 App。

## 1. 组件图（Windows 版 · 设计态）

```
┌─ 用户层：飞书（与 Mac 完全相同）──────────────────┐
├─ 软件层（Windows 适配点）                          │
│  ① WorkBuddy 桌面 App → 定时自动化（飞书轮询/每日趋势）│
│  ② MCP server        → mcp/index.js（纯 node: 内置，零外部依赖，跨平台）│
│  ③ Google Chrome     → Windows 路径 + 调试启动      │
│  ④ Node.js 22+       → 运行 mcp/index.js / lib / scripts│
├─ 数据层（不变）────────────────────────────────────┤
│  %USERPROFILE%\.workbuddy · 项目目录 · config/feishu.local.json │
└─ 业务层（不变）：店小秘/52HQB/1688/登录态            │
```

**与 pi 时代的本质差异**：
- ❌ 无 `pi-reactor` 守护进程（named pipe / NSSM 服务全不需要）
- ❌ 无 `bot/bridge.js` 长轮询进程（飞书轮询由 WorkBuddy 自动化承担）
- ❌ 无 `ops/` 脚本（preflight/watchdog 自愈逻辑被 MCP 工具内置写后验证取代）
- ✅ 常驻要求降级为「WorkBuddy 桌面 App 保持登录运行」（24/7 无人值守 = 让 App 一直开着）

## 2. 各组件 Windows 方案（设计态）

### 2.1 运行环境

- **Node.js 22+**：`winget install -e --id OpenJS.NodeJS.LTS`；`mcp/index.js` 只用 `node:` 内置模块 + 本地 `lib/`，**新电脑不需要 `npm install` 项目依赖**
- **Git for Windows（可选）**：仅当需要从源码 clone / 跑 bash 类脚本时需要；纯运行不强制
- **WorkBuddy 桌面 App**：Windows 版，登录同一账号，导入本项目

### 2.2 MCP server（跨平台无障碍）

- `mcp/index.js` 纯 Node、`node:` 内置 + 本地 `lib/`，**无平台相关代码**（路径全用 `path.join()` / `os.homedir()`）
- 注册在用户级 **`~/.workbuddy/mcp.json`**（无前导点；`.mcp.json` 是 WorkBuddy connector-proxy 聚合文件，勿动）
- ⚠️ **"Mac/Windows 同一份配置"结论已失效（2026-08-09 复核）**：当前实际注册用的是**绝对路径**（`args: [<项目绝对路径>/mcp/index.js]` + `cwd: <项目绝对路径>`），换机必须改路径。原 `cwd: "."` + 相对路径方案是 pi-mcp-adapter 时代验证的，WorkBuddy 下未验证
- Chrome CDP 连接 `localhost:9222`，profile 路径需按 Windows 调整（见 §2.4）

### 2.3 飞书触发（WorkBuddy 自动化）

- **飞书轮询自动化**：`FREQ=HOURLY;INTERVAL=1`（WorkBuddy RRULE 无 MINUTELY，故为每小时一次，非实时）。游标 `feishu-trigger-state.json` 原子写入（`.tmp` → `mv`）
- **每日趋势自动化**：`FREQ=DAILY;BYHOUR=9;BYMINUTE=0`
- 紧急任务：直接在 WorkBuddy 对话发指令（不受单批 ≤10 上限，已验证 60 件/批）
- 白名单：`config/feishu.local.json` 的 openId 列表，未授权消息忽略

### 2.4 Google Chrome（工作浏览器）

- 路径：`%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe`
- 启动参数（同 Mac）：`--remote-debugging-port=9222 --remote-allow-origins=* --user-data-dir=C:\Users\<user>\.chrome-work`
- **⚠️ profile 迁移坑**：Mac 的 `~/.chrome-work` 不能直接拷到 Windows（内含平台相关缓存/偏好）。新机部署 = 全新重登店小秘/52HQB/1688 + 安装店小秘助手扩展。启动参数 `--user-data-dir` 需指向 Windows 目录（见 ensure-work-browser skill）
- 店小秘助手扩展：Chrome 商店安装一次（登录态持久）

### 2.5 凭证（走安全通道，不进仓库）

| 配置 | 位置 |
|---|---|
| 飞书 openId 白名单 / bot 身份 | `config/feishu.local.json`（ignored 本地实例） |
| 浏览器登录态 | `C:\Users\<user>\.chrome-work`（Chrome profile，全新重登） |
| 店铺配置 | `config/stores.local.json`（init.mjs 生成，ignored） |

## 3. 与 Mac 的差异对照（设计态）

| 项 | Mac | Windows |
|---|---|---|
| 运行时 | WorkBuddy 桌面 App | WorkBuddy 桌面 App（同） |
| 常驻 | App 保持运行 | App 保持运行（同） |
| Chrome 路径 | /Applications/... | %LOCALAPPDATA%\... |
| 用户目录 | /Users/<user> | C:\Users\<user> |
| 无头依赖 | 无（仅有头 Chrome + CDP） | 无（同） |

> 核心结论：**WorkBuddy 下 Mac/Windows 几乎无差异**，真正要处理的只有 Chrome profile 路径 + 启动脚本（.ps1 替代 .sh，若有）。

## 4. 已知坑点（跨平台，必看）

> 这些坑点在 pi 时代已暴露，WorkBuddy 下仍适用（尤其是 path / encoding / Chrome profile）。

1. **PowerShell 编码（BOM）**：若有 `.ps1` 辅助脚本，必须以 **UTF-8 BOM** 保存（PS 5.1 无 BOM 按 ANSI 解析 → 中文乱码）；运行时 `[Console]::OutputEncoding` 切 UTF-8；生成文件用 `Set-Content -Encoding UTF8`。
2. **路径分隔 / 硬编码 `/tmp/`**：所有 SOP/脚本里的 `/tmp/` 必须改相对 `tmp/`（项目目录下，`.gitignore` 已有规则）；Agent 在 Windows 上解析 `/tmp/` 为 `\tmp\` 常不存在 → 写入失败。全局 `grep -rn "/tmp/" knowledge/` 应仅剩历史说明，无操作指令。
3. **Chrome profile 不能跨平台直拷**：Mac `~/.chrome-work` 含平台相关缓存，Windows 必须全新重登。
4. **中文路径**：NTFS 原生支持中文路径，但尽量避免把项目放在含空格/特殊字符的目录；`mcp/index.js` 的 profile/cwd 解析已用 `path.join()` 兜底。
5. **9222 端口占用**：Chrome 调试端口若被占用，启动参数换端口需同步改 `mcp/index.js` 的连接地址。

## 5. 真机验收清单（设计态，待执行）

- [ ] WorkBuddy Windows 版能加载本项目 + 注册 `3c-helper` MCP（14 工具）
- [ ] `curl localhost:9222/json/version` 返回 Browser 字段（Chrome 调试端口通）
- [ ] 店小秘/52HQB/1688 登录态持久（重启浏览器后保持）
- [ ] 飞书轮询自动化每小时触发、能读 `feishu-trigger-state.json` 游标且原子写无残留
- [ ] 试跑 `采集 3` → 回读店小秘未认领 +3；`认领编辑 1` → 草稿箱 1 件（A 前缀）
- [ ] 中文报告内容无乱码（验证 PS/编码坑点已规避）

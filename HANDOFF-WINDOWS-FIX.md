# Windows 已知坑点与修复经验（设计态/待验证）

> ⚠️ **设计态文档**：原「Windows 部署问题修复交接」针对 pi 时代的 `bot/bridge.js` / `ops/` 脚本，这些文件已在 2026-08-09 迁移（飞书 + WorkBuddy）中删除。
> 本文件保留**跨时代仍成立的坑点**与修复经验，供 Windows 真机部署（WorkBuddy 下）参考。未经 Windows 真机验证，验证后回填。

---

## 背景

Mac 已验证运行（60 件全链路通过）。Windows 部署设计见 `WINDOWS-DESIGN.md` / `DEPLOYMENT-WINDOWS.md`。WorkBuddy 下 Windows 比 pi 时代简单：无 pi 运行时、无 NSSM 守护、无 bot 桥进程。以下坑点在 pi 时代暴露，WorkBuddy 下仍适用。

**修复原则**：
- 只改必须改的，不做无关重构
- 知识库/SOP 用跨平台表述，不写死任何 OS 路径
- 每个坑点标明文件/位置，方便定位

---

## 跨平台坑点（仍成立）

### K1 · SOP 硬编码 `/tmp/` 路径 → Windows 写入失败

**文件**: `knowledge/defaults/sops/edit-template.md` 等 SOP
**问题**：SOP 中引用 `/tmp/edit_batch.js`、`/tmp/batch_read.json`。Windows 上 Node 把 `/tmp/` 解析为 `\tmp\`（常不存在）→ 写入失败。
**修复**：全局改为相对 `tmp/`（项目目录下，`.gitignore` 已有 `tmp/`）。
**验证**：
```bash
grep -rn "/tmp/" knowledge/ --include="*.md"
# 修复后应为空或仅剩历史说明（不作为操作指令）
```

### K2 · PowerShell 脚本须 UTF-8 BOM（若有 .ps1 辅助脚本）

**场景**：WorkBuddy 下若新增 `.ps1` 部署/辅助脚本。
**问题**：PS 5.1 无 BOM 按 ANSI 解析 → 中文乱码；`?.` 等 PS7-only 语法在 5.1 报错。
**修复**：脚本以 **UTF-8 BOM** 保存；运行时 `[Console]::OutputEncoding` 切 UTF-8；生成文件用 `Set-Content -Encoding UTF8`；避免 PS7-only 语法或显式要求 PS 7+。
**验证**：`powershell -Command "Get-Content <file> -Encoding Byte | Select-Object -First 3"` 确认前 3 字节为 `EF BB BF`。

### K3 · Chrome profile 不能跨平台直拷

**问题**：Mac `~/.chrome-agent` 含平台相关缓存/偏好，直接拷到 Windows 会登录态异常。
**修复**：Windows 全新重登店小秘/52HQB/1688 + 重装店小秘助手扩展。`mcp/index.js` 的 profile 路径常量需指向 Windows 目录（`C:\Users\<user>\.chrome-agent`）。
**验证**：重启 Canary 后登录态保持，9222 可连。

### K4 · Session / 临时目录编码

**问题**：项目路径含中文或空格时，路径编码可能与 Agent 内部假设的格式不一致，导致状态文件读写错位。
**修复**：`mcp/index.js` / `lib/` 全部用 `path.join()` + `os.homedir()` 构造路径；项目尽量放在无空格/特殊字符目录。

### K5 · 9222 端口冲突

**问题**：Canary 调试端口若被占用，CDP 连接失败，整条链路瘫痪。
**修复**：换端口需同步改 `mcp/index.js` 连接地址；启动前 `netstat -ano | findstr 9222` 确认空闲。

---

## 不需要改的部分（迁移后已无）

| 原 pi 时代项 | 现状 |
|---|---|
| `bot/bridge.js` `exec` 的 `shell:true` / `.cmd` 多行截断 | 已删除（无 bot 桥） |
| `ops/watchdog.sh` 依赖 python3/pgrep | 已删除（无 ops/） |
| NSSM 守护 / launchd plist PATH 缺失 | 已删除（无守护进程） |
| `install.ps1` / `register-services.ps1` / `update.ps1` | 已删除（WorkBuddy 下无需服务注册） |

---

## 修复检查清单（真机验证时回填）

- [ ] **K1**: 全局 grep `/tmp/` 仅剩历史说明，无操作指令
- [ ] **K2**: 若有 .ps1 脚本，UTF-8 BOM + 无 PS7-only 语法
- [ ] **K3**: Windows 全新重登，profile 路径正确
- [ ] **K4**: 中文/空格路径下状态文件读写正常
- [ ] **K5**: 9222 端口空闲，CDP 连通

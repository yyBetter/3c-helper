# Windows 部署方案（设计态/待真机验证）

> ⚠️ **设计态文档**：本文档为「在 Windows 上把 3C Helper 跑在 WorkBuddy 下」的部署草案，**未经 Windows 真机验证**。当前唯一验证环境是 Mac（2026-08-09 迁移后）。
> 配套：`WINDOWS-DESIGN.md`（架构设计）、`docs/客户使用说明.md`（交付教学手册）。

---

## 一、与 pi 时代的部署差异（关键认知）

| 维度 | pi 时代（已删除） | WorkBuddy 时代（当前） |
|---|---|---|
| 运行时 | pi + pi-reactor 守护（NSSM 服务 / launchd） | WorkBuddy 桌面 App（保持登录运行） |
| 触发 | Telegram bot 桥长轮询 | 飞书轮询自动化（每小时）+ 每日趋势自动化 |
| 部署脚本 | install.ps1 / register-services.ps1 / update.ps1 + ops/*.sh | **无**——仅需装 Node + Chrome + WorkBuddy，注册 MCP，登录飞书 |
| 自愈 | watchdog.sh / preflight.sh | MCP 工具内置写后验证；Chrome 挂了手动重启 Canary |
| 凭证 | ~/.pi-reactor 等 | config/feishu.local.json + Chrome profile |

**结论**：WorkBuddy 下 Windows 部署比 pi 时代简单一个数量级——没有守护进程、没有服务注册、没有 pi 运行时。核心只是「装三样东西 + 注册 MCP + 登录」。

---

## 二、新电脑现场部署方案（设计态）

### 阶段 0｜交付准备（Mac 侧 / 已具备）

1. ✅ 代码已迁移到飞书 + WorkBuddy（无 pi/Telegram 残留），`node scripts/check.mjs` 10/10 通过
2. ✅ 交付教学手册 `docs/客户使用说明.md`（飞书指令表/报告解读/FAQ）
3. 凭证（密码管理器）：飞书 openId 白名单值、店小秘/52HQB/1688 账号密码

### 阶段 1｜新电脑：环境安装

```powershell
# 管理员 PowerShell
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
# 安装 WorkBuddy 桌面 App（Windows 版），登录同一账号，导入本项目
# 安装 Google Chrome Canary（店小秘助手扩展 + 调试端口用）
```

### 阶段 2｜MCP 注册 + 登录态

1. 在 WorkBuddy 注册用户级 MCP：**`~/.workbuddy/mcp.json`**（无前导点）加入 `3c-helper` server。
   - ⚠️ **不要写进 `~/.workbuddy/.mcp.json`**（有前导点）——那是 WorkBuddy 自己的 connector-proxy 聚合文件，改了 MCP 不生效还可能破坏连接器代理
   - ⚠️ **路径需按本机改**：当前 Mac 侧是绝对路径（`command: node` + `args: [<项目>/mcp/index.js]` + `cwd: <项目>` + `requestTimeoutMs: 120000`）。Windows 机需替换为该机实际路径，**不是"同一份配置直接拷"**
2. 启动 Chrome Canary（调试模式）：
   ```
   "%LOCALAPPDATA%\Google\Chrome Canary\Application\chrome.exe" --remote-debugging-port=9222 --remote-allow-origins=* --user-data-dir=C:\Users\<你>\.chrome-agent
   ```
3. 登录店小秘 / 52HQB / 1688 + 安装店小秘助手扩展（**全新重登，不要拷 Mac 的 profile**）
4. 配置 `config/feishu.local.json`（openId 白名单，ignored 本地实例）；`node scripts/init.mjs` 生成 `config/stores.local.json` 并做占位门禁

### 阶段 3｜连通性验收

| 验收项 | 命令/方法 |
|---|---|
| MCP 工具 | WorkBuddy 内 `mcp({server:'3c-helper'})` 列出 14 工具 |
| 浏览器 | `curl localhost:9222/json/version` 返回 Browser 字段 |
| 飞书触发 | 飞书发「系统」类健康检查（或等整点轮询）；发「更新趋势」收报告 |

### 阶段 4｜全链路试跑（小步验证）

0. 预检：飞书发「更新趋势」→ 收报告（最轻量，验链路 + 汇报通道）
1. 发「采集 3」→ 回读店小秘未认领 +3（确认 `dxm_*` 工具调用成功）
2. 发「认领编辑 1」→ 回读草稿箱 1 件（A 前缀）
3. 通过则部署完成；失败按 `experience.md` / `HANDOFF.md` 故障排查节处理（Windows 特有见 WINDOWS-DESIGN §4 坑点）

---

## 三、升级方案（极简）

- 3C Helper = 知识库（AGENTS.md/editing_rules/sops）+ `mcp/index.js` + `lib/` + `scripts/` 的混合体。git 仓库天然全量同步，单租户交付（每台客户机一个实例）。
- 升级 = `git pull`（或重新导入项目）+ 必要时重新加载 MCP。无 NSSM/launchd 服务要重启，无 pi 运行时要重装。
- 版本规则 semver，`release-manifest.json` 记录精确版本（MCP server / package.json 口径一致 = 0.2.1）。

---

## 四、出发前清单（检查表）

- [ ] Node 22+ / Git / WorkBuddy / Chrome Canary 安装确认
- [ ] `~/.workbuddy/mcp.json` 含 `3c-helper`（**路径按本机改**，非跨平台同一份）
- [ ] 店小秘/52HQB/1688 账号密码 + 店小秘助手扩展确认
- [ ] 飞书 openId 白名单备好（config/feishu.local.json）
- [ ] `WINDOWS-DESIGN.md` §4 验收清单存手机/打印

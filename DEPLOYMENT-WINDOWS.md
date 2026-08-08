# Windows 部署方案（v0.2.1 交付版，2026-08-08 二轮修复）

> 本文档 = 部署前体检结论 + 现场执行方案 + 长期升级方案。v0.2.1 起为**首个安全升级基线**（含 MCP 工具 13 个 + 交付前检查二轮修复）；旧 v0.2.0 tag 保留但**不作为可直接回滚目标**（缺本批修复，update.ps1 按契约拒绝）。
> 配套：`WINDOWS-DESIGN.md`（架构设计）、`scripts/install.ps1`（一键安装，含 MCP 配置）、`docs/客户使用说明.md`（交付教学手册）、`scripts/update.ps1`（一键升级）。

---

## 一、代码逻辑环境体检结论

### 1.1 已就绪（无需再动）

| 项 | 状态 |
|---|---|
| 项目零第三方 npm 依赖 | ✅ bridge.js / 两个扩展只用 `node:` 内置模块 + 本地 format.js → **新电脑部署不需要 npm install 项目依赖** |
| bot 桥 + 扩展跨平台化 | ✅ `os.homedir()` + `path.join()`，无硬编码路径 |
| GitHub 远程仓库 | ✅ `origin = github.com/yyBetter/3c-helper`（tag v0.1.0/v0.2.0/v0.2.1 路线）——升级通道已具备 |
| **MCP server（v0.2.0 新增）** | ✅ `mcp/index.js` + `lib/telegram-notify.js` + `.mcp.json` 全部入库；`.mcp.json` 用相对路径（`args: ["mcp/index.js"] + cwd: "."`），依赖 agent 以项目目录为 cwd（reactor `--cwd $PROJECT_DIR` 保证）；pi-mcp-adapter 由 install.ps1 2b 节安装 |
| .gitignore 数据隔离 | ✅ reports.md / current_task.json / knowledge/local/ / 凭证 均不入库 → **客户机 git clone 不会带业务数据**；experience.md 入库（经验随版本同步） |
| pi 官方 Windows 支持 | ✅ 只需 bash（Git Bash），`docs/windows.md` 确认 |
| install.ps1 骨架 | ✅ 环境检查/winget 安装/NSSM 服务/登录提示/试跑 结构齐全 |
| 依赖关系核实 | ✅ pi-reactor CLI：`agent add --cwd --model --extension --max-duration --thinking-level` / `sink add --kind telegram --chat-id` / `secret set <name> <field>`（stdin 读值）/ `emit --agent --task --notify` |

### 1.2 需随部署迁移的配置（凭证，走安全通道）

| 配置 | Mac 位置 | Windows 位置 |
|---|---|---|
| opencode-go API key | `~/.pi/agent/auth.json` → `{"opencode-go": {"type": "api_key", "key": ...}}` | 同结构（部署时手配，不写进脚本） |
| Telegram bot token | `~/.pi-reactor/credentials.json` → `telegram.botToken` | `pi-reactor secret set telegram botToken`（stdin） |
| Telegram sink chatId | `~/.pi-reactor/sinks.json` | `pi-reactor sink add telegram --kind telegram --chat-id <你的chatId>`（值不入库，示例用占位） |
| 浏览器登录态 | `~/.chrome-agent/`（Canary profile） | **全新重登**（店小秘/52HQB/1688 + 店小秘助手扩展） |
| 模型 provider（opencode-go） | pi 内置 + `~/.pi/agent/models-store.json` 自动拉取模型列表 | **只需 auth.json 的 API key**（上方第一行），无需迁移 models.json/models-store.json；真机验证 `pi` 能列出 deepseek-v4-flash 即可 |

### 1.3 ✅ 已修复的 bug（2026-08-08 上午完成，含代码检查新增发现）

> 以下均为代码检查发现的硬伤，已全部修复并提交；`scripts/update.ps1` 新增。

- ✅ **P0-1｜reactor 配置命令语法**：install.ps1 从 JSON 传参改为 CLI flags（`secret set` stdin 两参数 / `sink add --kind telegram --chat-id` / `agent add --cwd --model --extension --max-duration 2h --thinking-level medium`），并统一用探测到的 `.cmd` 路径调用
- ✅ **P0-2｜daemon 启动包装脚本**：改指 `pi-reactor.cmd`（PowerShell `&` 不解析 PATHEXT）；`start-daemon.ps1`/`start-bridge.ps1` 由 NSSM 调用
- ✅ **P0-3｜漏装 pi-browser-use**：install.ps1 已加 `pi install npm:@amaster.ai/pi-browser-use`
- ✅ **P1-4｜Canary winget ID**：`Google.ChromeCanary` → `Google.Chrome.Canary`（web 验证）
- ✅ **P1-5｜preflight.sh 依赖 python3**：错误分支改 `node -e` 输出 JSON（已验证输出正确）
- ✅ **P0-6（检查时新增发现）｜NSSM LocalSystem 环境坑**：NSSM 服务默认以 LocalSystem 运行，`USERPROFILE` 指向 systemprofile。**交付前检查定稿：服务不再以 LocalSystem 运行**——改为受限 Windows 用户（**v0.2.1：仅支持当前部署用户，nssm ObjectName = `[WindowsIdentity]::GetCurrent().Name` 完整身份**）。密码提示/注册由 install.ps1 委托**短生命周期子进程 register-services.ps1** 完成（明文密码只短暂存在于子进程托管堆——无法真正清零已如实说明——注册完成立即退出，不落盘不落日志）；未提供密码 → fail closed 跳过服务注册。wrapper 仍保留 USERPROFILE/HOME 注入作为跨用户防御
- ✅ **P0-7（检查时新增发现）｜裸 `pi-reactor` 命令不在 PATH**：install.ps1 第 7 步试跑改用 `& $reactorCmd`；完成横幅补 PATH 说明
- ✅ **新增 `scripts/update.ps1`**：一键升级（见 §3.3，部署当天直接可用）

### 1.3b ✅ v0.2.0 新增修复（2026-08-08 晚，全局诊断后）

- ✅ **M1｜.mcp.json 硬编码 macOS 绝对路径** → 改为相对路径 `mcp/index.js` + `cwd: "."`（agent cwd=项目目录时跨平台可用；已验证 pi-mcp-adapter `defaultCwd = ctx.cwd`、spawn 按 cwd 解析 args）
- ✅ **M2｜install.ps1 零 MCP 部署** → 新增 2b 节：装 `pi-mcp-adapter` + 校验 `mcp/index.js`/`lib/telegram-notify.js`/`.mcp.json` 存在 + 配置 `settings.json` 的 `pi-browser-use`（existing / localhost:9222，防止 agent 用自带 profile 丢登录态）
- ✅ **M3｜stores.json 入库矛盾** → 明确策略：仓库携带**无真实标识的示例模板** `config/stores.json`（tracked）随 clone 分发；**真实店铺配置写 `config/stores.local.json`**（ignored 本地实例，init.mjs 生成）；`.gitignore` 注释更新；install.ps1 强制 init.mjs + 占位门禁；update.ps1 dirty 检查保护客户改动；MCP 写工具（认领/编辑）校验 shopIdStr/discountId 必须属于本地配置（2026-08-08 交付前检查定稿）
- ✅ **W1｜preflight.sh Windows 自愈** → Windows 分支改用 `Get-Service/Start-Service pi-reactor`（NSSM 服务），禁止 nohup 手动拉起（防双 daemon，重演 D21 双 bridge 事故）
- ✅ **交付基线** → MCP 提交（feat/telegram-sync-optimize：13 工具 + lib/ + 滑块告警）已 fast-forward 合并 main 并推送，tag `v0.2.0`（v0.1.0 保留作历史，不含 MCP）

### 1.4 配置口径（以 Mac 现实为准）

- agent 配置：`model=opencode-go/deepseek-v4-flash`、`thinkingLevel=medium`、`maxDurationS=7200`（磁盘 agents.json；注意 `reactor_config_get` 显示 1800，与磁盘不一致——部署时统一用 `--max-duration 2h`，两边差异回头在 Mac 上对齐）
- 扩展三件套：`@amaster.ai/pi-browser-use/dist/index.js` + `extensions/progress-notify.js` + `extensions/inspect-images.js`

---

## 二、明天部署执行方案（Windows 现场）

### 阶段 0｜交付准备（Mac 侧，✅ 已完成）

1. ✅ **修复 §1.3 全部 bug**（P0-1/2/3/6/7 + P1-4/5，已提交）
2. ✅ **编写 `scripts/update.ps1`**（§3.3 逻辑已落地）
3. ✅ **打基线 tag v0.2.0**（2026-08-08 晚）：MCP 全量（13 工具 + lib/ + .mcp.json 相对路径 + 滑块告警）已合并 main 并推送 GitHub；v0.1.0 保留作历史（不含 MCP，勿用作交付基线）
4. ✅ **install.ps1 补 MCP 部署**（§1.3b M1/M2/M3/W1）：pi-mcp-adapter 安装 + 文件校验 + settings.json 配置 + preflight Windows 分支
5. ✅ **交付教学手册**：`docs/客户使用说明.md`（指令表/报告解读/FAQ/升级回滚）
6. 凭证（密码管理器/U 盘）：opencode-go API key、Telegram bot token——**别忘了带**
7. 可选：GitHub 创建 PAT（classic，repo 权限）给新电脑 clone 用；或提前在 Windows 配 SSH key 后加入账号

### 阶段 1｜新电脑：环境 + 安装

```powershell
# 管理员 PowerShell
winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
# 重启终端（PATH 生效）后：
git clone https://github.com/yyBetter/3c-helper.git C:\Users\<你>\Project\3c-helper
cd C:\Users\<你>\Project\3c-helper
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

install.ps1（修复版）会完成：Canary + NSSM 安装 → `npm i -g @earendil-works/pi-coding-agent` → `pi install npm:pi-reactor` + `pi install npm:@amaster.ai/pi-browser-use` + `pi install npm:pi-mcp-adapter` → 校验 MCP 三件套 + release-manifest → **强制运行 `node scripts/init.mjs` 配置店铺并做占位门禁**（缺失/占位 → 拒绝进入真实任务）→ 交互输入 bot token/chatId → 配置 collector agent → NSSM 注册 pi-reactor + 3c-helper-bot 两服务（**受限用户运行，禁止 LocalSystem**；daemon 带每日 token cap）→ 提示登录。

> 开发/验收检查入口（Mac 或 CI）：`npm run check`（统一检查，见 README「开发检查入口」）。

> 非管理员运行也没关系：install.ps1 会跳过 NSSM，稍后用 `scripts/register-services.ps1` 补。

### 阶段 2｜凭证 + 登录态（手动，10 分钟）

1. `~/.pi/agent/auth.json` 写入 opencode-go 条目（`{"opencode-go":{"type":"api_key","key":"..."}}`，可从 Mac 复制同结构文件）
2. 验证：`pi-reactor doctor`（版本/路径/凭证/配置一站式体检）
3. 运行 `scripts\start-canary.ps1` → 登录店小秘 / 52HQB / 1688 → 安装店小秘助手扩展（Chrome 商店）→ 登录态持久化

### 阶段 3｜服务与连通性验收（对应 WINDOWS-DESIGN §4 清单）

| 验收项 | 命令/方法 |
|---|---|
| daemon 服务 | `Get-Service pi-reactor`（Running, Automatic）|
| named pipe 连通 | `pi-reactor status` 返回队列而非 connection error |
| bot 服务 | `Get-Service 3c-helper-bot`；Telegram 发「系统」有健康检查回复 |
| 浏览器 | `curl localhost:9222/json/version` 返回 Browser 字段 |
| 崩溃自愈 | 任务管理器 kill 服务进程 → NSSM 自动拉起 |
| 重启自启 | `Restart-Computer` 后两服务自动运行 |

### 阶段 4｜全链路试跑（小步验证，不贪量）

0. 预检 MCP：Telegram 发「系统」确认环境健康；随后「采集 3」若 Agent 报告使用 `dxm_*` 工具且成功 → MCP 链路已通；若报告降级 SOP 路径，回查 install.ps1 2b 节（pi-mcp-adapter / .mcp.json / settings.json）
1. Telegram 发「更新趋势」→ 等报告（最轻量，验 Agent 链路 + 汇报通道）
2. 发「采集 3」→ 回读店小秘未认领 +3
3. 发「认领编辑 1」→ 回读草稿箱 1 件（A 前缀）
4. 通过则部署完成；失败按 `experience.md` / `HANDOFF.md` 故障排查节处理（Windows 特有项见 WINDOWS-DESIGN §4 实测清单）

---

## 三、升级方案（核心交付）

### 3.1 为什么「git 仓库 + GitHub Release 发版」是这个产品的最优解

- **产品形态决定**：3C Helper 不只是代码——它是 知识库（AGENTS.md/editing_rules/sops 地图/模板）+ 扩展 + bot 桥 + 脚本 的混合体。npm package 只能装扩展，装不了知识库和 SOP；git 仓库天然全量同步。
- **基础已具备**：远程仓库存在、.gitignore 已隔离业务数据（客户机 clone 是干净代码，不污染新实例）、experience.md 入库（经验教训随升级自动同步）。
- **单租户交付**：每个客户一台机器一个实例，git 的一对多更新方式（tag 拉取）恰好匹配。

### 3.2 发版流程（你侧，每次升级 5 分钟）

```
开发/改知识库 → 本地实测跑通 → 合并到 main → git tag v0.3.0 → git push origin main --tags
```
- 版本规则：semver。v0.2.1 = 当前交付基线（首个安全升级基线）；bug 修复 +0.0.x；功能/知识库大改 +0.x.0。升级/回滚目标必须通过 `scripts/verify-upgrade.mjs` 契约校验（tag==deliveryVersion + manifest 合法 + requires.files 齐 + MCP 要件）。
- 可选（第 2 期）：GitHub Actions workflow 自动打 tag/建 Release/附 zip 包（`git push --tags` 手动打也够用）
- **升级对象**：Windows 客户机（update.ps1）+ Mac 本机（`git pull`，现状已如此）

### 3.3 客户机一键升级 `scripts/update.ps1`（✅ 已编写，部署当天验收）

```powershell
# 已实现逻辑（2026-08-08 交付前检查加固）：
# 0. 权限检查：检测到已注册 NSSM 服务且非管理员 → 明确报错退出（重启服务需管理员，不假装成功）
# 1. 检查 git 仓库存在 + 工作区改动（有未提交改动 → 默认直接拒绝升级，避免“目标 tag + 旧本地改动”混合状态）
# 2. git fetch --tags origin
# 3. 显示 当前版本(HEAD tag) vs 目标版本（缺省 = 最新 tag），确认
# 3b. 目标版本迁移检查：必须含 .mcp.json/mcp/index.js/lib/telegram-notify.js/release-manifest.json，
#     v0.1.0 等不含 MCP 的版本禁止作为升级/回滚目标
# 4. git checkout --detach <target tag>（回滚 = -Tag 指定通过契约校验的同系列旧版本重跑；首个安全基线 0.2.1，旧 v0.2.0 不直接回滚）
# 5. 校验关键文件存在（AGENTS/bot/extensions/knowledge/install.ps1 + MCP 三件套 + release-manifest）
# 6. 重启服务（失败 → 标记失败并最终非零退出）：Restart-Service pi-reactor; Restart-Service 3c-helper-bot
# 7. 回读验证：真实 pi-reactor status 含「daemon running」（重试最长 60s，非仅 Get-Service）；失败非零退出
```
- **不动的部分**：`~/.pi-reactor/`（凭证/sink/agent 配置）、`~/.pi/agent/auth.json`、`~/.chrome-agent/`（登录态）、`config/stores.local.json`（店铺配置）——升级零影响
- **服务安全**：服务以受限 Windows 用户运行（v0.2.1 仅支持当前部署用户；install/register 时提供其密码），**禁止 LocalSystem** 运行项目代码；update.ps1/preflight.sh 检查 StartName，LocalSystem/LocalService/NetworkService → fail closed；daemon wrapper 带每日 token cap（300M）
- 可加 Telegram 通知：升级完成后 bot 推一条「已升级到 vX.Y.Z」

### 3.4 进阶选项（说明清楚，**第 1 期不做**）

| 方案 | 做法 | 评价 |
|---|---|---|
| pi package 化 | 项目根加 package.json 声明 pi 资源 → 客户机 `pi install git:github.com/yyBetter/3c-helper@v0.2.1`，升级 `pi update` | 优雅但会改 Mac 现有扩展路径引用（agents.json 绝对路径）→ 有回归风险，单租户场景收益低 |
| npm 私有包 | 发 `3c-helper` 到私有 registry | 多客户批量交付时才值得；现在过度设计 |
| Release zip 包 | GitHub Release 附项目 zip，客户机解压替换 | 无版本比对/无 git 历史，**不如 git** |

**结论**：明天用 git + tag 发版（§3.2/3.3），跑通一个升级闭环；等真有第二个客户/多实例交付需求时，再考虑 package 化（届时可把 extensions/skills 单独抽包，知识库仍走 git）。

---

## 四、明天出发前清单（检查表）

- [x] install.ps1 / register-services.ps1 全部 bug 修复（§1.3 七个，含检查新增两项）
- [x] update.ps1 已编写
- [x] `git tag v0.2.0` + push（MCP 全量基线，2026-08-08 晚）；**v0.2.1 二轮修复待打 tag（本分支不 commit/tag）**
- [x] install.ps1 MCP 部署三件套 + preflight Windows 分支 + 客户手册（§1.3b）
- [ ] opencode-go key、bot token 备好（密码管理器）
- [ ] GitHub 凭证方案（PAT 或 SSH key）确认
- [ ] WINDOWS-DESIGN.md §4 验收清单打印/存手机
- [ ] 店小秘账号密码 + 手机验证码方式确认（新浏览器首次登录可能要验证）

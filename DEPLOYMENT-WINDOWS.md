# Windows 部署方案（2026-08-08 检查版，明天执行）

> 本文档 = 部署前体检结论 + 明天现场执行方案 + 长期升级方案。
> 配套：`WINDOWS-DESIGN.md`（架构设计）、`scripts/install.ps1`（安装脚本，**含 5 个待修 bug，见 §1.3**）。

---

## 一、代码逻辑环境体检结论

### 1.1 已就绪（无需再动）

| 项 | 状态 |
|---|---|
| 项目零第三方 npm 依赖 | ✅ bridge.js / 两个扩展只用 `node:` 内置模块 + 本地 format.js → **新电脑部署不需要 npm install 项目依赖** |
| bot 桥 + 扩展跨平台化 | ✅ `os.homedir()` + `path.join()`，无硬编码路径 |
| GitHub 远程仓库 | ✅ `origin = github.com/yyBetter/3c-helper`（88 commits，无 tag）——升级通道已具备 |
| .gitignore 数据隔离 | ✅ reports.md / current_task.json / knowledge/local/ / 凭证 均不入库 → **客户机 git clone 不会带业务数据**；experience.md 入库（经验随版本同步） |
| pi 官方 Windows 支持 | ✅ 只需 bash（Git Bash），`docs/windows.md` 确认 |
| install.ps1 骨架 | ✅ 环境检查/winget 安装/NSSM 服务/登录提示/试跑 结构齐全 |
| 依赖关系核实 | ✅ pi-reactor CLI：`agent add --cwd --model --extension --max-duration --thinking-level` / `sink add --kind telegram --chat-id` / `secret set <name> <field>`（stdin 读值）/ `emit --agent --task --notify` |

### 1.2 需随部署迁移的配置（凭证，走安全通道）

| 配置 | Mac 位置 | Windows 位置 |
|---|---|---|
| opencode-go API key | `~/.pi/agent/auth.json` → `{"opencode-go": {"type": "api_key", "key": ...}}` | 同结构（部署时手配，不写进脚本） |
| Telegram bot token | `~/.pi-reactor/credentials.json` → `telegram.botToken` | `pi-reactor secret set telegram botToken`（stdin） |
| Telegram sink chatId | `~/.pi-reactor/sinks.json` | `pi-reactor sink add telegram --kind telegram --chat-id 8149146398` |
| 浏览器登录态 | `~/.chrome-agent/`（Canary profile） | **全新重登**（店小秘/52HQB/1688 + 店小秘助手扩展） |

### 1.3 ✅ 已修复的 bug（2026-08-08 上午完成，含代码检查新增发现）

> 以下均为代码检查发现的硬伤，已全部修复并提交；`scripts/update.ps1` 新增。

- ✅ **P0-1｜reactor 配置命令语法**：install.ps1 从 JSON 传参改为 CLI flags（`secret set` stdin 两参数 / `sink add --kind telegram --chat-id` / `agent add --cwd --model --extension --max-duration 2h --thinking-level medium`），并统一用探测到的 `.cmd` 路径调用
- ✅ **P0-2｜daemon 启动包装脚本**：改指 `pi-reactor.cmd`（PowerShell `&` 不解析 PATHEXT）；`start-daemon.ps1`/`start-bridge.ps1` 由 NSSM 调用
- ✅ **P0-3｜漏装 pi-browser-use**：install.ps1 已加 `pi install npm:@amaster.ai/pi-browser-use`
- ✅ **P1-4｜Canary winget ID**：`Google.ChromeCanary` → `Google.Chrome.Canary`（web 验证）
- ✅ **P1-5｜preflight.sh 依赖 python3**：错误分支改 `node -e` 输出 JSON（已验证输出正确）
- ✅ **P0-6（检查时新增发现）｜NSSM LocalSystem 环境坑**：NSSM 服务默认以 LocalSystem 运行，`USERPROFILE` 指向 systemprofile——daemon/bridge wrapper 内显式设回部署用户目录，否则 node 的 `os.homedir()` 读错，daemon 与 CLI 看到不同的 `~/.pi-reactor`。两个 wrapper 均已加 `$env:USERPROFILE`/`$env:HOME` 注入
- ✅ **P0-7（检查时新增发现）｜裸 `pi-reactor` 命令不在 PATH**：install.ps1 第 7 步试跑改用 `& $reactorCmd`；完成横幅补 PATH 说明
- ✅ **新增 `scripts/update.ps1`**：一键升级（见 §3.3，部署当天直接可用）

### 1.4 配置口径（以 Mac 现实为准）

- agent 配置：`model=opencode-go/deepseek-v4-flash`、`thinkingLevel=medium`、`maxDurationS=7200`（磁盘 agents.json；注意 `reactor_config_get` 显示 1800，与磁盘不一致——部署时统一用 `--max-duration 2h`，两边差异回头在 Mac 上对齐）
- 扩展三件套：`@amaster.ai/pi-browser-use/dist/index.js` + `extensions/progress-notify.js` + `extensions/inspect-images.js`

---

## 二、明天部署执行方案（Windows 现场）

### 阶段 0｜今天（Mac 侧，✅ 已完成）

1. ✅ **修复 §1.3 全部 bug**（P0-1/2/3/6/7 + P1-4/5，已提交）
2. ✅ **编写 `scripts/update.ps1`**（§3.3 逻辑已落地，部署当天顺手验收）
3. ✅ **打基线 tag**：`v0.1.0` 已推送到 GitHub（当前 main = 已实测通过的 60 件全链路状态）
4. 凭证（密码管理器/U 盘）：opencode-go API key、Telegram bot token——**别忘了带**
5. 可选：GitHub 创建 PAT（classic，repo 权限）给新电脑 clone 用；或提前在 Windows 配 SSH key 后加入账号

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

install.ps1（修复版）会完成：Canary + NSSM 安装 → `npm i -g @earendil-works/pi-coding-agent` → `pi install npm:pi-reactor` + `pi install npm:@amaster.ai/pi-browser-use` → 交互输入 bot token/chatId → 配置 collector agent → NSSM 注册 pi-reactor + 3c-helper-bot 两服务 → 提示登录。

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

1. Telegram 发「更新趋势」→ 等报告（最轻量，验 Agent 链路 + 汇报通道）
2. 发「采集 3」→ 回读店小秘未认领 +3
3. 发「认领编辑 1」→ 回读草稿箱 1 件（A 前缀）
4. 通过则部署完成；失败按 `experience.md` / `HANDOFF.md` 故障排查节处理

---

## 三、升级方案（核心交付）

### 3.1 为什么「git 仓库 + GitHub Release 发版」是这个产品的最优解

- **产品形态决定**：3C Helper 不只是代码——它是 知识库（AGENTS.md/editing_rules/sops 地图/模板）+ 扩展 + bot 桥 + 脚本 的混合体。npm package 只能装扩展，装不了知识库和 SOP；git 仓库天然全量同步。
- **基础已具备**：远程仓库存在、.gitignore 已隔离业务数据（客户机 clone 是干净代码，不污染新实例）、experience.md 入库（经验教训随升级自动同步）。
- **单租户交付**：每个客户一台机器一个实例，git 的一对多更新方式（tag 拉取）恰好匹配。

### 3.2 发版流程（你侧，每次升级 5 分钟）

```
开发/改知识库 → 本地实测跑通 → 合并到 main → git tag v0.2.0 → git push origin main --tags
```
- 版本规则：semver。v0.1.0 = 明天部署基线；bug 修复 +0.0.x；功能/知识库大改 +0.x.0
- 可选（第 2 期）：GitHub Actions workflow 自动打 tag/建 Release/附 zip 包（`git push --tags` 手动打也够用）
- **升级对象**：Windows 客户机（update.ps1）+ Mac 本机（`git pull`，现状已如此）

### 3.3 客户机一键升级 `scripts/update.ps1`（✅ 已编写，部署当天验收）

```powershell
# 已实现逻辑：
# 1. 检查 git 仓库存在 + 工作区改动（有未提交改动 → 警告，确认后继续）
# 2. git fetch --tags origin
# 3. 显示 当前版本(HEAD tag) vs 目标版本（缺省 = 最新 tag），确认
# 4. git checkout --detach <target tag>（回滚 = -Tag 指定旧版本重跑）
# 5. 校验关键文件存在（AGENTS.md / bot / extensions / knowledge / install.ps1）
# 6. 重启服务：Restart-Service pi-reactor; Restart-Service 3c-helper-bot
# 7. 回读验证：pi-reactor status + 当前版本输出
```
- **不动的部分**：`~/.pi-reactor/`（凭证/sink/agent 配置）、`~/.pi/agent/auth.json`、`~/.chrome-agent/`（登录态）——升级零影响
- 可加 Telegram 通知：升级完成后 bot 推一条「已升级到 vX.Y.Z」

### 3.4 进阶选项（说明清楚，**第 1 期不做**）

| 方案 | 做法 | 评价 |
|---|---|---|
| pi package 化 | 项目根加 package.json 声明 pi 资源 → 客户机 `pi install git:github.com/yyBetter/3c-helper@v0.1.0`，升级 `pi update` | 优雅但会改 Mac 现有扩展路径引用（agents.json 绝对路径）→ 有回归风险，单租户场景收益低 |
| npm 私有包 | 发 `3c-helper` 到私有 registry | 多客户批量交付时才值得；现在过度设计 |
| Release zip 包 | GitHub Release 附项目 zip，客户机解压替换 | 无版本比对/无 git 历史，**不如 git** |

**结论**：明天用 git + tag 发版（§3.2/3.3），跑通一个升级闭环；等真有第二个客户/多实例交付需求时，再考虑 package 化（届时可把 extensions/skills 单独抽包，知识库仍走 git）。

---

## 四、明天出发前清单（检查表）

- [x] install.ps1 / register-services.ps1 全部 bug 修复（§1.3 七个，含检查新增两项）
- [x] update.ps1 已编写
- [x] `git tag v0.1.0` + push（Mac 实测过的状态做基线）
- [ ] opencode-go key、bot token 备好（密码管理器）
- [ ] GitHub 凭证方案（PAT 或 SSH key）确认
- [ ] WINDOWS-DESIGN.md §4 验收清单打印/存手机
- [ ] 店小秘账号密码 + 手机验证码方式确认（新浏览器首次登录可能要验证）

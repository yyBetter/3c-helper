# Windows 部署问题修复交接文档

> **用途**：另一个对话读此文档，逐项修复 Windows 部署的硬故障和隐患。
> **分支**：`fix/windows-deploy-p0`（已从 main 切出）
> **生成时间**：2026-08-08

---

## 背景

当前 3C Helper 在 Mac 上已验证运行（60 件全链路通过）。Windows 部署的安装脚本（install.ps1 / register-services.ps1 / update.ps1）已编写，代码路径已跨平台化（`os.homedir()` + `path.join()`）。但全局代码审查发现 **3 个 P0 硬故障 + 3 个 P1 隐患 + 3 个 P2 文档污染**，部署到 Windows 后会导致任务无法启动或 Agent 误操作。

**修复原则**：
- 只改必须改的，不做无关重构
- 代码修改保持 Mac 兼容（`process.platform` 分支，不改 Mac 逻辑）
- 知识库/SOP 修改用跨平台表述，不写死任何 OS 路径
- 每个修复点标明文件路径和具体行号区间，方便定位

---

## P0 · 硬故障（部署后必崩）

### P0-1 · `shell: true` + 多行任务文本 -> cmd.exe 截断命令

> ⚠️ **2026-08-08 交付前检查更新**：本节的修复方案（拼 `.cmd` 后缀 + execFile）已被**最终方案取代**——Node 的 execFile 无法直接执行 `.cmd`（CreateProcess 不支持批处理，会 EINVAL）。最终实现见 `bot/bridge.js` + `lib/bridge-core.js`：统一用 `process.execPath` 直接运行 `pi-reactor/dist/cli.js`，无 shell 无 `.cmd`，多行 `--task` 作为单个 argv 原样传递。本节保留作历史记录。

**文件**: `bot/bridge.js`
**行号**: L32-34（exec 定义）, L200（emitTask 调用）, L142（preflight bash 调用）

**问题**：

`exec` 函数在 Windows 上用 `shell: true`：
```js
const exec = (cmd, args) =>
    promisify(execFile)(cmd, args, process.platform === "win32" ? { shell: true } : {});
```

`buildTask()`（L206-212）生成的任务文本含 **3 个字面换行符**（0x0A），例如：
```
用户通过 Telegram 发出指令：采集 20
请按 AGENTS.md 任务模型判断任务类型...
【强制约束】单批次不超过 10 件...
【最终输出约束】...
```

`emitTask` 调用 `exec(REACTOR, ["emit", "--agent", "collector", "--task", taskText, ...])` 时，`shell: true` 让 Node.js 把命令+参数拼成一个字符串交给 `cmd.exe /d /s /c`。cmd.exe **按换行符拆行执行**，即使在双引号内也不保留。结果：
- 第 1 行引号未闭合，pi-reactor emit 执行失败
- 后续行被当作独立命令，报"不是内部或外部命令"

**所有通过 Telegram 触发的任务都无法启动。**

同理，`exec("bash", [PREFLIGHT])`（L142）也受 `shell: true` 影响，虽然 bash 参数不含换行符，但仍是不必要的 shell 层。

**修复方案**：

改 `exec` 函数，Windows 上不用 `shell: true`，改为直接拼 `.cmd` 后缀：

```js
import { existsSync } from "node:fs";
// ... 其他 import 不变

// Windows 下不用 shell:true（cmd.exe 会按换行符拆行，多行任务文本被截断）。
// npm bin 在 Windows 生成 .cmd 文件，直接拼后缀用 CreateProcess 调用，参数原样传递。
const exec = (cmd, args) => {
    if (process.platform === "win32") {
        // pi-reactor 等 npm bin 脚本：文件名是 xxx.cmd
        const cmdFile = existsSync(cmd + ".cmd") ? cmd + ".cmd" : cmd;
        return promisify(execFile)(cmdFile, args);
    }
    return promisify(execFile)(cmd, args);
};
```

这样 `bash` 调用也走 `execFile("bash", [PREFLIGHT])` 无 shell，bash.exe 可被 CreateProcess 直接执行（Git Bash 安装后 bash.exe 在 PATH 中）。

**验证**：
- Mac 上行为不变（走 `else` 分支，无 `shell` 选项）
- Windows 上 `pi-reactor.cmd emit --task "多行文本"` 参数原样传递，不被 cmd.exe 截断
- Windows 上 `bash preflight.sh` 正常执行

**注意**：`existsSync` 已在 bridge.js 顶部 import（L5），无需额外引入。

---

### P0-2 · SOP 硬编码 `/tmp/` 路径 -> Agent 写文件失败

**文件**: `knowledge/defaults/sops/edit-template.md`
**行号**: L41, L234

**问题**：

SOP 中两处引用 `/tmp/` 路径：
- L41: `> 来源：\`/tmp/edit_batch.js\`（run #39 批量 20 件实测...）`
- L234: `批量读结果写 \`/tmp/batch_read.json\`（browser_evaluate_script 的 filePath...）`

Agent 遵循 SOP 时调用 `browser_evaluate_script` 的 `filePath: "/tmp/batch_read.json"`。Windows 没有 `/tmp/`，Node.js 在 Windows 上解析 `/tmp/` 为当前盘符的 `\tmp\`（通常不存在），**写入失败**。

**修复方案**：

将 `/tmp/` 改为相对路径 `tmp/`（项目目录下，.gitignore 已有 `tmp/` 规则）：

- L41: `> 来源：\`tmp/edit_batch.js\`（run #39 批量 20 件实测...）`
- L234: `批量读结果写 \`tmp/batch_read.json\`（browser_evaluate_script 的 filePath 或页面内 localStorage）`

同时全局搜索其他 SOP 文件中的 `/tmp/` 引用，统一改为 `tmp/`。

**验证**：
```bash
grep -rn "/tmp/" knowledge/ --include="*.md"
# 修复后应为空或仅剩历史记录引用（不作为操作指令的）
```

---

### P0-3 · `ops/watchdog.sh` 依赖 `python3` + `pgrep` -> Windows 不可用

**文件**: `ops/watchdog.sh`
**行号**: L9-10, L14, L34

**问题**：

watchdog.sh 三处用 `python3`（读取 credentials.json / sinks.json / 构建 JSON body），一处用 `pgrep`（检查 bot-bridge 进程）。Windows 默认无 Python3，`pgrep` 也不是 Git Bash 标准工具。

虽然 Windows 部署用 NSSM 替代 watchdog 的自愈功能，但：
1. 如果 install.ps1 未以管理员身份运行（跳过 NSSM），用户可能尝试用 watchdog.sh 补位 -> 失败
2. 文档中提到 watchdog 作为运维选项，容易误导

**修复方案**：

写一个 `ops/watchdog.ps1` 作为 Windows 版本，用 PowerShell 原生功能：
- 读 JSON 用 `Get-Content | ConvertFrom-Json`（PowerShell 内置）
- 检查进程用 `Get-Process`（PowerShell 内置）
- 发 Telegram 用 `Invoke-RestMethod`（PowerShell 内置）

或者更简单的方案：**不写 Windows watchdog**，而是在 `ops/watchdog.sh` 头部加平台检查，非 macOS 直接退出并提示"Windows 请用 NSSM 服务自愈"：

```bash
#!/bin/bash
# watchdog.sh - 每分钟巡检三进程，挂了发 Telegram，恢复也发
# ⚠️ 仅 macOS（依赖 python3 + pgrep + launchd）。Windows 用 NSSM 服务自愈。

if [[ "$OSTYPE" != "darwin"* ]]; then
  echo "watchdog.sh 仅 macOS。Windows 部署请依赖 NSSM 服务自愈（见 scripts/register-services.ps1）。"
  exit 0
fi
# ... 原有逻辑
```

推荐第二种方案（加平台检查），因为 watchdog 的核心价值是 launchd 生态的一部分，Windows 不需要它。

**验证**：
```bash
# Mac 上行为不变
bash ops/watchdog.sh  # 正常运行
# Windows 上（Git Bash）
bash ops/watchdog.sh  # 输出提示并退出，不报错
```

---

## P1 · 很可能出问题（需真机验证）

### P1-4 · NSSM 服务环境下 `bash` 可能不在 PATH

**文件**: `scripts/install.ps1`, `scripts/register-services.ps1`（生成的 wrapper 脚本 `start-bridge.ps1`）
**关联**: `bot/bridge.js:142`（`exec("bash", [PREFLIGHT])`）

**问题**：

bridge.js 的 `preflight()` 调用 `exec("bash", [PREFLIGHT])` 执行 `ops/preflight.sh`。NSSM 服务默认以 LocalSystem 运行，wrapper 脚本注入了 `$env:USERPROFILE` 但**不管 PATH**。install.ps1 中加 Git Bash 到 PATH 的代码只修改当前会话：
```powershell
$env:Path = "C:\Program Files\Git\bin;$env:Path"  # 只在当前 PowerShell 会话生效
```

如果 Git for Windows 安装时选了"仅从 Git Bash 使用"（不加系统 PATH），服务进程找不到 `bash.exe`，**preflight 永远失败，所有任务被门禁拦截**。

**修复方案**（二选一或都做）：

方案 A - install.ps1 中确保 Git Bash 在系统级 PATH：
```powershell
# 在 install.ps1 的 Git 安装检查块后加
$gitBinPath = "C:\Program Files\Git\bin"
if (Test-Path $gitBinPath) {
    $systemPath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    if ($systemPath -notlike "*$gitBinPath*") {
        [System.Environment]::SetEnvironmentVariable("Path", "$gitBinPath;$systemPath", "Machine")
        $env:Path = "$gitBinPath;$env:Path"
        Write-OK "Git Bash 已加入系统 PATH"
    }
}
```

方案 B - bridge.js 中探测 bash 路径，Windows 上回退到已知路径：
```js
// 在 exec 调用 bash 前，探测路径
function findBash() {
    if (process.platform !== "win32") return "bash";
    const candidates = [
        process.env.PATH?.split(";").find(p => existsSync(join(p, "bash.exe"))) 
            ? join(process.env.PATH.split(";").find(p => existsSync(join(p, "bash.exe"))), "bash.exe")
            : null,
        "C:\\Program Files\\Git\\bin\\bash.exe",
        "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
    ].filter(Boolean);
    return candidates.find(existsSync) || "bash";
}
```

推荐方案 A（更简单，一次配置全局生效）。

---

### P1-5 · Session 目录名编码可能不匹配

**文件**: `bot/bridge.js:56-70`

**问题**：

`getSessionDir()` 用 `PROJECT.replace(/[/\\]/g, "-").replace(/:/g, "-")` 编码项目路径来匹配 session 目录名。Mac 上 `--Users-<user>-Project-3c-helper--` 是 pi 实际格式。Windows 上 `C:\Users\xxx\Project\3c-helper` 编码后为 `C--Users-xxx-Project-3c-helper`，但 **pi 在 Windows 上实际用什么编码方案未知**。

如果不匹配 -> bridge.js 的状态查询、进度推送、失败诊断读不到 session 日志（有 null 兜底不崩，但功能降级）。

**修复方案**：

不预改代码，**部署后验证**：
1. Windows 上跑一次 pi 任务
2. 检查 `~/.pi/agent/sessions/` 目录名格式
3. 如果不匹配，调整 `getSessionDir()` 的编码逻辑或增加更多匹配模式

当前 `getSessionDir()` 已有模糊匹配兜底（按项目名子串扫描），大概率能找到，只是不够精确。

---

### P1-6 · REACTOR 路径无 `.cmd` 后缀（已被 P0-1 修复覆盖）

**文件**: `bot/bridge.js:38`

如果 P0-1 的修复方案被采纳（`exec` 函数改为自动探测 `.cmd`），此问题自动解决。无需单独处理。

---

## P2 · 文档/知识库污染（不崩但误导 Agent）

### P2-7 · `experience.md` 含 Mac 专有路径

**文件**: `experience.md`
**行号**: L35

```
NODE_PATH=<pi-node 目录，如 ~/.local/share/pi-node/node-vXX-darwin-arm64/lib/node_modules>
```

Agent 每次任务开始读 experience.md。Windows 上遇到 MODULE_NOT_FOUND 时可能照搬这条经验。

**修复方案**：在该条经验后加平台标注：
```
...用 NODE_PATH（⚠️ 此路径仅 macOS，Windows 上 NODE_PATH 指向 %USERPROFILE%\.local\share\pi-node\node-vXX.X.X\lib\node_modules，需按实际版本调整）。
```

或者更好：把 Mac 专有路径抽成变量表述：
```
修复：`npm install -g @earendil-works/pi-coding-agent` 重装 + daemon 启动带 NODE_PATH=<pi-node 目录>（macOS: ~/.local/share/pi-node/node-vXX/lib/node_modules；Windows: %USERPROFILE%\.local\share\pi-node\node-vXX\lib\node_modules）
```

---

### P2-8 · `HANDOFF.md` 含 Mac 专有启动命令

**文件**: `HANDOFF.md`
**行号**: L16, L69

```
启动："/Applications/Google Chrome Canary.app/..." --remote-debugging-port=9222 ...
NODE_PATH=<pi-node 目录> nohup ... &
```

**修复方案**：在 HANDOFF.md 的故障排查节加平台分支，或在每条 Mac 命令后加 Windows 等价命令。例如：

```markdown
| 工作浏览器 Canary | ✅ 运行中 | 9222 端口：`curl localhost:9222/json/version`；macOS 启动：`"/Applications/Google Chrome Canary.app/..." --remote-debugging-port=9222 --user-data-dir=$HOME/.chrome-agent`；Windows 启动：`scripts\start-canary.ps1` |
```

故障排查的 NODE_PATH 命令同理加 Windows 版。

---

### P2-9 · SOP `sourcing-template.md` 引用 `python3`

**文件**: `knowledge/defaults/sops/sourcing-template.md`
**行号**: L24-25

```
// 浏览器内无 GBK 编码器时用 Python 预编码（bash 侧）：
//   python3 -c "kw='手机壳'; print(''.join('%%%02X' % b for b in kw.encode('gbk')))"
```

**修复方案**：改为 Node.js 方案（node 必装，python 不一定有）：

```js
// 浏览器内无 GBK 编码器时用 Node.js 预编码（bash 侧，node 必装）：
//   node -e "const kw='手机壳'; console.log([...kw].map(c=>'%'+Buffer.from(c,'utf8').toString('gbk').split('').map(b=>b.charCodeAt(0).toString(16).toUpperCase().padStart(2,'0')).join('%')).join(''))"
// 或用 node -e "console.log(encodeURIComponent('手机壳'))" 做 UTF-8 编码（1688 也支持）
```

注意：Node.js 的 `iconv-lite` 不内置，GBK 编码需要额外处理。最简单的跨平台方案是用 `encodeURIComponent`（UTF-8），1688 搜索也支持 UTF-8 编码的 URL 参数。

---

## 修复检查清单

修复完成后逐项验证：

- [ ] **P0-1**: `bot/bridge.js` 的 `exec` 函数 Windows 分支不用 `shell: true`，改用 `.cmd` 后缀探测
- [ ] **P0-2**: `knowledge/defaults/sops/edit-template.md` 两处 `/tmp/` 改为 `tmp/`；全局 grep 确认无遗漏
- [ ] **P0-3**: `ops/watchdog.sh` 头部加平台检查（非 macOS 退出并提示）
- [ ] **P1-4**: `scripts/install.ps1` 确保 Git Bash 加入系统级 PATH（`"Machine"` 级别）
- [ ] **P2-7**: `experience.md` Mac 专有路径加平台标注或改为跨平台表述
- [ ] **P2-8**: `HANDOFF.md` Mac 命令加 Windows 等价命令
- [ ] **P2-9**: `knowledge/defaults/sops/sourcing-template.md` python3 改为 node 方案
- [ ] Mac 回归测试：`node bot/bridge.js` 能正常启动（不改动 Mac 分支逻辑）
- [ ] 全局 grep 确认：`grep -rn "python3\|/tmp/\|/Users/<user>\|darwin" --include="*.js" --include="*.sh" bot/ extensions/ ops/ knowledge/` 无未标注的硬编码

---

## 不需要改的部分

以下已处理或不在修复范围：

| 项 | 原因 |
|---|---|
| install.ps1 / register-services.ps1 / update.ps1 | 已编写完整，P1-4 只需加一行系统 PATH |
| bridge.js / 扩展的路径构造 | 已用 `os.homedir()` + `path.join()`，跨平台 OK |
| preflight.sh 的 python3 | 已修复（改用 `node -e`） |
| install.sh | Mac 专用，Windows 用 install.ps1 |
| Chrome Canary 路径 | install.ps1 已生成 start-canary.ps1 |
| P1-5 session 目录名 | 部署后验证，不预改代码 |

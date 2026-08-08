/**
 * Windows 交付静态契约测试（PowerShell 5.1 兼容 + 退出码门禁 + 服务安全控制流 + 编码策略）。
 * 全部为静态扫描，可在 macOS 上运行；真机行为见 DEPLOYMENT-WINDOWS.md「真机待验」。
 *
 * 覆盖（v0.2.1）：
 * - BOM / #Requires / 禁 PS7-only 语法
 * - A1：$svcPwd 不得在第二个 ObjectName 之前清空；失败回滚本轮两个服务；finally 统一清理
 * - A2：已注册服务 StartName（LocalSystem/LocalService/NetworkService）→ fail closed
 * - A3：仅支持当前部署用户（$env:USERNAME），无用户名输入提示
 * - A4：manifest 解析失败 / reactor CLI 缺失 → throw；configIssues 累积 → “部分安装未完成”并非零退出
 * - A5：Start-Service 用 -ErrorAction Stop + Get-Service Running 回读（不依赖 $LASTEXITCODE）
 * - A6：update.ps1 -SkipServiceRestart 放行权限检查并跳过服务重启/回读
 * - D16：install 按 release-manifest 精确版本安装（禁 latest）
 * - D17：update.ps1 调用 verify-upgrade.mjs；默认拒绝 dirty tracked 工作区
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPTS = ["install.ps1", "update.ps1", "register-services.ps1"].map((f) => join(ROOT, "scripts", f));

// PS7-only 语法（PS 5.1 会解析失败或行为不同）
const PS7_ONLY = [
	{ label: "?. 空条件操作符", re: /\?\./ },
	{ label: "?? 空合并", re: /\?\s*\?/ },
	{ label: "??= 空合并赋值", re: /\?\?\s*=/ },
	{ label: "ForEach-Object -Parallel", re: /ForEach-Object\s+-Parallel/i },
	{ label: "ConvertFrom-Json -AsHashtable", re: /-AsHashtable/i },
];

/** 去掉注释行（# 开头）与 here-string 块，粗略提取"代码行"做静态扫描 */
function codeLines(content) {
	const lines = content.split(/\r?\n/);
	const out = [];
	let inHere = false;
	for (const line of lines) {
		if (/^\s*@"/.test(line)) { inHere = true; continue; }
		if (inHere) {
			if (/^\s*"@/.test(line)) inHere = false;
			continue;
		}
		const trimmed = line.trim();
		if (trimmed.startsWith("#")) continue;
		if (trimmed.startsWith("<#") || trimmed.startsWith("#>")) continue;
		out.push(line);
	}
	return out.join("\n");
}

for (const file of SCRIPTS) {
	const name = file.split("/").pop();
	const content = readFileSync(file, "utf8");

	test(`${name}: UTF-8 BOM（PS 5.1 中文编码策略）`, () => {
		const buf = readFileSync(file); // Buffer（不解码）
		assert.equal(buf.subarray(0, 3).toString("hex"), "efbbbf", "必须以 UTF-8 BOM（EF BB BF）开头");
	});

	test(`${name}: #Requires -Version 5.1`, () => {
		assert.match(content, /#Requires\s+-Version\s+5\.1/, "必须声明 PS 5.1 兼容");
	});

	test(`${name}: 禁止 PS7-only 语法`, () => {
		const code = codeLines(content);
		for (const { label, re } of PS7_ONLY) {
			assert.doesNotMatch(code, re, `${name} 包含 PS7-only 语法: ${label}`);
		}
	});
}

/** 行号辅助（1-based） */
function lineIndexOf(content, needle) {
	const idx = content.split(/\r?\n/).findIndex((l) => l.includes(needle));
	return idx; // -1 = 不存在
}

test("A1(issue 11): install.ps1 委托短生命周期子进程 register-services.ps1，自身不接触密码/nssm", () => {
	const content = readFileSync(join(ROOT, "scripts", "install.ps1"), "utf8");
	assert.match(content, /register-services\.ps1/, "install 必须调用 register-services.ps1");
	assert.match(content, /短生命周期子进程/, "必须说明短生命周期子进程");
	assert.ok(!content.includes("ObjectName"), "install.ps1 不应再直接做 nssm ObjectName（已委托）");
	assert.ok(!/Read-Host[^\n]*密码/.test(content), "install.ps1 不应再提示输入密码");
});

test("A1+issue9+issue11: register-services 密码生命周期（两服务共用/finally 清理/回滚）+ WindowsIdentity 账户 + 短生命周期表述", () => {
	const content = readFileSync(join(ROOT, "scripts", "register-services.ps1"), "utf8");
	// 跳过 <#...#> 头部块注释与 # 行注释，只看代码行
	const lines = content.split(/\r?\n/);
	let inBlock = false;
	const codeLines = lines.map((l, i) => ({ i, l })).filter(({ l }) => {
		const t = l.trim();
		if (t.startsWith("<#")) { inBlock = true; return false; }
		if (t.startsWith("#>")) { inBlock = false; return false; }
		if (inBlock || t.startsWith("#")) return false;
		return true;
	});
	const objNameLines = codeLines.filter(({ l }) => l.includes("ObjectName"));
	const svcPwdClearLines = codeLines.filter(({ l }) => /\$svcPwd\s*=\s*(""|'')/.test(l) || /\$svcPwd\s*=\s*\$null/.test(l));
	assert.ok(objNameLines.length >= 2);
	const lastObjName = objNameLines[objNameLines.length - 1].i;
	for (const c of svcPwdClearLines) {
		assert.ok(c.i > lastObjName, `register-services 在 ObjectName 完成前清空 $svcPwd（行 ${c.i + 1}）`);
	}
	assert.match(content, /finally\s*\{/);
	assert.match(content, /nssm remove 3c-helper-bot confirm/);
	assert.match(content, /nssm remove pi-reactor confirm/);
	// issue 9：完整身份，不用 .\$env:USERNAME
	assert.match(content, /\$svcAccount = \[System\.Security\.Principal\.WindowsIdentity\]::GetCurrent\(\)\.Name/, "必须用 WindowsIdentity 完整身份");
	assert.ok(!/ObjectName "\.\\\$env:USERNAME"/.test(content), "不得再用 .\\$env:USERNAME");
	// issue 11：如实说明托管堆无法真正清零，短生命周期
	assert.match(content, /无法真正“清零”|无法真正清零/, "不得虚假声称内存清零");
	assert.match(content, /短生命周期进程内使用/, "必须说明短生命周期进程内使用");
	assert.match(content, /\[GC\]::Collect\(\)/, "置空后 GC 尽力而为");
});

test("A2: update.ps1 + preflight.sh 检查服务 StartName（LocalSystem/LocalService/NetworkService → fail closed）", () => {
	const updater = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	assert.match(updater, /LocalSystem\|LocalService\|NetworkService/, "update.ps1 必须检查系统账户 StartName");
	assert.match(updater, /Win32_Service/, "update.ps1 必须读 Win32_Service.StartName");
	assert.match(updater, /受限账户迁移/, "update.ps1 必须提示受限账户迁移");
	const preflight = readFileSync(join(ROOT, "ops", "preflight.sh"), "utf8");
	assert.match(preflight, /LocalSystem\|LocalService\|NetworkService/, "preflight.sh 必须检查 StartName");
	assert.match(preflight, /StartName/, "preflight.sh 必须读 StartName");
});

test("A3+issue9: 仅支持当前部署用户（无用户名输入提示；ObjectName 用 WindowsIdentity 完整身份）", () => {
	for (const file of SCRIPTS) {
		const content = readFileSync(file, "utf8");
		assert.ok(!/Read-Host[^\n]*运行服务的 Windows 用户/.test(content), `${file.split("/").pop()} 不应提示输入用户名`);
	}
	const reg = readFileSync(join(ROOT, "scripts", "register-services.ps1"), "utf8");
	assert.ok(!/ObjectName "\.\\\$env:USERNAME"/.test(reg), "不得再用 .\\$env:USERNAME");
	assert.ok(reg.includes("ObjectName $svcAccount"), "ObjectName 必须用 $svcAccount（完整身份）");
});

test("A4: install.ps1 fail closed——manifest 解析失败 / reactor CLI 缺失 throw；configIssues → 部分安装并非零退出", () => {
	const content = readFileSync(join(ROOT, "scripts", "install.ps1"), "utf8");
	assert.match(content, /release-manifest\.json 缺失或解析失败/, "manifest 解析失败必须 fail closed");
	assert.match(content, /pi-reactor CLI 缺失/, "reactor CLI 缺失必须 fail closed");
	assert.match(content, /configIssues/, "必须累积必需运行配置问题");
	assert.match(content, /部分安装未完成/, "部分安装必须明确宣告");
	assert.match(content, /exit 1/, "部分安装必须非零退出");
	assert.ok(!/已完成.*安装完成/.test(content.replace(/部分安装未完成[\s\S]*?exit 1/, "")), "部分安装分支不得宣告完整安装");
});

test("A5: Start-Service 用 -ErrorAction Stop + Get-Service Running 回读（不依赖 $LASTEXITCODE；在 register-services 内）", () => {
	const content = readFileSync(join(ROOT, "scripts", "register-services.ps1"), "utf8");
	assert.ok(!/^\s*Start-Service\s+pi-reactor/m.test(content), "不应有裸 Start-Service pi-reactor（应走 Start-ServiceChecked）");
	assert.ok(!/^\s*Start-Service\s+3c-helper-bot/m.test(content), "不应有裸 Start-Service 3c-helper-bot");
	assert.match(content, /Start-Service\s+\$Name\s+-ErrorAction Stop/, "必须用 -ErrorAction Stop");
	assert.match(content, /Get-Service \$Name/, "必须 Get-Service Running 回读");
	assert.match(content, /function Start-ServiceChecked/, "必须有 Start-ServiceChecked");
});

test("A6: update.ps1 -SkipServiceRestart 放行权限检查并跳过服务重启/回读", () => {
	const content = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	assert.match(content, /if \(-not \$SkipServiceRestart\)/, "管理员检查必须被 -SkipServiceRestart 放行");
	assert.match(content, /新代码未生效/, "必须明确说明代码未生效");
	assert.match(content, /跳过服务重启与 daemon 回读/, "SkipServiceRestart 必须跳过重启与回读");
});

test("D16: install.ps1 按 manifest 精确版本安装（禁 latest）", () => {
	const content = readFileSync(join(ROOT, "scripts", "install.ps1"), "utf8");
	assert.match(content, /\$PI_EXT_MAP\[/, "必须从 manifest 读版本");
	assert.ok(!/@latest/.test(content) && !/"latest"/.test(content), "禁止 latest");
	assert.match(content, /pi install "npm:\$\(\$ext\.Name\)@\$\(\$ext\.Version\)"/, "必须按 manifest 版本安装扩展");
	assert.match(content, /Get-InstalledPkgVersion/, "必须校验已装版本");
	assert.match(content, /pi 版本校验通过/, "pi 必须版本校验");
});

test("D17: update.ps1 调用 verify-upgrade.mjs；默认拒绝 dirty tracked 工作区；首个安全基线 0.2.1", () => {
	const content = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	assert.match(content, /verify-upgrade\.mjs/, "必须调用 verify-upgrade.mjs");
	assert.match(content, /默认拒绝升级/, "dirty tracked 工作区默认拒绝");
	assert.match(content, /首个安全升级基线是 0\.2\.1/, "不得把旧 v0.2.0 当直接回滚目标");
	assert.ok(!/-Tag v0\.1\.0/.test(content), "不得出现 v0.1.0 回滚示例");
});

test("D18: Node 最低版本 22.19.0（manifest + package engines + install 引用 $NODE_MIN）", () => {
	const manifest = JSON.parse(readFileSync(join(ROOT, "release-manifest.json"), "utf8"));
	assert.equal(manifest.requires.node.minVersion, "22.19.0");
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
	assert.equal(pkg.engines.node, ">=22.19.0");
	const content = readFileSync(join(ROOT, "scripts", "install.ps1"), "utf8");
	assert.match(content, /\$NODE_MIN/, "install 必须从 manifest 读 Node 最低版本");
});

test("三个 ps1 不含敏感格式（手机号/bot token/系统账户密码明文）——不硬编码原值，用通用模式", () => {
	for (const file of SCRIPTS) {
		const content = readFileSync(file, "utf8");
		// 大陆手机号
		assert.ok(!/(^|[^0-9A-Za-z])1[0-9]{10}([^0-9]|$)/.test(content), `${file.split("/").pop()} 含手机号`);
		// Telegram bot token
		assert.ok(!/[0-9]{8,10}:[A-Za-z0-9_-]{30,}/.test(content), `${file.split("/").pop()} 含 bot token`);
		// 密码不得写入文件/日志（除变量与 SecureString 提示）
		assert.ok(!/Password\s*=\s*["'][^"']+["']/i.test(content), `${file.split("/").pop()} 含密码字面量`);
	}
});

test("issue 3: preflight.sh 的 StartName 检查必须覆盖 pi-reactor 与 3c-helper-bot 两个服务", () => {
	const preflight = readFileSync(join(ROOT, "ops", "preflight.sh"), "utf8");
	assert.match(preflight, /for svc_name in pi-reactor 3c-helper-bot/, "StartName 检查必须遍历两个服务");
	const loopStart = preflight.indexOf("for svc_name in pi-reactor 3c-helper-bot");
	assert.ok(loopStart >= 0);
	const loopBody = preflight.slice(loopStart);
	assert.ok(loopBody.includes("Name='$svc_name'"), "循环内必须用 $svc_name 读 StartName");
	assert.ok(loopBody.includes("Get-CimInstance Win32_Service"), "必须读 Win32_Service.StartName");
	assert.match(loopBody, /LocalSystem\|LocalService\|NetworkService/, "循环内必须 fail closed 系统账户");
	assert.ok(loopBody.indexOf("errors+=") > 0, "循环内必须追加 errors（fail closed）");
	assert.ok(loopBody.indexOf("$svc_name 服务以") > 0, "错误信息必须带服务名");
});

test("issue 4+10+11: install.ps1 控制流顺序——配置门禁先于服务委托；扩展缺失进 configIssues；短生命周期子进程委托", () => {
	const content = readFileSync(join(ROOT, "scripts", "install.ps1"), "utf8");
	const lines = content.split(/\r?\n/);
	const idx = (needle) => lines.findIndex((l) => l.includes(needle));
	// 1) 服务注册前门禁（含 exit 1）必须先于“注册 Windows 服务”（委托 register-services）段
	const gateIdx = idx("服务注册前门禁（issue 4");
	const gateExitIdx = lines.findIndex((l, i) => i > gateIdx && l.includes("exit 1"));
	const svcSectionIdx = idx("注册 Windows 服务");
	const regDelegateIdx = idx("Join-Path $PSScriptRoot \"register-services.ps1\"");
	assert.ok(gateIdx >= 0, "必须存在服务注册前门禁");
	assert.ok(gateExitIdx >= 0 && gateExitIdx < svcSectionIdx, "门禁 exit 1 必须位于服务注册段之前");
	assert.ok(svcSectionIdx >= 0 && svcSectionIdx < regDelegateIdx, "服务注册段必须先于 register-services 委托调用");
	// 2) 门禁文本：部分安装 + 未注册服务
	const gateBlock = content.slice(content.indexOf("服务注册前门禁（issue 4"), content.indexOf("注册 Windows 服务"));
	assert.match(gateBlock, /部分安装未完成/, "门禁必须明确输出部分安装");
	assert.match(gateBlock, /未注册服务/, "门禁必须说明服务未注册");
	// 3) 试跑失败：trialFailed 标记 → Add-ConfigIssue
	assert.match(content, /\$script:trialFailed = \$true/, "试跑 emit 失败必须置 trialFailed");
	assert.match(content, /Add-ConfigIssue/, "trialFailed 必须进 configIssues（影响最终非零）");
	// 4) settings.json 缺失 → 安全创建（不必然 partial）
	assert.match(content, /Set-Content \$piSettingsPath -Encoding UTF8 -Value \"\{\}\"/, "settings.json 缺失时必须创建最小 JSON");
	// 5) issue 10：必需扩展缺失不得 warn+skip → configIssues
	assert.match(content, /Add-ConfigIssue "必需扩展缺失/, "扩展缺失必须进 configIssues");
	assert.ok(!/扩展文件不存在，跳过/.test(content), "不得再 warn+skip 扩展");
	// 6) issue 11：install 自身不接触密码（委托短生命周期子进程）
	assert.match(content, /短生命周期子进程/, "必须委托短生命周期子进程");
	assert.ok(!content.includes("ObjectName"), "install 不应直接 nssm ObjectName");
	// 7) 最终判定仍包含 configIssues → 部分安装（试跑失败兜底）
	assert.match(content, /\$script:configIssues\.Count -gt 0/, "最终判定必须包含 configIssues");
});

test("P0-1: 三个 ps1 禁止 C 风格注释 /* */（PowerShell 不识别，脚本无法解析）", () => {
	for (const file of SCRIPTS) {
		const content = readFileSync(file, "utf8");
		assert.ok(!content.includes("/*"), `${file.split("/").pop()} 含 /*`);
		assert.ok(!content.includes("*/"), `${file.split("/").pop()} 含 */`);
	}
});

test("issue 7: update.ps1 同 tag 不得直接 exit——继续服务重启/回读（sameTag 跳过 checkout 但继续）", () => {
	const content = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	const lines = content.split(/\r?\n/);
	const idx = (needle) => lines.findIndex((l) => l.includes(needle));
	assert.ok(!/已是最新版本，无需升级\s*$/.test(content.replace(/[\s\S]*同 tag 不得直接 exit/, "")), "不得再无条件早退");
	assert.ok(idx("$script:sameTag") >= 0, "必须有 sameTag 标志");
	const sameTagIdx = idx("$script:sameTag = ($current -eq $Tag)");
	const restartIdx = idx("# ── 6. 重启服务");
	assert.ok(sameTagIdx >= 0 && sameTagIdx < restartIdx, "sameTag 处理后必须继续走到服务重启段");
	assert.ok(idx("跳过 checkout，继续执行契约校验与服务重启/回读验证") >= 0, "同 tag 必须明确继续重启/回读");
});

test("issue 8: update/register 对已注册服务的空 StartName fail closed；preflight 检测不安全后禁止 Start-Service", () => {
	const updater = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	assert.match(updater, /StartName 查询为空——无法验证服务账户安全/, "update 空 StartName 必须 fail closed");
	assert.match(updater, /exit 1/, "update 空 StartName 必须非零退出");
	const reg = readFileSync(join(ROOT, "scripts", "register-services.ps1"), "utf8");
	assert.match(reg, /StartName 查询为空——无法验证安全，fail closed/, "register 空 StartName 必须 fail closed");
	const preflight = readFileSync(join(ROOT, "ops", "preflight.sh"), "utf8");
	assert.match(preflight, /StartName 查询为空\/失败——无法验证服务账户安全，fail closed/, "preflight 空 StartName 必须 fail closed");
	assert.match(preflight, /不尝试启动服务，请先完成受限账户迁移/, "preflight 检测到不安全账户后必须禁止 Start-Service");
	const unsafeIdx = preflight.indexOf("不尝试启动服务");
	const startIdx = preflight.indexOf("Start-Service pi-reactor");
	assert.ok(unsafeIdx >= 0, "preflight 必须有禁止启动分支");
	assert.ok(startIdx > unsafeIdx, "禁止启动分支必须先于 Start-Service 调用（有 startIndex 保护）");
});

test("issue 14: update.ps1 在重启服务前调用 verify-runtime.mjs（运行时版本校验，fail closed）", () => {
	const content = readFileSync(join(ROOT, "scripts", "update.ps1"), "utf8");
	const lines = content.split(/\r?\n/);
	const idx = (needle) => lines.findIndex((l) => l.includes(needle));
	assert.match(content, /verify-runtime\.mjs/, "必须调用 verify-runtime.mjs");
	assert.match(content, /绝不带旧运行时启动新代码/, "必须明确不匹配即 fail closed");
	const runtimeIdx = idx("verify-runtime.mjs");
	const restartIdx = idx("# ── 6. 重启服务");
	assert.ok(runtimeIdx >= 0 && runtimeIdx < restartIdx, "运行时校验必须先于服务重启");
});

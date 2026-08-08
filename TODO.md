# 待办事项（TODO）

> 2026-08-09 更新。新对话：读本文件 + AGENTS.md（自动加载）+ HANDOFF.md 即可接手。
> 全局诊断 21 个问题已全部处理（17 项修复 + 2 项评估不修 + 2 项合并覆盖）。

## ✅ 全局诊断修复（已完成）

### 战场一：Windows 跨平台硬故障（9 个）
- [x] P0-1: bridge.js shell:true 截断多行任务 -> .cmd 后缀直接 execFile
- [x] P0-2: SOP 硬编码 /tmp/ -> 改 tmp/ 相对路径
- [x] P0-3: watchdog.sh 依赖 python3+pgrep -> 加平台检查，非 macOS 退出
- [x] P1-4: install.ps1 Git Bash 只在会话 PATH -> 改为系统级 PATH
- [x] P1-5: session 目录名编码（有模糊匹配兜底，部署后验证）
- [x] P1-6: REACTOR 无 .cmd 后缀（P0-1 覆盖）
- [x] P2-7: experience.md Mac 专有路径 -> 加平台标注
- [x] P2-8: HANDOFF.md Mac 命令 -> 加 Windows 等价命令
- [x] P2-9: sourcing-template.md python3 -> encodeURIComponent 跨平台

### 战场二：框架逻辑漏洞（3 个）
- [x] D11: 无版本锁定 -> preflight 自检自愈 + restore-env 不锁定版本（可随意升级 pi）
- [x] D6: experience.md 无限增长 -> 瘦身 44KB->5.6KB + 做梦任务（memory-dream trigger 每天 00:15）
- [x] D4: bridge 批次 10 vs reactor 60 双轨 -> 改为 SUGGESTED_BATCH=60 软建议

### 战场三：中低优先级批量清理（8 个）
- [x] D7: stat 滞后重复草稿 -> dianxiaomi.md 5 步强制对账规则
- [x] D8: 回调死代码 -> 删除（handleCallback 留空函数防报错）
- [x] D9: 无日志轮转 -> bridge 启动时 >1MB 自动重命名
- [x] D10: token 预算只管 bridge -> reactor 加 --daily-token-cap 300M
- [x] D12: sourcing_rules 单薄 -> 补充价格带 + 平台偏好
- [x] D13: 清理无 SOP 四件套 -> cleanup-page-map.md + cleanup-template.md
- [x] D15: reports.md 占位符 -> 删除
- [x] D16: IP 词不同步 -> sourcing_rules.md 同步 21 个 IP 词
- [x] D14: offset 非原子 -> 评估极低风险，不修
- [x] D17: preflight.sh Windows -> 合并到 P1-4，不单独修

### D1-D3（严重，第一批修复）
- [x] D1: install.sh 硬编码路径 -> 动态探测 PROJ/NODE_PATH/NODE_BIN
- [x] D2: 批量脚本硬编码店铺文案 -> config/stores.json + init.mjs 向导
- [x] D3: current_task.json 竞态 -> bridge 安全网（fileStatus: unreadable 也拒绝）

---

## 📋 遗留（非诊断项，低优先级）

- [ ] Windows 真机 Spike（Git Bash + pi 链路 / NSSM 服务 / Canary+扩展）
- [ ] TikTok 趋势源登录（工作浏览器登录一次）
- [ ] 部署包：初始化向导 + 客户使用说明
- [ ] 规模化验证（1000 件/天）：分批 + cron + 日预算决策
- [ ] 日常任务 trigger（00:20）：用户计划配置
- [ ] 做梦任务优化验证：观察一周效果后按需调整 memory-dream.md

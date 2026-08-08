# 全局操作模板规范（Global Template Standard）

> 每个平台环节（找品/采集/认领/编辑/趋势/清理）必须遵循同一套模式：
> **地图（控件定位）→ 模板（固定步骤）→ JS（批量操作）→ 回读（验证）**。
> 目标：任何环节执行都像老手操作——不探索、不踩坑、描述一致。

## 每个环节的标准四件套

| 组件 | 文件命名 | 内容 | 状态 |
|---|---|---|---|
| 页面地图 | `sops/<环节>-page-map.md` | 控件选择器/结构/交互方式/踩坑 | 编辑✅ 认领✅ 采集✅ 找品✅ 趋势✅ |
| 动作模板 | `sops/<环节>-template.md` | 固定步骤表（步号/动作/定位/操作/填什么） | 编辑✅ 认领⬜ 采集✅ 找品✅ 趋势✅ |
| JS 批量模板 | 内嵌于 template | 批量操作 JS（一次处理多行/多件） | 编辑✅（变种表） |
| 回读验证 | 内嵌于 template | JS 一次读全字段对比预期，只报差异 | 编辑✅ |

## 统一步骤格式（所有模板遵循）

```
| 步 | 动作 | 定位（地图节） | 操作方式 | 填什么 |
```

操作方式统一词汇：`setVal`（React 受控输入）/ `真实点击`（antd 下拉必须）/ `JS 批量`（循环填）/ `接口调用`（fetch 内部接口）/ `源码模式`（CKEditor）。

## 统一原则

1. **地图优先**：操作前读对应 page-map，禁止大快照探索
2. **批量优先**：能用 JS 循环/接口批量，禁止逐项点击
3. **回读必做**：写操作后 JS 回读或页面计数核对，只报差异
4. **踩坑入图**：执行中发现新坑 → 写回对应 page-map 踩坑区
5. **效率铁律**：不截图、标签页用完即关、上下文控制
6. **禁区入图（D20）**：每个 page-map 必须写「本页面不要用什么」——给 Agent 画工具选择边界（如：1688 禁并行 >3 标签、店小秘批量编辑禁逐件点击、趋势禁手动 fetch widgetdata）；新页面探索后沉淀时必须带禁区节
7. **改动必回归（D20）**：本目录文件改动后按 `knowledge/verification-checklist.md` 分级跑最小链路，结果入 reports.md

## 各环节清单（对照）

| 环节 | 地图 | 模板 | 说明 |
|---|---|---|---|
| 编辑 | edit-page-map ✅ | edit-template ✅ | 12 步 + 变种表 JS + JS 回读 |
| 认领 | claim-page-map ✅ | 配方内嵌于 dianxiaomi.md（接口直调首选 + 页面回退） | 分批认领 + checkProcess 回读 |
| 采集 | acquisition-page-map ✅ | acquisition-template ✅ | 链接批量粘贴 + crawl.json/checkProcess 轮询 + count.json 计数回读 |
| 找品 | sourcing-page-map ✅ | sourcing-template ✅ | 1688/52HQB 批量提取（链接+标题+主图）+ 眼睛筛选 |
| 趋势 | trend-page-map ✅ | trend-template ✅ | autocomplete API 扩词 + explore DOM 读取（widgetdata 429 降级）+ TikTok 登录墙探测 |
| 清理 | cleanup-page-map ✅ | cleanup-template ✅ | 4 步：切 tab -> 全选 -> 批量删除 -> 回读计数 |

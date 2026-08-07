# 采集页 · 页面地图（待测绘补全）

> 店小秘数据采集页（dataAcquisition）。骨架先行，细节待全局测绘任务补全（2026-08-07 规划）。

## 已知结构（历史任务日志提炼）

- URL：`https://www.dianxiaomi.com/web/productCrawl/dataAcquisition`
- 链接采集：采集框 textbox 一次性粘贴多行链接（每行一个）→ 「开始采集」按钮 → 异步采集
- 采集箱 tabs：全部 / 未认领 / 已认领 / 采集失败（切 tab 看状态）
- 计数回读：按 tab 总数增量验证（如 674→689）

## 待补全（测绘任务）

- [ ] 链接采集 textbox 选择器
- [ ] 「开始采集」按钮选择器/坐标
- [ ] 采集箱表格结构（vxe-table？）
- [ ] tab 切换选择器
- [ ] 异步任务状态接口（checkProcess 参数）

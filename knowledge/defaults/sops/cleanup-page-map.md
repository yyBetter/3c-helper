# 清理 · 页面地图

> ⚠️ **已 MCP 工具化（2026-08-08）**：正常执行走 `dxm_cleanup_failed` 工具（mcp/index.js），本文件为**兑底排查文档**（工具失效/页面改版时使用）。

> 采集失败项清理的控件定位。入口：数据采集页 → 采集箱。

## 页面结构

- 入口 URL：`https://www.dianxiaomi.com/web/productCrawl/dataAcquisition`
- 采集箱 tab 栏：`.old-data-state-tabs .ant-tabs-tab`，文本含 `全部(n)/未认领(n)/已认领(n)/采集失败(n)/采集中(n)`
- 表格行：`tr.vxe-body--row`
- 表头全选 checkbox：`th input[type="checkbox"]`（或 `.vxe-checkbox`）
- 批量操作按钮：`.ant-btn` 文本「批量操作」（需真实 click 展开，JS click 不弹菜单）
- 批量删除菜单项：弹窗后定位文本「批量删除」的菜单项
- 确认弹窗：「确 定」按钮（`.ant-btn-primary` 或 `.ant-modal-footer button`）

## 失败原因识别

| 失败原因文本 | 含义 | 处理 |
|---|---|---|
| `unsupported crawl url` | 链接格式平台不支持（52HQB 全此类） | 删除，重试无效 |
| `跳过采集/已存在相同链接` | 去重拦截，商品已在库中 | 删除，不影响已有商品 |
| `1688 授权问题` | 1688 登录态过期 | 检查登录后重试 |

## 未认领区批量删除（误采商品清理）

- 同样的 tab 切换 → 全选 → 批量操作 → 批量删除链路
- JS 按标题匹配勾选：`tr.vxe-body--row` 遍历，标题含关键词的行勾选 checkbox
- 页面提示「已选 N 条」校验后再操作
- ⚠️ JS 点击分页按钮可能误跳 403；页面搜索框清空后需刷新页面重置筛选

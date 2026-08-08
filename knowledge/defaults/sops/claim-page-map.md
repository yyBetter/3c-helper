# 认领页 · 页面地图（未认领列表）

> 测绘来源：2026-08-07 认领编辑 20 件任务的操作日志提炼（Agent 实战中的 JS 选择器）。
> 后续认领任务直接按本地图操作；未覆盖控件 → 补充到本文件。

## 页面

- URL：店小秘采集箱/未认领列表（`https://www.dianxiaomi.com/web/productCrawl/dataAcquisition` 相关 tab）
- 登录态：工作浏览器持久 ✅

## 结构地图

| 组件 | 选择器 | 用途 |
|---|---|---|
| 列表表格 | `table.vxe-table`（`--body` / `--header`） | 商品列表（行内含标题/ID/价格/时间） |
| 行勾选 | 行内 `.vxe-checkbox` | 单选/多选行 |
| 表头全选 | `.vxe-table--header .ant-checkbox-wrapper` | 全选当前页 |
| 分页 | `.vxe-pager`（`--prev-btn` / `--next-btn` / `--num-btn`） | 翻页（认领多件需跨页） |
| 操作栏 | `.action-bar-sticky-pager` | 底部吸底操作（批量认领等） |
| 认领弹窗 | `.ant-modal`（含 `.ant-checkbox-wrapper` / `button` / `input[type=radio]`） | 认领确认（店铺选择/确认） |
| 消息提示 | `.ant-message, .el-message, .ant-notification` | 认领结果（"成功 N 条"） |

## 认领流程（结合实战）

1. 列表页按店铺规则表识别目标行（标题关键词：磁吸/防摔→潮殼；可爱/花朵→彩家）
2. 行内 `.vxe-checkbox` 勾选（JS：`rows[i].querySelector('.vxe-checkbox').click()` 或坐标点击）
3. 点认领 → `.ant-modal` 弹窗（选店铺/确认）→ 确认按钮
4. 等 `.ant-message` 提示"成功 N 条"（或轮询 checkProcess 异步任务状态）
5. 分页翻页继续（`--next-btn`）

**⚠️ 认领首选接口直调（不点页面，2026-08-07 实证）**：`POST /api/crawl/batchCollectMoreShop.json` form-urlencoded `{repetition, ids, obj, isNew}`，一次多件秒完成，见 `sops/dianxiaomi.md`「认领接口直调」。UI 点击仅用于：首次确认弹窗结构/异常排查。

## 接口速查（2026-08-07 测绘）

| 接口 | 方法 | 参数 | 用途 |
|---|---|---|---|
| `/api/crawl/index.json` | POST form | `state=no/claimed`、pageNo、pageSize | 列表+统计（`data.stat` 权威计数；claimed 参数无效勿用） |
| `/api/crawl/batchCollectMoreShop.json` | POST form | `repetition, ids, obj, isNew` | **认领**（obj=`{"shopee":"店铺idStr"}` urlencoded） |
| `/api/checkProcess.json` | POST form | `uuid` | 异步进度轮询 |
| `/api/collectRecord/getByProductId.json` | POST form | `id`（idStr） | 查认领记录 shopId（限速 1.5s/次） |
| `/api/crawl/count.json` | GET | state/collectStatus | 计数（页面用） |

店铺 idStr：从 config/stores.local.json 读取（无则回退 stores.json 模板；不要硬编码真实 idStr 示例）；或从 index.json `data.accountMap.shopee[].idStr` 动态读

## 踩坑（2026-08-07 实战）

- ⚠️ **批量认领（一次 20 件）是异步任务**：`/api/checkProcess.json` 查询可能失败（"成功 0 条"）——**分批认领更可靠**（按店铺 3-5 件一批，页面内勾选→认领→确认）
- ⚠️ 认领后草稿生成有延迟：未认领数减少 ≠ 草稿立即可见，需等待/刷新站点草稿列表
- ⚠️ 列表可能混入其他批次商品：按标题+时间+ID 三重识别目标批次

## 待补全（下次测绘）

- [ ] 认领弹窗的店铺选择控件结构（rc_select？）
- [ ] 站点草稿列表页结构（认领后确认入口）

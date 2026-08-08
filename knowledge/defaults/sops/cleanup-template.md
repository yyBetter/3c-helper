# 清理 · 动作模板

> 基于 `cleanup-page-map.md` 的执行模板。清理任务**必须按本模板执行**。

## 前置

- 读 `cleanup-page-map.md`（控件定位）
- 记录清理前计数基线（切「全部」tab 读总数）

## 动作模板（4 步）

| 步 | 动作 | 定位（地图节） | 操作 | 说明 |
|---|---|---|---|---|
| 1 | 切 tab | 采集箱 tabs | 点击「采集失败(N)」tab | 如果 N=0 跳过，报告"无失败项" |
| 2 | 全选 | 表头全选 checkbox | 真实点击 | 页面提示「已选 N 条」校验 |
| 3 | 批量删除 | 批量操作 → 批量删除 → 确定弹窗 | 真实点击（JS click 不弹菜单） | 弹窗「确 定」确认 |
| 4 | 回读验证 | 「采集失败」tab 计数 | 读 tab 文本 | 采集失败 7→0 且全部相应减少 = 生效 |

## JS 快速勾选（按标题匹配删除误采商品时用）

```js
// 在未认领 tab 中，按标题关键词勾选匹配行
const KEYWORDS = ['智能手机', '全网通', '5G手机', '骁龙', '1TB', '整机', '手机批发', '正品机'];
const rows = Array.from(document.querySelectorAll('tr.vxe-body--row'));
let count = 0;
rows.forEach(tr => {
  const titleEl = tr.querySelector('td.col_9 .no-new-line4');
  const title = titleEl?.getAttribute('title') || titleEl?.textContent || '';
  if (KEYWORDS.some(kw => title.includes(kw))) {
    const cb = tr.querySelector('input[type="checkbox"]');
    if (cb && !cb.checked) { cb.click(); count++; }
  }
});
`已勾选 ${count} 行`;
```

## 回读对比逻辑

- 「采集失败」tab 计数归 0 且列表显示"暂无数据" = 全部清理成功
- 「全部」tab 计数相应减少 = 确认删除生效
- 如有失败原因非 `unsupported crawl url` 或 `跳过采集`，报告中列出供人工判断

## 效率铁律

- 全选 → 批量删除一次完成，禁止逐条删除
- 真实点击展开菜单（JS click 不触发 antd dropdown）
- 清理后回读 tab 计数确认，不凭页面提示

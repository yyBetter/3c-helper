# manifest 模板（knowledge/local/stores/manifest.md）

> 本文件是「项目已初始化」的幂等标记，由 onboard-stores skill 写入/更新。
> 存在 = 已初始化 → 常态任务不再触发引导；缺失/不一致 = 需引导或补齐。

```markdown
# 店铺与选品初始化标记（manifest）

- **初始化日期**：<YYYY-MM-DD>
- **店铺数量**：<N>
- **店铺摘要**：

| 店铺名 | 画像文件名 | 描述文件 | 选品权重/份额 |
|---|---|---|---|
| 潮殼 | store_profiles.md | descriptions/潮殼.md | <sourcing_ratio> |
| 彩家 | store_profiles.md | descriptions/彩家.md | <sourcing_ratio> |

- **选品逻辑**：knowledge/local/sourcing_logic.md（已参数化，从店档取值）
- **最近更新**：<YYYY-MM-DD，追加店铺时改>
```

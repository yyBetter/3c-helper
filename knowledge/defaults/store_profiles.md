# 店铺用户画像（store profiles）— 通用模板

> **认领编辑流程的前置**：认领商品前先读本文件，按商品特征（品类/风格/价位/受众）匹配店铺画像，决定认领到哪个店铺。
> **本文件为无客户标识的通用模板**：客户专属画像放 `knowledge/local/store_profiles.md`（本机实例，git 忽略，优先级最高）；本模板仅说明匹配规则结构，不包含任何真实店铺名称/画像 ID/账号。
> 店铺的 idStr/折扣ID/描述文案/关键词等**可配置项统一在 `config/stores.local.json`**（本机实例数据，由 `scripts/init.mjs` 生成，git 忽略；无则回退仓库模板 `config/stores.json`）。
> **店铺档案结构（v0.3.0）**：每家店 = 本文件画像卡 + stores 配置(身份) + descriptions/<店>.md(文案) + `knowledge/local/sourcing_logic.md` 的「店铺参数引用区块」（sourcing_ratio/category_weight/style_orientation）。选品逻辑从店档取数，不写死店名。

## 画像字段结构（每家店铺一个条目）

```markdown
## <店铺名>（<英文名>）

- **定位**：<一句话定位，如：可爱实用 / 功能科技>
- **目标用户群**：<人群描述>
- **偏好**：<设计/功能偏好清单>
- **店小秘画像 ID**：<audience-xxxxxxxx（编辑画像名）>
- **商品匹配规则**：<按 品类/风格/IP/价位/功能 给出匹配规则>
```

## 通用匹配规则示例（不指向任何真实店铺）

- 可爱风 / 多彩配色 / 卡通非 IP / 挂绳挂件收纳功能 / 平价实用款 → 归入「可爱实用系」店铺
- 防摔 / 散热 / 磁吸 / 支架等进阶功能 / 科技潮流设计 → 归入「功能科技系」店铺
- IP / 侵权风险商品一律不碰（与 sourcing_rules 一致）

> 部署方维护：新增店铺 = 运行 `node scripts/init.mjs` 配置 `config/stores.local.json` + 在 `knowledge/local/descriptions/` 放描述文案 + 在本文件（或本地覆盖文件）加画像条目。

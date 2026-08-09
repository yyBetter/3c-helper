---
name: onboard-stores
description: 3C Helper 店铺初始化与选品逻辑引导（首次部署 / 新增店铺时使用）。当项目尚未初始化店铺、已有店铺新增、选品逻辑（维度/权重/比例）需要重新对齐，或用户说"初始化/引导/加店铺/开始配置"时触发。引导逐项采集：店铺数量、每家店铺的用户画像、固定描述方案、多店铺选品逻辑（比例/权重）——采集完自动沉淀到 knowledge/local 各文件（stores.local.json / store_profiles.md / descriptions/<店>.md / sourcing_logic.md），此后常态任务只读这些沉淀、不再触发本 skill。若项目已初始化且有店铺档，本 skill 直接转入「追加店铺」模式或提示用户改成编辑现有店档。不要在没有明确引导需求时加载本 skill。
agent_created: true
---

# 店铺初始化与选品逻辑引导（onboard-stores）

> 目的：把「新增店铺 = 手工碰 4 处文件」收敛成「一次引导自动沉淀」。首次部署或新增店铺时运行一次，沉淀完成后常态任务只消费这些文件，**不再触发本 skill**（幂等：已初始化则跳过引导）。

## 触发条件（满足其一）

- 项目首次部署，`knowledge/local/stores/manifest.md` 不存在或提示「未初始化」
- 用户新增店铺
- 用户要求重新对齐选品逻辑（比例 / 权重 / 维度）
- 用户说「初始化 / 引导 / 加店铺 / 开始配置」

## 幂等判断（必须先做）

## 0. 现状检查（每次进入先执行）

> 参考 AGENTS.md 断点思想：**先看已有什么，再决定引导还是追加**。

1. 读 `config/stores.local.json`（若存在）→ 已知店铺数 / 各家 idStr / 折扣ID
2. 读 `knowledge/local/store_profiles.md`（若存在）→ 已有画像
3. 读 `knowledge/local/descriptions/`（若存在）→ 已有描述文案
4. 读 `knowledge/local/sourcing_logic.md`（若存在）→ 选品逻辑是否已参数化
5. 读标记 `knowledge/local/stores/manifest.md`（本 skill 写入的初始化标记）

| 现状 | 判定 | 动作 |
|---|---|---|
| 4 处全空 / 无 manifest | **未初始化** | 完整引导（见 §1-§4） |
| 已有 stores 但 manifest 缺失 | **半初始化**（历史手动建的） | 补齐 manifest + 检查各文件一致性，引导缺失项 |
| 已有 stores + manifest | **已初始化** | 追加店铺模式（见 §5）；若用户只想改逻辑 → 直接编辑 corresponding 文件 |

## 1. 引导 · 店铺数量与身份

逐家问（每家一轮）：

- **店铺名称**（如 潮殼）
- **店小秘 idStr**（纯数字，认领接口用；必须唯一，同 `init.mjs` 校验）
- **折扣活动 ID**（纯数字，必填）
- **匹配关键词**（逗号分隔，标题/变种名规则匹配用）
- **英文画像名**（店小秘编辑画像 audience id 后缀，可选）

> 收集完以上身份字段后，**复用 `scripts/init.mjs` 写入 `config/stores.local.json`**（原子写入、idStr 唯一性/数字/非空描述校验都由它保证）。不手写 JSON 覆盖其校验。若需脚本化非交互写入，可参考 `init.mjs` 的 stores 数组结构直接调其逻辑。

## 2. 引导 · 每家店铺的用户画像

每家店填一张画像卡，写入 `knowledge/local/store_profiles.md`：

- **定位**：一句话（如 功能科技 / 可爱实用）
- **目标用户群**：人群描述（地区/年龄/机型/审美偏好）
- **偏好**：设计/功能偏好清单（防摔/磁吸/挂绳/可爱/马卡龙…）
- **店小秘画像 ID**：`audience-xxxx`
- **商品匹配规则**：按 品类/风格/价位/功能 给出 → 落在哪家店

> 模板见 `references/store-profile-template.md`。认领匹配规则（关键词表）若需新增，一并更新 store_profiles.md 底部的关键词归属表。

## 3. 引导 · 每家店铺的固定描述方案

每家店一份描述文案，写入 `knowledge/local/descriptions/<店铺名>.md`，并在 `stores.local.json` 的 `descriptionFile` 指向它（init.mjs 已处理）。

- 文案 = 固定格式化模板（出货运费/型号咨询/评价激励等），**不要**写具体商品信息
- 参考现有 `knowledge/local/descriptions/潮殼.md`、`彩家.md` 的体例
- 新增店铺若暂无内容：先放一份占位模板，标注「待补充」，不阻塞引导后流程

## 4. 引导 · 选品逻辑参数化

把 `docs/multi-dimensional-sourcing-logic.md` 的策略灌入 `knowledge/local/sourcing_logic.md`，并**参数化店铺维度**：

- 品类权重（手机壳/挂绳/耳机壳/表壳/平板壳）、源头配比（52HQB/1688）、机型×风格旋转的**数值默认**放 `sourcing_logic.md` 的「默认锚」
- **店铺分配**不写死店名：改为「按店铺档(store_profiles + stores 配置)的基准件数/品类权重/风格取向取值」，在 `sourcing_logic.md` 里留「店铺参数引用区块」，各店档字段与逻辑字段一一对应
- **铁律**：加店铺 = 加一份店档 → 逻辑零改动；网络/逻辑只认店档变量，禁止硬编码店名

> 若不想重写逻辑全文，最小化做法：保留 docs 版为「研究出处」，`sourcing_logic.md` 为「可执行参数化总纲」，把 §1-§7 维度保留、§4 店铺分配改为从店档取值。

## 5. 追加店铺（已初始化时）

- 问是否「追加」而非「重建」；默认追加，保留现有店铺
- 对新增店铺重复 §1-§3（身份 → 画像 → 描述）
- 选品逻辑若需为新增店分配比例：在该店店档写入 `sourcing_ratio` / `category_weight` / `style_orientation` 字段，逻辑读取后自动纳入全局分配（需触发重新均衡，见 references/equilibration-note.md）
- 追加完成更新 `knowledge/local/stores/manifest.md`（店铺数 + 更新日期）

## 6. 沉淀产物清单（本 skill 的全部写入）

| 产物 | 路径 | 内容 |
|---|---|---|
| 店铺身份 | `config/stores.local.json` | 名称/idStr/折扣/描述文件/匹配关键词（init.mjs 写） |
| 店铺画像 | `knowledge/local/store_profiles.md` | 每店画像卡 + 关键词归属表 |
| 描述方案 | `knowledge/local/descriptions/<店>.md` | 每店固定文案 |
| 选品逻辑 | `knowledge/local/sourcing_logic.md` | 参数化策略总纲（店铺维度从店档取） |
| 初始化标记 | `knowledge/local/stores/manifest.md` | 已初始化证明 + 店铺数/各店摘要 |

## 7. 完成后

- 汇总报告：初始化了 N 家店、各店画像/描述/逻辑已沉淀、manifest 已写入
- 提示用户：后续常态任务（采集/认领/编辑/趋势）会自动加载以上文件，**本 skill 不再触发**；新增店铺时重跑本 skill 走 §5

## 相关引用

- 店铺配置/校验：`scripts/init.mjs`
- 店铺匹配规则：`knowledge/local/store_profiles.md`
- 编辑描述文案：`knowledge/defaults/editing_rules.md` §6/§7
- 找品规则：`knowledge/defaults/sourcing_rules.md`
- 选品逻辑研究出处：`docs/multi-dimensional-sourcing-logic.md` 及配套三篇

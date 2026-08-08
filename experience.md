# 经验记忆（语义记忆）

> 本文件是 Agent 的长期语义记忆。规则：**每次执行开始读，执行结束更新**。
> 只记录"未来可消费"的提炼信息；原始日志一律不写这里（在 pi run 历史与会话日志中）。
> **遗忘机制**：每次执行时验证经验是否仍然有效，失效的标注或删除，不堆积过期信息。
> **容量上限（D6 修复）**：本文件应 ≤15KB；超出时归档旧条目到 experience-archive.md。

## 用户偏好（想要 / 不想要）

- （待积累。示例：想要--价格带 100-300 TWD；不想要--仿牌、高价、易碎品）

## 教训（踩过的坑，只记可复用的结论）

> **标签约定（D20，2026-08-08）**：新教训以 `**【标签】**` 开头，标签取值见 knowledge/verification-checklist.md 失败分类（调错工具/参数错/上下文膨胀/页面改版/接口变更/环境故障/网关网络）；旧条目不带标签不强制回改。

### 环境

- **Telegram 消息可靠性（2026-08-08 全链路修复，D21）**：用户反馈"消息很多都是错的"，根因四类：① 双 bridge 实例（watchdog 手动拉起 + launchd KeepAlive 同时管理）→ getUpdates Conflict → 消息丢失/错乱。**修复：watchdog 不再手动拉起 bot-bridge，恢复交给 launchd**；② 失败误报：run 收尾断连（provider_error/crash）但产物已落地，bridge 仍发"❌ 任务失败"。**修复：checkFailedRuns 发通知前查 current_task.json status=completed + session 尾部完成标志，已落地改发"⚠️ 任务中断"**；③ launchd plist 只设 NODE_PATH 不设 PATH → bridge 内 exec pi-reactor 报 `env: node: No such file`。**修复：三个 plist 都补 PATH**；④ agent 写 current_task.json 的 started_at 用未来日期（如 2026-08-09 实际 08-08）→ 进度消息显示负数分钟。**修复：bridge 钳制 elapsed<0 为 0；agent 写时间戳必须用 `date` 命令实取**。
- **run 判定 FAIL（provider_error/crash）≠ 工作未落地**：run #45/#48 收尾网关断连被判 provider_error，但实际产物均已落地（#45=60 件全链路仅缺最终报告；#48=记忆整理教训已写入、报告已发）；run #46 盲目 rerun 全量后早期 crash。任务判失败先回读店小秘实际状态（count.json/草稿箱）确认缺口，只补缺口；收尾核对+发报可单独轻量 run。
- **时间戳/日期必须用 `date` 命令实取（2026-08-08 教训）**：写 current_task.json / reports.md 时，日期与 started_at 必须来自 `date` 命令实际输出（或 ISO 字符串截取），禁止凭空推断/推算——曾连续把 2026-08-08 写成 08-09（未来日期），污染 current_task.json（进度显示负数分钟）、reports.md 标题、TODO.md 头部，且后续 agent 读被污染的 TODO 头继续误写。
- **MODULE_NOT_FOUND 崩溃**：pi 更新/包管理清除依赖链接。修复：`bash ops/restore-env.sh`（重装 pi + NODE_PATH）。preflight 自检自愈可自动处理。详见 HANDOFF.md「环境自愈机制」。
- **opencode 网关 503**：临时故障，等待重试，不是项目问题。

### 采集

- **1688 搜索框输入中文乱码**：1688 URL 关键词参数用 **GBK 编码**（非 UTF-8）。`encodeURIComponent` 和浏览器地址栏默认 UTF-8 → 乱码。`browser_fill` / `browser_type_text` 打中文也乱码（IME 问题）。方案：① **直构 GBK URL（2026-08-08 实测最简单）**：`python3 -c "import urllib.parse; print(urllib.parse.quote_from_bytes('手机壳'.encode('gbk')))"` 得 `%B4%C5%CE%FC%CA%D6%BB%FA%BF%C7`，拼 `offer_search.htm?keywords=<该串>` 直开即正常（标题无乱码）；② GBK 表单提交法：先导航 `www.1688.com`，再 JS `form.acceptCharset='gbk'` + `form.submit()`（2026-08-08 实测）。两种等价，方式 A 少一步。
- **1688 搜索风控**：并行 >3 标签触发验证码拦截（持续 10min+）。限 2-3 标签/次、间隔 ≥10s；触发后**先发 Telegram 截图通知人工滑动**，等 5min 超时转 52HQB 补足，不硬等。
- **52HQB 扩展采集间歇性挂起**：按钮卡「采集中...」不完成。扩展重启（chrome://extensions 关->开店小秘助手）可恢复；挂起件直接换品。
- **52HQB 重复预判**：`.repeat-crawl-pro` 类名是隐藏模板元素，命中 ≠ 重复。真实信号 = 悬浮面板按钮文案：「开始采集」=可采、「查看已采集数据」=已采/去重、「重复采集」=已采换品。
- **isCollect 不可靠（D19，2026-08-08 实测）**：52HQB 列表页 `isCollect` 字段全为 0（我们通过扩展采集的商品，52HQB 端不标记）——用它过滤等于没过滤。**已采判定只能从店小秘拉**：任务开始从采集箱「全部」tab 翻页收集来源 ID（52HQB 商品 ID + 1688 offerId），找品粗筛对照（见 sourcing-template.md 步骤 0.5）。run #50 的 52HQB 31 候选全重复、6.5 分钟白费的根因就是没预筛。
- **52HQB 链接采集不兼容**：店小秘「链接采集」对 52hqb.com URL 返回 `unsupported crawl url`，勿走此路线。52HQB 走详情页按钮采集。
- **1688 误采手机整机**：搜索「手机壳」会混入山寨手机。粗筛必须看属性描述（网络制式/运行内存/电池容量 = 手机整机），标题含智能手机/全网通/5G/骁龙/1TB 仅是辅助信号。
- **粗筛 ID 对照必须用完整池（2026-08-08 重蹈）**：1688 编织挂绳页粗筛时硬编码了 12 个 ID 的子集（非完整 163 池），漏掉 956664378815（实际已在库）→ 提交后被服务端 repeatCheck 去重（缺 1 件补采）。教训：对照集必须来自步骤 0.5 完整落盘文件，禁止手写子集；服务端去重是最后兜底不是第一道防线。
- **1688 手机挂绳方向可复用（2026-08-08 实测）**：关键词「编织手机挂绳」「手机挂件」命中率高且多为未采新品（一页 10-11 新），价格 0.4-6.8 CNY 全在价格带内，彩家店铺素材充足。
- **采集失败项残留**：任务中断后店小秘采集箱会残留失败记录，下次任务前先清理（采集失败 tab -> 全选 -> 批量删除）。
- **按钮成功文案不可信**：52HQB 按钮显示「采集成功」≠ 入库。一律以 count.json 增量为准。

### 认领

- **stat 滞后（D7）**：batchCollectMoreShop 返回成功后 stat.no 不立即更新。重试前必须用 `getByProductId` 确认该件确实未认领，否则生成重复草稿。认领对账以列表内容 + 草稿数 + checkProcess msg 为准。
- **草稿 id 超 JS 安全整数**：pageList.json 返回的 id 超过 2^53，JS Number 精度丢失。权威 id = 草稿箱 DOM `tr.vxe-body--row[rowid]` 属性（字符串）。禁止对 id 做算术。
- **index.json 分页失效**：pageNo/page/pageIndex 参数全部无效，恒返回前 50 行。读全部未认领需走页面 DOM 翻页。
- **getByProductId 参数是 collect record idStr**（333968434192xxxxx 格式），不是 52HQB 商品 ID。限速 ≥1.5s/次。
- **pageList 只认 GET query（run #47 固化，重要）**：`GET /api/shopeeProduct/pageList.json?dxmState=draft&shopId=-1&pageNo=&pageSize=`，100 条/页可全量收齐；**响应结构 = `data.page.list`（非 data.list），`totalSize` 在 `data.page`**；POST form 方式返回空（edit-template.md 里的 POST 用法以本条为准）。
- **草稿箱 DOM 标题列 = 来源标题**（非编辑后 A 前缀标题）→ 核对 A 前缀/ParentSKU 必须走 pageList API 读编辑后 name。
- **pageList id 与编辑页 id ±1 漂移无规律**（pageList …37704 ↔ DOM 编辑链接 …37705）→ 按 id 精确匹配不可靠，核对用「创建时间倒序取最新 N 件 + 决策标题双向匹配」。
- **草稿箱操作列懒渲染（2026-08-08 实测）**：草稿箱表格虚拟滚动，操作列（编辑链接）只渲染可见行（100 行只出 3 个编辑链接），滚动不触发加载 → **±1 探测法更可靠**：对 pageList id 逐个试 id±1 调 `edit.json`，按标题片段+shopId 匹配确认有效编辑 id（20 件 ~1.5min 全定位；比 DOM 滚动收集稳）。
- **批量保存工具响应超时 ≠ 失败**：60 件批量保存工具报超时，实际已全部落盘（回读 code=0 + verify 零差异）；遇超时先抽查回读确认，勿直接重试造成重复草稿。

### 编辑

- **编辑接口直调**：配方全量在 `edit-template.md`「⚡ 接口直调编辑」节。关键：zip 必须 deflate（method=8）；FormData 用 `fd.set`；只改目标字段其余原样回传。
- **保存基底禁止跨商品复用**：基底必须来自目标商品自己（edit.json 原值 + URL id）。用其他商品保存 JSON 改 id 会整包覆盖目标商品。
- **isVip=3 ≠ 无 product**：isVip=3 是账号 VIP 标记，product 完整存在。探测就绪条件 = `!!data.product`。
- **attributes 可能是字符串 "null"**：`JSON.parse('null')` 不抛异常返回 null，后续 map 崩溃。修复：`JSON.parse(...) || []`。
- **标题 60 字服务端计数偏大**：人工算 58 服务端可能 len=61。生成标题直接留 ≤55 字余量。
- **非手机壳类目保留**：表壳/挂绳/耳机壳等非 100490 类目不改类目、不推 100488 品牌属性。仅 100490 手机壳需类目修正。
- **100275 = 移动镜头（廣角鏡頭）类目（2026-08-08 实测）**：采集来的手机壳若被错分到 100275（标题含「护镜/镜头框」易被归镜头类）必须修正为 100490；判断方法 = 开编辑页 UI 读类目 cascader 文本。
- **保存按钮无响应时刷新页面**：页面长时间挂起后保存点击无反应（无 toast 无请求），刷新页面后首次点击即成功。

### 趋势

- **谷歌趋势 explore**：主路径 = 直构 explore URL 让页面自加载，JS 读 DOM。widgetdata 手动 fetch 会 429，勿试。
- **TikTok 创意中心**：需要登录（未登录重定向 /pc/en），跳过记录不硬闯。

## 来源状态

| 来源 | 状态 | 备注 |
|---|---|---|
| 谷歌趋势（TW） | ✅ 可用（主路径稳定） | 直构 explore URL 页面自调 widgetdata 全 200；autocomplete 免 token 稳定 |
| TikTok 创意中心 | 需要登录 | 跳过记录，不硬闯 |
| 52HQB | 已登录可用 | 按钮采集链路可用（扩展正常时）；链接采集不兼容 |
| 1688 | 已登录可用 | 链接采集有效；并行搜索限 2-3 标签 |
| 拼多多 | 已砍（首版） | 链路验证后再评估 |

## 历史方向（最近采过什么，避免重复）

- **2026-08-08 趋势方向**：① iPhone 17/17 Pro Max 磁吸防摔壳（+3550%/+1800%）② AirPods Pro 3 磁吸保护套（+1700%）③ Apple Watch 11/Ultra 3 表壳（+2200%/+2250%）④ iPad Air M4/Pro M5/A16 平板壳 ⑤ 手机挂绳/斜挎背带 ⑥ MagSafe 磁吸折叠支架。手机壳大盘近 8 周 1.76 倍上升。
- **2026-08-07 采集方向**：iPhone 16e/17 透明防摔/马卡龙磁吸/液态硅胶/磨砂/冰雾磁吸壳（1688）；iPhone 17 磁吸 CD纹/旋转支架/液态硅胶/蜂窝散热（52HQB）。

## 人工干预记录

- （待积累。示例：用户在某日手动登录了店小秘；用户放弃了某目标）

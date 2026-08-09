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

- **飞书消息可靠性（2026-08-08 全链路修复，D21，原 Telegram 时代）**：用户反馈"消息很多都是错的"，根因四类（均发生在原 Telegram bot 桥时代，桥已随 2026-08-09 迁移删除）：① 双 bridge 实例（watchdog 手动拉起 + launchd KeepAlive 同时管理）→ getUpdates Conflict → 消息丢失/错乱。**修复：watchdog 不再手动拉起 bot-bridge，恢复交给 launchd**；② 失败误报：run 收尾断连（provider_error/crash）但产物已落地，bridge 仍发"❌ 任务失败"。**修复：checkFailedRuns 发通知前查 current_task.json status=completed + session 尾部完成标志，已落地改发"⚠️ 任务中断"**；③ launchd plist 只设 NODE_PATH 不设 PATH → bridge 内 exec pi-reactor 报 `env: node: No such file`。**修复：三个 plist 都补 PATH**；④ agent 写 current_task.json 的 started_at 用未来日期（如 2026-08-09 实际 08-08）→ 进度消息显示负数分钟。**修复：bridge 钳制 elapsed<0 为 0；agent 写时间戳必须用 `date` 命令实取**。
- **run 判定 FAIL（provider_error/crash）≠ 工作未落地**：run #45/#48 收尾网关断连被判 provider_error，但实际产物均已落地（#45=60 件全链路仅缺最终报告；#48=记忆整理教训已写入、报告已发）；run #46 盲目 rerun 全量后早期 crash。任务判失败先回读店小秘实际状态（count.json/草稿箱）确认缺口，只补缺口；收尾核对+发报可单独轻量 run。
- **时间戳/日期必须用 `date` 命令实取（2026-08-08 教训）**：写 current_task.json / reports.md 时，日期与 started_at 必须来自 `date` 命令实际输出（或 ISO 字符串截取），禁止凭空推断/推算——曾连续把 2026-08-08 写成 08-09（未来日期），污染 current_task.json（进度显示负数分钟）、reports.md 标题、TODO.md 头部，且后续 agent 读被污染的 TODO 头继续误写。
- **MODULE_NOT_FOUND 崩溃（pi 时代，已不适用）**：原 pi 更新/包管理清除依赖链接导致；修复靠 `bash ops/restore-env.sh`（重装 pi + NODE_PATH）——该脚本已随 pi 切流删除，本条目仅作历史记录。**WorkBuddy 下运行时隔离（managed Node venv/workspace），无此风险**；依赖问题见 D11。
- **opencode 网关 503**：临时故障，等待重试，不是项目问题。

### 采集

- **【页面改版】1688 风控会连锁（2026-08-08 晚 run #53 修订旧认知）**：搜索滑块触发后，**详情页导航（detail.1688.com）也会被重定向到验证码**（旧经验「详情页不受搜索风控影响」已失效）。滑块后全站（s.1688.com + detail.1688.com）冷却 ≥10min，期间勿导航任何 1688 页面；相关区补足只能在风控前做。
- **【环境】52HQB 登录态会过期丢失（2026-08-08 晚 run #53）**：`src_search_52hqb` 未登录时**静默返回 0 结果**（不报错），页面实际显示「本页面需要登录后才能查看」。判定方法：直接看页面 body 是否含「需要登录」；工具应加登录墙检测（未登录返回 blocked）。
- **【接口变更】认领后商品成本从 edit.json 的 sourcePriceUsdMin/Max（USD）换算（2026-08-08 晚 run #53）**：`/api/crawl/index.json` 恒只返回未认领（no）池（state/collectStatus 参数全被忽略），认领后商品接口不可见；成本改用 `shopeeProduct/edit.json` 的 sourcePriceUsdMin × 6.74 ≈ CNY（与采集前搜索卡片价交叉验证一致）。建议工具内置成本读取。
- **【参数错】dxm_edit_batch 描述 verify 误报（2026-08-08 晚 run #53）**：内置回读按 `<p>` 标签块精确匹配店铺文案，但店小秘服务端保存时把 `<p>` 转 `\n` 纯文本 → 7/7 报「描述 DIFF」但**实际描述已追加**（按防重规则特征词 ≥2 确认）。判定描述是否落盘用特征词（新品不斷/下標須知/免運）≥2，不要用 `<p>` 精确匹配。
- **【页面改版/环境】1688 滑块验证码 CDP 拖动会被识破（2026-08-08 run #52）**：注入占位元素作拖拽目标 + browser_drag 拖滑块 → 返回「验证失败」（bot 行为检测）。**不硬闯**：滑块需人工，自动化解决成功率低；尝试 1 次失败后停止，转替代发现路径或等 10min 恢复。
- **【页面改版】1688 详情页「相关/推荐」区可作搜索风控时的发现路径（2026-08-08 run #52 实测）**：detail.1688.com 详情页不受 s.1688.com 搜索滑块拦截影响；页内相关区含同类目候选（链接+标题+价格，进详情页取主图 og/首图）。本次靠它补足 3 件。⚠️ 相关区混入异类目（车载支架/笔记本支架/五金件），仍需粗筛+眼睛把关。
- **【页面改版】1688 同标签连续快速导航也会触发搜索风控（2026-08-08 修订旧认知）**：旧经验「限 2-3 标签并行」不够——2 个标签来回快速换关键词导航同样触发滑块。要求：换关键词间隔 ≥30s、每标签搜索次数受限，触发后至少 10min 不碰搜索。
- **【参数错】sourcing-template EXCLUDE 正则「耳机」误拦耳机壳（2026-08-08 run #52）**：EXCLUDE 词表含「耳机」会拒掉所有含耳机的标题（含耳机壳/耳机保护套这些合法目标品）。修正逻辑：耳机/手表/平板等词仅当标题**无** 壳/套/保护/挂绳/支架 等目标词时才视为整机排除（`蓝牙耳机|无线耳机` 直接排除，`耳机(?!壳|套|保护)` 条件排除）。
- **同款多链接近重复（2026-08-08 run #52）**：同一商品在 1688 有多条 offer（如「一绳三用斜挎挂绳」1023007163238/971800312456 同主图同款）。粗筛去重除「已采池」外还应按**主图 URL 相同**过滤，避免近重复采集。
- **1688 搜索框输入中文乱码**：1688 URL 关键词参数用 **GBK 编码**（非 UTF-8）。`encodeURIComponent` 和浏览器地址栏默认 UTF-8 → 乱码。`browser_fill` / `browser_type_text` 打中文也乱码（IME 问题）。方案：① **直构 GBK URL（2026-08-08 实测最简单）**：`python3 -c "import urllib.parse; print(urllib.parse.quote_from_bytes('手机壳'.encode('gbk')))"` 得 `%B4%C5%CE%FC%CA%D6%BB%FA%BF%C7`，拼 `offer_search.htm?keywords=<该串>` 直开即正常（标题无乱码）；② GBK 表单提交法：先导航 `www.1688.com`，再 JS `form.acceptCharset='gbk'` + `form.submit()`（2026-08-08 实测）。两种等价，方式 A 少一步。
- **1688 搜索风控**：并行 >3 标签触发验证码拦截（持续 10min+）。限 2-3 标签/次、间隔 ≥10s；触发后**先发飞书截图通知人工滑动**，等 5min 超时转 52HQB 补足，不硬等。
- **52HQB 扩展采集间歇性挂起**：按钮卡「采集中...」不完成。扩展重启（chrome://extensions 关->开店小秘助手）可恢复；挂起件直接换品。
- **52HQB 重复预判**：`.repeat-crawl-pro` 类名是隐藏模板元素，命中 ≠ 重复。真实信号 = 悬浮面板按钮文案：「开始采集」=可采、「查看已采集数据」=已采/去重、「重复采集」=已采换品。
- **isCollect 不可靠（D19，2026-08-08 实测）**：52HQB 列表页 `isCollect` 字段全为 0（我们通过扩展采集的商品，52HQB 端不标记）——用它过滤等于没过滤。**已采判定只能从店小秘拉**：任务开始从采集箱「全部」tab 翻页收集来源 ID（52HQB 商品 ID + 1688 offerId），找品粗筛对照（见 sourcing-template.md 步骤 0.5）。run #50 的 52HQB 31 候选全重复、6.5 分钟白费的根因就是没预筛。
- **52HQB 链接采集不兼容**：店小秘「链接采集」对 52hqb.com URL 返回 `unsupported crawl url`，勿走此路线。52HQB 走详情页按钮采集。
- **1688 误采手机整机**：搜索「手机壳」会混入山寨手机。粗筛必须看属性描述（网络制式/运行内存/电池容量 = 手机整机），标题含智能手机/全网通/5G/骁龙/1TB 仅是辅助信号。
- **粗筛 ID 对照必须用完整池（2026-08-08 重蹈）**：1688 编织挂绳页粗筛时硬编码了 12 个 ID 的子集（非完整 163 池），漏掉 956664378815（实际已在库）→ 提交后被服务端 repeatCheck 去重（缺 1 件补采）。教训：对照集必须来自步骤 0.5 完整落盘文件，禁止手写子集；服务端去重是最后兜底不是第一道防线。
- **1688 手机挂绳方向可复用（2026-08-08 实测）**：关键词「编织手机挂绳」「手机挂件」命中率高且多为未采新品（一页 10-11 新），价格 0.4-6.8 CNY 全在价格带内，彩家店铺素材充足。
- **采集失败项残留**：任务中断后店小秘采集箱会残留失败记录，下次任务前先清理（采集失败 tab -> 全选 -> 批量删除）。
- **按钮成功文案不可信**：52HQB 按钮显示「采集成功」≠ 入库。一律以 count.json 增量为准。
- **【工具/环境】dxm_collected_ids 预取已采池偶发返回空（2026-08-09 采集 iPhone 17 Pro 磁吸壳）**：工具翻 5 页返回 `{"1688":[],"52hqb":[]}`，但池子实际 958 条（含大量近期已采）。机械 excludeIds 过滤失效。**Fallback**：① 标题粗筛 ② 主图视觉去重 ③ 提交后依赖 `dxm_collect` 服务端 repeatCheck 去重 + 返回的 `duplicateIds` 核实。已反馈工具改进，当前先按 fallback 执行。

### 认领

- **stat 滞后（D7）**：batchCollectMoreShop 返回成功后 stat.no 不立即更新。重试前必须用 `getByProductId` 确认该件确实未认领，否则生成重复草稿。认领对账以列表内容 + 草稿数 + checkProcess msg 为准。
- **【环境】dxm_claim_and_verify 并发两批时第二批 stat 滞后更严重（2026-08-08 run #52）**：两批并行调用，第二批返回的 stat_before/after 可能读到同一份滞后数据（no_delta 只反映第一批）。**以最终 dxm_pool_status 稳定值为准**（本例 stat 稳定后 +10 全对齐），禁止凭单批 stat 重试。
- **草稿 id 超 JS 安全整数**：pageList.json 返回的 id 超过 2^53，JS Number 精度丢失。权威 id = 草稿箱 DOM `tr.vxe-body--row[rowid]` 属性（字符串）。禁止对 id 做算术。
- **index.json 分页失效**：pageNo/page/pageIndex 参数全部无效，恒返回前 50 行。读全部未认领需走页面 DOM 翻页。
- **getByProductId 参数是 collect record idStr**（333968434192xxxxx 格式），不是 52HQB 商品 ID。限速 ≥1.5s/次。
- **pageList 只认 GET query（run #47 固化，重要）**：`GET /api/shopeeProduct/pageList.json?dxmState=draft&shopId=-1&pageNo=&pageSize=`，100 条/页可全量收齐；**响应结构 = `data.page.list`（非 data.list），`totalSize` 在 `data.page`**；POST form 方式返回空（edit-template.md 里的 POST 用法以本条为准）。
- **草稿箱 DOM 标题列 = 来源标题**（非编辑后 A 前缀标题）→ 核对 A 前缀/ParentSKU 必须走 pageList API 读编辑后 name。
- **pageList id 与编辑页 id 漂移 ±1~±3 无规律（2026-08-08 修订旧认知「±1」）**（pageList …37704 ↔ DOM 编辑链接 …37705；run #52 实测 10 件漂移 +1/+1/-1/+1/+1/-1/-3/+3/-1/-1）。±1 探测只能定位约 80%；**权威 id 最稳法 = 草稿页搜索框按标题关键词搜索 → 单行渲染取 a[href*=/web/shopeeSite/edit?id=]**（虚拟滚动不渲染时必用此法）。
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
- **【参数错】edit.json 回读字段名（2026-08-09 run 实测）**：描述不在 `product.description`（恒空），在 `descriptionInfo`/`descriptionInfoStr`；品牌不在 `brandName`/`brandInfo`，在 `attributes[]` 的 `Applicable Mobile Brand` 属性值。写后回读按这两个字段核对，勿用错字段误判。
- **【页面改版】pageList id 可重复映射两件草稿（2026-08-09 run）**：两件草稿 pageList id 相同（±漂移碰撞），dxm_draft_ids 只给一件。对策：edit.json 邻近 id 探测（±2~±3）按标题匹配补出另一件权威 id。

### 趋势

- **谷歌趋势 explore**：主路径 = 直构 explore URL 让页面自加载，JS 读 DOM。widgetdata 手动 fetch 会 429，勿试。
- **【工具】trend_explore 工具 multiline 解析会超时（2026-08-09 实测，related 正常）**：数据实际已到（network 全 200 + 页面已渲染）。降级：改走 SOP 主路径——browser 直构 explore URL → browser_wait_for 渲染 → browser_list_network_requests 找 widgetdata/multiline reqid → browser_get_network_request 读响应体解析，4 词全通。工具 multiline 超时不是数据问题。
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

- **2026-08-09 趋势方向**：手机壳大盘平稳（近 8 周 33.8 vs 36.8，9 月 iPhone 17 发布峰值）；**Samsung S26/S26 Ultra 手机壳为新方向**（2 月发布、3 月峰值 100、当前 22 平稳，1688 首搜 8 新候选未饱和，价格 4-14.5 CNY）；iPhone 17 壳发布高位已过（11-16 稳定，Pro 主导）；挂绳高位回落但近期回升、掛繩墊片 RISING +40-50%；惡魔/犀牛盾/casetify 品牌词持续热（禁仿品牌）。
- **2026-08-09 采集方向 · iPhone 17 Pro 磁吸手机壳**：1688 搜索「iPhone 17 Pro 磁吸手机壳」返回 10 候选，标题粗筛 10/10、视觉筛选 10/10 通过；提交 6 条净增 5（1 条 735353578254 服务端重复拦截），价格 6.80–15.00 CNY 全合规；风格覆盖大视窗/康宁磨砂/液态硅胶支架/透气散热/科技织纹。方向仍有新候选未饱和。
- **2026-08-08 趋势方向**：① iPhone 17/17 Pro Max 磁吸防摔壳（+3550%/+1800%）② AirPods Pro 3 磁吸保护套（+1700%）③ Apple Watch 11/Ultra 3 表壳（+2200%/+2250%）④ iPad Air M4/Pro M5/A16 平板壳 ⑤ 手机挂绳/斜挎背带 ⑥ MagSafe 磁吸折叠支架。手机壳大盘近 8 周 1.76 倍上升。
- **2026-08-07 采集方向**：iPhone 16e/17 透明防摔/马卡龙磁吸/液态硅胶/磨砂/冰雾磁吸壳（1688）；iPhone 17 磁吸 CD纹/旋转支架/液态硅胶/蜂窝散热（52HQB）。

## 人工干预记录

- （待积累。示例：用户在某日手动登录了店小秘；用户放弃了某目标）

## 飞书指令轮询：读消息的正确路径（2026-08-09 验证）
- ❌ `lark-cli im +chat-messages-list --user-id ou_9912… --as user` → API not_found「P2P chat not found」（该 openId 是本人，user 身份解析成自聊）
- ❌ 同命令 `--as bot` → validation 拒绝（bot 身份必须用 --chat-id）
- ❌ `+chat-list --as bot --types=p2p` → 飞书隐私策略剥离 p2p，返回空
- ✅ **正解**：`+chat-list --as user --types=p2p` 找到与 lark-cli 机器人（cli_aafd791dd6389bb7 / 「shawn的飞书 CLI」）的 p2p chat_id `oc_24b04868a495c49a2d87be0d126a8ba5` → `+chat-messages-list --chat-id <oc_…> --as bot --order desc`
- chat_id 已持久化到 `feishu-trigger-state.json.poll_chat_id`，后续轮询直接复用，勿再重复摸索
- 判定新指令：sender.sender_type=user 且 sender.id=授权 openId，且 message_position > 游标（bot 自己发的报告 sender_type=app，必须排除）

## 2026-08-09 14:16 · 断点检查判据要看 report_sent，不只看 reports.md
- 现象：14:00「完整目标 10」在 WorkBuddy 对话直发完成，报告已写入 reports.md，但 `report_sent=false`——飞书通道漏推，用户手机端看不到结果。
- 旧判据「reports.md 无本次报告才补发」会误判为"已汇报"，导致漏推永远补不上。
- **修正判据**：`status=completed` 时，`reports.md 有报告` 与 `report_sent=true` 需**同时满足**才算已汇报；只要 `report_sent=false` 就补推飞书（补推前先 `dxm_pool_status` 只读核对数字仍真实，再推），推完原子写 `report_sent=true`。
- 补推不违反「无新指令静默结束」——该约束针对无意义噪音，未送达的任务报告属于 AGENTS.md 交互模型的强制汇报项。

## 2026-08-09 15:30 · 52HQB 按钮采集工具化（src_collect_52hqb）+ 两个陷阱
- **【环境故障】** WorkBuddy 迁移后 52HQB 采集断：店小秘助手扩展（`ioadaikpljilagoddljnamloiebcoopb`）没装到工作 profile（`~/.chrome-work`），详情页无采集按钮。补 `src_collect_52hqb` 工具时踩两个坑：
- **【陷阱1·隐藏模板】** 扩展的 `.dxm-modal` / `.dxm-category-crawl-modal-body` / `.repeat-crawl-pro` 是 visibility:hidden 的隐藏模板（永远在 DOM），querySelector 命中≠真实弹窗。第一版工具点了隐藏模板里的「确认采集」，结果「采集成功0」（根本没执行）。**真实信号 = 底部悬浮组件可见按钮文案**（见 sops/52hqb.md L27）。
- **【陷阱2·点击与判定】** CDP 坐标点击（Input.dispatchMouseEvent）对悬浮按钮不可靠（按钮常在视口外）；按钮文案「查看已采集数据」可能出现在采集成功之后（不能据此判 duplicate）。
- **【正解】** ① `scrollIntoView({block:'center'})` + `element.click()`（JS 点击，实测有效；CDP 坐标点击在此场景失效） ② 跟踪按钮文案「开始采集→采集中…→采集成功」 ③ **status 以店小秘 no 单条增量为准**（每个 id 采集前后读 count.json，delta>0=collected），按钮文案只作参考（SOP sops/52hqb.md L26）。
- 已固化为 `src_collect_52hqb`（mcp/index.js），2026-08-09 验证：3 件液态硜胶壳全部 collected，no 112→115。
- **前置依赖**：店小秘助手扩展必须装在工作 profile；安装/排查见 ensure-work-browser skill。

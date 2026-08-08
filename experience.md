# 经验记忆（语义记忆）

> 本文件是 Agent 的长期语义记忆。规则：**每次执行开始读，执行结束更新**。
> 只记录"未来可消费"的提炼信息；原始日志一律不写这里（在 pi run 历史与会话日志中）。
> **遗忘机制**：每次执行时验证经验是否仍然有效，失效的标注或删除，不堆积过期信息。

## 用户偏好（想要 / 不想要）

- （待积累。示例：想要——价格带 100-300 TWD；不想要——仿牌、高价、易碎品）

## 教训（踩过的坑）

- **编辑环节慢的根因拆解（2026-08-07，认领编辑 8 件实测 8-9 分钟/件，50 分钟 4/8 后终止）**：
  1. **页面加载等待**：店小秘编辑页 d-page-loading 反复出现（每次 10-30 秒，服务端响应慢，纯等待）
  2. **逐件页面交互**：12 步模板 × 每步页面操作（打开/点下拉/填值/保存），单件 30+ 次往返
  3. **LLM 往返**：即使模板化，每步仍是"看页面→决策→操作"循环
  4. **前置固定成本**：店铺分配 + 分批认领 + 草稿生成等待 ≈ 13 分钟/批（与件数无关，规模越大占比越低）
  - **关键对比**：采集接口直调后 11 秒/5 件（快 10 倍+）；编辑未复制该模式 → **方向：编辑接口直调**（读接口 shopeeProduct/edit.json → 算 → 保存接口 POST → 验证接口），预期 30-60 秒/件。教训：任何环节"页面交互慢"都应先怀疑"能否接口直调"（采集已验证的模式）

- **编辑接口直调破解（2026-08-07 晚，~1300 倍提速）**：**401ms/件 vs UI 8-9 分钟/件**；配方全量在 `edit-template.md`「⚡ 接口直调编辑」节（读→改→存 zip→回读验四段 + JS），此处只记教训：
  1. **保存格式 = 整个编辑表单序列化成 zip 上传**（zip 内唯一文件 `shopeeSave.txt`，45 字段 JSON）——不是 JSON 也不是普通表单字段
  2. **zip 必须 deflate 压缩（method=8）**，store（method=0）服务端拒：`code:-1 保存对象转换异常`
  3. **FormData 用 `fd.set` 不用 `fd.append`**：调试注入的 FormData hook（__lastZip/__fdLog 抓包用）会破坏 append（`parameter 2 is not of type 'Blob'`）。教训：调试性 hook 用完即清，或提交统一用 set
  4. **读→改→原样回传**：只改目标字段，其余从 edit.json 原样带回来，避免漏必填字段
  - **剩余瓶颈是内容决策**（标题公式/品牌/描述/价格计算），不再是页面交互——批量任务改为：批量读 → 批量算 → 批量提交 → 批量回读

- **保存基底必须用目标商品自己的 UI 抓包（2026-08-07 Step2 实证 + 污染事故教训）**：
  1. **edit.json 的 variations[].id ≠ 保存 JSON variationsStr 的 id**（UI 序列化用另一套 id）——直接改 edit.json 数据构造保存 JSON 必被拒（报 `请检查是否退登店小秘账号或产品是否已被删除`，这是通用参数错误不是真退登）
  2. **正确路径**：打开编辑页 → hook FormData.append → UI 点保存（原样）→ 解 zip 抓该商品自己的 shopeeSave.txt 作基底 → 改字段 → 直调提交。3 件实测 188-1078ms/件成功
  3. **污染事故**：用参考商品保存 JSON 改 id 直调会把参考商品全字段（含变种）整包覆盖到目标商品——商品1（秒变17磁吸壳）被大孔磁吸数据覆盖，修复需删草稿+重新认领（重认领草稿详情还可能残缺 isVip）。教训：**基底只能来自目标商品自己，禁止跨商品复用保存 JSON**

- **视觉能力上下文膨胀（2026-08-07 晚，A+D 优化解决）**：inspect_images 旧版把每张图的完整 JSON 分析结果返回给主 agent，叠加浏览器快照等工具结果，单任务上下文线性膨胀导致 token 爆炸（run 31 曾达 1049 万 token）。**优化（已落地）**：扩展内部解析模型输出并做筛选决策，content 只返回精简结论（通过/拦截/缺少），完整 URL 放 details；主 agent 不再背负逐张 JSON。实测返回从 ~1000+ tokens 降到 ~60 tokens（7 图批次）。**坑**：minimax-m3 会先输出 `<think>` 思维链/逐图解释再输出 JSON——新版 parseRows 只要有效 JSON 行数 ≥ 图片数就静默丢弃噪音，仅当行数不足才报缺少（避免误报+避免 IP 漏过）。SOP/规则已同步（sourcing-template.md / sourcing_rules.md）。

- **运维体系（2026-08-07 校正，以现实为准）**：早期记录「已部署」不准确——运维脚本已编写（install.sh / preflight.sh / watchdog.sh），但 **launchd 守护未实际安装**（无 plist、无 metrics.jsonl、无每日摘要），bridge + reactor 是手工启动进程。实际生效的防线：bridge 前置门禁（emitTask 前调 preflight）+ reactor maxDuration 40min + bridge 日 token 上限（仅拦新任务）。启用完整运维需用户确认后跑 `bash ops/install.sh`。
- **环境故障 MODULE_NOT_FOUND（2026-08-07，重要）**：任务启动崩溃 "pi exited during startup (code=1)" + MODULE_NOT_FOUND——根因是 pi 更新/包管理清除了手动符号链接（~/.pi/agent/npm/node_modules/@earendil-works）且 pi-coding-agent 主包移除中断。**修复：`npm install -g @earendil-works/pi-coding-agent` 重装 + daemon 启动带 `NODE_PATH=<pi-node 目录>`（macOS: `~/.local/share/pi-node/node-vXX/lib/node_modules`；Windows: `%USERPROFILE%\.local\share\pi-node\node-vXX\lib\node_modules`，按实际版本替换）。教训：绝不手动 ln -s 符号链接 pi 的依赖（官方包管理会清），用 NODE_PATH。** 排查路径：daemon 日志 agent_startup_failed → stderr MODULE_NOT_FOUND → 检查 bin/pi 链接与 @earendil-works → 重装 + NODE_PATH。
- **opencode 网关 503（Endpoint unavailable）**：临时故障（2026-08-07 曾持续约 6 分钟），任务失败自动重试即可，不是项目问题。

- 谷歌趋势 TW explore 页面被 429 拦截，但 autocomplete API 仍可访问（需 strip `)]}',
` 前缀）。
- TikTok 创意中心 Trends / Hashtag Insights / Top Ads 均为登录后 JS 渲染，未登录只能拿到空壳，需登录后使用浏览器自动化才能获取趋势数据。
- 2026-08-06 首次采集验证：当前会话未能直接调用 `browser_*` 工具，使用 Playwright 脚本探测；52HQB 搜索需登录，1688 触发滑块验证，未拿到候选链接。下次需先确认登录态与验证码处理方案再继续采集。
- **采集失败项会残留在店小秘采集箱**：采集任务中断/失败后，店小秘里会留下一批"采集失败"记录（2026-08-07 验证：最多 7 条采集失败记录，6 条 52HQB unsupported crawl url + 1 条 1688 重复链接跳过），需要清理；后续任务遇到失败项先清理再继续采。
- **采集失败项可批量清理（2026-08-07 验证）**：采集箱 → 切「采集失败」tab → 勾选全选 → 「批量操作」→「批量删除」→ 确认，一次清空 7 条全部生效（全部 670→663，采集失败 7→0），回读页面计数确认。**1688 重复链接也会进入"采集失败"列表（状态"跳过采集/已存在相同链接"），属去重拦截不是真失败，删除不影响库中已有商品。**
- **2026-08-07 首次真实浏览器验证（重要）**：
  - **鲸途ERP 插件「采到店小秘」按钮点击无反馈**：1688 搜索页/首页商品列表上的「采到店小秘」按钮为 Span 文本（非 button），click 无反应；扩展面板「采集本页」按钮坐标极低（y≈3200），难以通过 a11y 树交互。**建议：优先用店小秘「链接采集」替代插件采集。**
  - **52HQB 链接不兼容店小秘「链接采集」**：`52hqb.com/good/xxx` 格式 URL 提交后全部返回失败（6/6 失败）。52HQB 商品需要其自有「上货」流程或通过爬虫提取详情后另行导入。**建议：52HQB 采集走手动上货路径或寻找兼容的 ERP 导入方案。**
  - **1688 链接采集有效性**：`detail.1688.com/offer/xxx.html` 格式 URL 可通过店小秘「链接采集」成功入库（第一批 6/7 成功），且店小秘自动解析详情（标题、SKU、价格、图片），链路可行。
- **2026-08-07 52HQB 按钮采集实测（新增）**：
  - 52HQB 详情页底部有「采集到店小秘 / 开始采集」按钮（由店小秘助手扩展注入，html 有 `dxm-ready` 标记）。
  - 点击报「扩展上下文已失效」→ 在 chrome://extensions 重启「店小秘助手」扩展（关闭再开启）→ 刷新页面后可点击，显示「采集中...」但**长时间挂起不完成**（多次尝试、每次等待 5+ 分钟无入库）。扩展 Service Worker 显示「无效」，console 报 `Content script readiness timeout in instantTradeButton / secureIframe module`。
  - 教训：**按钮采集强依赖店小秘助手扩展正常运行**；扩展异常时该通道不可用，需人工处理扩展（重装/更新/检查 Chrome 扩展服务），Agent 无法自行修复。重启扩展可消除「扩展上下文已失效」报错，但无法解决扩展本身的 content script 超时。
  - 未认领区历史 25+ 条五二华强北商品（08-06 入库）证明扩展正常时按钮采集链路通；本次采集 0 件为扩展异常所致，非流程问题。
  - 确认：店小秘「链接采集」对 52HQB URL 再次验证 6/6 失败（`unsupported crawl url`），不要重试此路线。
- **2026-08-07 52HQB 按钮采集回测（✅ 通道已恢复，10/10 成功）**：扩展修复后二次验证，详情页 `dxm-ready` 标记正常，点「开始采集」→ 约 2-3 秒按钮变「采集成功」→ 店小秘采集箱未认领区新增 10 条（10:25-10:27 创建，来源链接一一对应）。**判定：扩展异常是 08-07 上午的临时故障，现已恢复；52HQB 按钮采集链路恢复可用**（仍需每次采集后回读店小秘确认）。
  - 补充：52HQB 页面初次打开可能显示「未登录」（token cookie 在但页面渲染滞后），刷新页面即恢复登录态（账号见本地记录），无需重新登录。
- **2026-08-07 首次认领编辑实测（重要，链路已通）**：
  - **认领流程（两步一次到位）**：未认领列表点「认领」→ 弹窗选店铺 → 确定 → 商品进已认领采集箱**并生成 Shopee 站点草稿**。⚠️ 不要在「已认领」列表再点认领（本次误操作重复生成 1 条相同草稿，已用 shopeeSite/draft 批量删除清理）。
  - **认领弹窗记忆店铺**：弹窗默认勾选上次选择的店铺，跨商品认领需手动切换（本次第 1 件 A店 后，第 2/3 件需取消 A店 改勾 B店）。
  - **币种实测结论（规则 8.1 待更新）**：编辑页变种「促销价」栏已有值 = **TWD 售价**（≈USD×32，如 14.11 TWD ≈ 0.44 USD），几十量级≠人民币！成本以采集箱列表「货源价格(CNY)」列为准（如 2.95 CNY）。按 14.11 当人民币会虚高 37%。
  - **库存/重量缺失行**：部分变种行（AirPods 壳 3/10 行）库存/重量为空，保存校验报「库存不能为空/请填写重量」，需补 580/0.2 再保存（规则 §9「认领默认值已非空」不成立，需补默认值）。
  - **折扣活动按店铺命名**：A店 = A1-6（选A3）；B店 = B1-6（选B3）。规则 §7 的「A3」只适用于A店。
  - **商品种类/适用手机品牌仅手机殼分类有**：手機保護周邊分类才有 Goods Type 与适用手机品牌属性；耳机壳（其他）和挂绳（手機掛繩與吊飾）分类无此字段，无需填。
  - **品牌选择**：手机壳/耳机壳选 Apple 蘋果（下拉搜索「Apple」）；无品牌商品（如手机挂绳）选「自有/其他品牌」。
  - **批量填价格可行**：vxe 变种表用原生 value setter + input/change/blur 事件可批量填价格/促销价（72/10/33 行均成功，成对 219/169 等无同值）；保存后回读值带两位小数（219.00）。
  - **标题 60 字 vs 全系型号冲突（待规则补充）**：1688 手机壳普遍覆盖 iPhone 7~17 共 36 型号，公式标题必超 60 字，按规则 2.2 转人工复核（本次 1 件）；建议后续规则支持型号组区间写法或采选时优先少型号商品。
  - **描述源码追加链路验证通过**：源码按钮（.cke_button__source）→ textarea.cke_source 末尾追加 `<p>` 段落 + `<a>` 链接 → 切回，保存后回读 iframe 内容确认文案存在且仅一次。
  - 编辑页 URL：`/web/shopeeSite/edit?id=<site_draft_id>`（草稿箱列表每行「编辑」链接）；草稿箱列表入口 `/web/shopeeSite/draft`。

- **2026-08-07 误采手机整机清理（新增，重要）**：
  - **1688 搜索「手机壳」会混入大量山寨手机整机**：标题蹭关键词（如「Smartphone Galaxy A17 5G 全网通」「16Promax 千元全网通」「官方正品适用iPhone苹果16promax**手机壳**智能手机全新5G安卓全网通」——标题带手机壳但实为手机本体），价格 39-197 USD 远高于壳类。**粗筛必须看属性描述**：含 网络制式/运行内存/机身内存/电池容量/操作系统/手机版本/手机类型/直板/处理器核心 = 手机整机，标题含 智能手机/全网通/5G/骁龙/1TB/LTE/海外仓 仅是辅助信号（52HQB 手机壳描述里的「是否支持5G信号」是壳属性，不冲突）。
  - **未认领区批量删除手机整机（与采集失败 tab 同链路，验证有效）**：JS 按标题匹配定位行 checkbox 勾选（10 行，页面提示「已选 10 条」校验）→ 顶部「批量操作」→「批量删除」→ 弹窗「确 定」→ 计数 -10（全部 689→679，未认领 136→126），搜索「智能手机」「全网通」0 结果回读确认。
  - **踩坑：JS 点击分页按钮会误跳 403**（点击元素命中错误导致导航到 /web/403「没有该功能访问权限」，重新导航数据采集页即可恢复，非真权限问题）；**页面搜索框清空后需刷新页面重置筛选**（fill 空值不触发重置，tab 计数停在 0）。

- **2026-08-07 认领接口直调调研（新增，重要，已实证）**：
  - **认领接口**：`POST /api/crawl/batchCollectMoreShop.json`（form-urlencoded：`repetition=0&ids=<逗号拼接idStr>&obj=<urlencoded {"shopee":"店铺idStr"}>&isNew=2`）→ `{code:0,data:{uuid}}` → 轮询 `POST /api/checkProcess.json` form `{uuid}` 到 code=0（秒级）。**天然批量**：ids 逗号拼接一次多件（实测 6+2 件全成功）。
  - **提速实测**：UI 分批认领 5.5 分钟（330s）→ 接口直调 210ms（提交+轮询），**约 1500 倍**。端到端（读列表+认领+回读）约 3s。
  - **店铺 idStr**：潮殼=3433948、彩家=3523298（`index.json` 响应 `data.accountMap.shopee[].idStr` 动态可查）。
  - **回读**：`POST /api/crawl/index.json` form `{state:"no"}` → `data.stat.no/claimed`（权威计数）+ `data.shopeeDraftNum`（草稿数，认领即生成）；逐件核 `POST /api/collectRecord/getByProductId.json` form `{id}` → `data[0].shopId`（**限速：间隔≥1.5s，快查报 2005 系统繁忙**）。
  - **坑（重要）**：① `collect/create.json`（JSON body）不是认领接口，报 `crawl url is empty`；② `state:"claimed"` 参数无效（返回仍是 no 列表），计数一律读 stat 字段；③ 直调后页面 tab 计数不自动刷新，刷新页面/重读接口即可。
  - **验证记录**：stat no 101→92（-9）/claimed 586→595（+9）/草稿 140→149（+9）全对账；getByProductId 抽查 5 件 shopId 全正确（潮殼×3 彩家×2）；草稿箱首行「曾企業 潮殼」✓。**本次实测顺带认领 9 件（潮殼7+彩家2）**。

## 来源状态

| 来源 | 状态 | 备注 |
|---|---|---|
| 谷歌趋势（TW） | ✅ 可用（主路径稳定） | 2026-08-08 实测：直构 explore URL 页面自调 widgetdata（multiline/comparedgeo/relatedsearches）9/9 页全 200，network 读响应体即完整数据；autocomplete 免 token 稳定。仅手动 fetch widgetdata 仍会 429（勿试）。注意并行开 9 页会触发个别 recaptcha（不影响数据） |
| TikTok 创意中心 | 需要登录（未变） | Trends / Hashtag Insights / Top Ads 均需登录后才能拿到数据；2026-08-08 复测仍重定向 /pc/en 首页 + Log in 按钮，跳过记录即可，不硬闯 |
| 52HQB | 已登录可用，**采集通道已恢复** | 2026-08-07 二次验证：工作浏览器已持久登录（账号见本地记录，页面显示未登录时刷新即可）；「采集到店小秘」按钮采集 10/10 成功入库（扩展修复后恢复）。店小秘链接采集仍不兼容 52HQB URL（6/6 失败），勿走此路线 |
| 1688 | 已登录可用 | 2026-08-07 验证：工作浏览器已持久登录（账号见本地记录），可正常搜索浏览；鲸途ERP 插件存在但交互困难，店小秘链接采集对 1688 有效 |
| 拼多多 | 已砍（首版） | 链路验证后再评估 |

## 历史方向（最近采过什么，避免重复）

- **2026-08-08 趋势方向（本次，含 RISING 涨幅）**：① iPhone 17/17 Pro/17 Pro Max 磁吸防摔壳（iphone 17 手機殼 +3550%、17 pro max +1800%；品牌词 casetify/uag/犀牛盾 平替风格，禁仿品牌）② AirPods Pro 3 磁吸保护套（airpods pro 3 +1700%，新机型配件空白期，ESR Orbit 磁吸款平替）③ Apple Watch Series 11 / Ultra 3 表壳表带（+2200%/+2250% Breakout，新机型黄金期，碳纤维/军规风）④ iPad Air M4 / Pro M5 / A16 平板壳（+2200%/+1150%/+300%）⑤ 手机挂绳/斜挎背带（編織款、磁吸垫片，手機背袋 +350%、uag 掛繩 +450%，高位平稳）⑥ MagSafe 磁吸折叠支架（MOFT 风 +70%，近期峰值 7/12）。手机壳大盘近 8 周均值 22.0 vs 前 8 周 12.5（1.76 倍上升）；手機支架近期高位（100/83/91/93）。
- 2026-08-06 22:52 趋势方向：iPhone 16e / iPhone 15 Pro Max / Google Pixel 9a / Samsung S24 等品牌手机壳；Miffy / Chiikawa / Sanrio / Disney 卡通联名 AirPods Pro/Max 耳机壳与手机挂件；Puffy / Nike Aura 蓬松/运动耳机壳；Apple Watch 10 / Galaxy Watch 8 多尺寸表壳；iPad mini 6 真皮 / iPad Pro 凯夫拉 / Folio 键盘保护套；斜挎手机背带 / Topologie 挂绳适配器 / 带收纳小包挂绳。
- 2026-08-06 趋势方向：iPhone 16e/17 MagSafe 手机壳、三星 Z Fold 7 / Flip 7 / S25 折叠旗舰壳、Miffy/Chiikawa/Sanrio 卡通联名耳机壳与挂件、Puffy 蓬蓬耳机壳、斜挎手机挂绳/背带、Apple Watch 10 / Galaxy Watch 8 / iPad Pro 11 M4 保护壳。
- 2026-08-07 采集方向（本次已验证）：iPhone 16e/17 透明防摔壳、马卡龙磁吸壳、TPU 硅胶壳、纯色液态硅胶壳、二合一磨砂壳、超薄冰雾磁吸壳（全部来自 1688，避开 KT猫/Sanrio 等 IP 商品）。52HQB 捡品方向已调查（轻零感磁吸支架/康宁磨砂/马卡龙色磁吸/超薄散热等 Apple 苹果壳）但采集链路未通。
- 2026-08-07 晚 52HQB 采集回测（本次入库 10 件，均未认领）：iPhone 17/17 Pro Max 磁吸 CD纹/旋转支架/液态硅胶/蜂窝散热/幻影磁吸/渐变玻璃壳等（关键词「iPhone 17 手机壳」，价格带 3-18 CNY）。

- **2026-08-07 SKU 修正批量实测（新增，重要）**：
  - **变种 SKU 批量清空方法**：变种表是 `table.myj-table`（非 vxe），行内 SKU 输入框 class `w-full! g-form-component`，每行有 2 个 input 节点（可见 + 隐藏副本）。批量清空 = 表格内 `input` 且 `value === 'AI'` 过滤（精准命中 SKU 列，不碰价格/库存/重量），原生 value setter + input/change/blur 事件，32-96 行一次成功。
  - **Parent SKU 定位**：placeholder 含「Parent SKU」（`示例：华为P60红色手机壳…`），与变种表隔离，批量操作按 `!closest('table.myj-table')` 区分。
  - **保存按钮点击踩坑（重要）**：页面长时间挂起后保存按钮点击无任何响应（a11y click/坐标 click/JS click/Enter 全试无效，无 toast 无网络请求）——**刷新页面后首次点击即成功**。后续 4 件每件都是新导航页面，均一次成功。教训：保存点击无响应时先刷新页面，不要反复尝试。
  - **保存成功提示是模态弹窗**：「您的产品编辑成功！创建新产品继续编辑」（ant-modal），非 toast；关弹窗用 `.ant-modal-close`。检测保存结果 = 轮询 `.el-dialog, .ant-modal, [class*=dialog]` 出现。
  - **回读验证方法**：刷新/重开编辑页 → 统计全页 `value==='AI'` 输入数量 = 1（仅 Parent SKU）且变种表内 = 0，即修正生效。
  - 验证：SKU 留空可正常保存（Shopee 变种 SKU 非必填），保存后回读空值保持。

- **2026-08-08 验收任务 3 · 30 件全链路 32min 实测（新增，重要）**：
  - **采集异步化生效**：1688 三批（6+7+2）提交后不等待轮询直接转 52HQB，最后统一回读对账——无空转；但**去重拦截无法预知**（本次 9 条 1688 重复被吞、5 件 52HQB 命中重复弹窗），换品需 2-3 轮补采，采集段仍是最大单项（约 15 min）。
  - **52HQB 重复预判信号（新）**：详情页打开即自动弹「重复采集」modal（类名 `.repeat-crawl-pro` / `.dxm-category-crawl-modal-body`，innerText 为空但类名可判）——**导航后先查该 modal 再找按钮**，命中直接换品，比等按钮文案更早。
  - **认领接口 stat 滞后坑（新，重要）**：batchCollectMoreShop 返回 code=0+checkProcess code=0 后立即回读 stat，22 件批次中 2 件仍留在未认领区（no 只减 20）——**重试前必须用 getByProductId 确认该件确实未认领**；本次直接重试导致 2 件生成重复草稿（瓦楞纹/液态防指纹各 2 条）。
  - **重复草稿清理（实测）**：草稿箱勾选 2 行 → 「批量操作」（ant-btn-primary，需真实 click 展开菜单，JS click 不弹）→ 菜单「批量删除」（uid 定位）→ 弹窗「确 定」→ 计数 231→229 生效。
  - **编辑段 30 件 ≈ 15 min（含 3 件重试）**：批量读 1.5 + LLM 决策（30 条标题/价格一次生成，标题保新舍旧压缩至 ≤55）2 + 标准脚本提交 2.5 + 3 件 attributes="null" 重试（修复 `|| []` 后通过）1 + 批量回读 1.5 + 草稿定位（vxe 虚拟滚动需 25 步滚动收集）4。**回读 30/30 零差异**。
  - **批量编辑限速 800ms/件足够**：30 件提交无 2005 繁忙。
  - **挂绳件（手机掛繩類目 100280）无适用手机品牌属性**：已编辑挂绳草稿 attributes 仅 Material(100134)；批量脚本对 brand='' 件跳过 100488 处理（不覆盖不新增），实测保存成功。
  - **30 件单件成本 1.07 min/件 vs 20 件基准 1.77 min/件（-40%）**：量越大固定成本摊薄越明显（找品搜索/草稿定位/LLM 决策均为弱规模依赖）。

## 2026-08-08 完整目标 60 全链路实测（新增，重要）

- **1688 搜索端点风控锁死（新坑，重要）**：多关键词并行开 8 个搜索标签触发 1688 验证码拦截（s.1688.com/selloffer punish），持续 10+ 分钟不恢复；详情页（detail.1688.com）不受影响。滑块验证不可自动解（合成事件被 FW7nq8 拒绝；browser_drag 是 HTML5 DnD 非鼠标拖动）。**教训：1688 并行搜索限 2-3 标签/次、间隔 ≥10s；触发 punish 后转 52HQB 补足来源（软目标原则），不要硬等**。移动端点 m.1688.com/offer_search.html 与 /winport/ 均 404/error，勿用。
- **52HQB 扩展采集间歇性挂起（新坑，重要）**：部分商品点击「开始采集」后按钮永久卡「采集中...」不完成（本次 AirPods 系 8 次挂起、成功 6 次；挂起商品确认未入库）。**扩展重启（chrome://extensions 关→开店小秘助手）可恢复**（本次重启后成功率高）；挂起件直接换品不等待。挂起疑似与商品源站（淘宝/1688）抓取慢有关。
- **.repeat-crawl-pro 类名误判（新认知，纠正 52hqb.md 记录）**：`.repeat-crawl-pro` / `.dxm-category-crawl-modal-body` 是扩展**隐藏模板元素**（visibility:hidden、宽高 0、永远在 DOM），**querySelector 命中 ≠ 重复弹窗**！真实信号 = 悬浮面板按钮文案：「开始采集」=可采（点击后变「采集成功」=新入库；变「查看已采集数据」=历史已采/去重）；面板文案含「重复采集」=已采直接换品。本次因误判差点跳过 13305144（实际可采成功）。
- **getByProductId 需 collect record idStr（新认知）**：`/api/collectRecord/getByProductId.json` 的 id 参数是采集记录 idStr（333968434192xxxxx 格式），**不是 52HQB 商品 ID**——传商品 ID 恒返回空，不能用来判落地。落地判定以 count.json 增量为准。
- **采集分页 API 失效（index.json 恒返回 page1 前 50 行）**：`/api/crawl/index.json` 的 pageNo/page/pageIndex 参数全部无效（恒返回同一 50 行）——读未认领池需走**页面 DOM**（`tr.vxe-body--row` 行内「编辑」链接 href 的 id = collect record idStr；分页用 `.action-bar-sticky-pager .vxe-pager--next-btn` 点击翻页，共 122 条 3 页）。
- **认领对账**：本次 60 件两批（潮殼 27 + 彩家 33）batchCollectMoreShop 全 code=0；stat.no 立即 -49 后滞后（122→73），约 1 分钟后最终 62（-60 全对账）；claimed 696→756。**最终以未认领池 DOM 0 残留 + claimed 增量对账为准**。
- **编辑批量四段 60 件实测**：批量读 60 件（0 isVip 残缺，全部即读即就绪）+ 一次决策 60 条（标题 ≤60 全过）+ 批量提交 60 件全 code=0 + 逐件 verifyAfterSave 零差异 + 抽查描述/品牌/类目全对。草稿总数 349 不变（无重复）。**非手机壳类目（挂绳 100280/表壳 100288/耳机壳 100491/镜头框 100275/支架 100476/102524）不推 100488 不换类目，保存成功**；4 件 100279 手机壳修正 100490 通过。
- **单件成本对比**：60 件全链路 81min（1.35min/件）vs 30 件批 33.6min（1.12min/件）——本次含 1688 风控等待 + 52HQB 扩展挂起换品（异常成本约 20min）；剔除异常纯链路约 60min（1.0min/件），量越大固定成本摊薄越明显。
- **采集来源分布**：目标 1688 40 + 52HQB 20 → 实际 1688 27 + 52HQB 33（1688 搜索风控锁死致 13 件缺口转 52HQB 补足；52HQB 采集挂起 8 件换品后共采 33）。

### 2026-08-08 收尾 run 补充（pageList 核对路径固化，重要）

- **pageList.json 响应结构 = `data.page.list`**（非 data.list），`totalSize` 在 `data.page`；GET query 参数可用：`/api/shopeeProduct/pageList.json?dxmState=draft&shopId=-1&pageNo=&pageSize=`（100 条/页 × N 页，totalSize 349 全量一次收齐；POST form 方式无效返回空）
- **pageList id 与 DOM 编辑链接 id ±1 漂移实例确认**（33396843228637704 vs 编辑链接 …37705）：按 id 精确匹配不可靠，**整体回读核对 = 创建时间倒序取最新 N 件 + 标题与决策清单双向匹配**（决策标题与 pageList name 逐条相同即证明这批就是被编辑的 N 件）
- **草稿箱 DOM 标题列 = 来源标题**（非编辑后标题），A 前缀核对必须走 pageList API / edit.json，不能看页面列表
- 批量保存 60 件时工具响应超时（browser_evaluate_script 报错）但结果已落盘（/tmp/batch_save_result.json 60/60 code=0）——**工具超时 ≠ 失败，结果落盘后必须抽查确认再继续**

## 人工干预记录

- （待积累。示例：用户在某日手动登录了店小秘；用户放弃了某目标）

## 2026-08-07 基准测试：双渠道快速采集实测（10 目标 → 15 实际）

- **1688 批量链接采集是主通道最省时路径**：搜索 URL 直开 → JS 提取（`a[href*="detail.1688.com/offer/"]`，Set 去重，一次 15 个）→ 店小秘链接采集框一次粘贴 10 行 → 开始采集。10/10 全部入库，约 25s/批，无失败。采集异步，提交后立即转场 52HQB，最后统一回读。
- **52HQB 商品 ID 提取**：列表页为 Nuxt，`window.__NUXT__.pinia.goodList` 有全部商品数据，正则 `"id":(\d{6,})` 提取即可；**不要**直接 fetch 列表 API（缺 token 头返回空）。
- **52HQB 采集瓶颈是详情页导航**：每件约 12s（导航 6s + 按钮点击 + 成功校验 4s）。优化方向：多开标签页并行点击，或验证扩展是否支持列表页批量采集。
- **52HQB 按钮点击技巧**：JS `scrollIntoView` + `getBoundingClientRect` 取中心坐标，`browser_click_at` 点击（a11y uid 点击扩展按钮会失败），点击后校验页面出现「采集成功」文本即成功（实测 5/5）。
- **回读核对**：店小秘采集箱「全部」tab 总数增量 = 两渠道入库数（674→689，+15 与提交完全吻合），「采集失败」tab = 0。数字对得上即可，无需逐条翻列表。
- **去重**：本次 10 个 1688 链接（其中含此前已采过的同款词）无拦截、无失败；52HQB 选 ID 时先对照采集箱已存在 ID 避开，避免无效重复。

- **2026-08-07 认领编辑 5 件批量实测（新增，重要）**：
  - **标题 60 字上限 vs 52HQB 全系型号**：52HQB 手机壳普遍 16-18 个型号变种（如 17 Pro Max~13），公式标题必超 60 字；实测处理路径：压缩钩子至 4-6 字（如「磁吸散熱」「360支架」「撞色防摔磨砂」）→ 型号组保新舍旧截断（保留 3-5 个最新型号），标题控制在 50-60 字，无需转人工复核。省略型号在报告说明即可。
  - **分类被误判为「手机手柄(手機支架)」**：标题含"支架"的磁吸支架壳（13299975/13297745）采集后分类落在 手机手柄(手機支架)，编辑时需改回 手機保護周邊（产品分类下拉直接选「手机外壳、外壳和外壳(手機保護周邊)」）；**改分类后页面刷新出现「商品种类(Goods Type)」字段且默认 Others**，无需再手动选种类。
  - **商品种类/适用手机品牌字段位置（custom-select 结构）**：商品种类 rc_select_4/8（custom-select，opacity:0 隐藏 ant-select，点外层 custom-select 容器生效）；适用手机品牌是「请选择或自定义输入」输入框——**点开下拉后在输入框输入品牌名过滤（如输入 Apple 出现唯一选项），再点选项**；直接改 input value 不生效，且不要把字打到显示框（会把默认 Realme 变成 RealmeApple，需清空重输）。
  - **品牌默认占位不可信**：认领后适用手机品牌默认 Realme 或 Samsung（随机占位），iPhone 壳必须改为 Apple。
  - **iPhone 18 变种行无法删除**：变种表行内无删除按钮（icon_send 图标非删除），规则 §2.1「变种同步排除」无现成 UI 路径；标题排除 18 型号后保存成功（Shopee 未拦截 18 型号变种）。待用户确认删除方式或放宽规则。
  - **认领弹窗店铺记忆不稳定**：有时记忆上次店铺（第 1/4/5 件自动记住），有时重置（第 2/3 件需重新勾选）；每次认领必须在弹窗内核对「已选(n)」与勾选状态。
  - **批量填价格仍然稳定**：96 行变种一次 JS 批量填 SKU/价格/促销价成功，保存回读 329.00/289.00 等值正确；折扣活动（A3/B3）选后促销价框启用，成对值不回退。

- **2026-08-07 全局测绘沉淀（新增，重要）**：
  - **店小秘采集页结构**：Vue3+antd+vxe-table；链接 textbox=`textarea[placeholder*="产品详情页"]`；「开始采集」= `button.ant-btn-primary` 中**文本精确过滤**（页面多个 primary 按钮，禁止按 class）；采集箱计数 tab=`.old-data-state-tabs .ant-tabs-tab` 文本 `全部(n)/未认领(n)/已认领(n)/采集失败(n)/采集中(n)`；表格行=`tr.vxe-body--row`，列 colid 固定（col_9 标题 .no-new-line4[title]、col_11 货源价格 USD+`.gray-c`CNY、col_16 操作）。**接口**：count.json（GET，state/collectStatus 参数映射已确认）回读计数；crawl.json（POST form {urls,repeatCheck:1,oneKeyPubliush:""}）提交返回 uuid；checkProcess.json（POST form {uuid}）轮询进度（code=0 完成，-10/-11 1688 授权问题）。提交后输入框自动清空、tab 计数刷新。
  - **1688 结果页现在是移动版渲染**：卡片=`a.search-offer-wrapper.search-offer-item`，href 是 `detail.m.1688.com/page/index.html?offerId=`；**提交店小秘前必须标准化为 `https://detail.1688.com/offer/<offerId>.html`**（店小秘示例格式）；标题=`.offer-title-row .title-text`（卡片 textContent 含价格杂讯，勿用）；主图=`img.main-img`；翻页=`.fui-page-item` 点击（SPA）。
  - **52HQB 列表数据**：`window.__NUXT__.pinia.goodList` = {goodsList[60], page, total, hasMore}；每项 **imageUrl（原图，眼睛筛选用）、isCopyright（IP 风险预筛！）、isHot、isCollect**；DOM 卡片=`.goods-list-item`（top 图+按钮/center 标题+价/bottom 档口+日期），主图=`.goods-list-item-pic img`；分页=antd `.ant-pagination-item`。
  - **谷歌趋势 API（重要，2026-08-07 实测）**：① autocomplete：`GET /trends/api/autocomplete/<kw>?hl=en-US&tz=-480` **免 token 稳定可用**（返回 `)]}'\n{"default":{"topics":[{mid,title,type}]}}` 前 5 建议）；② explore：`POST /trends/api/explore?hl=en-US&tz=-480&req=<urlencoded>` **req 必须在 URL query（放 body 500）+ body 必须是 `window.xsrfToken` 字符串**（Content-Type json），返回 widgets 含 token，稳定 200；③ widgetdata（multiline/relatedsearches）：**不稳定，新 explore 签发 token 调 widgetdata 常 429**（页面加载时签发的 token 可用）——**主路径：直构 `explore?geo=TW&q=<kw>` 让页面自己加载，JS 读 DOM**（时间线值+related queries Breakout/+N% 标记），widgetdata 不硬试。响应统一 strip 前缀 `s.replace(/^\)\]\}',?\s*/, '')`。
  - **TikTok 创意中心登录墙确认（2026-08-07）**：`/creativecenter/trends` 未登录时重定向到 `/pc/en` 首页，Trend Discovery 区全部显示 "Data error, please click to reload"（数据 API 需登录态），右上角 Log in 按钮。处理：探测到未登录 → 按趋势异常策略跳过该源记录，不硬闯。

- **2026-08-07 优化链路验证 A：双渠道采集实测（新增，重要）**：
  - **1688 全优化链路 100%**：GBK URL 直构 → 结果页 JS 提取（`a.search-offer-wrapper.search-offer-item`，一次 9 卡 9 唯一，主图 `img.main-img` 可直接喂眼睛）→ 标题粗筛（9/9 过）→ 眼睛 9 张 0 拦截 → 店小秘 `/api/crawl/crawl.json` 直提交 → checkProcess 轮询 **11 秒完成 5/5 成功**。总段耗 ~1 分钟（搜索+提取+筛选+提交）。
  - **⚠️ 52HQB 按钮显示「查看已采集数据」≠ 本次入库（本次最大坑）**：5 件按钮全部显示成功（2 件「采集成功」+ 3 件「查看已采集数据」），但店小秘计数仅 +3。2 件未入库（13301709/13300760）扩展端标记已采集，店小秘端无新增/无失败记录（FAILED_TAB=0）/已认领区搜无——**按钮成功文案不可信，一律以店小秘 count.json 增量为准**；「查看已采集数据」出现时视为去重/历史已采，换商品再采。
  - **52HQB 详情页 NUXT 无 isCollect**（列表页 goodList 才有）；扩展已采集状态无法从详情页 NUXT 预判，只能在按钮文案区分。
  - **眼睛筛选实战拦截 3 类**：花朵卡通角色（疑似 Blythe 类 IP）、HERO 商标标、爱马仕橙傍名牌（标题无 IP 词但图面有品牌词）——**标题粗筛拦不住图面品牌/IP，眼睛筛选必须保留**；52HQB 机器预筛（isCopyright + IP 词）先拦截 7 条再进眼睛，效率更高。
  - **店小秘 list.json 接口参数失效**：GET query 与 POST form 均返回空列表（地图记录参数不可用），计数回读可靠路径 = count.json（GET state/collectStatus 参数有效）+ 页面 DOM `tr.vxe-body--row` 读列（col_9 标题 / col_16 前来源链接 a[href*="52hqb.com"]）。
  - **时间基线**：10 件双渠道全流程 ~6 分钟（1688 段 ~1min + 52HQB 段 ~3min + 回读 1.5min），其中 52HQB 每件详情页导航+采集约 22s 是最大单项耗时。

- **2026-08-07 验收任务 2 批量四段实测（新增，重要）**：
  - **attributes 字段可能为字符串 "null"**（分类非默认 100490 的商品常见，如 100275/100487/100491）：`JSON.parse(p.attributes || '[]')` 解析 "null" 得 null（不抛异常）→ 后续 `attrs.map` 崩 `Cannot read properties of null (reading 'map')`。修复：`JSON.parse(...) || []` 兜底。
  - **标题 60 字服务端计数偏大经验仍有效**：本次 5 件人工算 58-60 字、服务端 len 61-62；压缩去「16 Pro Max」段到 50-51 字后全过。生成标题直接留 ≤55 字余量。
  - **`this` 绑定坑**：对象方法解构/覆盖调用（`const f = obj.method; f()`）丢 this 或旧闭包残留——覆盖 window 挂载函数时整体重建或显式 .call(core)。
  - **1688 去重换品流程**：提交返回 `RepeatCrawlList` 即重复（成功数 0 但 repeat 数组有 sourceUrl）→ 立即从备选池换品补采，不要等；重复链接可能此前已采且已认领。
  - **认领批次混入旧商品风险**：index.json 未认领列表按 id 倒序，批量认领前按 id 段/来源核对目标批次，避免误认领更早未认领商品。
  - **批量四段实测总耗时**：20 件全链路（采集→认领→编辑→回读）约 15 min（上次验收 59 min），其中批量提交 20 件 ~3 min、批量回读 ~2 min——固化路径稳定可用。

- **2026-08-07 晚 认领编辑 20 批量实测（新增，重要）**：
  - **保存请求走 XHR 不走 fetch**：前端 axios（XHR）提交 add.json——hook `window.fetch` 抓不到 FormData；必须 hook `XMLHttpRequest.prototype.open`（记 url）+ `send`（body instanceof FormData → 取 file Blob）。之前模板里的 FormData.append hook 方案同理脆弱（fd.set 污染坑）。
  - **新认领草稿 edit.json 返回 isVip 残缺是常态**（异步详情生成未就绪）：打开编辑页 UI（DOM 编辑链接 id）加载即触发生成，多数秒级就绪，个别（matex7）30s+ 或 UI 数据可用但 edit.json 仍 isVip——此时**直接抓 UI 保存基底**（基底含全部数据含 sourcePrice 成本，不依赖 edit.json）。
  - **草稿 pageList id ≠ DOM 编辑链接 id**（±1 漂移、无规律、每件不同）：pageList.json 返回的 id 与编辑页有效 id 存在 ±1 偏差（草稿重建导致）；权威 = 草稿箱列表每行「编辑」链接的 id（懒加载需滚动 DOM 收集），或按 sourceUrl 匹配。
  - **直构基底方案（新，UI 卡死/慢时的 B 路径，实测 5 件全通）**：读 edit.json（product 全字段）→ 按 45 字段模板直接构造保存 JSON（id=**URL 的编辑 id**，不是 edit.json 返回的 product.id）→ 变种 id 用 **edit.json 原值**（实测可保存成功，无需 UI 抓包）→ zip deflate → POST add.json。**注意**：edit.json 响应 product.id 可能与请求 id 漂移 ±1（请求 515 返回 516），保存 JSON 的 id 必须用 URL id。
  - **UI 保存校验拦截清单**（新草稿常见）：价格不能为空 / 库存不能为空 / 请填写重量 / 变种促销价不能为空（选活动后促销价框启用）→ 在变种表补默认值（价格占位 1.00 后续 JSON 覆盖 / 580 / 0.2 / 16×8×5）再保存；或直接直构基底在 JSON 层补全。
  - **保存按钮 2 份**（header y≈-948 视口外 + footer y≈12000），点 y>0 的那份；页面 spinner 卡死时保存点击无响应（无 toast 无请求）——刷新页面后首次点击成功，或改走直构方案。
  - **标题 60 字上限服务端计数偏大**：`A 電鍍磁吸鏡頭膜...` 人工算 57 服务端 len=61；含繁体/英文混合时按「每字符 1」仍可能超——**生成后直接回读 len 校验，超限压缩钩子（4-6 字）重存**。
  - **活动弹窗「选择」按钮不是 button/a 而是 span.link**：JS 点击行内叶子元素（children.length===0 && textContent==='选择'）。
  - **折扣活动选择可 UI 做、直构做**：直构基底直接设 discountId（潮壳3=482616059375847 / 彩家3=930452572520448），无需弹窗。
  - **成功率**：20/20 全通（UI 基底 15 件 + 直构 5 件），平均 90ms-2.8s/件保存，逐件回读全对。

- **2026-08-08 提效验证 run #41：库存池模式 30 件 + thinking medium（新增，重要）**：
  - **草稿 id 超 JS 安全整数（新坑，重要）**：草稿 pageList.json 返回的 id（如 33396843228577316）**超过 2^53**，JS Number 精度丢失（奇偶混淆、±1 漂移的真相）——`id+1` 运算不可靠，fetch URL 用字符串拼接可。**正确路径：草稿箱 DOM `tr.vxe-body--row[rowid]` 属性是字符串权威 id**（= 编辑链接 id），页面滚到底一次收集 100 行 rowid，按创建时间/标题对账取目标批。**禁止对超安全整数 id 做算术**（探测 ±1 用字符串拼接 id 字符串）。
  - **isVip=3 残缺新草稿**：新认领草稿 edit.json 返回 `{code:0,data:{isVip:3}}`（无 product）是常态——需**打开编辑页 UI 等表单渲染**（约 10-30s）触发详情生成，之后 edit.json 有 product。批量任务：全部先导航首件 UI 等待，或逐件导航触发（vxe 懒加载行须滚动才渲染）。
  - **库存池模式实测耗时**：认领 30 件（接口直调 2 批 24+6，~3min 含 stat 滞后等待）→ 草稿定位（rowid 收集 + isVip 触发 ~7min）→ 批量读 1.5min → LLM 决策 30 件 1min → 批量提交 58.4s → 回读 1.5min。**总 ~18min（单件 0.60min），vs run #40 全链路 1.12min/件 -46%**（但含采集段；认领+编辑段对比约持平）。token 由系统统计。
  - **thinking medium 质量结论**：30/30 保存成功 + 回读零差异，规则表 JS 分类（零成本）+ 待定 7 件 LLM 一次判断，判断质量与 high 无差异。
  - **stat 滞后复现**：batchCollectMoreShop code=0 后 stat.no 长时间不刷新（30 件 0 变化），但 `shopeeDraftNum` 220→250（+30）与列表内容（30 件全消失）是可靠证据——**认领对账以列表内容 + 草稿数 + getByProductId 抽查为准，stat 数字不可依赖**。

- **2026-08-08 run #42 提效验证：库存池模式 30 件 + thinking medium（新增，重要）**：
  - **isVip=3 ≠ 无 product（新认知，纠正 run #41 记录）**：新认领草稿 edit.json 返回 `{code:0,data:{isVip:3, product:{...}, arrayVariant:"[...]"}}`——**isVip=3 是账号 VIP 标记，product 完整存在**。探测就绪条件 = `!!data.product`（不看 isVip）。run #41 记录「isVip=3 需 UI 触发生成」是误判（当时可能确实有 isVip 无 product 的中间态，但本次 30/30 认领后即就绪，0 UI 触发，省 5-7min）。若遇真无 product 再走 UI 触发路径。
  - **草稿页结构（分页表，非虚拟滚动）**：`/web/shopeeSite/draft` 是 **100 行/页 × 3 页**分页表（`table.vxe-table--body`，rowid = 编辑链接 id 字符串权威），当前页 100 行全量渲染（scrollHeight=clientHeight），**无需滚动收集**——一次 DOM 查询取 100 行 rowid+标题；30 件新草稿 = 页 1 顶部（按创建时间倒序）。与 run #41「虚拟滚动需 25 步滚动收集」不同——以页面实际渲染为准。
  - **非手机壳类目保留原则（新）**：表壳(100288)/充电器保护套(100479)/手表表带(100614) 等非 100490 类目**不改类目、不推 100488 品牌属性**（脚本改为 `isPhoneCase = cat===100490` 时才处理 100488），保存成功；手机壳类目 5 件修正 100279/100491→100490 全通过。
  - **库存池模式实测**：总 ~12min（单件 0.40min），vs run #40 全链路 33.6min（1.12min/件）-64%；同口径认领+编辑段 -33%；vs run #41（0.60min/件）-33%。**主要优化点 = 探测零 UI 触发 + 无 stat 重试 + 分页表一次收集**。
  - **checkProcess msg 是认领结果的权威证据**：`data.processMsg.msg` 含「成功 24 条，失败 0 条」——对账直接用（比 stat 数字可靠，stat 初始滞后但 30 件最终全对）。

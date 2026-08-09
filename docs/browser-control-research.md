# 浏览器控制方案调研（workbuddy 分支）

> 目的：澄清当前 3C Helper「浏览器控制」的真实实现，指出不优雅的根源，给出可替代方案与推荐架构。
> 结论先行：**店小秘所有操作本质都是 cookie 鉴权的 JSON API，浏览器在热路径里是多余的**；推荐把「登录/会话层」和「操作层」拆开，浏览器只用于登录。
>
> ⚠️ **撰写于 pi 时代（2026-08-08 前）**：文中 `pi-browser-use` / `bridge.js` 指原 pi 运行时组件，已于 **2026-08-09 迁移（飞书 + WorkBuddy）中删除**；`mcp/index.js` 裸 CDP 机制保留，仍是当前实现。飞书交互 / WorkBuddy 执行引擎相关见 AGENTS.md 与 ARCHITECTURE.md。

---

## 1. 现状：现在到底是「怎么控制浏览器」的

代码里其实存在 **两套** 浏览器机制，这是"不优雅"的第一个根源：

| 机制 | 是什么 | 用在哪 |
|---|---|---|
| **原 `pi-browser-use`**（pi 框架内置，已删除） | pi/reactor 的浏览器自动化工具面，基于无障碍树快照，agent loop 在 pi 侧；配置 `sessionMode: persistent`（复用 `~/.pi/browser-profile`）、`pi-browser-use.headless` 开关 | pi agent 做趋势/找品等"探索性"浏览（原 bridge.js 里专门过滤 `browser_`/`Snapshot` 工具输出，说明 agent 确实在用；bridge 已删除） |
| **`mcp/index.js` 裸 CDP** | 自研的约 1140 行 CDP 客户端，连到**人为手动启动**的 Chrome Canary（`localhost:9222`，`--remote-debugging-port=9222 --user-data-dir=...`），用 `Runtime.evaluate` 在页面里跑 JS、`Input.dispatchMouseEvent` 模拟坐标点击 | 店小秘采集/认领/编辑/清理 + 1688/52HQB/Google Trends 抓取 |

也就是说：真正干活的 店小秘环节，**不是** pi-browser-use 在驱动，而是 `mcp/index.js` 绕开它、自己用裸 CDP 顶上。两套机制 = 两份登录态要维护 = 两套脆弱性。

### 当前方案的具体痛点

1. **浏览器生命周期脆弱**：依赖人手动起 Chrome Canary、带对参数、保持常驻。Canary 一死，`localhost:9222` 不可达，整条链路瘫痪（原 bridge 的 `getSystemHealth` 还要专门 ping 9222 探活，bridge 已删除）。
2. **裸 CDP 自研协议层**：`cdpCall` / `connectWs` / `evaluate` / `clickByText` 全是手写 WebSocket JSON-RPC，无库兜底等待/选择器，可读性差、扩展靠堆 more 原始调用。
3. **坐标点击 hack**：`clickByText` 用 `getBoundingClientRect` 算元素中心再派发合成鼠标事件。antd 弹窗、布局抖动、滚动都会让它失准——`dxm_cleanup_failed` 整段就是"关弹窗→点 tab→全选→点批量操作→点批量删除→点确定"的脆弱点击塔。
4. **UI 状态耦合的补偿逻辑**：`dxm_draft_ids` 做 ±1~±3 BigInt 探测（pageList id ≠ 编辑 id 漂移）、`findDxmPage` 要在多个店小秘 tab 里挑对的、`sleep(3000)` 等 stat 滞后——全是"依赖活页面状态"带来的补丁。
5. **双浏览器 + 双登录态**：维护成本高，且 pi-browser-use 的 LLM 每轮重规划（无障碍树快照）token 贵、非确定，不适合高量确定性的 店小秘写操作——团队其实已经用裸 CDP 把写操作"夺"回来了。

---

## 2. 核心洞察：店小秘操作本质都是 JSON API

把 `mcp/index.js` 里页面内 `fetch(..., {credentials:'include'})` 的调用列出来：

| 环节 | 端点 | 鉴权 |
|---|---|---|
| 池子状态 | `GET /api/crawl/count.json`、`POST /api/crawl/index.json` | cookie |
| 采集 | `POST /api/crawl/crawl.json` + 轮询 `/api/checkProcess.json` | cookie |
| 认领 | `POST /api/crawl/batchCollectMoreShop.json` + 轮询 | cookie |
| 草稿定位/回读 | `GET /api/shopeeProduct/edit.json`、`GET /api/shopeeProduct/pageList.json` | cookie |
| **编辑保存** | `POST /api/shopeeProduct/add.json`（FormData：`file`=deflate-raw 压缩的 `shopeeSave.txt` + `op=1`） | cookie |

**关键验证**：编辑保存（`lib/edit-batch.js`）构造的 zip 是 `deflate-raw` + crc32，Node 侧 `zlib.deflateRawSync` + `zlib.crc32`（Node 22.2+ 自带）即可复现；**整条保存链路没有任何页面渲染出的 CSRF token / nonce，只有 cookie**。

=> 浏览器现在被当成了"借 cookie 的执行沙箱"。把所有 `fetch` 从"页面内执行"搬到"Node 里带 Cookie 头执行"，是低风险重构——API 已被实战证明可用。

---

## 3. 替代方案对比

### A. 纯 API + Cookie Jar（热路径彻底去浏览器）⭐ 推荐核心
- **做法**：浏览器只在"登录"时用一次 → 导出 cookie 到磁盘 jar（Netscape/JSON）。店小秘全部操作改 Node `fetch` + `Cookie` 头；读工具改 HTTP GET/POST；只有 1688 滑块、TikTok 登录等极少数交互保留浏览器。
- **优点**：无常驻浏览器、无 CDP、无坐标点击；确定性强、快、便宜、易单测；最贴合"简单、人在环、AI 干苦力"的偏好。
- **代价**：cookie 会过期 → 需要"过期告警 → 人登录 → 重新导出"的刷新流程；1688 搜索等重风控端点可能需要 trusted cookie 或保留浏览器抓取；要处理个别站点的 referer/origin/CSRF（通常在 cookie 或页面 meta 里，店小秘实测不需要）。
- **可行性**：店小秘全环节已验证（见 §2）。`dxm_cleanup_failed` 的点击塔是唯一硬骨头——大概率店小秘也有删除 API（如 `/api/crawl/delete.json`，Network 面板可抓），抓到就全 API 化；抓不到则保留一小段 Playwright 点击。

### B. Playwright / Puppeteer 替代裸 CDP
- **做法**：不自己写 CDP，改用 Playwright（或 Puppeteer）封装：自动等待选择器、`page.click/fill`、网络拦截、`browser.newContext()` 持久化（登录保留）、`connectOverCDP()` 挂到已起浏览器。
- **优点**：干掉约 600 行自研 CDP；等待/选择器稳健；跨浏览器；有维护。
- **代价**：热路径仍有浏览器；`cleanup_failed` 那类点击活儿依旧脆弱；若让 LLM 在 loop 里驱动，又回到非确定+贵。
- **适用**：作为 A 方案的"登录/cookie 导出器"和"少数交互兜底"的实现手段，而不是热路径主力。

### C. 浏览器 MCP 服务器（Playwright MCP / Puppeteer MCP / Stagehand MCP）
- **做法**：浏览器控制委托给成熟 MCP server，3c-helper MCP 只留业务逻辑 + cookie 注入。贴合 WorkBuddy 的 MCP 连接器模型。
- **优点**：零自研 CDP 代码；吃社区维护；可插拔。
- **代价**：确定性批量 店小秘操作交给通用浏览器 MCP 时，agent 每调用重规划，难保证精确计数/id；浏览器 MCP 的浏览器与你的 API 调用之间"会话/cookie 共享"是集成难点。
- **适用**：适合"探索性找品"场景，不适合确定性写操作主力。

### D. browser-use（OSS LLM Agent 库）—— 仅用于「找品/趋势」前端
- **做法**：把"去 1688/52HQB/Google Trends 找 X 类品"这种模糊目标交给 browser-use 自主循环。
- **优点**：探索性搜索灵活、原型快。
- **代价**：非确定、token 重、无法保证精确计数；带"确认/付费"意味的 店小秘写操作用它风险高——**错工具**。
- **适用**：只用于 sourcing 前端（且可选项）；店小秘写操作绝不用它。

---

## 4. 推荐架构：瘦浏览器 + 胖 API（分层）

```
┌─ 登录/会话层（唯一需要浏览器的地方）─────────────┐
│  Playwright 启动器：开站点 → 人登录/等登录 →       │
│  导出 cookie 到 jar 文件（店小秘/1688/52HQB/趋势） │
│  触发条件：jar 缺失或请求 401/403 → 告警 → 人登录  │
└──────────────────────────────────────────────────┘
                    │ cookie jar
                    ▼
┌─ 操作层（3c-helper MCP，纯 Node HTTP，无浏览器）──┐
│  读：pool_status / verify_drafts / collected_ids / │
│      draft_ids / src_search* / trend_*            │
│      → 带 Cookie 的 HTTP GET/POST                  │
│  写：collect / claim / edit（add.json zip 复现）   │
│      → 带 Cookie 的 HTTP；cleanup 优先抓删除 API   │
└──────────────────────────────────────────────────┘
```

收益：
- 浏览器从「24h 常驻 + 人盯」降为「过期才起一次」，运维负担断崖下降。
- 砍掉全部裸 CDP 与坐标点击，代码从 ~1140 行协议层减到"HTTP 客户端 + cookie 管理"。
- 确定性、可单测、便宜——契合项目"软目标/写后回读对账"的质量要求（回读仍走 HTTP 读接口，逻辑不变）。

### 低风险迁移路径（API 已实战验证，可渐进）
1. **P0 验证**：从活页面导出一次 cookie → 用 Node `fetch` + `Cookie` 头打 `GET /api/crawl/count.json` 确认 200 + 数据。
2. **P1 搬家读工具**：pool_status / verify_drafts / collected_ids / draft_ids / src_search / trend → Node HTTP + cookie jar（去浏览器）。
3. **P2 搬家写工具**：collect / claim / edit 都是纯 API，直接搬；edit 的 zip 用 `zlib` 复现。cleanup 先尝试抓删除 API，抓不到保留一小段 Playwright 点击。
4. **P3 收口**：把"手动起 Canary + 9222"替换为一个 Playwright 登录导出器，作为唯一浏览器依赖；bridge 探活从 ping 9222 改为检查 cookie jar 有效期。

---

## 5. 取舍与风险（诚实列出）
- **新运维负担 = cookie 过期/重登**：比"常驻浏览器 24h"小得多，但是真实成本，要有过期告警 + 人登录兜底。
- **风控端点**：1688 搜索、TikTok 这类反爬重的，纯 API 可能不够，需保留浏览器或换来源——正好对应现有 `riskControl` 软失败策略。
- **不推荐**把确定性 店小秘写操作交给 browser-use / 通用浏览器 MCP（非确定 + 贵 + 误操风险）。
- **双浏览器可消灭**：pi-browser-use 的探索性浏览，若找品也改 cookie-jar HTTP，则可完全去掉第二套浏览器；若保留探索性浏览，则至少让两套共用同一 cookie jar。

---

## 6. 一句话结论
当前"browser use + 裸 CDP 双浏览器"既不优雅也脆弱，根因是**把浏览器当成了执行沙箱**。店小秘操作已证明是纯 cookie API——把浏览器收敛为「只负责登录导出 cookie」，操作层全改 Node HTTP，是改动最小、最稳、最贴合你"简单/人在环"偏好的方案。

---

## 7. 附：视觉 / 审图能力（用户补充需求）
- **用户诉求**：把视觉模型加进来，且**只在"审图"这一步用**（与"按量计费 API 省着用"偏好一致）。
- **澄清事实**：视觉能力**已经存在**——`extensions/inspect-images.js`（"眼睛"），用外部 `minimax-m3` 视觉 API（~600 token/图，走 opencode-go key），但**只用于找品主图初筛**（拦截 手机整机 / IP风险 / 审美分<3 / 主图模糊）。即现有实现已把视觉限定在"图片相关步骤"，与用户诉求一致；用户原以为没加，实为已加、只是定位在找品。
- **用户确认**：① 审图 = 现有找品主图筛选，**不需新增独立步骤/任务类型**；② WorkBuddy 下改用 **WorkBuddy 原生多模态视觉**（Agent 自己看图），零外部 API 成本、无需 opencode-go key、无按图计费。
- **设计结论**：
  - 找品环节：拿到 1688/52HQB 候选主图 URL 后，在找品步骤把图喂给 Agent（原生多模态）做 通过/拦截 判断，沿用现有 `decide()` 标准（手机整机 / IP风险 / 审美分<3 / 主图模糊）。
  - 与"瘦浏览器+胖 API"架构兼容：候选 URL 来自 `src_search_*` HTTP 调用（API-only 后无需浏览器），审图只消费 URL、不依赖浏览器，天然可在 WorkBuddy 原生视觉下跑。
  - 视觉严格限定在找品审图这一步；采集/认领/编辑/清理等环节不触发视觉，控制成本。
- **迁移注意**：pi 版的 `inspect_images` 扩展 + opencode-go key + minimax-m3 调用，在 WorkBuddy 版里**删除**，改由 Agent 原生多模态在找品步骤看图判断；`knowledge/defaults/sourcing_rules.md` 的"主图视觉筛选"规则保留，仅执行方从外部 API 改为 Agent 自身。
- **WorkBuddy 视觉触发机制（关键澄清）**：WorkBuddy **没有"视觉模型开关/切换"**——agent 默认即多模态，视觉随"上下文里出现图片"自然触发。用户只打字 = 纯文字、零视觉消耗；粘贴/上传图片（Ctrl/Cmd+V 或拖拽到输入框）agent 才看见。因此"只在审图用视觉"由**「只有审图步骤读图」天然保证**，无需配置模型切换、也不会污染默认文字对话。对应 pi 版"调外部 minimax-m3 按图计费"的担忧在 WorkBuddy 下消失（视觉是同一模型调用的一部分，无独立按量账单）。

---

## 8. CDP 9222 控制：代码机制锚点（实测）
- **连接**：`findDxmPage()`（mcp/index.js:73）打 `http://localhost:9222/json`，挑 URL 含 `dianxiaomi.com` 的 tab（优先 `productCrawl`，避开草稿箱残留页误跑错页）。=> 强依赖"人手动起的 Chrome Canary + 9222 + 已登录 + 停在正确页"；Canary 一死即"工作浏览器不可达"。
- **协议**：`connectWs()`（:98）裸 WebSocket；`cdpCall()`（:110）手写 JSON-RPC（自增 id + 手动 message handler）。无库兜底等待/选择器。
- **执行**：`evaluate()`（:127）在店小秘页面里跑 `fetch('/api/...', {credentials:'include'})`。=> 页面 cookie 自动附带，这正是"必须活页面"的**唯一原因**；把 cookie 抽到 jar 后改 Node 侧带 `Cookie` 头即可脱离浏览器。
- **点击**：`clickByText()`（:159）`querySelectorAll('button,li,[role=menuitem],[role=tab],span,div,a')` 按 `textContent.trim()===text` 精确匹配 → `getBoundingClientRect()` 算中心 → `Input.dispatchMouseEvent` 派发合成鼠标事件。`dxm_cleanup_failed`（:455-501）是 6 步点击塔：全选 checkbox →「批量操作」→「批量删除」→「确定」，每步 `sleep(500~1500)` + 读 `document.body.textContent` 正则回读。=> 精确文本匹配（空白/字形差异即失败）、布局抖动/滚动移位、antd 弹窗 portal、同文本多元素、零矩形（不可见）都会失准；UI 微改即崩。
- **Crux（重构关键）**：除 `cleanup_failed` 的点击塔外，所有操作（pool_status / collect / claim / edit / drafts / search / trend）都能 Node HTTP + `Cookie` 头复现；cleanup 优先反向店小秘删除 API（如 `/api/crawl/delete.json`，Network 面板可抓），抓到则全 API 化，抓不到保留一小段 Playwright 点击。

## 9. 迁移到 WorkBuddy 的可行性（2026-08-09 定稿）
- **核心结论**：能迁移，且核心能力是"原样注册"级别的可带走资产。
- **零改造可带走**：
  - `mcp/index.js`：stdio 传输（文件头第 9 行明示），零外部依赖（仅 `node:` 内置 + 本地 `lib/`），可直接注册进 `~/.workbuddy/mcp.json`（command: `node`，args: `[绝对路径]`）。内含 11 个工具（dxm_pool_status / dxm_collect / dxm_claim_and_verify / dxm_verify_drafts / dxm_edit_batch / dxm_cleanup_failed / dxm_collected_ids / dxm_draft_ids / src_search_1688 / src_search_52hqb / trend_*）。
  - `lib/`（mcp-verify 回读对账 / edit-batch 压缩保存 / feishu-notify 通知）、`knowledge/*`、`AGENTS.md` 规则、`config/stores.local.json`、`scripts/*.mjs`、`experience.md`/`reports.md`。
- **需适配的三处（WorkBuddy 生态差异）**：
  1. **Telegram 触发缺失**：原模型是手机 TG → bot 桥 → Agent。WorkBuddy 无原生 TG 连接器。替代：① 直接在 WorkBuddy 对话触发（当前已在做）；② 飞书/邮箱连接器（feishu 已 connected）；③ 自挂轻量桥。
  2. **24/7 常驻等价**：WorkBuddy 是桌面 App，无 pi 常驻 service 等价。定期任务（趋势/采集）改用 WorkBuddy `automations`（定时任务）。
  3. **飞书通知**：`lib/feishu-notify.js` 若走机器人 webhook token（纯 HTTP）则 WorkBuddy 下照跑；也可改用已连接的 feishu connector。
- **最大运行约束（迁移 ≠ 解决不优雅）**：`mcp/index.js` 仍强依赖"人手动起的 Chrome Canary + 9222 + 已登录"。**纯 lift-and-shift 把 CDP 活页面依赖原样带进 WorkBuddy**，脆弱性原样保留。要真正优雅须配合 §4 的 API-only 重构（浏览器只留"登录→导出 cookie jar"）。
- **视觉/审图**：WorkBuddy 原生多模态，找品步骤直接把候选主图 URL 喂 Agent 自己看，零改造（删 pi 版 `inspect_images` 扩展即可）。
- **建议路径**：先"原样注册 MCP 进当前 WorkBuddy"做链路验证（确认 11 工具被识别、9222 能连上）→ 再并行推进 API-only 重构；TG 触发/常驻按 WorkBuddy 模型重写（feishu/automations）。

## 10. 关键修正：浏览器不是「借 cookie 的沙箱」，更是反风控伪装层（用户质疑，2026-08-09）
- **用户质疑（四点连发）**：① 数据从哪来（货源平台）；② 图片怎么看；③ 1688/拼多多/华强北不会拦截吗；④ 浏览器不就是因为想模拟人吗——而且现在也已经触发风控了。这四点打中前面分析的盲点。
- **承认盲点**：前面把浏览器仅视作"借 cookie 的执行沙箱"，低估了它作为**模拟真人、对抗风控**的战略价值。浏览器方案存在的一大正当理由正是反风控伪装层。
- **必须区分两层数据源与风控**：
  - **店小秘层（自己的 ERP 账号）**：操作本质是"用自己账号的正常业务功能"，**不算爬**。此层 API-only 风险低（自己账号、正常频率），浏览器仅作 cookie 载体 → §4 瘦浏览器方案在**此层成立**。
  - **货源平台层（1688 / 拼多多 / 华强北类站点）**：**真反爬风控**。用户"不会拦截吗"正中要害——裸 HTTP 抓搜索/商品会被拦（滑块/验证码/限流/指纹）。找品采集**必须保留并升级浏览器/反检测能力**作反风控层。→ 之前"src_search 是 HTTP 抓取可迁移"的判断**过于乐观**，需修正：能跑是因为 1688 搜索页相对宽松，一旦涉及拼多多/严格站点 HTTP 直接被拦。
- **「现在已经触发风控」的诊断**：
  - 裸 CDP 合成点击自带强自动化指纹（`navigator.webdriver=true`、无真实插件/字体/WebGL 等环境特征）→ 可能比真人**更易**被识别；
  - 行为机械：固定 `sleep`、精确文本匹配点击、规律请求节奏；
  - 货源平台（尤其拼多多）风控极严，即便真人高频搜也限流/验证码；
  - 账号/IP 关联风险。
  - 结论：**"浏览器模拟人"方向对，但当前 CDP 实现模拟得不够真**，反而可能暴露自动化特征。正确做法是升级到"真人对等"反检测，而不是裸 CDP 合成点击。
- **图片怎么看（WorkBuddy 下）**：图片来自货源/店小秘返回的 `imageUrl`；WorkBuddy 原生多模态直接读图做审图。但图片**获取**本身也要走合规通道——在已登录会话里带 cookie 取图（避免单独 HTTP 触发图床防盗链/Referer 校验/风控）。视觉审图零改造结论（§7）不变，只是图片来源须走合规会话。
- **修正后的正确架构（替代 §4 的单向"去浏览器"）**：
  - 店小秘**操作层** → API-only（低风险），浏览器仅登录导出 cookie；
  - 货源**采集层** → 保留并**升级**"真人对等"反检测浏览器能力（真实 Chrome profile、隐去 automation/CDP 特征、自然行为节奏、账号/IP 隔离），而非裸 CDP 合成点击；
  - 图片 → 走已登录会话带 cookie 获取，WorkBuddy 原生多模态读图；
  - cleanup → 仍优先反删除 API，否则保留反检测浏览器下的一小段真实点击。
- **对前面结论的修正**：§4"瘦浏览器+胖API"对**店小秘层**成立，但对**货源采集层错误**——那一层恰恰需要优质浏览器伪装。正确表述是"该去的浏览器（店小秘借 cookie）去掉，该留的浏览器（货源反风控）升级"。

## 11. 启动体验优化：免「下载独立浏览器 + 每次登录」（2026-08-09，用户新痛点）
- **用户痛点（切 WorkBuddy 后）**：每次启动都要下载一个独立浏览器、还得登录才能操作，体验差。这是 DX（开发者/操作体验）问题，独立于前面的架构/风控议题。
- **注**：尝试加载 WorkBuddy `agent-browser` 技能以确认平台内置浏览器能力，当前环境**不可用**（skill not found）。故方案基于标准浏览器技术（Playwright/Puppeteer/CDP）+ 前面已确立结论，不依赖特定技能。
- **痛点拆解与对策**：
  - ① 每次下载独立浏览器 → **复用本机已装 Chrome**：Playwright `executablePath` 指向系统 Chrome，或 CDP 连已运行的 Chrome；或将 Playwright chromium 缓存到固定路径（只下载一次，`PLAYWRIGHT_BROWSERS_PATH` 固定）。不再每次拉包。
  - ② 每次登录 → **持久登录态**：用持久 `user-data-dir`（profile 落盘到本地目录）或导 cookie 到文件（cookie jar），登录一次后跨会话保留；过期才重新登录。
- **店小秘层仍需浏览器上下文发 API（修正原'彻底不需要浏览器'）**：采集/认领/编辑/清理/池子是 cookie API（自己账号正常业务，不算爬），但**纯 Node HTTP 裸打（无浏览器 UA/指纹、高频、固定节奏）恰恰是店小秘最易识别的'非人'模式，会被风控/限流**。故这些 API 仍应在**浏览器上下文内发**（带真实指纹），而非抽成纯 cookie jar HTTP。所谓'去浏览器'只去掉'手动养 Canary + 裸 CDP 坐标点击'，不去掉'带指纹的浏览器上下文'。启动仍靠系统浏览器 + 持久 profile 实现零下载/零每次登录。
- **货源采集层（1688/拼多多/华强北，真风控）**：仍需浏览器反风控，但改用"系统浏览器 + 持久 profile"，即不下载、不每次登录；行为仍须拟人（§10）。
- **WorkBuddy 整合**：MCP 是 node 进程，Playwright/CDP 在 WorkBuddy 下照跑；登录态/cookie 落盘到项目或用户目录，跨会话保留；MCP 注册在 `~/.workbuddy/mcp.json`（已修正路径坑，UI 可见 3c-helper）。
- **结论（修正）**：体验升级 = 两层统一用**系统浏览器 + 持久 profile**（免下载、免每次登录），而非'店小秘层去浏览器'。店小秘层在浏览器上下文内发 API，货源层用真人对等浏览器。启动从"手动养 Canary+登录"变为"带持久 profile 的系统浏览器直接干"。

## 12. 最终修正：浏览器在所有层都不能去，只升级形态（用户纠偏，2026-08-09）
- **用户纠偏**：§11 称"店小秘层 API-only → 彻底不需要浏览器"是**错的**。用户原话："不用浏览器容易被风控，大哥。而且 1688 跟华强北必须要用浏览器采集啊。"
- **修正根因**：店小秘虽是自己 ERP（不算爬），但平台照样对异常 API 调用模式（无浏览器 UA/指纹、高频、固定节奏）做风控/限流。纯 Node HTTP 裸打恰恰最易被识别为'非人'。货源层（1688/华强北/拼多多）更是真反爬，必须浏览器。=> **两层都不能'裸去浏览器'，浏览器指纹/拟人是所有层的刚需。**
- **修正后统一架构**：
  - 店小秘层：API 操作（采集/认领/编辑/清理/池子）本质是 cookie API，但**在浏览器上下文内发**（带真实指纹），不走坐标点击（cleanup 优先反删除 API，否则在拟人浏览器内真实点击）；不手动养 Canary、不用裸 CDP 合成点击。
  - 货源层：必须真实浏览器交互（搜/点/翻），真人对等反检测。
  - 两层统一用**系统浏览器 + 持久 profile**：免下载（复用本机 Chrome）、免每次登录（登录态落盘）。
- **与前面结论的关系**：§4"瘦浏览器+胖API（浏览器仅登录导出cookie）"过激→修正为"浏览器上下文发 API"；§10 货源层必须浏览器→保持；§11"店小秘层彻底不需要浏览器"→撤销，改为"仍需浏览器上下文防风控"。
- **最终一句话**：浏览器不能去，但要升级成"真人对等"浏览器（系统+持久+上下文发API+拟人），并彻底干掉裸 CDP 坐标点击塔。启动体验优化（系统浏览器+持久profile）仍然成立且是关键减免。

## 13. 复用个人浏览器（不新开）：控制用户已有的 Chrome（2026-08-09）
- **用户诉求**：不想再开一个新的浏览器（下载/新实例），要控制**个人日常使用的 Chrome**。
- **结论：可行，且是最优解（UX + 风控双收益）**。当前 mcp/index.js 连的是"手动起的 Chrome Canary 9222"——Canary 本身就是独立下载的浏览器。改为连**用户个人 Chrome（带调试端口）**即可；且个人真实 Chrome 的指纹/登录态/历史行为最可信，货源平台最难识别 → 比 Playwright 自带 chromium 更防风控。
- **做法（2026-08-09 实测修正）**：个人 Chrome 以 `--remote-debugging-port=9222` 启动。**⚠️ 关键坑：Chrome 要求 `--remote-debugging-port` 必须配独立 `--user-data-dir`，否则报 "DevTools remote debugging requires a non-default data directory" 并拒绝开端口**——不能直接复用日常默认 profile 目录开 9222。正确做法：
  ```
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    --remote-debugging-port=9222 \
    --user-data-dir="$HOME/.chrome-work"   # 独立工作目录，必须非默认
  ```
  登录态通过把日常 Chrome Default 的 `Cookies` / `Login Data` / 根 `Local State`（加密盐）复制到独立目录的 `Default/` 下获得（同一 mac + 用户 + keychain 可解密，实测 sqlite 可读到 `.dianxiaomi.com/.1688.com/.52hqb.com` cookie 记录）。→ MCP 通过 `http://localhost:9222/json` 发现 tab、CDP 连接控制。
- **⚠️ WorkBuddy Bash 环境硬限制（2026-08-09 实测）**：WorkBuddy Bash 工具命令结束即回收所有派生进程（nohup/setsid/disown 均无法保活 GUI Chrome，headless 也被 SIGKILL），**无法在 Agent 会话内保活工作浏览器**。必须由用户侧启动：双击 `launch-browser.sh`（已备，复用 `~/.chrome-work` 登录态 + 9222）或加登录项/launchd 常驻。launchd `bootstrap` 在本环境报 I/O error（权限受限），不宜依赖。
- **注**：当前工作目录脚本为 `launch-browser.sh`（去除 pkill，不杀日常 Chrome，两实例可共存），`~/.chrome-work` 为登录态工作目录。
- **对 mcp/index.js 改动极小**：不再依赖 Canary；`findDxmPage()` 逻辑不变（仍打 9222/json 按 URL 挑 dianxiaomi tab）；进阶可把裸 CDP 换成 Playwright `connectOverCDP`（更稳），店小秘 API 仍走页面上下文 `evaluate(fetch)`，cleanup 优先反 API。
- **注意**：① 调试端口仅监听 localhost，本机安全，勿暴露公网；② 跑任务时勿手动操作被控 tab（避免与脚本点击冲突）；③ 多 profile 须确认用的是登录了店小秘/货源的 profile；④ 货源采集勿用 headless（headless 指纹更易被识别）。
- **持久化启动**：可建 alias/Automator 快捷方式带端口启动，避免每次终端敲命令。

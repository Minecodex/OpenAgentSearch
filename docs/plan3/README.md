# Plan 3 讨论稿 · 登录态网页与专业站点检索

**建议先做两项能力。** 一项是读取已经知道 URL、但需要登录或展开的正文。另一项是把适合站内查询的问题交给管理员选定的几个来源。两者可以共用账号、会话和浏览器动作，却有不同的成功条件。前者要拿到指定页面的完整正文，后者要证明网站实际执行了本次查询。

**这些需求值得做。容易做过头的部分是让模型在任意网站自行注册、登录，再猜测每个按钮的用途。** 建议先接一个有结构化接口的天气来源，再给 agent 一个受限的网页工具，在一个获准的登录站点实测观察、填表、点击和读取结果。是否扩大投入，取决于查询结果比普通搜索准确多少、管理员多久需要介入一次，以及列表和综合接口能否在现有时限内交付。

## 试用分类、网页登录和单网页试查

打开[交互演示](demo.html)。资源配置有“站点分类”和“网站账号”两个入口，项目选择器决定当前维护的配置。

分类只有名称与适用问题。查询字段和国家由网页各自维护。网址分析的结果先审阅，再通过第二个弹框确认加入已有分类或新建分类。[配置与国家路由](02-query-routing.md#page-analysis-design)

1. 在“网站账号”点“新建账号”，填写别名、演示用户名和演示密码。扫码或 SSO 账号可以只建别名。编辑时可保留、替换或清除密码，列表显示配置状态和关联网页。
2. 右上角点“网页分析”，选择一个页面样例或输入网址并粘贴 HTML。审阅标题、建议分类、适用问题以及本页字段和国家。点“选择归属分类”，在确认弹框中选择已有分类或新建，最终“确认添加”后才保存。也可以手动创建分类，再添加带自己查询字段的网页。每页字段可选文本、日期、数值或枚举，设置本页的必填和可选条件。
3. 在该网页行点“登录”。以 `https://standards.example/library` 为例，打开站点的登录入口，选“账号密码”并代填绑定凭据。选择“核验并返回分类”后回到原网页行，状态变为“已登录”。铁路样例提供短信，其他自定义地址演示人工接管后的通用登录布局。
4. 在已登录行的“更多”菜单中模拟过期，再从同一行“重新登录”。同一项目、同一网站和同一账号的多个分类入口共享登录状态。公开网页显示“无需登录”。[站点状态和账号绑定](01-site-access.md#catalog)
5. 在任一网页行点“试查”，输入样例问题。可按“识别表单 → 填写字段 → 点击查询 → 核验结果”逐步操作，也可以自动运行。执行记录展示控件标签、实际选项、提交值和结果侧回显。核验通过且有可采用的行时，可以保存该入口的样例方法，下次会在当前表单重新核对。需要登录的入口先检查当前绑定。[试查方法及证据](02-query-routing.md#entry-trial)
6. 在试查下方生成“同类网页兼容性”计划，查看国家筛选后的各网页参数，再试查全部适用入口。可先分析并加入第二个天气网页，体验两个网站各自填参、提交并核验。国家精确网页均不适用时使用默认网页，再不适用就回普通查询。网页列表的国家下拉与网页编辑共用配置。[国家及默认规则](02-query-routing.md#country-routing)

| 建议试用的网页 | 样例问题 | 重点观察 |
| --- | --- | --- |
| [天气预报 → 公共气象台](demo.html?category=weather&trial=weather) | 北京明天的最高气温是多少？ | 地点和预报日必填，指标可选。查看城市选项、日期和回显。正常运行后切换“保留上一次结果”，相同输入也应拒绝旧回执。 |
| [车站查询 → 铁路车站目录](demo.html?category=stations&trial=station-directory) | 查询 WAT | 从站名或代码识别具体车站。城市未提供时跳过，返回记录带站名与代码。 |
| [火车余票 → 城市票务查询](demo.html?category=tickets&trial=city-tickets) | 2026-11-29 上海虹桥到杭州东，哪些车还有二等座？ | 这个公开入口只能按城市和日期提交。示例站返回 5 行，再按实际站名和席别核实，采用 2 行。 |
| 火车余票 → 铁路信息台 / 公开时刻表 | 同一行程 | 铁路信息台登录后可逐站输入并选择精确联想候选。公开时刻表缺少余票证据，停止试查。 |

试查使用离线表单和本地规则模拟 Agent，相对日期以样例时间 2026-11-28 上海时间解释。自定义网址使用本页字段生成的通用表单。HTML 分析、少量地址样本和规则规划用于验证交互，正式模型、完整地址库及浏览器读页后续接入。公开实站可另外运行[只读对照脚本](demo/public-checks.mjs)。安装已有 Web 依赖后从仓库根目录运行以下命令。

~~~sh
node docs/plan3/demo/build.mjs
node --test docs/plan3/demo/demo.test.mjs docs/plan3/demo/trial.test.mjs docs/plan3/demo/analysis.test.mjs
node docs/plan3/demo/public-checks.mjs
~~~

原型中的画面、手机验证、扫码和身份核验使用本地样例。支持 IndexedDB 与 Web Crypto 的浏览器会保存演示配置及状态，并加密存放演示密码。浏览器限制本地存储时，改用当前标签页内存。“检索调试”在新标签打开已有管理台的 `/playground`，使用管理台自身的登录和项目配置。演示配置仅用于原型。HTTP(S) 托管默认使用同源管理台，本地文件默认指向 `http://localhost:8080`。独立托管可用 `demo.html?console=https%3A%2F%2Fconsole.example` 指定管理台来源。[现有调试入口](../../web/src/workspace.tsx) · [调试与执行证据](02-query-routing.md#playground)

## 五个问题的初步答案

| 问题 | 建议 |
| --- | --- |
| 账号怎么配，登录态怎么留？ | 管理台提供账号别名和登录方式。一份凭据可由管理员显式绑定多个网站，每个项目、站点和站点账号各有自己的会话。密码由执行器代填，扫码、短信和第三方授权由管理员在专用浏览器中完成。下次先恢复会话并检查当前身份。[账号与会话](01-site-access.md#accounts) |
| 怎么发现需要账号的网站？ | 真实取文或站内查询受阻时，将证据留在请求记录里。已纳入分类的入口可在网页行提示绑定账号、申请访问权限或重新登录。是否把新入口纳入查询目录由管理员决定。[访问诊断](01-site-access.md#discovery) |
| 怎么知道要按哪个按钮？ | 先定义要取得的正文或结果。执行器观察表单、标签和可操作元素，模型提出下一步，点击后重新观察，用正文变化或查询回显验证效果。站点改版时可更新配置或重新识别控件。[交互与结果验证](01-site-access.md#interaction) |
| 哪些问题应直接查站？ | 根据分类名称和适用问题选分类，按目标国家筛网页，再根据各页标题和本页输入判定。所有适用网页都执行自己的参数组。普通问题及所有候选不适用时走原有查询。[分类与路由](02-query-routing.md#routing) |
| 列表是否也能按类型查多个站？ | 可以。列表与综合总结使用同一份站点查询计划。列表返回实际来源链接和查得的条目，综合才选择证据形成带引用的答案。同一结果页有多行、没有独立链接时需要约定交付粒度。[接口与多站结果](02-query-routing.md#results) |

## 现有实现给出的边界

| 当前行为 | 对方案的影响 |
| --- | --- |
| 公开列表用原问题查搜索池。综合总结按项目配置改写、查列表、评分、选材和总结。列表、单页正文、综合的同步时限分别为 15、15、45 秒。[业务契约](../plan1/02-business-api.md) · [实际流水线](../../crates/application/src/pipeline.rs) | 问题分类可以共用。普通列表要保留无需模型的入口，人工登录要能独立于业务请求完成。 |
| 内置 Firefox 用扩展和 Native Messaging。常驻搜索会话保留状态，单页正文另开容器标签，完成后移除。可选 Crawl4AI 适配器目前只提交单 URL 抓取。[浏览器设计](../plan1/07-browser-proxies.md#dispatch) · [Firefox 标签实现](../../apps/browser-worker/src/native/background.js) · [服务商适配器](../../crates/adapters/src/providers.rs) | 跨请求恢复站点身份、人工接管和观察后再操作都属于新能力。直接借用常驻搜索标签会混用身份。 |
| Plan 2 以项目访问范围复用列表和正文，只为实际返回的 Top K、实际选用的 Top N 或显式请求页面补文。请求历史还可以保存网页布局和模型材料。[缓存范围](../plan2/README.md#origin-status) · [历史材料](../plan1/06-observability.md#layout-replay) | 登录内容需要验证站点账号的授权。实时余票和预报需要验证查询字段与时效。试点阶段建议这两类材料绕开通用缓存，并单独限定可进入历史的内容。 |

## 其他平台怎样做

| 公开实现 | 可借鉴的做法 | 对 OpenAgentSearch 的取舍 |
| --- | --- | --- |
| OpenAI Codex | 在开源 CLI 的 `rust-v0.131.0` 中，工具注册代码分别装配网页搜索和 MCP 工具。MCP 的 OAuth 针对连接的 MCP 服务。OpenAI 桌面内置浏览器有独立 profile，需要网站账号时用户可直接在浏览器登录。[CLI 搜索源码](https://github.com/openai/codex/blob/05eb8678451435cbc8d79c6d8254276289f2bdf1/codex-rs/core/src/tools/spec_plan.rs#L168) · [MCP 注册源码](https://github.com/openai/codex/blob/05eb8678451435cbc8d79c6d8254276289f2bdf1/codex-rs/core/src/tools/spec_plan.rs#L491) · [MCP 认证](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [桌面浏览器](https://learn.chatgpt.com/docs/browser) | 搜索、网站登录和浏览器操作可以分别提供给 agent。这些资料能验证工具装配和产品交互，无法据此推断托管搜索后台如何管理第三方网站账号。 |
| SearXNG | 管理员把引擎加入一个或多个类别，搜索接口接受 `categories` 和 `engines`，一个类别可查询多个启用的引擎。[引擎配置](https://docs.searxng.org/admin/settings/settings_engines.html) · [搜索接口](https://docs.searxng.org/dev/search_api.html) | 适合借鉴“类型 → 多个来源”的配置。由自然语言判断类型、补齐站点查询字段，是本项目要解决的部分。 |
| Stagehand | `observe` 返回可检查的候选动作，`act` 执行动作，敏感值可通过变量在执行时填入。[观察动作](https://docs.stagehand.dev/v3/basics/observe) · [执行动作](https://docs.stagehand.dev/v3/basics/act) | 可以让模型识别变动的控件，由本地执行器校验和代填。查询成功还要用结果区验证。 |
| Browserbase、Playwright | Browserbase 可跨会话保存站点状态，用 Live View 让人接管。Playwright 区分 Cookie、localStorage、可选的 IndexedDB 和单独处理的 sessionStorage。[持久上下文](https://docs.browserbase.com/platform/browser/core-features/contexts) · [人工接管](https://docs.browserbase.com/platform/browser/observability/session-live-view) · [Playwright 登录态](https://playwright.dev/docs/auth) | 复用上下文有成熟先例。Firefox 跨 Pod 恢复、设备绑定以及登录期间的可见范围仍需我们实测。 |
| Crawl4AI、Firecrawl | Crawl4AI 支持持久 profile、连续页面交互和等待条件。Firecrawl 的 Interact 能从一次抓取继续操作同一页面，也支持命名 profile。[Crawl4AI 身份](https://docs.crawl4ai.com/advanced/identity-based-crawling/) · [页面交互](https://docs.crawl4ai.com/core/page-interaction/) · [Firecrawl Interact](https://docs.firecrawl.dev/features/interact) | 先比较现有 Firefox 扩展与自托管 Crawl4AI 对同一试点的支持。账号授权、会话归属和来源证据仍由平台负责。 |

对专业数据，结构化接口也值得先查。Open-Meteo 允许按坐标、天气变量和时区取预报。Duffel 的航班查询返回一组有时效的报价，建订单是另一项操作。这两例说明，有些“必须到对应网站查询”的需求可以直接取得原始数据，浏览器只需承担来源实际要求的交互。[Open-Meteo 预报](https://open-meteo.com/en/docs) · [Duffel 航班查询与订单](https://duffel.com/docs/guides/getting-started-with-flights)

## 先验证什么

1. **先验证分流价值。** 同一批天气、票务和一般知识问题分别走普通搜索和定向来源。记录类型误判、关键字段正确率、引用能否核对、响应 P95。把“明天北京到上海还有票吗”和“火车票什么时候开售”都放进样本。
2. **再验证登录后的只读查询。** 在一个获准试点或受控测试站完成首次人工登录、复用、过期提醒、换 Pod、改版后的按钮识别。用同一问题验证列表与综合的交付，测出每个站的人工维护频率。[试点验收](02-query-routing.md#acceptance)
3. **按实际需求扩站。** 用请求记录中的受影响请求数、成功恢复率和接入维护成本排优先级。科研检索、会员标准库、按地区报价的供应商目录都是候选，优先接入数据授权明确、通用搜索常拿不到结果的站点。

**最值得先定的三项产品选择** 是首批获准试点的网站、项目密钥持有人可以共享哪一类账号数据、以及列表要按“结果页面”还是按“每个班次或报价”计数。本文建议从项目共享的机构查询账号、按真实页面计数开始。后者如果需要逐行结果，应在业务契约中明确表达。[查询示例与取舍](02-query-routing.md#results)

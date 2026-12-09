# Plan 3 · 登录网页与专业站点检索

正式入口是管理台的“站点分类”“网站账号”和原有“检索调试”。分类和账号通过“公共资源 / 项目专属”两个 Tab 维护；网页继承分类归属，项目选择位于页面右上角。业务查询合并公共和本项目的候选，统一使用调用项目的模型。公共管理任务的站点分析模型在“接入点 → 模型”列表选择，未配置时首个测试通过的模型自动选用，项目管理任务沿用项目模型。

分类只维护名称和适用问题。网页独立维护标题、URL、国家、查询字段、访问方式和账号绑定。国家为空的网页是兜底来源。分类没有统一必填字段。

网页行按状态提供单文件 skill.md 下载、上传或更换 JS、正式试用和启用。已上传脚本按可信输入契约完成查询；自然语言试用复用参数规划，平台读取当次完整相关区域，再由 AI 核对条件和回答。作者另行检查真实链路。初始化自带 9 个待试用的公共网页及脚本，完成同一版本全部验收场景与新会话复测后可手动开启。管理员可编辑和删除，重复启动保持用户修改与删除结果。[外部 AI 查询节点](07-query-nodes.md)

全部内部模型阶段统一使用原生 function tools 和严格 Schema，结果经服务端结构及业务校验后才进入执行器。站点参数与约束在工具参数中使用键值条目，适配层转换为内部字典；管理和业务 API 不变。详见[模型工具协议](../plan1/14-model-tools.md)。

| 操作 | 正式行为 |
| --- | --- |
| 网页分析 | Firefox 观察页面，模型提出标题、分类、字段、国家及页面依据，生成草稿 |
| 审阅、归类 | 修改后确认加入已有分类或新建分类；归类和保存共用事务，重复确认返回原结果 |
| 网站账号 | 密码保留、替换、清除，服务端加密，不随资源查询返回 |
| 网页行登录 | Agent 自动推进普通登录，扫码、验证码和人工验证在实时画面完成，核验身份和受保护资源后返回分类 |
| 网页行试查 | 有 JS 时从自然语言问题规划参数、执行脚本、平台取材并回答；没有 JS 时先上传。参数诊断与草稿不解锁开启 |
| 整体查询 | 所有适用网页分别执行，第一站成功不取消其他站；复用原有三个接口和检索调试 |

- [站点、账号和 Firefox 会话](01-site-access.md)
- [问题理解、国家与多网页查询](02-query-routing.md)
- [受限自动登录与人工接管](03-assisted-login.md)
- [公共资源与项目专属资源](04-resource-scopes.md)
- [站点查询材料与历史回放](05-material-replay.md)
- [已验证查询流程与自动修复](06-query-workflows.md)
- [外部 AI 查询节点与内置脚本](07-query-nodes.md)
- [可扩展网页参数、候选解析与验收](08-parameter-contracts.md)
- [站点管理契约](../plan1/contracts/site.openapi.yaml)、[管理 OpenAPI](../plan1/contracts/management.openapi.yaml)、[业务 OpenAPI](../plan1/contracts/business.openapi.yaml)

列表、综合和正文总超时按项目配置，默认分别为 15、45、15 秒，各业务节点共用同一截止。分析是独立的可取消任务，执行预算为300秒；自然语言脚本试用的规划、查询、取材与回答共用120秒。人工登录最多 15 分钟，不延长业务请求。

## 离线 Demo

[demo.html](demo.html) 保留原有交互参考，使用本地样例、规则规划和演示密码。正式管理台使用真实 API 和模型；Demo 数据不会自动进入项目。

~~~powershell
node docs/plan3/demo/build.mjs
node --test docs/plan3/demo/demo.test.mjs docs/plan3/demo/trial.test.mjs docs/plan3/demo/analysis.test.mjs
~~~

## 与其他 Agent 的关系

Codex 开源仓库中的网页搜索接口不等于通用网站账号管理。搜索、远程正文读取与本地浏览器操作是不同工具，不能据“搜索能打开 URL”推断它携带个人 Cookie。需要交互和身份的网页，需要显式的浏览器环境及登录流程。[Codex 源码](https://github.com/openai/codex) · [Codex 搜索](https://developers.openai.com/codex/config-advanced/#web-search)

其他平台的实时画面、持久上下文和人工接管提供了类似构件。[Browserbase](https://docs.browserbase.com/platform/browser/observability/session-live-view) · [Playwright 身份](https://playwright.dev/docs/auth) · [Crawl4AI 会话](https://docs.crawl4ai.com/advanced/session-management/)。本项目继续使用 Firefox 扩展，不增加第二条 WebDriver 控制链路。

## 验证方式

运行 `node tests/local.mjs`，在隔离 Docker 栈验证单元、数据库、接口、浏览器和正式管理台；结束或失败时删除本次容器、卷、网络及应用镜像。站点专项为 `tests/acceptance/sites.mjs`，存储测试为 `crates/adapters/tests/sites.rs`。可用 `OAS_TEST_FILES=acceptance/sites.mjs` 排查专项，但不能替代完整回归。

确定性模型夹具验证协议、权限、回执及错误处理。真实模型对未预置网页的识别质量，以及天气、车站、票务的只读实站查询，需要另外验证；扫码、短信或人工验证由管理员在登录窗口处理。没有足够依据时返回诊断，不能把未核验内容作为成功答案。

JS 节点专项为 `OAS_TEST_FILES=acceptance/site-nodes.mjs`，验证单文件skill.md、导出客户端自然语言A/B/复用、查询专用SDK、平台完整区域取材、条件覆盖、修复、版本隔离、删除持久性和双语管理台。可选 `OAS_TEST_FILES=site-node-live.mjs` 对隔离栈中的内置脚本进行公开实站检查，`OAS_NODE_LIVE_KEYS` 指定逗号分隔的目录键，`OAS_NODE_LIVE_REPLAY=1` 执行两组样例并复用第一组。实站网络结果保存在 artifacts，作者仍需核对输入、日期和材料；网络拒绝不能用确定性夹具通过替代。

完整 Docker 回归可设置 `OAS_TEST_NODE_LIVE=1`，在确定性套件后追加同一镜像的内置脚本实站检查。该检查访问当前公开网页，按每次 120 秒串行执行。

人工实站验收可额外设置 `OAS_REAL_MANUAL_URL`、`OAS_REAL_MANUAL_QUERY` 和可选 `OAS_REAL_MANUAL_COUNTRY`、`OAS_REAL_MANUAL_ORIGINS`、`OAS_REAL_MANUAL_LOGIN_ORIGINS`。脚本建立隔离项目，在正式管理台完成辅助登录和身份核验，再运行分析、试查与跨请求复用检查。普通登录步骤由 Agent 自动推进；账号凭据配置、扫码、验证码及人工验证通过登录窗口操作，不放入环境变量、测试源码或验收报告。辅助登录使用独立的脱敏认证协议，业务模型调用和回放不接收认证材料。

人参与的验收可设置 `OAS_TEST_INTERACTIVE=1`，并通过 `OAS_MANUAL_WAIT_MINUTES` 设置 1–60 分钟的测试环境等待预算，默认 45 分钟。单次登录仍为 15 分钟，过期可以从窗口重新发起；不会因项目准备耗尽旧的 15 分钟等待而直接销毁服务。脚本输出显式结束文件的位置，操作者结束交互或总预算用尽后再清理本次容器、卷、网络及应用镜像。普通自动验收仍在结束时自动清理。

可显式设置 OAS_REAL_NAMESPACE 为本地模型源所在命名空间，再运行同一个 tests/local.mjs，追加天气、车站、票务的真实模型验收。脚本只读获取模型配置，凭据仅在内存中转入本次隔离项目，测试栈结束后删除；不会修改来源项目。真实页面和模型的失败诊断单独保留在 artifacts，不能用夹具通过替代实站成功。

需要比较同一模型服务的其他可用模型时，可另设 `OAS_REAL_MODEL`，只覆盖隔离项目中的测试绑定。公开地名数据在独立受限的临时容器初始化，不与 API 共用单个容器的内存额度。实站验收通过项目密钥调用列表、综合以及综合后的列表，每次检查被测项目的列表和综合总时限。远端瞬时故障或截止最多再试一轮并保留全部失败记录；协议、条件和证据错误不能据此重试跳过。最终必须有取得有效来源的综合和后续列表。

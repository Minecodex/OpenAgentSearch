# OpenAgentSearch

<div align="center">

[![GitHub Release](https://img.shields.io/github/v/release/Minecodex/OpenAgentSearch?include_prereleases&label=Release)](https://github.com/Minecodex/OpenAgentSearch/releases)
[![Apache License 2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-1.97-934b32)
![React](https://img.shields.io/badge/React-19-149eca)
![Helm](https://img.shields.io/badge/Kubernetes-Helm-326ce5)

**为 AI 应用和 Agent 提供网页检索、站点交互查询、正文提取与带引用的回答。**

[控制台](#atlas-控制台) · [站点查询](#站点查询与网页登录) · [业务 API](#业务-api) · [搜索缓存](#搜索缓存) · [浏览器与代理](#浏览器与代理) · [快速部署](#快速部署) · [文档](docs/README.md)

</div>

## 主要功能

| 能力 | 用途 |
| --- | --- |
| 网页搜索与正文提取 | 从内置浏览器或外部服务检索网页，返回列表、Markdown、纯文本和有引用的综合回答 |
| 站点定向查询 | 根据问题、地区和日期选择已启用网页，填写本站参数、选择真实候选，核验查询结果后回答 |
| 可扩展网页脚本 | 下载站点开发 Skill，由 Coding AI 编写独立 JavaScript；参数契约、正式验收和启用门禁由平台统一管理 |
| 多服务与项目隔离 | 项目独立 Key、搜索池、正文池、生成模型、语言路由、并发与限时配置，支持同级轮询和池间降级 |
| 浏览器与出口管理 | 共享检索 Firefox 容器标签页与独立交互执行器，支持 SOCKS5、HTTPS 代理池及出口健康检测 |
| 搜索缓存 | 按项目复用搜索快照和网页正文，支持材料复核、后台补搜、按需补正文和库存管理 |
| 请求观测与材料回放 | 查看路由、逐站计划、参数、模型调用和执行耗时，通过引用回看网页原貌、Markdown 与文本 |

## Atlas 控制台

Atlas 将搜索服务的日常操作集中在一个工作台，支持中文、英文以及浅色、深色主题。运行总览显示请求量、成功率、耗时和按接口划分的流量。打开最近一次请求，可以继续查看它使用了哪些来源。

![运行总览中的请求趋势、操作分布与最近请求](docs/images/总览.png)

### 项目与接入点

每个项目有独立的业务 Key。为项目选择搜索池、正文池和生成模型，再按语言设置首选搜索池。同一个服务商的搜索和正文能力可以分别绑定。还可调整查询改写、原问是否参与搜索、来源数量、总超时、缓存及浏览器代理池。项目页提供可复制的 API 调用示例。

综合总结可选择网页正文或搜索列表作为材料。选择搜索列表时，直接依据标题、简介及引擎回答总结，省去普通候选网页的正文读取；定向站点查询仍使用已核验的网页结果。普通正文模式可单独允许在提取失败时使用简介，并明确记录实际材料来源。

![项目卡片展示各项目的搜索池、正文池和模型配置](docs/images/项目.png)

接入点页管理服务地址、凭据、并发和速率限制。可使用内置 Firefox，或接入 Tavily、AnySearch、DeepSeek、SearXNG 和 Crawl4AI 等服务。综合总结使用项目配置的 OpenAI 兼容模型。Firefox 提供稳定的搜索和正文接入点，增加对应角色的就绪副本即可扩容。

![接入点列表展示服务商、能力类型、限额和可用状态](docs/images/接入点.png)

### 站点查询与网页登录

在“站点分类”和“网站账号”的“公共资源 / 项目专属”Tab 中维护归属。公共资源管理使用独立 Agent 模型，业务查询使用调用项目的生成模型，并合并公共及本项目的匹配分类。网页分析观察真实页面，提取国家、查询字段和选项，管理员审阅后归类；需要登录的网页先绑定账号并完成人工登录。凭据加密保存，Firefox 独立 profile 保留站点状态。[站点接入说明](docs/plan3/README.md)

![站点分类按国家、查询字段、账号与验收状态管理网页入口](docs/images/站点分类.png)

接入一个新网页的流程：

1. **分析并审阅参数**：为字段说明含义、必填要求、原生选项、日期或数值范围，以及省市等依赖关系。完整静态选项保留实际值与显示名称；动态联想和热门候选保持开放，不把样例当成全部可选范围。
2. **编写本站脚本**：下载单文件 `skill.md`，由外部 Coding AI 使用受限浏览器 SDK 编写、实测并修复参数化 JavaScript，然后上传。网站选择器与交互顺序保存在脚本中，新增同类网站沿用统一平台接口。
3. **执行正式验收**：运行自然语言用例，覆盖不同实际输入、改写问法、不支持范围及字段所需的边界场景，再在新任务中复测首个成功用例。AI 规划参数，脚本执行查询，平台取材并核验地点、日期及用户要求，最后生成有来源的回答。
4. **开启并维护**：当前字段、脚本、能力范围和验收计划全部通过后才可手动开启；修改后重新验收。执行故障、歧义、不支持、明确零结果与需要人工验证分别记录。登录、验证码和明确访问拒绝需要人工处理。

例如，“今天天气怎么样”配合 `region: "中国 广东 广州"`，会按天气分类、国家和各网页能力选择适用站点，再从真实候选确定广州。站点查询接管后直接使用核验结果，不额外执行普通搜索引擎查询；没有匹配分类或适用入口时才进入普通搜索。已选站点的执行失败会如实报告，不伪装成“不适用”或零结果。[参数契约与启用证据](docs/plan3/08-parameter-contracts.md)

初始化内置 9 个公共网页，附带字段、脚本、能力说明与验收用例。管理员可修改或删除，重启不会恢复已删除资源。内置目录同样需要当前版本的正式验收与管理员开启，不保证外部网站永不改版或触发人工验证。

| 内置网页 | 声明的查询范围 |
| --- | --- |
| 中国天气网、中央气象台、美国国家气象局 NWS | 城市天气和页面实际提供的预报，时间范围与指标按各站能力核验 |
| 中国铁路 12306 | 精确车站、单日车次与当前可见的时刻、席别和余票 |
| 中国南方航空 | 国内单程航班、机场、起降时间及可见票价；不下单，不推断未绑定的舱位价格 |
| 东方财富 | A 股行情；遇到登录或人机验证时需人工处理 |
| 巨潮资讯、SEC EDGAR | 关键词公告或申报文件检索，按脚本声明区分全文关键词与精确主体筛选 |
| FRED | 经济数据系列关键词列表检索，不将系列列表当成具体历史观测值 |

[脚本职责、SDK 与内置目录](docs/plan3/07-query-nodes.md) · [分类、地区与多网页路由](docs/plan3/02-query-routing.md)

### 请求记录与追踪

在请求记录中按项目、接口、状态或时间筛选。排查一次慢请求时，可以从列表进入详情，查看各阶段耗时、调用的接入点和返回的材料。

![请求记录中的筛选条件、耗时与执行状态](docs/images/请求记录.png)

综合总结的详情保留原问题、改写词、候选网页、评分、分段摘要与最终引用。站点查询还展示地区解析、匹配分类、逐页适用性、实际参数、脚本状态、取材范围和条件核验。可以从答案中的引用回看对应网页的归档材料，也可以导出本次请求的 Markdown 报告。请求历史默认保留 7 天，可在管理台调整；脚本运行健康和历史访问权限分开管理，账号撤权或资源不可见时限制历史材料读取。

![综合总结追踪展示请求上下文、阶段耗时与执行材料](docs/images/追踪.png)

## 业务 API

三个同步接口使用同一个项目 Key，通过 `Authorization: Bearer <PROJECT_KEY>` 鉴权。

| 接口 | 必填输入 | 返回内容 |
| --- | --- | --- |
| `POST /v1/search/list` | `query` | 按排名返回标题、简介和 URL。支持站点定向查询；普通内置引擎有卡片或带来源的 AI 回答时一并返回 |
| `POST /v1/search/content` | `url` | 同一网页的 Markdown、纯文本、字符数和截断信息 |
| `POST /v1/search/summary` | `query` | 带引用的回答、选用的来源、评分和分段摘要。支持站点定向查询及项目配置的总结材料模式 |

例如，设置 `OAS_PROJECT_KEY` 后，以下命令通过本地转发的服务检索三个网页。

```sh
curl -sS http://localhost:8080/v1/search/list \
  -H "Authorization: Bearer ${OAS_PROJECT_KEY}" \
  -H 'Content-Type: application/json' \
  -d '{"query":"雨量计如何测量降水？","language":"zh","count":3}'
```

列表与综合接口都可传入 `region` 地址字符串和 RFC3339 `current_time`，解释“这里”“今天”等相对地点与日期；用户在问题中明确指定的目标优先。省略时间时按服务时区处理，Helm 默认 `Asia/Shanghai`。`language` 指定搜索路由及总结语言，`Accept-Language` 选择错误和警告的语言。参数范围、响应示例和错误码见[业务 API 指南](docs/plan1/02-business-api.md)和[业务 OpenAPI](docs/plan1/contracts/business.openapi.yaml)。

## 浏览器与代理

默认部署两类执行器：

| 角色 | 默认容量 | 使用方式 |
| --- | --- | --- |
| 共享检索 | 1 个 Pod、6 个槽位 | 一个 Firefox 配合多个独立容器标签页，承接普通搜索和正文读取，隔离 Cookie 与站点存储 |
| 交互查询 | 1 个 Pod、1 个槽位 | 独立 Firefox/profile，承接站点脚本、账号登录及需要系统输入的交互；同实例串行执行 |

全局 `browser.maxConcurrency` 默认为 6，两个角色共同遵守该上限；单个请求可能产生多个网页任务，槽位数不等于业务请求的保证并发数。增加共享槽位或交互副本前，需要按实际网页和延迟目标验证容量。

默认两类浏览器合计预留 3 核 CPU、1792Mi 内存；共享检索内存上限 2Gi，交互查询上限 1536Mi，API、数据库和可选缓存另计。CPU request 是调度预留，未设置 CPU 硬上限时可使用节点空余资源。[容量与资源配置](docs/plan1/12-oasctl-and-helm.md#服务时区与浏览器容量)

在“VPN 代理”维护 SOCKS5、HTTPS 代理和有权重的代理池，项目可绑定代理池，也可自动选择可用代理或 Pod 网络。共享槽位绑定已分配出口并持续复用，出口不可用或配置变化时按调度规则重建绑定；容器标签页不提供独立 VPN 网络命名空间。交互账号保留各自站点状态，实际 Pod、槽位和出口可在调用记录中核对。[浏览器与代理池](docs/plan1/07-browser-proxies.md)

## 搜索缓存

缓存按项目启用，默认关闭。开启后，三个业务 API 沿用原有参数。`/v1/search/list` 可复用历史搜索结果，`/v1/search/content` 可按 URL 复用完整正文。`/v1/search/summary` 可复用列表、正文和页级简介，再围绕本次问题评分、选材并生成带引用的回答。[启用步骤](#启用搜索缓存)

原问和每个实际执行的改写查询分别查缓存。只有当前项目有权使用、仍在有效期内，且语言、地区和时间等条件相容的列表快照才参与复用。

| 列表检索命中情况 | 本次如何处理 |
| --- | --- |
| 仅命中原问 | 复用该问句的有效快照，候选网页去重、排序后交付。 |
| 命中两个或更多合格的历史问题 | 选取其中两个，合并候选网页后去重、排序。 |
| 仅命中一个近义问题 | 先使用它的候选网页，后台再用内置浏览器搜索本次问句。 |
| 没有合格快照 | 按项目配置的搜索池实时检索，符合条件的结果写入缓存。 |

列表缓存查找默认限时 **2 秒**。超时或依赖故障时，系统会在剩余预算内尝试读取原问的有效快照，无法复用时按项目路由实时搜索。

列表快照的默认有效期是 **30 分钟**，完整正文是 **6 小时**，均从实际采集时间起算。普通列表至少取得 5 个不同的有效页面才入库，即使本次只要求返回 1 条，也按原始结果判断。带有效引用的完整引擎 AI 回答可单独入库。正文缺失或过期时按项目路由取文，后台按需为返回或选用的网页补齐正文和简介。[快照准入规则](docs/plan2/README.md#admission)

缓存仅使用 **v2 材料复核策略**：融合 BM25 和向量召回的两路排名，再由独立匹配器判断已有网页能否回答本次问题。材料被判为可复用、得分达到该语言经审计的阈值才会近义命中。未配置匹配器或尚无合格阈值的语言只允许精确复用，无法复用时按项目路由实时搜索。[复核与语言校准](docs/plan2/06-verified-reuse.md)

在 Atlas 的 **缓存管理** 查看库存、列表和正文命中率、后台补搜及热点刷新任务。要核实某次命中，打开 **请求记录 → 执行过程 → 缓存检索**，可以按原问或改写查看命中来源、采集时间、网页标题、网址和简介。[控制台与指标口径](docs/plan2/03-cache-console.md)

## 快速部署

准备一个有可用 StorageClass 的 Kubernetes 集群，以及已配置 kubeconfig 的 `kubectl` 和 Helm 3.16 或更新的 3.x 版本。应用镜像面向 `linux/amd64` 节点。

1. 从发行页下载本机平台的 `oasctl` 压缩包、同版本 Helm Chart 和 `SHA256SUMS`。对照校验和后解压 CLI，Chart 保持为 `.tgz` 文件。[GitHub Releases](https://github.com/Minecodex/OpenAgentSearch/releases)
2. 在当前目录准备 UTF-8 文件 `initial-password.txt`，写入自选的管理员初始口令，至少 8 个字符。以下命令使用当前 Kubernetes 上下文，安装到 `search` 命名空间。
3. 安装完成后运行诊断，开启端口转发，在浏览器打开 `http://localhost:8080`，使用 `operator` 和自选口令登录。

```sh
./oasctl --version
./oasctl install --namespace search --release oas --chart ./openagentsearch-0.0.2-beta.tgz \
  --admin-username operator --admin-password-file ./initial-password.txt
./oasctl status --namespace search --release oas
./oasctl doctor --namespace search --release oas
kubectl -n search port-forward service/oas-web 8080:80
```

Linux 和 macOS 提供 AMD64、ARM64 的 `.tar.gz`，Windows 提供 AMD64 的 `.zip`。在 PowerShell 中使用 `.\oasctl.exe`，把上面的 `install` 参数写在同一行。首次安装会生成数据库口令、主加密密钥和执行器令牌。登录后为项目选择搜索和正文接入点，保存创建时显示的项目 Key，即可调用业务 API。调用综合总结还需绑定生成模型。

### 使用域名或调整配置

将站点配置保存为 `site-values.yaml`，安装时添加 `--values site-values.yaml`。下例使用已有的 Ingress Controller 和 TLS Secret 对外提供 HTTPS，并将共享检索扩展到两个副本，保留一个交互查询副本。

```yaml
publicOrigin: https://search.example.com
ingress:
  enabled: true
  className: nginx
  host: search.example.com
  tlsSecretName: search-tls
browser:
  shared:
    replicas: 2
    slots: 6
  interactive:
    replicas: 1
    slots: 1
  maxConcurrency: 12
```

可分别设置 `searxng.enabled` 和 `crawl4ai.enabled` 启用配套搜索或正文服务。通过 `oasctl upgrade` 应用变更，使用与安装时相同的命名空间和 release 名称，并传入目标 Chart 和 values。升级会合并新 Chart 默认值、原 release 保存的用户配置及本次覆盖值；显式指定的镜像仓库与标签也会保留，升级自定义镜像时应一并修改。私有仓库可覆盖 `images.api`、`images.web`、`images.browser` 的仓库与标签。[完整配置](deploy/helm/openagentsearch/values.yaml) · [安装、升级与诊断](docs/plan1/12-oasctl-and-helm.md)

### 启用搜索缓存

Helm 默认关闭缓存。可用 `helm show values <chart>` 确认发行包包含 `cache` 配置，再选择配套镜像。使用 `oasctl` 从源码部署时，将 `--chart` 指向 `./deploy/helm/openagentsearch`，并让 `images.api`、`images.web`、`images.browser` 指向同一源码版本构建的镜像。[应用镜像构建文件](deploy/Dockerfile)

准备一个兼容 `POST /v1/embeddings` 的向量服务，与项目用于总结的生成模型分开配置。将以下示例合入 `site-values.yaml`，用实际的服务地址、模型名、输出维度和模型版本替换示例值。启用后，Chart 默认部署带持久卷的 Qdrant、Valkey 和 SeaweedFS，也支持连接已有服务。

```yaml
cache:
  enabled: true
  embedding:
    baseUrl: http://embedding:8080/v1
    model: multilingual-e5-small
    dimensions: 384
    version: "1"
```

向量服务需要鉴权时，通过 `cache.embedding.existingSecret` 和 `cache.embedding.secretKey` 引用 Kubernetes Secret。如果从缺少 `cache` 配置的旧 Chart 升级，使用 `helm upgrade` 的 `--reset-then-reuse-values` 和 `--values site-values.yaml` 合并新默认值与站点配置。[配置与外部依赖](docs/plan2/05-runtime.md)

缓存固定使用 v2。在 `cache.matcher.profile` 中填写校准配置的 SHA-256 指纹，外部匹配器使用 `cache.matcher.url` 指定完整的 `/v1/cache/match` 地址。由 Chart 部署匹配器时，启用 `cache.matcher.enabled`，在 `cache.matcher.image` 中指定镜像，并通过 `cache.matcher.existingClaim` 只读挂载预置模型及配置的 PVC。未配置匹配器时仍可精确复用；已有不兼容的缓存绑定在启动时隔离到新空间。[匹配器部署](docs/plan2/06-verified-reuse.md#运行与版本切换)

应用配置后，在 Atlas 的 **项目 → 创建或编辑项目 → 缓存设置** 中打开 **启用搜索缓存** 并保存。新请求随即采用该项目的设置。后台补搜、补正文及生成页级简介会使用浏览器或模型配额，可在 **缓存管理** 调整后台并发。

## 架构与镜像

| 组件 | 职责 | 镜像 |
| --- | --- | --- |
| Rust API | 业务与管理接口、项目鉴权、路由调度、引用生成和请求历史 | [kakj/openagentsearch-api](https://hub.docker.com/r/kakj/openagentsearch-api) |
| Atlas Web | React、TypeScript 与 HeroUI 控制台，Nginx 将 API 请求转发到同源后端 | [kakj/openagentsearch-web](https://hub.docker.com/r/kakj/openagentsearch-web) |
| Firefox 执行器 | 执行内置搜索、加载网页正文，支持按项目分配 SOCKS5 或 HTTPS 代理 | [kakj/openagentsearch-browser](https://hub.docker.com/r/kakj/openagentsearch-browser) |
| PostgreSQL | 使用持久卷保存项目配置、加密凭据、请求证据、统计、缓存快照和后台任务 | Chart 配置的 PostgreSQL 镜像 |
| 缓存存储（可选） | Qdrant 检索历史问题，Valkey 保存热点计数的副本，S3 兼容对象存储保存网页正文 | Chart 可部署 Qdrant、Valkey 和 SeaweedFS |
| 缓存向量服务 | 将查询和候选网页编码为向量，用于召回和排序 | 部署方提供兼容 `/v1/embeddings` 的服务 |
| v2 缓存匹配器（可选） | 复核历史网页材料，按语言阈值判断能否复用 | [匹配器 Dockerfile](apps/cache-matcher/Dockerfile) |

## 本地开发与测试

源码开发使用 Rust 1.97、Node.js 24 和 PostgreSQL 18。在运行环境中设置数据库连接、64 位十六进制主密钥和独立的执行器令牌。使用 Vite 时将 `OAS_PUBLIC_ORIGIN` 设为 `http://localhost:5173`，前端将 API 请求转发至 `127.0.0.1:8080`。[环境变量模板](.env.example)

```sh
# 终端一
cargo run --locked -p oas-server

# 终端二
npm --prefix web ci
npm --prefix web run dev
```

```sh
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
npm --prefix web test
npm --prefix web run build
python -m pip install -r tests/requirements.txt
node tests/local.mjs
```

Docker 端到端套件启动独立的 PostgreSQL、API、Web 和 Firefox，使用测试网页与模型夹具验证请求、引用、代理和界面交互，退出时回收本轮资源。需要 Chrome 或 Chromium，可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定路径。集群安装、升级、扩缩容与故障恢复的运行方式见[验收矩阵](docs/plan1/09-rust-and-acceptance.md)和[逐项验收说明](docs/plan1/13-acceptance-subitems.md)。

本地验收可设置 `OAS_IMAGE_BUILDER` 为独立的 `oas-` 前缀构建器名，避免其他验收清理同名构建器；名称不会改变 `tests/resources.mjs` 的共享 CPU、内存、swap 和磁盘预算，也不选择用户的默认构建器。大型构建与验收仍须串行执行。

## 文档

| 主题 | 入口 |
| --- | --- |
| 服务边界与部署拓扑 | [系统架构](docs/plan1/01-system.md) · [文档索引](docs/README.md) |
| 站点分析、参数与脚本接入 | [站点接入](docs/plan3/README.md) · [参数契约与验收](docs/plan3/08-parameter-contracts.md) · [查询脚本](docs/plan3/07-query-nodes.md) |
| 检索、评分和引用 | [搜索与内容流水线](docs/plan1/03-search-pipeline.md) |
| 搜索缓存与后台任务 | [缓存主流程](docs/plan2/README.md) · [运行配置](docs/plan2/05-runtime.md) · [缓存管理](docs/plan2/03-cache-console.md) |
| 服务商、路由和浏览器 | [路由与接入点](docs/plan1/04-routing-and-providers.md) · [浏览器与代理池](docs/plan1/07-browser-proxies.md) |
| 配置、请求历史与回放 | [控制面与存储](docs/plan1/05-control-and-storage.md) · [运行观测](docs/plan1/06-observability.md) · [管理 OpenAPI](docs/plan1/contracts/management.openapi.yaml) |

## 开源协议

OpenAgentSearch 采用 Apache License 2.0（`Apache-2.0`）。仓库、CLI 发行包、Helm Chart 和应用镜像均附带协议全文。[项目许可证](LICENSE)

随附字体和前端组件保留各自的版权与许可声明。[第三方声明](docs/plan1/demo/assets/THIRD_PARTY_NOTICES.txt)

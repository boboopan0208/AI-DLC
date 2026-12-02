# AI DLC 本地开发环境

本地工作台使用芋道登录和 PostgreSQL。项目、需求版本、附件、原型、计划和共享关系在退出或重启服务后保留。

## 打开工作台

双击 [start-local.cmd](start-local.cmd) 启动服务并打开浏览器，也可以直接访问 [首页项目总览](http://127.0.0.1:3210/)。组织名为 `AI DLC`，用户名为 `admin`，首次启动生成的密码保存在 `.dlc-local/run/login.json`。

启动脚本等待数据库、缓存、网页和 API 就绪，再逐项检测网关和当前启用的模型。浏览器打开后仍可查看失败项及原因。日常操作参见 [Windows 一键启动说明](../docs/windows-start.md)。

在「研发交付」下创建项目，进入「需求管理」填写需求简述或上传素材。确认文档版本后，可从该版本生成可点击的原型和带目标交付日的计划。计划支持任务状态更新和进度跟踪。工作台支持模拟流程，配置模型和发布模板后可调用真实模型。附件支持 TXT、Markdown、DOCX 和文本 PDF。

项目负责人可把项目共享给同企业的已启用账号。编辑者可以修改草稿、原型和计划，查看者可以预览交付物。需求定版、计划发布及权限管理由负责人完成。芋道的会员、商城、CRM、ERP 等业务菜单默认隐藏，系统管理仍可访问。

首页按登录账号展示项目和交付进展。管理员的汇总覆盖当前企业，项目清单仍按项目权限查询。在「企业配置 → 品牌与导航」可分别调整一级菜单与「研发交付」子菜单。新登录默认进入首页，从项目链接登录则返回所链接的页面。

## 在另一台 Windows 电脑复现

准备 Git、Node.js 24 和 PowerShell 7.4 或更新版本，在仓库根目录依次执行下面的命令。首次运行需要访问官方源码和依赖下载源。

```powershell
pwsh -File dev/local.ps1 -Action Prepare
pwsh -File dev/local.ps1 -Action Build
pwsh -File dev/local.ps1 -Action Start
```

`Prepare` 校验并解压 JDK 25、Maven、PostgreSQL 17，以及 Garnet 和所需的 .NET 运行时。芋道前后端均固定在 2026.10 发布批次，完整提交号记录于 [prepare-source.mjs](prepare-source.mjs)。`Build` 把 [DLC 后端模块](../platform/backend) 和 [Vue 研发交付工作台](../platform/frontend/Workspace.vue) 装配进上游工作目录。自研代码在 `platform/` 维护。

本地服务只监听 `127.0.0.1`。Windows 开发环境使用 Garnet 提供 Redis 协议，数据持久化由 PostgreSQL 负责。本地配置关闭了登录验证码和请求体加密，继续使用芋道的账号密码认证。

仓库路径含中文时，启动脚本会为同一个本地目录分配临时盘符，供 PostgreSQL 使用。重启电脑后，再运行启动脚本即可。

运行 `pwsh -File dev/local.ps1 -Action Status` 查看服务状态，运行 `pwsh -File dev/local.ps1 -Action Stop` 停止这套服务。数据库、凭据和日志保存在 Git 忽略的 `.dlc-local/` 下。

修改 `platform/` 中的业务代码后，依次运行 `Stop`、`Build`、`Start`。重新构建会装配新代码，并沿用已有的本地数据库。

## 验收测试

安装 Playwright 和 Chromium 后，从仓库根目录运行下列命令。Playwright 安装在其他目录时，可通过 `DLC_PLAYWRIGHT_MODULE` 指定位置，或用 `DLC_CHROMIUM_EXECUTABLE` 指定已安装的 Chromium 可执行文件。

```powershell
node dev/verify.mjs create
node dev/verify-workspace.mjs
pwsh -File dev/local.ps1 -Action Stop
pwsh -File dev/local.ps1 -Action Start
node dev/verify.mjs after-restart
node dev/verify-workspace.mjs after-restart
```

测试检查真实登录、项目隔离、共享权限、附件导入和下载、需求定版和 Word 导出、原型交互、计划发布、菜单可见性，以及重启后的业务数据。

## 企业 AI 与品牌配置

租户管理员或超级管理员从侧栏「企业配置」发布模型、路由规则和生成模板。项目编辑者可以模拟生成，也可以选用模板，再指定已启用并同步的文本生成模型或按网关规则路由。原型、计划和带附件或引用的需求可使用内网或公网模型。公网发送前需逐次确认。资料读取、引用授权和 AI 草稿采纳沿用项目权限。自动路由按业务类型、项目和最小输入长度匹配规则，旧版本保存的资料范围字段不参与匹配。后台模板试跑由企业配置中的专用开关管理。

「知识库」支持导入材料和已定版需求，导入后可立即做关键词检索。管理员可在自己能编辑的项目中将资料共享给企业，项目负责人可按目标项目编号授权引用。登录后点击右下角「知识助手」开启对话，直接在问题中说明项目和日期，或点击回复后的选项继续查找。历史对话按当前租户和账号保存，读取和续聊时重新核对引用权限。助手使用企业网关的「智能问答」路由，只有公网模型可用时会先请求确认。新导入的 PDF、Excel 和 PPT 的本地引用分别显示页码、工作表和幻灯片序号。重建本地向量索引时可指定内网或公网模型。

### WeKnora

按 [WeKnora 官方部署说明](https://weknora.weixin.qq.com/docs/) 在企业网络部署服务，并创建一个文档库供 AI DLC 专用。库的解析、向量化和重排服务也应配置为企业批准的服务。为该库创建具备导入和检索权限的 API Key。在本地启动服务前设置以下环境变量，生产部署可用同名 Spring 属性。

| 环境变量 | 配置值 |
| --- | --- |
| `DLC_WEKNORA_API_URL` | WeKnora 私有 API 根地址，包含 `/api/v1` |
| `DLC_WEKNORA_API_KEY` | 专用库的 API Key |
| `DLC_WEKNORA_LIBRARY_ID` | 专用文档库 ID |

配置完成后，新导入的资料会提交索引，已有资料可在知识库逐份点击「同步到 WeKnora」。应用保留原始资料与现有授权，只按有权限的文件 ID 请求 WeKnora 检索。未配置或服务暂不可用时，可继续查询已有本地索引。

### 售前、运维及原型设计参考

在「企业配置 → 生成模板」为智能报价、售前方案和运维报告各发布所需的生成规则。可上传企业 Office 版式，另可维护报价目录的不含税人民币单价。报价的折扣字段表示减免百分比。报价导出包含可复算公式，已生成版本保留当时的单价。

「售前拓展」支持智能报价和售前方案。「运维服务」支持 Word 和 PPT 运维报告。用户选择模型、生成规则、版式和获授权的参考资料后提交，生成完成可编辑文字并确认导出。运维报告可按格式分别查看和再生成历史版本。要从 Excel 自动计算工单指标，将首行命名为「工单编号」「首次响应分钟」「SLA达标」，SLA 可使用「是」或「否」。手工录入工单总数后，以核对过的录入数据计算。未提供数据的指标显示为待补充。

原型可使用深色及多组预设，或自定义主色、辅助色和背景色。可上传最多四份 PNG、JPEG 或 HTML。管理员可在模型推荐用途中启用「识别设计截图」，以便兼容图像输入的模型读取截图。其他模型使用提取后的尺寸、色板、静态布局和参考说明。已有原型版本可继续独立预览。

选择已发布模板后，需求和原型交由后台队列生成。成功任务会保存独立的 Word 或 HTML 文件，失败任务留在文件版本历史中并可重试。项目负责人可将任一生成的 PRD 设为当前定稿。HTML 原型关联具体定稿编号，从历史版再次生成时保留原文件、修改意见和生成版本。原型可下载和在隔离的新页签内交互预览。小程序存在无法通过业务按钮或底部标签到达的页面时，顶部目录提供全部页面的预览入口。没有有效跳转目标的具名按钮会标记为「待连接」。已有需求定稿和模拟原型仍可查阅。

需求区块可使用真实模型润色，用户在原文与建议对照后采纳到草稿。原型生成可选择手机小程序或企业 B/S 的页面模板和配色，也可以一次提交两个终端的 HTML 生成任务。企业管理员可在「技能库（SkillHub）」导入 Markdown、发布规则与示例，再在需求、原型和项目计划的生成表单中按版本引用。选择公网模型时，确认框会列出纳入调用的技能内容。

原型页数由定稿需求和生成模板决定。后台原型任务的默认单次调用超时为 360 秒，可通过 `DLC_AI_PROTOTYPE_TIMEOUT_SECONDS` 调整。自动路由匹配规则时使用规则的超时，原型专用规则可配置 3 到 900 秒。遇到模型超时，系统保留全部页面要求并精简每页的重复说明后重试。

平台默认不限制输入或输出 Token。在「模型管理 → 高级设置」填写正数可对该模型启用上限，填 0 则交由模型服务决定。旧配置的上下文数字不再作为拦截条件。原型生成先在本地兼容可修正的 JSON、控件和展示组件格式，再针对无法修正的问题调用模型。若首次修复仍有 JSON 或结构错误，原型生成还会尝试一次简化结构。每次调用分别计量，仍无法修复的结构问题会显示对应的校验原因。已开启金额硬预算时，使用由模型配置或服务商确定的最大输出预留费用。

### 接入真实模型

Windows 本地开发可以在已启动工作台后运行以下命令。将示例中的路径替换成已安装的 Python 3 可执行文件。脚本在工作区安装依赖，使用独立的网关数据库，验证 LiteLLM 管理接口后重启本地 API。后续 `Start` 会启动已配置的网关。回到「模型管理」可同步已经保存的模型。

```powershell
pwsh -File dev/local.ps1 -Action PrepareGateway -GatewayPython 'C:\path\to\python.exe'
```

使用 [LiteLLM Compose 配置](gateway/compose.yaml) 启动独立的社区网关。需要 Docker Compose，在当前终端或部署密钥存储中配置三个独立随机值 `DLC_AI_GATEWAY_ADMIN_KEY`、`DLC_GATEWAY_DB_PASSWORD`、`DLC_GATEWAY_SALT_KEY`。数据库密码使用 URL 安全字符，网关加密盐在重启和更新后必须沿用。管理端口默认只监听 `127.0.0.1:49151`。

```powershell
docker compose -f dev/gateway/compose.yaml up -d
pwsh -File dev/local.ps1 -Action Start
```

通过环境变量 `DLC_AI_GATEWAY_URL` 指定网关地址，`DLC_AI_GATEWAY_CALLER_KEY` 可配置独立的模型调用凭据。用 `DLC_AI_INTERNAL_MODEL_ORIGINS` 和 `DLC_AI_CLOUD_MODEL_ORIGINS` 配置逗号分隔的模型来源清单。列表项只填协议、主机和端口；后台模型地址可以包含接口路径。地址应从网关容器所处的网络可达。生产部署应将网关留在私网并限制出口到获准的源地址，停用供应商请求正文日志。LiteLLM 安装载体与所用目录的许可证需在企业交付时复核。

在「企业配置 → 模型管理」分别添加本地模型和公网模型。第三方服务提供 OpenAI 兼容接口并已加入公网来源清单后，可用「其他 OpenAI 兼容服务」填写其 API Base URL、模型 ID 和 API Key。本地服务的 API Key 按需填写。已保存的 Key 不会回显，编辑时可输入新 Key 来替换。

公网模型目录带出默认地址和接入方式，常见固定地址包含在默认来源清单内。自定义 `DLC_AI_CLOUD_MODEL_ORIGINS` 时采用部署给出的完整清单。Azure OpenAI 需要填写资源 OpenAI v1 地址和部署名，并将资源来源加入清单。Bedrock 支持提供 Chat Completions 的区域端点及 Bedrock API Key。Vertex AI 预设使用 Express API Key。模型类型用于筛选技术兼容性，推荐用途参与工作台推荐和无匹配规则时的自动排序。

Kimi 中国站和国际站分别提供预设。K3.1 Pro 的模型 ID 为 `kimi-k3.1-pro`。模型 ID 疑似为 API Key 的旧记录会在后台标记为「待更正」，暂不参与路由。编辑已同步的官方 Kimi 连接时，若只修改模型 ID，可保留已配置的 API Key。

网关不可用时，模型保存为「待同步」，可在网关就绪后从模型列表同步，再测试连接。待同步的模型不参与业务路由。待同步的 Key 以 AES-GCM 加密暂存，同步成功后由 LiteLLM 管理。部署时可通过 `DLC_AI_CREDENTIAL_KEY` 提供一个 Base64 编码的 32 字节密钥，并在迁移或重启时沿用同一个值。Windows 本地启动脚本会为每个实例自动生成并沿用各自的密钥文件。

### 隔离验收

`dev/local.ps1 -Action Start -Validation` 使用独立的 `ai_dlc_validation` 数据库、账号和 3211／48081 端口，原工作台数据不参与测试。设置 `DLC_VALIDATION=1` 后再运行验收脚本。使用真实 LiteLLM 时，需为验证实例配置网关密钥和 `http://127.0.0.1:49152` 内网来源，然后运行 `node dev/gateway-fixture.mjs --provider` 提供合成模型。无真实网关时可加 `--proxy-stub` 验证应用的网关 HTTP 协议；测试服务只监听本机，不使用公网模型。

```powershell
$env:DLC_VALIDATION = '1'
node dev/verify-workspace.mjs
node dev/verify-dashboard.mjs
node dev/verify-versioned-plans.mjs
node dev/verify-ai.mjs
node dev/verify-artifacts.mjs
node dev/verify-prototype-pages.mjs
node dev/verify-polish.mjs
node dev/verify-skills-and-styles.mjs
node dev/verify-knowledge.mjs
node dev/verify-knowledge-chat.mjs
node dev/verify-office.mjs
node dev/verify-office.mjs --operations
node dev/verify-design-references.mjs
```

售前验收可加 `--large-pptx` 验证超过 100 MB 的模板发布。设置 `DLC_TEST_PPTX` 为本机大型 `.pptx` 的完整路径，还会在浏览器上传该模板并用它生成、下载售前方案。该验收使用隔离库和合成模型。

验收模型离线录入、同步及密钥更新时，先停止其他测试网关，再在已配置 `DLC_AI_GATEWAY_ADMIN_KEY` 的隔离实例上运行 `node dev/verify-models.mjs`。脚本自行启动并关闭测试网关，使用的均为合成模型和密钥。

Windows 原生网关启动后，运行 `node dev/verify-native-gateway.mjs` 验证真实 LiteLLM 的模型注册、业务请求转发和 Token 回传。脚本只连接本机，使用一条独立的合成模型记录，并在结束时清理。

获准调用公网模型后，可在隔离实例设置 `DLC_VALIDATION=1`、`DLC_AI_GATEWAY_URL=http://127.0.0.1:49154` 和 `DLC_NATIVE_ARTIFACT_ALIAS`（已登记的 DeepSeek 网关部署别名），运行 `node dev/verify-native-artifacts.mjs`。脚本只向真实 DeepSeek 转发自身构造的合成资料，并验证生成文件和实际 Token 回传。加 `--page-directory` 可生成虚构图书馆场景，用浏览器验收无跨页业务操作时的目录跳转和返回，并保存生成的 HTML。

`node --test dev/check-models.test.mjs` 验证一键启动的模型诊断。`node dev/verify-model-resilience.mjs` 验证 Word、HTML、项目计划、公网确认与上游 500 恢复。运行前启动隔离 API，设置独立的 `DLC_AI_GATEWAY_URL`、对应的验证管理密钥，以及内网来源 `http://127.0.0.1:49152`。脚本会占用该隔离端口并在结束时释放。获得公网验收授权后可加 `--live`，仅转发本次脚本生成的合成资料到日常网关里已登记的 DeepSeek 和 Kimi。

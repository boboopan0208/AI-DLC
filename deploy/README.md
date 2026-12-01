# Linux 服务器部署

面向支持 Docker Engine 和 Compose v2 的 Linux x86-64 服务器。首次构建需访问 GitHub、镜像仓库、npm 和 Maven 仓库。部署可由获授权的账号或只读部署密钥克隆私有仓库。

## 初始化

从仓库根目录执行。

```bash
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
```

在 `deploy/.env` 填写独立的数据库密码、首次管理员密码和网关密钥。数据库和网关数据库密码可分别用 `openssl rand -hex 24` 生成。网关管理密钥使用 `sk-` 前缀加独立随机值，加密盐可用 `openssl rand -hex 32` 生成，`DLC_AI_CREDENTIAL_KEY` 用 `openssl rand -base64 32` 生成。芋道登录支持 4 到 16 位密码，建议用 `openssl rand -base64 12` 生成 16 位随机管理员密码。备份时一并保管加密盐和应用凭据密钥。

```bash
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d --wait
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
```

使用组织名 `AI DLC`、账号 `admin` 和初始化密码登录。默认入口是服务器的 `127.0.0.1:3210`。企业用户通过内网 HTTPS 反向代理访问该入口。应用 API、数据库、缓存和网关只通过 Compose 网络暴露给相关容器。配置公网或内网模型后，在「企业配置」测试连接、发布路由，并用合成需求实际验收。

`DLC_AI_INTERNAL_MODEL_ORIGINS` 管理网关可用的内网模型来源，默认指向宿主机的两个本地模型端口。自定义公网来源时，`DLC_AI_CLOUD_MODEL_ORIGINS` 应列出所有获准来源。各项只包含协议、主机和端口。

## 更新与数据

备份应用数据库、网关数据库和环境配置，获取通过部署验收的提交，再执行上面的 `up --build -d --wait`。数据库迁移在应用启动前运行，首次管理员凭据只在空库初始化时应用。应用数据库保存项目、附件和生成历史，网关数据库保存部署及加密的模型凭据。

```bash
docker compose --env-file deploy/.env -f deploy/compose.yaml logs --tail=100 migrate api gateway
docker compose --env-file deploy/.env -f deploy/compose.yaml down
```

代码和部署样例随仓库交付。部署环境的密钥、实际模型设置和数据由部署方按环境配置。已有项目迁移时，应用库、网关库和对应密钥需要作为一套恢复。

## 部署验收

GitHub Actions 使用全新数据卷构建 Linux 镜像，验证前端深链接、管理员登录、真实 LiteLLM 转发到合成模型、项目计划生成和 Excel 导出。测试使用 `compose.test.yaml` 启动合成模型。日常部署使用 `compose.yaml`。
## 目录集成和交付服务

部署后，管理员可从「系统管理 → 目录集成」维护 Active Directory 或 Microsoft Entra ID（原 Azure AD）连接。普通角色在「系统管理 → 角色管理 → 分配菜单」中选择一级目录和对应子页面，用户重新登录后取得更新的菜单。

- **Active Directory** 将受信任的域控来源加入 `DLC_DIRECTORY_LDAP_ORIGINS`，例如 `ldaps://dc.example.com:636`，多项用逗号分开。通过部署环境的 Java 信任库安装域控证书签发链，重建或重启 API 服务。页面中填写 LDAPS 地址、搜索基准 DN 和该范围的只读绑定账户。
- **Microsoft Entra ID** 注册单租户应用，授予 Microsoft Graph 应用权限 `User.Read.All`、`Organization.Read.All`，完成管理员同意。页面中填写租户 ID、应用客户端 ID 和客户端密钥，使用「测试连接」验证。
- **同步规则** 公司作为当前租户的顶层部门，部门和岗位来自目录属性。AD 缺少部门字段时可沿搜索基准下的 OU 路径同步。账号按目录稳定标识绑定，重名的本地账户保持原样并计入冲突。目录明确停用的账号同步停用。本地账号权限仍由管理员分配，登录认证沿用平台当前配置。
- **凭证与历史** 各连接的凭证由 `DLC_AI_CREDENTIAL_KEY` 加密。备份恢复时一并保管原有部署密钥。同步记录显示执行状态与数量，不回显密码或访问令牌。
- **交付渲染** Compose 会构建和运行内部 `renderer` 服务，所需组件包及依赖锁文件在 `platform/render/`。迁移到隔离网络时，可在联网构建机上先构建并拉取 Compose 所需镜像，再用 `docker save` 和 `docker load` 转移镜像。数据库和网关存储应按各自的备份方案迁移，部署密钥通过目标环境安全注入。

定稿后，从仓库根目录运行 `git archive --format=zip --output=AI-DLC-source.zip HEAD`，可将已提交的源码、组件包、数据库迁移和部署文件打成一个源码包。运行数据、仓库本地依赖缓存和部署凭证通过目标环境单独准备。

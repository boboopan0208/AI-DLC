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

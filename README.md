# AI DLC

AI DLC 是面向企业内部部署的 AI 研发交付工作台。它管理需求、交互原型、项目计划、项目知识库、售前资料和运维报告。模型通过 LiteLLM 统一接入，生成结果保留版本和调用记录。

- **在当前 Windows 电脑使用** · 双击 [dev/start-local.cmd](dev/start-local.cmd)，查看 [Windows 一键启动说明](docs/windows-start.md)。
- **在另一台服务器部署** · 从私有仓库克隆代码，按 [Linux Docker Compose 部署说明](deploy/README.md) 初始化。
- **继续开发** · [本地开发和验收](dev/README.md) 包含 Windows 环境准备、模型接入与验证命令。

自研业务源码位于 `platform/`。芋道 Java 和 Vue 上游源码按固定提交组装。构建和运行依赖、数据库脚本及环境变量样例在仓库中可查。部署时在目标环境设置独立的账号、密钥和模型配置。

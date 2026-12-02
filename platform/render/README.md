# 交付渲染服务

渲染服务在同一个项目内维护。Spring Boot 校验结构化内容和项目权限，通过内网接口调用渲染服务。服务接收渲染所需的数据和模板，返回可离线使用的 HTML 或可编辑的 PPTX。文件和版本记录由平台保存。

- `prototype.mjs` 使用 Vue 服务端组件生成 HTML，内置桌面和小程序版式。通用高保真原型技能可绑定共享演示数据，应用内的表单和审批可联动更新列表与图表。重新打开文件会恢复初始演示数据。
- `deck.mjs` 使用 PptxGenJS 生成内置版式，用 pptx-automizer 克隆企业样板页并填充具名文本槽位。
- `vendor/` 保存版本固定的三个 npm 发行包。Vue、PptxGenJS 和 pptx-automizer 采用 MIT 许可，许可证随发行包提供。间接依赖由 `package-lock.json` 锁定。

在项目根目录运行。

```sh
npm --prefix platform/render ci --ignore-scripts
npm --prefix platform/render test
```

Windows 本地启动脚本会启动本机渲染进程。容器部署使用 Compose 的内部网络，渲染端口由 API 访问。

售前演示 PPT 可以引用当前项目已定稿的原型版本。确认导出时，渲染服务用本地 Chromium 捕捉所选页面并附到演示文稿，方案文本保留为可编辑对象。Windows 支持常见安装路径下的 Chrome 或 Edge，容器镜像包含 Chromium。可设置 `DLC_RENDER_CHROMIUM` 指定可执行文件路径。

## 登记企业 PPT 样板页

在「企业配置 → 生成模板」上传 `.pptx`。应用和内置代理不设固定的 PPTX 上传大小上限，实际可处理的文件受部署存储、内存、请求时限和 Office 文件结构影响。留空映射时使用母版和主题。要复用整页，可在 PowerPoint 的「选择窗格」给需要替换的文本对象命名，再填写样板页映射。至少登记封面和摘要，页码从 1 开始。业务内容会写入槽位，未标记的品牌对象、图形和背景由样板页保留。

```json
[
  { "layout": "cover", "slide": 1, "title": "dlc_title", "body": "dlc_body" },
  { "layout": "summary", "slide": 2, "title": "dlc_title", "body": "dlc_body" },
  { "layout": "roadmap", "slide": 3, "title": "dlc_title", "body": "dlc_body" }
]
```

另外支持 `comparison`、`architecture`、`risks` 和 `metrics`。未登记的页型使用摘要样板页。已经上传的旧模板可使用「新版本」功能补充映射。

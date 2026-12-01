# Windows 一键启动操作说明

## 电脑重启后

1. 在资源管理器打开 AI DLC 项目文件夹，再打开 `dev`。
2. 双击 `start-local.cmd`。启动窗口会依次等待数据库、缓存、平台后端和网页就绪，随后检测 LiteLLM 和已启用模型。
3. 网页打开后进入 [AI DLC](http://127.0.0.1:3210/)，用平时的账号登录。窗口中的 `[OK] AI gateway` 和各模型的 `[OK]` 表示探针正常返回。

启动会复用已有的数据库、模型密钥和网关设置。重复双击会沿用已运行的服务。每次模型检查使用一条固定测试文本，公网模型可能产生少量 Token 用量。

启动器会自动查找 PowerShell 7.4 或更新版本。找不到时，首次启动会从 [PowerShell 官方发布页](https://github.com/PowerShell/PowerShell/releases/tag/v7.6.9) 下载并校验 Windows x64 便携版，保存到项目的 `.dlc-local/tools/`，供下次启动直接复用。首次下载需要能访问 GitHub，无需管理员权限。

## 窗口提示需要处理时

| 提示 | 如何处理 |
| --- | --- |
| `TIMEOUT`、`CONNECTION_FAILED` | 检查网络，然后重新检测。平台网页可正常打开时，可先继续使用项目功能。 |
| `AUTHENTICATION_FAILED`、`ACCESS_DENIED` | 前往「企业配置 → 模型管理」，核对对应模型的 Key 和调用权限。 |
| `INSUFFICIENT_BALANCE`、`RATE_LIMITED` | 到对应服务商检查余额、配额或限流。 |
| `NOT_SYNCED`、`MISSING_DEPLOYMENT` | 到模型管理同步模型或检查网关登记，然后点击「测试连接」。 |
| `GATEWAY_NOT_CONFIGURED`、`NO_MODELS` | 新环境可按开发说明接入网关和模型。 |
| 平台没有打开 | 查看启动窗口的出错服务，以及 `.dlc-local/run/` 下对应的 `.stderr.log`。 |

## 重新检测或停止

在项目目录打开终端，执行对应命令。

```powershell
.\dev\start-local.cmd Check   # 检查正在运行的平台、网关和模型
.\dev\start-local.cmd Status  # 查看本地服务进程
.\dev\start-local.cmd Stop    # 停止本地服务
```

`Launch` 和 `Check` 使用三种退出码。`0` 表示全部检查通过。`2` 表示平台可用但模型检查需要处理。`1` 表示平台组件启动或检查失败。

全新 Windows 电脑先完成[开发环境准备](../dev/README.md#在另一台-windows-电脑复现)和[网关接入](../dev/README.md#接入真实模型)，后续重启使用上述入口。

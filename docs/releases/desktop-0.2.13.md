# Homer 桌面 v0.2.13 发行记录

2026-12-15。产品版本 0.2.13，build 339。上一正式版 v0.2.12 build 338，源码为 `48ae3451f37a0d542532145e01e8a6cc6b524bd7`。

本次基于本地与 GitHub 已同步的 `fb5c10ccaece5ff26f5f42d50b247e0f2992ea9b`，在隔离目录准备版本。包含按需图片批注、预览页签和 PDF 导出、消息队列与审批间距、归档回复标题、主对话状态展示及钉钉和 Telegram 设置指引。未纳入共享工作区的未提交改动。

发行目标为 Apple 芯片 macOS 27、Intel macOS 13 和 Windows 11 x64。Mac 使用 Developer ID 签名和公证，Windows 使用未签名 NSIS。沿用 `https://super-tree.com`、`https://models.super-tree.com` 及 GitHub Latest 更新源。Apple 芯片普通本机构建沿用显式 `--with-mobile-rtc`，正式发行自动重编。

Node 22.22.0 隔离安装锁定依赖后，服务与 UI 构建通过，构建规划及草稿校验的 38 项离线检查通过。合流基线此前的 810 项定向检查有 801 项通过，9 项失败在两侧父提交均复现。全仓类型检查存在 24 项既有错误。

## 发行验收

[桌面 v0.2.13](https://github.com/wolf3c/homer/releases/tag/v0.2.13) 于 2026-12-15 03:42:12 UTC 公开并设为 [Latest](https://github.com/wolf3c/homer/releases/latest)。Release ID 为 `482592561`，上一版 v0.2.12 为 `479313120`。固定标签指向 `fc5c8b1b964a05600769fa79747aa9943a6ff57b`。后续 Windows 快捷键调整和会员 Worker 随包回退变更不在这个版本中。

[Actions 49446848999 / attempt 1](https://github.com/wolf3c/homer/actions/runs/49446848999/attempts/1) 的规划、三平台构建及草稿完整回下载验证通过。三份原始回执的版本、build、源码、服务地址、签名方式及安装包摘要与分发清单一致。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Homer-mac-arm64.zip` | 491800197 | `14cba7d8702d3bd29fb45103bf1a332ca55c694aa4cfea0e0eee2fc38cb5159c` |
| `Homer-mac-x64.zip` | 463118033 | `f26cf6cc33dd9dea21f043e40c9719815058e7ea1d525b1227018b0be3acc32f` |
| `Homer-windows-x64.exe` | 327684297 | `c35d373f54e58658a103d222724a4da73dfe8da4ece10e530a4fcf6fa48e0bb4` |

Apple 芯片 Mac 在 macOS 27.2 上通过 ZIP 完整性、包内版本、来源、服务地址及原生更新清单检查。随包会员 Worker 回退为 `gpt-6.1-terra / high`。Developer ID 严格验签、公证票据、带下载隔离属性的 Gatekeeper 和系统分发检查均通过。

首次隔离运行中，未登录只读检查通过，关闭窗口和换包恢复用例超时。测试驱动在发送关闭菜单指令前明确确认窗口焦点，合成引擎补齐原生沙箱回执。使用同一签名包及新隔离资料复验，三个用例全部通过，覆盖首启、原会话重启、未登录只读及从签名 v0.2.12 换包后恢复会话、附件字节及审批设置。未修改签名包。

固定标签与 Latest 的公开页面均返回本版。两个入口的三种安装包均通过匿名 HTTP 206 起始 1 KiB 抽查，另十份清单及摘要文件逐项完整下载并核对 SHA-256。Latest 下载跳转至对应固定版本。GitHub 匿名 API 限流恢复后，固定标签与 Latest 均返回同一正式 Release，双语正文和 13 项附件的 ID、名称、大小及摘要与公开前记录一致。

Intel 和 Windows 实机、原生自动升级、真实账号及手机配对未验。本机日常应用的安装与替换不属于本次发行范围，未执行。

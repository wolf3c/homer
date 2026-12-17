# Homer 桌面 v0.2.15 发行记录

2026-12-17，build 341。上一桌面版本为 v0.2.14 build 340。以已提交 main `795ff405fc3a90257faf7e75391cbc819fec79c7` 为基线，隔离准备，不包含未提交工作。上版以来共 10 个提交，包括 Android 发行记录及清单、上版验收记录、文件卡片和 SQLite 预览、任务面板初始状态、自定义推理服务与重启流程。

旧版按用途配置的自定义连接不自动迁移。使用这些配置的用户需重新设置自定义服务或主动切回会员。

本次构建 Apple 芯片 macOS 27、Intel macOS 13 和 Windows 11 x64。Mac 使用 Developer ID 签名及公证，Windows 使用未签名 NSIS。服务地址为 `https://super-tree.com`、`https://models.super-tree.com`，更新使用 GitHub Latest。

## 构建和隔离验收

[Actions 50009742218 / attempt 1](https://github.com/wolf3c/homer/actions/runs/50009742218/attempts/1) 使用标签 v0.2.15 对应的 `cca79a876721f12228a48c1c88daf9acd45d296e`。规划、三平台构建和草稿完整回下载校验均成功。三份原始回执的版本、构建号、来源、服务地址、签名方式及安装包大小和摘要均与发行清单一致。Mac 最低系统分别为 27.0 和 13.0，均已签名、公证及装订。Windows 11 x64 为未签名 NSIS。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| [Homer-mac-arm64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.15/Homer-mac-arm64.zip) | 492189395 | `6457bcad48b4b63d59154fbe569f37752af78dd94514d7c902b76105e4522685` |
| [Homer-mac-x64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.15/Homer-mac-x64.zip) | 463507137 | `24fac01399bd5f670572de1f50bad3ab3dc012bd1da6148a6ce98984a5b459a9` |
| [Homer-windows-x64.exe](https://github.com/wolf3c/homer/releases/download/v0.2.15/Homer-windows-x64.exe) | 327968797 | `2b00a8f0d6e5e55cd4924addb9502c881141b3dc63a75e3cc53141092aa59ff2` |

Node 22.22.0 独立安装锁定依赖并编译服务及 UI 通过。初次检查遇到进程身份读取限制和缺少 VM 模块，启用 Node VM 模块并开放进程身份检查后，九份定向离线测试统一复跑 794 项全部通过，覆盖自定义推理、SQLite、文件卡片、桌面设置、更新停止、Electron、构建规划和草稿校验。

Apple 芯片版在 macOS 27.2 核对 ZIP、SHA-256、更新清单 SHA-512、包内来源、服务地址和版本，通过 Developer ID 严格验签、公证票据、带下载隔离属性的 Gatekeeper 和系统分发检查。上版测试首次发送停在队列，补齐模拟引擎策略回执并关闭首次引导后通过。使用独立资料及模拟账号验证新版首启、发送、未登录拒绝发送。从签名 v0.2.14 副本切换至新版，再退出重开，均恢复原合成对话、附件字节及 SQLite 表格预览。未改动签名包内容或日常安装。

Intel Mac 和 Windows 实机、各平台原生自动升级、真实账号、自定义服务和手机配对未实测。

## 公开分发

2026-12-17 09:07:35 UTC 公开[同一草稿](https://github.com/wolf3c/homer/releases/tag/v0.2.15)（Release ID `486053051`），并将 [Latest](https://github.com/wolf3c/homer/releases/latest) 从 v0.2.14（`482855228`）切至本版。首次匿名 Latest API 查询短暂返回上版，随后原地址复查与固定标签均确认本版。页面、正式状态、双语说明及 13 个附件的名称、ID、大小和 SHA-256 均已核对。

固定标签和 Latest 各 3 个安装包的匿名起始 1 KiB 抽查均返回 HTTP 206，文件名、范围、总长及样本长度正确。两个入口各 10 个清单和摘要文件完整下载后 SHA-256 一致，Latest 直链均跳至本版对应固定地址。大包全量校验复用云端发布前的完整回下载结果。

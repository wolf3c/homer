# Homer 桌面 v0.2.14 发行记录

2026-12-15，build 340。上一正式版 v0.2.13 build 339。本次从已提交的 main `e4b03e0dcbcb6b7593dfa168fab866832abfd805` 隔离准备。上版以来涉及按用途自定义模型、会员登录提示和默认模型、主对话多事项引用、输入焦点、本地 Markdown 跳转和 Windows 截图快捷键。未纳入共享目录未提交内容。

目标为 Apple 芯片 macOS 27、Intel macOS 13 和 Windows 11 x64。两款 Mac 使用 Developer ID 签名及公证，Windows 使用未签名 NSIS。服务为 `https://super-tree.com` 和 `https://models.super-tree.com`，桌面更新沿用 GitHub Latest。

Node 22.22.0 按锁文件安装后服务与 UI 编译通过。定向检查 323 项，308 通过。输入框历史回执、队列及引用相关的 13 项失败在 v0.2.13 同样复现。另两项会员包专项缺少配套环境，1 项失败，1 项跳过。

混版检查中，新旧事项引用格式与回执时序的四种组合均通过。旧手机页面只读取单项字段，无法显示新数组中的事项引用卡。建议用新版桌面查看，手机配对实机未验。

## 发行验收

[固定版本](https://github.com/wolf3c/homer/releases/tag/v0.2.14) 于 2026-12-15 08:30:01 UTC 从已验收草稿公开并设为 [Latest](https://github.com/wolf3c/homer/releases/latest)。Release ID 为 `482855228`，原 Latest 为 v0.2.13（`482592561`）。标签与构建源码均为 `6571e9a5614d90a447db941cbc08065e52cb8da5`。

[Actions 49491414467 / attempt 1](https://github.com/wolf3c/homer/actions/runs/49491414467/attempts/1) 的规划、三平台构建与草稿完整回下载校验通过。三份原始回执的版本、build、源码、服务地址、签名方式及包摘要与预期一致。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| [Homer-mac-arm64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.14/Homer-mac-arm64.zip) | 491820376 | `98f168d4cfa0e965705562590aa6e6a1093b03df51efca96c6610008c0723e86` |
| [Homer-mac-x64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.14/Homer-mac-x64.zip) | 463138164 | `23efa1f9364b1ee1b2c0f5a14f41bb64522da197be063838d5333ead7f105f20` |
| [Homer-windows-x64.exe](https://github.com/wolf3c/homer/releases/download/v0.2.14/Homer-windows-x64.exe) | 327673856 | `9fe97f85b4929e4c38a3902016d097a4085e6ea6f9e92db84d79cbe8ead9aafc` |

Apple 芯片版在 macOS 27.2 通过 ZIP、包内版本、来源、服务地址、原生更新清单、Developer ID 严格验签、公证票据、带下载隔离属性的 Gatekeeper 和系统分发检查。

隔离测试初次受首次使用引导和合成模型目录为空影响。测试驱动关闭引导、补齐模拟目录及沙箱回执后，首启、发送、重启恢复和未登录只读通过。旧版合成文件链接未产生可核对的附件记录，改用实际上传接口提交合成文本文件。从签名 v0.2.13 换包至本版后，原会话、消息、附件字节和审批设置均通过核对。未修改签名包。

公开后，固定标签页和 Latest 页面均打开本版。两处匿名 API 的正式状态、双语正文及 13 个附件的名称、ID、大小和摘要与发布基线一致。两个入口各 3 个安装包的起始 1 KiB 抽查均返回 HTTP 206，文件名和范围总长正确。其余各 10 个清单及摘要文件完整下载并核对 SHA-256。Latest 直链跳转至对应固定标签。

Intel Mac 和 Windows 实机、各平台原生自动升级、真实账号、自定义服务及手机配对未实测。本次未替换日常应用。

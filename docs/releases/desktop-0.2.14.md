# Homer 桌面 v0.2.14 发行记录

2026-12-15，build 340。上一正式版 v0.2.13 build 339。本次从已提交的 main `e4b03e0dcbcb6b7593dfa168fab866832abfd805` 隔离准备。上版以来涉及按用途自定义模型、会员登录提示和默认模型、主对话多事项引用、输入焦点、本地 Markdown 跳转和 Windows 截图快捷键。未纳入共享目录未提交内容。

目标为 Apple 芯片 macOS 27、Intel macOS 13 和 Windows 11 x64。两款 Mac 使用 Developer ID 签名及公证，Windows 使用未签名 NSIS。服务为 `https://super-tree.com` 和 `https://models.super-tree.com`，桌面更新沿用 GitHub Latest。

Node 22.22.0 按锁文件安装后服务与 UI 编译通过。定向检查 323 项，308 通过。输入框历史回执、队列及引用相关的 13 项失败在 v0.2.13 同样复现。另两项会员包专项缺少配套环境，1 项失败，1 项跳过。

混版检查中，新旧事项引用格式与回执时序的四种组合均通过。旧手机页面只读取单项字段，无法显示新数组中的事项引用卡。建议用新版桌面查看，手机配对实机未验。

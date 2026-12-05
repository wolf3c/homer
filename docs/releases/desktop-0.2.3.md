# Homer 桌面 v0.2.3 发行准备

2026-12-06。候选为桌面 0.2.3、build 324。上一公开桌面版 v0.2.2 为 build 320。本机所装版本为 build 322，同期 Mac ARM 测试包为 build 323。

本地产品基线为 `e96a1e33530852f3e174aae91c0bb536adfee452`，包含 Office 只读预览与批注、收藏状态提示、原生 Preview 对菜单与浮层让位，以及 Main 文本写入与状态刷新调整。发行合流保留远端 `d088b699c3f9b99847f8d4af8a58712198c69c6e` 的 Android build 12、13 更新清单与记录。这些移动端分发记录沿用原渠道。

| 平台 | 最低系统 | 签名 |
| --- | --- | --- |
| Apple 芯片 Mac | macOS 27 | Developer ID 签名及公证 |
| Intel Mac | macOS 14 | Developer ID 签名及公证 |
| Windows x64 | Windows 11 | 未签名 NSIS |

工作流使用官网 `https://super-tree.com` 和网关 `https://models.super-tree.com`。三平台使用同一固定源码、版本与构建号，直传同一草稿并在云端完整下载核对摘要。安装包验收、日常资料升级、原生自动更新和公开分发状态由实际回执确认。

发版前的隔离源码验证覆盖 DOCX、XLSX、PPTX 的批注发送和历史回跳、原生 Preview 浮层与菜单、以及断连后以原请求 ID 恢复回执。Intel、Windows 和配对移动设备的真机覆盖以实际验收记录为准。

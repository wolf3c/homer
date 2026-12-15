# Homer 桌面 v0.2.5 发行记录

北京时间 2026-12-07 14:53 公开 v0.2.5（build 331）并设为 Latest。固定标签沿用 build 330 实机验收的同一源码提交 `52aa58658447ff98732691ca5211e5a9d6740824`。原 Latest 为 v0.2.4，Release ID 为 471265297。

## 平台与安装包

| 平台 | 最低系统 | 签名 | 安装包 | 字节数 | SHA-256 |
| --- | --- | --- | --- | ---: | --- |
| Apple 芯片 Mac | macOS 27 | Developer ID 签名及公证 | [Homer-mac-arm64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.5/Homer-mac-arm64.zip) | 468327985 | `4995b9e6de4477dee4af672b7cb3faca76578df2b2000ca9c8dd799919764e30` |
| Intel Mac | macOS 14 | Developer ID 签名及公证 | [Homer-mac-x64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.5/Homer-mac-x64.zip) | 438295433 | `adef35c9fcfbe5a6ce9730806a15b7c2cc825315561c3763769ec72f629e09cb` |
| Windows x64 | Windows 11 | 未签名 NSIS | [Homer-windows-x64.exe](https://github.com/wolf3c/homer/releases/download/v0.2.5/Homer-windows-x64.exe) | 316053644 | `064337350ec240be87d6126d92d522e338d429ca412306e62b024ff65dd16a0f` |

## 验收与分发

- build 330 在已有资料的 Apple 芯片 Mac 上验证 ChatGPT → 荷马会员 → ChatGPT。两次重启均打开原主会话，原有消息内容与模型设置一致。
- build 331 的 Apple 芯片正式包已核对 SHA-256、Developer ID、公证票据与 Gatekeeper。隔离验证覆盖未登录只读管理、已有登录时首次启动恢复，以及稍后确认登录时在同一进程恢复。Intel Mac 与 Windows 的实机运行、build 331 的原生自动更新均未在本轮验收。
- GitHub Actions 本轮完整回下载三个安装包及五份更新清单并核对摘要。公开后确认 Release ID 471891740 及全部 13 个附件的 ID、大小和摘要均与草稿一致。固定标签和 Latest 的六次安装包 Range 抽查、二十次清单完整下载校验均通过。 [Release](https://github.com/wolf3c/homer/releases/tag/v0.2.5) · [Actions](https://github.com/wolf3c/homer/actions/runs/47762814633/attempts/1)

官网沿用 GitHub Latest 下载入口。正式 build 331 未替换本机日常测试包。

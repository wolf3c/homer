# Homer 桌面 v0.2.4 发行记录

2026-12-06。发行版本为 0.2.4、build 328。上一公开桌面版 v0.2.3 为 build 324，本机验收包 0.2.4 为 build 326，隔离升级目标 0.2.5 为 build 327。发行以已验收的 build 326 源码为基线。

| 平台 | 最低系统 | 验证身份 |
| --- | --- | --- |
| Apple 芯片 Mac | macOS 27 | Developer ID 签名及公证 |
| Intel Mac | macOS 14 | Developer ID 签名及公证 |
| Windows x64 | Windows 11 | 未签名 NSIS |

官网为 `https://super-tree.com`，模型网关为 `https://models.super-tree.com`。GitHub Actions 从同一提交构建三个平台，将附件直传同一草稿并完整回下载核对。公开状态、最终安装包验收及分发结果以本页后续记录和对应 Release 为准。

## 候选验收

- 使用 Mac ARM 签名 build 326 和独立资料，重现首次 ChatGPT 账号查询失败。后续确认登录后，在同一进程恢复原会话、历史消息和输入框。
- 使用同一个签名包和合成账号，从荷马会员切到 ChatGPT。确认旧进程正常退出、来源与模型选择保存、应用自动重启并打开原会话。
- GitHub Actions 用未登录、无主会话的签名 build 326 升到签名 build 327。停服回执、退出码 0、macOS 原生安装和新进程启动均通过。 [隔离升级验收](https://github.com/wolf3c/homer/actions/runs/47656016436)

已经安装但仍停在登录页的旧版，在安全停止环节可能卡住。受影响用户可从正式 Release 下载相应平台的安装包，退出旧应用后手动安装新版，并保留原应用资料目录。旧版的停服逻辑由正在运行的旧包执行。 [升级实施方案](../desktop-app-update.md#6-安全停止后才重启)

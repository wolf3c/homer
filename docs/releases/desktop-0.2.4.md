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

## 发布与验收

北京时间 2026-12-06 23:06 公开 v0.2.4 草稿并设为 Latest。发行源码为 `003b41531475f585c875791eafe30b0cfeac94cf`。Actions 47661651914 第 1 次运行完整回下载三个安装包与五份更新清单并核对摘要。公开后核对同一 Release 与全部 13 个附件的 ID、大小和摘要，匿名抽查固定标签和 Latest 的三个安装包及五份更新清单。原 Latest 为 v0.2.3，Release ID 470511553。 [Release](https://github.com/wolf3c/homer/releases/tag/v0.2.4) · [Actions](https://github.com/wolf3c/homer/actions/runs/47661651914/attempts/1)

| 安装包 | 字节数 | SHA-256 |
| --- | ---: | --- |
| Homer-mac-arm64.zip | 468326171 | `d82c3df424007c41ef3ea07b61fa4c1fbe0e438c0da1146588c63e1bc7d9593d` |
| Homer-mac-x64.zip | 438293789 | `133c0eea4219469b710d6d1026190403a766c5ce80d0ac925ded4058a3885251` |
| Homer-windows-x64.exe | 316075385 | `1e26476caf596e6a4049c90f3f24f51243e21db97de42838c2d0ff1e12eae5da` |

Mac ARM 正式 ZIP 已在 macOS 27.2 核对 Developer ID 签名、公证、stapling、Gatekeeper、架构和服务配置。拆包后的隔离资料验收覆盖登录确认后自动恢复原会话、未登录时的只读管理与更新停服回执、正常退出及锁释放。完整原生更新证据采用相同产品代码的 build 326 至 build 327 隔离运行。Intel 与 Windows 的完整原生升级、真实账号和日常资料迁移本轮未验。未安装或替换本机日常荷马。

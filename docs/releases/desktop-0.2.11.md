# Homer 桌面 v0.2.11 发行准备

2026-12-11。候选版本为 0.2.11，build 337。上一正式版为 [v0.2.10](https://github.com/wolf3c/homer/releases/tag/v0.2.10)，公开分发清单和本机安装均为 build 336。

发行候选在独立副本整合本地已提交 main `f8ff171a7a5f526292a92423f869e65355898e4a` 与 GitHub main `28486e24bc1b30f395ae49a76c670bd49903de9a`，两侧历史均保留。共享工作区中的进行中修改未进入候选。发行范围包括主对话检索和原消息链接、PDF 与 Office 批注、多 Telegram／钉钉会话、桌面操作权限选择，以及预览、消息与输入区改进。Sparkle 保留为候选构建选项，本次正式发行使用现有原生更新路径。

目标为 Apple 芯片 macOS 27、Intel macOS 13、Windows 11 x64。两个 Mac 包使用 Developer ID 签名与公证，Windows 使用未签名 NSIS。服务地址为 `https://super-tree.com` 和 `https://models.super-tree.com`。

## 发行核验

[v0.2.11](https://github.com/wolf3c/homer/releases/tag/v0.2.11) 已公开为 [Latest](https://github.com/wolf3c/homer/releases/latest)，Release ID 为 `477613820`。此前 Latest 为 v0.2.10（Release ID `474586035`）。标签指向 `375a451a3315330cb26d5b9517a98fc4ed4957f6`。[Actions 48701684588 / attempt 1](https://github.com/wolf3c/homer/actions/runs/48701684588/attempts/1) 的规划、三平台构建与草稿完整回下载校验均通过。同一 Release 公开前后，13 个附件的 ID、名称、大小和 SHA-256 一致。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Homer-mac-arm64.zip` | 492560563 | `13d41bd62fd70fbe1659e18adf796dbab0e870918d4c60fb2003d659a93dbe73` |
| `Homer-mac-x64.zip` | 464356519 | `b36a55d8a9dd0fe2e885498f54dcb913b9669a09831671cfad36f1a37443d209` |
| `Homer-windows-x64.exe` | 332148696 | `306b74979be87702a89efa6cc19bdc0fb1f4a9247d6d251d9603e420e97d9424` |

公开后匿名核对固定标签和 Latest 的 Release ID、正式状态、双语正文及 13 个附件。两个入口的三个安装包均返回有效的 `206` 字节样本，Latest 直链跳转到对应固定标签。两条路径的摘要、分发和平台清单，以及五份原生更新清单均完整回下载并核对 SHA-256。

Node 22.22.0 的独立锁定依赖安装可以解析 `@silurus/ooxml/docx`。实际打包入口的源码冻结、后台与 UI 类型编译和 Vite 构建通过。单独的 `npm run typecheck` 仍有 21 条诊断，每条都在至少一个父提交重现。桌面权限、安全停服、发行规划与附件合同的定向测试通过。

Apple 芯片成品在 macOS 27.2 核对 ZIP、原始回执、包内版本与构建号、源码、两项服务来源和原生更新清单。Developer ID 严格验签、公证票据、带下载隔离属性的 Gatekeeper 检查和系统分发检查通过。三个隔离用例验证首启、合成消息发送与同一会话重启、未登录只读，以及从签名 v0.2.10 换包后保留同一会话、附件与原审批档位。实际设置页显示两档操作权限。每次正常退出均核对 owner、runtime/gateway 锁及 lease 释放。

Intel 云端产物使用 Developer ID 签名与公证，最低系统为 macOS 13。Windows 为未签名 NSIS，原生更新清单已完成发行校验。Intel 和 Windows 未做实机验收，各平台原生自动升级未实测。本机日常 Homer 仍运行 v0.2.10 / build 336，发布核验时仍承载发行 Worker 及其他工作。当前原生更新路径在用户确认后会停止正在进行的后台执行，因此本机正式包留待空闲后安全安装，停机备份与新版本日常资料验证尚待完成。

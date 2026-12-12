# Homer 桌面 v0.2.12 发行记录

2026-12-12。产品版本 0.2.12，build 338。上一正式版 v0.2.11 build 337，源码为 `375a451a3315330cb26d5b9517a98fc4ed4957f6`。

发行候选在隔离副本中合并本地已提交 main `93195f558a79780a9e2509ba55b62105df165d39` 和 GitHub main `64b07ea1037d2068a639789988dee125171b2d1b`。定时来源展示 `5c39217d1b0ca15f51ea3e4dcfba69a138d6bc83` 和输入区审批卡均在候选祖先中。发行范围还包含 Worker 投递和跨事项继续、对话与批注操作、渠道授权发送、桌面设置及诊断，以及捆绑 Codex 0.177.3。共享工作区的未提交内容留在原位置。

合流保留本地性能采样和 Worker 投递、用量路径，以及远端原生命令回执与系统版本检查。两项前置已有独立审查和隔离验证回执。Node 22.22.0 下安装锁定依赖后，后端与 UI 类型编译及 Vite 成品构建通过。共享工作树原有两处 Canvas 类型错误未在隔离候选复现。827 项定向检查有 818 项通过。8 项消息显示夹具失败在合流前本地候选复现，RTC 测试夹具缺少 `readDesktopOperationMode` 在已发布基线复现。定时来源与待批卡均通过 1440、390、320 CSS px 隔离 Chrome 回归，待批卡另通过合成配对场景。Chrome 正常退出，未触发 watchdog。

目标为 Apple 芯片 macOS 27、Intel macOS 13、Windows 11 x64。Mac 使用 Developer ID 签名及公证，Windows 使用未签名 NSIS。正式版沿用原生更新源和 `https://super-tree.com`、`https://models.super-tree.com`。

## 发行验收

[v0.2.12](https://github.com/wolf3c/homer/releases/tag/v0.2.12) 于 2026-12-12 09:20 UTC 公开并设为 [Latest](https://github.com/wolf3c/homer/releases/latest)。Release ID 为 `479313120`，来源提交为 `48ae3451f37a0d542532145e01e8a6cc6b524bd7`。原 Latest 为 v0.2.11，Release ID `477613820`。 [Actions 48953343030 / attempt 1](https://github.com/wolf3c/homer/actions/runs/48953343030/attempts/1) 的规划、三平台构建及草稿完整回下载均通过。三个原始构建回执的版本、build、源码、服务来源、签名及制品字节与同一草稿清单一致。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Homer-mac-arm64.zip` | 491793712 | `77d74f8af1b33ff2081872a28fb49d4a83b2a351411f354cca480a84ee3b48cc` |
| `Homer-mac-x64.zip` | 463111441 | `3295a252a47e64b63a77bcef13a43fa99cce6b15dcb722850f89ac723baa1c0d` |
| `Homer-windows-x64.exe` | 327756097 | `27e70f81309da1b46ad0ca86c1ff08328bd667d788263e8d257656a3892e0935` |

Apple 芯片在 macOS 27.2 复核 ZIP、包内版本、构建号、来源、两个服务地址和原生更新清单。Developer ID 严格验签、stapler、带隔离属性的 Gatekeeper 及系统分发检查通过。三个正式成品隔离用例通过，覆盖首启及合成会话重启、未连接账号只读、从签名 v0.2.11 换包并从同一资料目录恢复原会话、附件字节和审批档位。临时测试驱动关闭真实首启导览，合成引擎按应用协议返回原生权限回执。额外的完整进程崩溃专项在两版均卡在合成 Worker 附件生成，未到崩溃恢复步骤。

Intel 和 Windows 实机、各平台原生自动升级、系统通知点击与配对真机未验。日常应用仍为 v0.2.11 build 337。核对进程祖先后确认该实例仍承载本发行 Worker，安全停机、备份和替换安装未执行。保留已核验的 ARM 安装包供安全空闲后继续。

固定标签与 Latest 的三个公开安装包均由匿名请求回读了正确的 206 字节样本。两路的五份更新清单、平台及合并分发清单和 SHA256SUMS 均完整下载并核对摘要。发布后通过固定标签和 Latest 的匿名 API 回读，确认同一 Release 的状态、双语正文以及 13 个附件的 ID、名称、大小和摘要与草稿一致。普通 Latest 页面已跳转到 v0.2.12。

# Homer 桌面 v0.2.10 发行准备

2026-12-09。候选版本为 0.2.10，build 336。上一正式版本为 [v0.2.9](https://github.com/wolf3c/homer/releases/tag/v0.2.9)，build 335，与发版前本机已安装版本一致。v0.2.6 至 v0.2.8 的旧草稿保留。

在独立目录整合 v0.2.9 对应的远端 main `504ec3a0ddd1512956aac1d3cacaa2ca16756cf7` 和本地已提交 main `1e29940b21d131ef1b7a9aa1196affadb2ffe48b`。保留两端祖先。停止与更新合成测试的冲突同时保留远端的安全停机和本地的退出诊断断言。模型设置持久化夹具与 v0.2.9 同样因使用早期的 IPC 请求格式失败，更新夹具以携带实际使用的模型目录版本及变更内容，保留成功保存与写入失败时原设置不变的检查。

在 Node 22.22.0、独立锁定依赖和合成资料下，后台与 UI 类型检查通过。停服、诊断、Preview 和发布协议联合定向检查 121 项通过，桌面配置 IPC 测试 3 项通过。共享工作区的未提交文件未纳入候选。

目标为 Apple 芯片 macOS 27、Intel macOS 13 及 Windows 11 x64。Mac 两架构使用 Developer ID 签名与公证，Windows 使用未签名 NSIS；服务来源为 `https://super-tree.com` 与 `https://models.super-tree.com`。本页记录候选准备，最终产物及实际平台验证以同一固定标签的发行回执为准。

## 发行核验

[v0.2.10](https://github.com/wolf3c/homer/releases/tag/v0.2.10) 已公开为 [Latest](https://github.com/wolf3c/homer/releases/latest)。Release ID 为 `474586035`，替代 v0.2.9（Release ID `472276918`）。标签指向 `433868eaa7ac7ce05483b6ded18e9a9e9095442c`。[Actions 48210062724 / attempt 1](https://github.com/wolf3c/homer/actions/runs/48210062724/attempts/1) 的规划、三个构建作业及草稿完整下载校验均通过。

| 安装包 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Homer-mac-arm64.zip` | 468516123 | `37fc663c9df2f39acd3a1eb0396b0b30bb637317e55b6ec353b32e14cc9db700` |
| `Homer-mac-x64.zip` | 438716880 | `5913656a31a0b1c22311c5881352b00a43e1fde34aff8eb5f16b7bd6c5b0f6fb` |
| `Homer-windows-x64.exe` | 316121481 | `fa1a254594fdefed4352869e915ea777b8ee9b2d31c250ce95a0bbc12cdf05f4` |

公开后匿名读取固定标签和 Latest，核对同一 Release ID、13 个附件及公开双语正文。逐项核对附件 ID、大小和摘要，三个安装包在两条路径均返回正确的 206 字节范围。对两条路径的 SHA256SUMS、分发清单、平台清单和五份原生更新清单完整回下载并与草稿基线逐字节比较。

Apple 芯片最终 ZIP 在 macOS 27.2 核对原始回执、ZIP 完整性、包内版本、构建号、源码、服务地址和原生清单。Developer ID 严格验签、公证票据、带下载隔离属性的 Gatekeeper 评估和系统分发检查均通过。实际 Electron 与打包运行时在独立合成资料中验证首次启动、未登录只读、提交与接收合成消息、重启、附件保留、安全退出释放 owner 及锁，以及从签名的 v0.2.9 副本换包后恢复原会话。合成消息测试经真实导览关闭入口进入应用，已在 v0.2.9 对照复现旧夹具缺少模型目录回执的超时；只在本轮独立验收夹具里补齐目录协议后复验成品。独立 Chrome 另验证宽窄视口的消息操作与图片批注保存。

Intel Mac 签名、公证及原生 ICE 探针由构建作业通过，未做 Intel Ventura 实机验收。Windows 产物为未签名 NSIS，未做 Windows 实机验收。本版各平台原生自动升级未实测。Apple 芯片本机日常实例仍运行 v0.2.9，承载当前发布任务及其他工作，尚未完成空闲交接、停机备份或本机替换。

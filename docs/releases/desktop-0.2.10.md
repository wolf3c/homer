# Homer 桌面 v0.2.10 发行准备

2026-12-09。候选版本为 0.2.10，build 336。上一正式版本为 [v0.2.9](https://github.com/wolf3c/homer/releases/tag/v0.2.9)，build 335，与发版前本机已安装版本一致。v0.2.6 至 v0.2.8 的旧草稿保留。

在独立目录整合 v0.2.9 对应的远端 main `504ec3a0ddd1512956aac1d3cacaa2ca16756cf7` 和本地已提交 main `1e29940b21d131ef1b7a9aa1196affadb2ffe48b`。保留两端祖先。停止与更新合成测试的冲突同时保留远端的安全停机和本地的退出诊断断言。模型设置持久化夹具与 v0.2.9 同样因使用早期的 IPC 请求格式失败，更新夹具以携带实际使用的模型目录版本及变更内容，保留成功保存与写入失败时原设置不变的检查。

在 Node 22.22.0、独立锁定依赖和合成资料下，后台与 UI 类型检查通过。停服、诊断、Preview 和发布协议联合定向检查 121 项通过，桌面配置 IPC 测试 3 项通过。共享工作区的未提交文件未纳入候选。

目标为 Apple 芯片 macOS 27、Intel macOS 13 及 Windows 11 x64。Mac 两架构使用 Developer ID 签名与公证，Windows 使用未签名 NSIS；服务来源为 `https://super-tree.com` 与 `https://models.super-tree.com`。本页记录候选准备，最终产物及实际平台验证以同一固定标签的发行回执为准。

# Homer 桌面 v0.2.13 发行记录

2026-12-15。产品版本 0.2.13，build 339。上一正式版 v0.2.12 build 338，源码为 `48ae3451f37a0d542532145e01e8a6cc6b524bd7`。

本次基于本地与 GitHub 已同步的 `fb5c10ccaece5ff26f5f42d50b247e0f2992ea9b`，在隔离目录准备版本。包含按需图片批注、预览页签和 PDF 导出、消息队列与审批间距、归档回复标题、主对话状态展示及钉钉和 Telegram 设置指引。未纳入共享工作区的未提交改动。

发行目标为 Apple 芯片 macOS 27、Intel macOS 13 和 Windows 11 x64。Mac 使用 Developer ID 签名和公证，Windows 使用未签名 NSIS。沿用 `https://super-tree.com`、`https://models.super-tree.com` 及 GitHub Latest 更新源。Apple 芯片普通本机构建沿用显式 `--with-mobile-rtc`，正式发行自动重编。

Node 22.22.0 隔离安装锁定依赖后，服务与 UI 构建通过，构建规划及草稿校验的 38 项离线检查通过。合流基线此前的 810 项定向检查有 801 项通过，9 项失败在两侧父提交均复现。全仓类型检查存在 24 项既有错误。

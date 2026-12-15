# Android 0.2.2 build 15

本版支持主对话多事项引用、Office 只读预览与批注，改进连接提示和输入焦点保持。请先将主端更新至 v0.2.14 或更新版本。旧主端不支持新版事项引用，手机会保留相关草稿并提示更新主端。

## 构建与验收

- 源码和独立标签 `mobile-android-0.2.2-15` 均对应 `6571e9a5614d90a447db941cbc08065e52cb8da5`。在隔离快照中仅将 Android versionCode 由 12 调至 15，并在生成的工程接入原正式签名。
- `com.homer.mobile`，ARM64，最低 API 24，目标 API 37。APK 为 51,720,841 字节，SHA-256 为 `169cc69b30203f31f7fd287de745977bdf9d0a9cbb4a6173ae6d8a6fb81b43ee`。
- 重建内嵌页，移动端 45 项测试、类型检查、Release Lint 和 R8 通过。包内 Hermes 与构建输出一致，源码映射与 App.tsx、update.mjs 和 chat.mjs 一致，169 个 Office 文件逐一比对通过。
- Pixel 8 Pro 从同签名 build 14 覆盖到 15，安装后 APK 与候选逐字节一致，首次安装时间及数据目录标识未变。无需重新扫码即看到已绑定的会话、事项和输入框。未发送真实消息，未做跨机型、旧系统或完整批注交互复验。

## 分发

2026-12-15 17:01（Asia/Shanghai）公开[固定版本](https://github.com/wolf3c/homer/releases/tag/mobile-android-0.2.2-15)。原草稿在公开前移除，沿用原标签和同一签名包重建。正式 Release ID 为 `482919439`，APK 附件 ID 为 `884217007`，SHA256SUMS 附件 ID 为 `884217005`。

重建后的草稿完整回下载通过。公开匿名下载经断点续传完成，APK 和 SHA256SUMS 与候选逐字节一致，正式签名复验通过。发布前后桌面 Latest 均为 v0.2.14，Release ID 和 13 个附件的 ID、名称、大小及摘要未变。

[Android 更新清单](https://raw.githubusercontent.com/wolf3c/homer/main/mobile/android-releases.json)使用[固定 APK 地址](https://github.com/wolf3c/homer/releases/download/mobile-android-0.2.2-15/Homer-0.2.2-15-android-arm64.apk)。

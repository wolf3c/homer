# Android 0.2.2 build 13

- 修复 Android 键盘弹出时聊天输入栏被遮挡的问题，消除原生 Preview 顶部多余留白，并支持点击 Preview 标签回到其首页。
- APK 基于 `4101bbeda1051d7d9d7ce8444b830c07e158dd7a`，构建时仅将 `mobile/app.json` 的 Android `versionCode` 从 12 改为 13。公开分发标签 `mobile-android-0.2.2-13` 指向 `62bf067e1246b06883e6f8aa723c6cd1a4771ba0`。
- `com.homer.mobile`，ARM64，最低 API 24，目标 API 37，沿用 build 12 的正式签名。APK 为 43,939,668 字节，SHA-256 为 `fb14645a80de033048b3aa0c4ef772fb0130d6d3d51af03b34a8d5cacf2420e6`。草稿回下载和公开匿名下载均与签名候选逐字节一致。
- 构建候选的内嵌页面生成、Release Lint、R8、移动端类型检查与 44 项移动测试通过。内嵌许可说明存在，开发调试注入已移除。
- Pixel 8 Pro 从同签名 build 12 覆盖到 build 13。安装后 APK 与本次公开包逐字节一致，原绑定可用，首次安装时间和应用数据目录标识一致。用户确认 Preview 顶部留白消失、键盘正常。旋转、旧系统和 WebView、其他机型及附件传输矩阵未复验。
- GitHub Release ID `469091443`，APK 附件 ID `831939405`。发布后 GitHub 桌面 Latest 及附件仍与发布前的 `v0.2.2` 一致。

[固定发行页](https://github.com/wolf3c/homer/releases/tag/mobile-android-0.2.2-13) · [Android 更新清单](https://raw.githubusercontent.com/wolf3c/homer/main/mobile/android-releases.json)

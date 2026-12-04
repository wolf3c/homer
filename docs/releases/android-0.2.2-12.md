# Android 0.2.2 build 12

- 固定标签 `mobile-android-0.2.2-12` 和 APK 源码树对应提交 `12091102f740ca6d686f522fb553e795794468bf`。
- `com.homer.mobile`，ARM64，最低 API 24，目标 API 37。沿用正式签名。APK 为 43,888,028 字节。SHA-256 为 `0d14ee06e1719723c1d73f8dcda27f43ce5be49e3df066950a135d11fb093a7c`。草稿和公开匿名下载均与签名候选逐字节一致。
- Release Lint、R8、内嵌页面生成、移动端类型检查和 44 项移动测试通过。额外定向检查 30 通过、3 失败，复现既有测试夹具问题。
- Pixel 8 Pro 从同签名 build 10 覆盖到 build 12。安装后回读 APK 与公开包逐字节一致，应用数据目录标识和首次安装时间一致。原绑定恢复并显示实时会话。附件选择器打开和返回通过。合成文件传输与先前的刷新错误未完成复验。
- GitHub Release ID `468836903`，APK 附件 ID `831068501`。发布后 GitHub 桌面 Latest 仍为 `v0.2.2`。

[固定发行页](https://github.com/wolf3c/homer/releases/tag/mobile-android-0.2.2-12) · [Android 更新清单](https://raw.githubusercontent.com/wolf3c/homer/main/mobile/android-releases.json)

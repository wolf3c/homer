# 手机文件保存与分享

2026-11-30。保存与分享已接入独立源码候选。分段入口基于已审查的通道提交 `1c1ea2e`。小文件入口可用于仍支持旧文件读取的主端，前提是手机与主端的对话合同兼容。两端签名 QA 包已分别验证系统保存和分享面板。 [Preview 架构](architecture/preview-architecture.md)

## 用户操作

| 操作 | 手机行为 | 结果反馈 |
| --- | --- | --- |
| iPhone「保存」 | 打开系统「存储到文件」，由用户选择本机、iCloud Drive 或系统可用的其他文件提供方。 | 系统确认导出后显示「已存储到文件」。 |
| Android 10 及以上「保存」 | 直接写入主存储卷的公共 `Download/`，可从系统文件管理器的「下载」找到。 | 条目成功发布后显示「已保存到下载」。 |
| Android 7–9「保存」 | 打开系统保存选择器，由用户选位置。现行 Android 基线最低 API 24。保存入口依赖 WebView 的 `WEB_MESSAGE_LISTENER` 提供可信主帧，缺少该能力时沿用原系统分享入口。 | 文件写完后显示「已保存」。 |
| 两端「分享」 | 打开现有系统分享面板，由用户选目标。 | 面板本身提供反馈，打开失败时提示。 |

iPhone 的 Safari 下载目录由 Safari 设置管理。Homer 通过系统导出选择位置，继续把接收缓存留在 App 私有空间。无需把整个 `Documents` 暴露给系统「文件」，也无需文件提供方扩展或 iCloud 容器。 [Apple 文件导出](https://developer.apple.com/documentation/uikit/uidocumentpickerviewcontroller) · [Safari 下载设置](https://support.apple.com/en-gb/guide/iphone/iphb3100d149/27/ios/27) · [Android 最低版本记录](releases/android-0.1.1-8.md)

## 最小实现

1. 手机预览、无法预览时的回退页和聊天附件的现有文件操作区提供「保存」和「分享」。保存能力从现有桥握手确认，仅取决于本机 App。分段能力继续按 App 和主端协商结果判断。通用 `saveBlob` 调用在支持保存的手机上默认用「保存」，明确的「分享」入口传入分享动作。旧 App 沿用原分享操作和文案，桌面端沿用下载。图片长按菜单和相册授权沿用原约定。 [小文件入口](../ui/file-download.ts) · [图片操作约定](../ui/DESIGN.md#2026-11-13-图片原图保存)
2. 分段接收继续校验来源和版本，复用分段写入与取消。将 `media.transfer` 已返回的 MIME 随文件名和大小传给 App。聊天附件及旧主端的小文件回退继续按原方式获取 Blob，使用现有 MIME，缺失时用 `application/octet-stream`。新版 App 通过可信桥接收小文件和动作，复用分段桥对主帧、本地来源、当前文档和 nonce 的校验。小文件保留自己的消息长度限制，并以解码后实际字节数校验 8 MiB 上限。旧 `share-file` 请求继续只走原分享路径。
3. 两条接收路径按操作标识隔离私有暂存目录，在目录内保留原文件名。分段路径在主端 `finish` 成功后核对本地长度并关句柄。小文件写入完成后进入同一交接。两条路径共用 App 内一处文件操作状态防止重复发起。App 先接管暂存，再用短回执结束网页的「正在接收」。交接前，断线、撤回或换页沿原规则取消。交接后，网页 `close`、换页或连接变化只影响传输，暂存由 App 持有。系统操作可以超过现有 15 秒桥回执时限，App 按原生结果反馈。
4. 暂存及清理复用 `expo-file-system` 58.0.13，分享复用 `expo-sharing` 58.0.21。保存只新增一个本地 Expo 模块，接收 App 已验证的暂存文件和元数据，分别封装 Swift 与 Kotlin 的系统保存调用。保存结束后清理私有暂存。分享沿用现有分段缓存保留和过期清理策略，留出目标 App 读取时间。 [移动端依赖](../mobile/package.json) · [现有本地 Expo 模块](../mobile/modules/homer-storefront/expo-module.config.json)

## 保存、冲突与取消

- **iPhone** 用 `UIDocumentPickerViewController(forExporting:asCopy:)` 并显式设置 `asCopy: true`。以导出委托的成功回调确认系统已保存副本。若出现同名，由系统选择器和文件提供方处理，Homer 不主动覆盖。 [Apple 选择器回调](https://developer.apple.com/documentation/uikit/uidocumentpickerdelegate)
- **Android 10 及以上** 在 `MediaStore.Downloads` 的 `VOLUME_EXTERNAL_PRIMARY` 以 `DIRECTORY_DOWNLOADS` 建新条目，设置 `DISPLAY_NAME` 和 MIME。Android 沿用明确 MIME，仅在缺失或为 `application/octet-stream` 时尝试按扩展名补充。分享沿原方式按文件名推断类型。通过 `ContentResolver` 在后台线程流式复制，保持 `IS_PENDING=1`。输出关闭成功且将 `IS_PENDING` 更新为 0 恰好影响一行后才报成功。失败只清理本次新建的 URI。进程中断留下的待发布条目由系统过期机制处理。 [Android Downloads API](https://developer.android.com/reference/android/provider/MediaStore.Downloads) · [写入状态](https://developer.android.com/training/data-storage/shared/media) · [待发布条目过期](https://developer.android.com/reference/android/provider/MediaStore.MediaColumns#DATE_EXPIRES)
- **Android 7–9** 沿用 Expo Activity Result 注册模式调用 `ACTION_CREATE_DOCUMENT`，传入原文件名和 MIME。以返回的单文件授权流式写入，输出关闭成功后确认保存。失败时仅在提供方允许的情况下尽力删除本次文件，删除失败或进程中断可能留下空文件或半成品。Expo 的目录选择器使用 `ACTION_OPEN_DOCUMENT_TREE`，Android 11 起该接口无法获取「下载」根目录。 [Android 文件创建与目录限制](https://developer.android.com/training/data-storage/shared/documents-files?hl=en) · [系统选择器回调](https://developer.android.com/training/basics/intents/result)
- **共同边界** 原文件名是建议名，实际名称可能由系统去重或规范化。取消选择器时静默返回。保存失败时提示「未能保存文件」，可由用户重试。已导出的副本由用户管理。保存无需新增广泛存储权限、持久授权或后台恢复任务。

## 验收

- 已有隔离候选表明，两端可将 13 MiB + 17 字节文件接收到 App 私有缓存并打开系统分享。iPhone 缓存文件摘要与源一致，系统「文件」另有同名条目记录。Pixel 上验证的 Downloads 副本经第三方分享目标 FX 手动另存。这些结果仅作为接收及系统分享基线。
- 从独立移动候选验证 iPhone、Android API 29 及 API 24–28 的对应保存分支，记录实际设备或模拟器和文件提供方，API 24–28 另记录 WebView 版本及保存或分享降级结果。用现有大文件夹具与一个旧通道小附件，读回系统文件管理器中实际文件名、长度和 SHA-256。覆盖扩展名与明确 MIME 不一致、同名旧件字节保留、系统取消、写入失败及分享打开／关闭。
- 定向回归覆盖可信桥拒绝非当前主帧请求、旧小文件的 8 MiB 边界、选择器停留超过 15 秒以及交接前后各断线一次。核对交接前按原规则取消，交接后暂存仍可供系统读取，保存失败或取消时无成功提示。通用通道候选按原「保存或分享」合同独立验收。本轮隔离源码通过 44 项定向测试、Web 与 App 类型检查、两端 Expo 自动链接解析、Swift 类型检查及 Kotlin 源码编译。无头 Chrome 和本机回环 RTC 验证旧分享入口、小文件保存与分享动作，以及 13 MiB + 17 字节分段保存请求及 SHA-256。浏览器专项使用系统回调替身，另完成两端签名 QA 整包和真机验证。全仓类型检查的六处测试诊断在干净通道提交与集成候选上完全一致。 [测试入口](testing.md#手机文件保存与分享)

- iPhone 11 Pro（iOS 27.2.1）使用系统选择器取消后未出现成功提示，再次选择位置保存，并从系统「文件」回传 13,631,505 字节的合成副本。Pixel 8 Pro（Android 17，WebView 157.0.8103.50）直接写入系统「下载」，读回同样的文件长度。两份副本的 SHA-256 均与源一致。两端均验证小文件系统分享面板。
- Pixel 的同名复验按用户决定收口，系统只读回一个本次保存的条目。第二次保存及原件保留、接收取消、Android 7–9 选择器及旧 WebView 降级、实际写入失败和分享目标读取仍待验证。

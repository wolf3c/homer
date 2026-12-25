# Homer 桌面 v0.2.17 发行记录

2026-12-25 · build 343 · 上版 v0.2.16 / 342。本文时间为北京时间。

## 版本与变更

[固定提交 1527c0ae](https://github.com/wolf3c/homer/commit/1527c0ae82290bfc0a5c79203a1510c01c2810a3)。相对上版新增 [Mac 唤醒助手升级检查](https://github.com/wolf3c/homer/commit/bbf60445af19627f08262069eceb56cf93be38da)、[先回上次阅读位置再跳底](https://github.com/wolf3c/homer/commit/1294d76c662d1403621193f1489a08785e4a247d)、[并行构建与草稿校验](https://github.com/wolf3c/homer/commit/9f5140adf32a4d511379a98f926cc17a4063c2f9) 和版本号。完整 main 和标签一次原子推送，回读两处均为 `1527c0ae82290bfc0a5c79203a1510c01c2810a3`。未提交的并行修改未纳入。官网为 `https://super-tree.com`，网关为 `https://models.super-tree.com`。

[阅读位置专项](../architecture/conversation-history-virtualization.md)覆盖连续上翻和跨页返回，原有两个基线失败仍记录在案。[唤醒助手](../architecture/desktop-power-management.md)覆盖模拟升级和连接状态，未验证真实系统授权或睡眠唤醒。

## 草稿检查失败与恢复

一次手动触发 [51737947609](https://github.com/wolf3c/homer/actions/runs/51737947609)，使用 `desktop-three` 和默认非 Sparkle 更新清单。[首次规划](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159941913955) 在 14:15:30 的 `prepare` 报 `release_plan_invalid`。三平台和汇总均跳过，无构建回执。按标签分页查询及直接读取 ID，确认唯一草稿 497003993 由 Actions 创建，目标提交、标签及 build 符合预期，附件列表为空。

[该模式唯一对应的检查](https://github.com/wolf3c/homer/blob/1527c0ae82290bfc0a5c79203a1510c01c2810a3/scripts/github-release-draft.mjs#L103-L108)要求创建响应给出正整数 ID，随后按标签重查得到同一 ID。用发行提交和隔离模拟分别注入列表暂不可见、返回不同 ID、创建响应缺 ID，三例均复现同一错误并保留空草稿，列表恢复后新 attempt 仅 GET 即通过。日志未保存响应体，无法区分三种情况，不能据此断定 GitHub 缓存延迟。故障发生在矩阵启动前，后续新建草稿仍可能遇到。

确认原运行结束及远端标签未变后，14:16:17 对原 run 手动整轮重跑。[第二次规划](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159942410993) 直接找到已存在的唯一空草稿，核对状态和附件后向矩阵传入同一 ID 与 attempt 2，未再次创建。若有任何附件，包括上传中状态，应保留现场，禁止套用本次重试步骤。

## 三平台并行实测

[第二次运行](https://github.com/wolf3c/homer/actions/runs/51737947609/attempts/2) 14:16:18 开始，[汇总校验](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159952208906) 14:40:55 完成，共 24 分 37 秒。计入首次失败和两轮间隔，从 14:15:08 到校验结束共 25 分 47 秒。[上版串行](https://github.com/wolf3c/homer/actions/runs/51725356591) 从创建到校验结束为 46 分 46 秒。两次排队、打包及公证时间不同，不能把全部差值归因于并行。

| 平台及 job | runner | 创建到启动 | 开始至完成 | 耗时 | 上传步骤 |
| --- | --- | ---: | --- | ---: | --- |
| [Apple 芯片 Mac](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159942554693) | xcode-27 | 4 秒 | 14:16:44–14:25:15 | 8 分 31 秒 | 14:24:15–14:25:03 |
| [Intel Mac](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159942554696) | macos-26-intel | 5 秒 | 14:16:45–14:39:46 | 23 分 01 秒 | 14:38:43–14:39:35 |
| [Windows](https://github.com/wolf3c/homer/actions/runs/51737947609/job/159942554737) | windows-2022 | 4 秒 | 14:16:44–14:25:21 | 8 分 37 秒 | 14:25:01–14:25:17 |

三平台 job 重叠 8 分 30 秒，打包步骤重叠 5 分 44 秒（14:18:31–14:24:15）。ARM 和 Windows 上传步骤交叠约 2 秒，不能据此推定两个附件的字节流同时传输。两个 Mac 从收到公证提交 ID 到 Accepted 分别约 142 秒、164 秒，均通过装订验证。Windows 使用未签名 NSIS。

公开仓库使用 GitHub [标准 runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)，按[计费说明](https://docs.github.com/en/billing/concepts/product-billing/github-actions)标准计算免费。Ubuntu 汇总与规划 job 耗时分别为 61 秒、15 秒，首次失败规划 15 秒。仅保存三份短期原始回执，Actions API 合计 3,253 字节，保留 1 天。未查账户账单。三份大包仅直传 Release。

## 完整性与隔离验收

全部平台来自同一提交、运行和 attempt 2。云端完整下载核对三个包、五份更新清单并复核合并清单与摘要。本地比对原始回执、[合并清单](https://github.com/wolf3c/homer/releases/download/v0.2.17/release-manifest.json)、[SHA256SUMS](https://github.com/wolf3c/homer/releases/download/v0.2.17/SHA256SUMS)、平台清单和附件元数据，版本、build、签名类型、服务地址、来源和包摘要一致。

| 平台 | 短期回执 ID | 固定下载 |
| --- | --- | --- |
| Apple 芯片 macOS 27+ | 17830472463 | [Homer-mac-arm64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.17/Homer-mac-arm64.zip) |
| Intel macOS 13+ | 17830864009 | [Homer-mac-x64.zip](https://github.com/wolf3c/homer/releases/download/v0.2.17/Homer-mac-x64.zip) |
| Windows 11 x64 | 17829952249 | [Homer-windows-x64.exe](https://github.com/wolf3c/homer/releases/download/v0.2.17/Homer-windows-x64.exe) |

Apple 芯片 macOS 27.3 真机完整下载 ZIP，核对 SHA-256、更新清单 SHA-512 和 ZIP 完整性。给下载副本加隔离属性并解压，严格深度验签、公证票据、Gatekeeper、系统分发检查均通过。核对包内版本、来源、服务地址、Node 22.22.0、Codex 0.180.0 和随包许可文件。上版副本在受限环境验签时系统接口报内部错误，允许系统验签后通过，未关闭校验。

基于项目 Electron 专项构造独立临时用例，使用模拟账号、合成引擎和隔离资料。v0.2.16 初次发送进入队列后等待超时。补齐模拟引擎功能列表和策略要求回执后，新资料上消息发送及附件字节核验通过，保留停机快照。未修改签名包。v0.2.17 四项通过：

- 未登录发送返回 HTTP 409。
- 首启后发送、读取上传附件、退出并冷启后恢复。
- 从 v0.2.16 隔离换包后读取原会话和附件，再发消息并冷启确认新旧消息保留。退出时检查锁及 lease 释放。
- 在长回复中向上滚动，再追加另一条合成回复。首次点击回到离开时的 2559.5 px，距底 3015.5 px，第二次点击距底 0 px。

未安装或重启日常实例。未实测 Intel Mac 和 Windows、真实账号及模型、原生自动升级、真实系统授权与睡眠唤醒、日常资料迁移回退。

## 公开分发

14:42:16 公开同一 [Release 497003993](https://github.com/wolf3c/homer/releases/tag/v0.2.17)，[Latest](https://github.com/wolf3c/homer/releases/latest) 从 v0.2.16（496943488）切至 v0.2.17。发布前已匿名保存原 Latest 完整基线，临近发布匿名 API 返回 403 且剩余额度为零，改用已认证 API 比对原基线及草稿。发布后通过已认证 API 核对固定标签及 Latest 的 ID、正式状态、双语正文、13 个附件的名称、ID、大小与摘要。匿名下载逐个核对固定标签与 Latest 入口，三包均返回 206，前 1 KiB、范围总长、文件名正确，十份小附件均完整下载验摘要。

首次匿名请求 Latest 详情页返回旧版，响应 Date 为发布前的 14:41:41。14:43:15–16 对相同 URL 用浏览器导航及 HTML 请求均跳转至新版并返回 200，通用请求当时仍见旧缓存。14:44:33 通用请求也已跳转至新版，14:44:59 完整复核两个页面和 26 条下载链接通过。未重复发布。

### v0.2.17 附件基线

| 文件 | ID | 字节 | SHA-256 |
| --- | ---: | ---: | --- |
| Homer-mac-arm64.zip | 938955281 | 498936784 | `eb832af8a8693570e65d3b02e7a8c371122fa396711cda106ec4e827667c9d35` |
| Homer-mac-x64.zip | 939015957 | 470609124 | `c2566cdaf6a3ce30448ea11f4c7d1b02782dbf580f1cf08f1fb12c081c1d4486` |
| Homer-windows-x64.exe | 938958307 | 332627501 | `49bb38fb3d9e33018b000eabc8bffc2cbb4d3455bab650eb9d1e5dcdb1c55f89` |
| RELEASES-darwin-arm64.json | 938958213 | 319 | `d23971af1747a38e7f10a0387d42c5e7095e077acc49f407cff7f2dfb32d5183` |
| RELEASES-darwin-x64.json | 939018600 | 317 | `f89b97d4ac15b990c5729b5b46d49ece9494b5505096e40a51882171f47b5eff` |
| SHA256SUMS | 939024030 | 691 | `80cebc0cb5a506603f621463951970d7256874d4a657b6c55d6f8b93670fc1d2` |
| latest-arm64-mac.yml | 938958124 | 318 | `43bd60442de666a6f41bed3c6d18789b3a91d348a4272ad5e1a7586d0c669710` |
| latest-x64-mac.yml | 939018525 | 316 | `4025301d9b3a985c2521510d759cbbad8e71d9d12cd659e4010f3f08bd0cf28d` |
| latest.yml | 938959060 | 484 | `a97d81d67e0365e1247a869bbcef5bffea5b57d03758c3f7577f8b56a3f6a31e` |
| release-manifest-macos-arm64.json | 938958301 | 1249 | `e83a7502afb59a335e59f31558898ebb36c50cf4184c544243a11467b1b8273a` |
| release-manifest-macos-x64.json | 939018688 | 1229 | `7e653b79ba426af91e87a3fbebfd04bf7a516c73e27fac3252fb49c19a08e598` |
| release-manifest-windows-x64.json | 938959149 | 961 | `c309d5e23356901e45da1d0d07dd681b4168dd497ed99473bbbb837db1eccc0c` |
| release-manifest.json | 939024111 | 3237 | `8256e70e121075674a8409459d6ac115861387580501f99c825617d7af8e59ad` |

### v0.2.16 附件基线

| 文件 | ID | 字节 | SHA-256 |
| --- | ---: | ---: | --- |
| Homer-mac-arm64.zip | 938593374 | 498934885 | `c03024fb61dbf0579d41cb19c2138fad5b0f34c7fbcbb09a74022e5b64d47434` |
| Homer-mac-x64.zip | 938664827 | 470607258 | `bc6a01def06ff05bc7aa3769e5d0ebefa39ea02a45217415fe161d7e0841b646` |
| Homer-windows-x64.exe | 938706006 | 332635886 | `cb069c9ac4613c3e1415146d189e7602102d6d2cd7b56680a6bba4b20ab0dd25` |
| RELEASES-darwin-arm64.json | 938595344 | 319 | `4bfbb48b8e6d43c9d0b45caa5eae76956d234de900b071e2663f883887c14383` |
| RELEASES-darwin-x64.json | 938666867 | 317 | `94289664a373b7fe629a5ee36fd4e5f6a153b70f6912081354e5e18a29ca3598` |
| SHA256SUMS | 938709936 | 691 | `78fc67380d2915b68594038fbba388eadcb12e9b80712d522bf341c3abbaee52` |
| latest-arm64-mac.yml | 938595246 | 318 | `e715b5fb76cbaf4d8ac158bb4882595369a10a1e8388bc26c91d5ab2f4cd4836` |
| latest-x64-mac.yml | 938666794 | 316 | `5af8ad4dd9a35ab3177568acf88ed153f09fe1c8d68ed3178e3cbd8738ad555e` |
| latest.yml | 938707133 | 484 | `2678be3227e1a982a32644e8c91324b40b86bf2495d15e5da0b873e55882dd1a` |
| release-manifest-macos-arm64.json | 938595488 | 1249 | `8974548299cf3df83805ee8f1c59de41b420cc71f9f73ae0bc61fb2abbfab1c5` |
| release-manifest-macos-x64.json | 938666958 | 1229 | `d7bf0428f16d7722364964c5f497d83359d2e9aac60af93898dd70d9b710b0c9` |
| release-manifest-windows-x64.json | 938707215 | 961 | `56110a21ca4a2bc65feda434f024c805fda3f32dd86fa023a098a8b16aeeb6ae` |
| release-manifest.json | 938710030 | 3237 | `3e30f49ee1061aafa0754d42e1846c7da657e6166cbf0186d674518ce6e8780f` |

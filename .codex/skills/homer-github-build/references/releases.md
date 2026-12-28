# Homer GitHub Releases 分发

准备分发、管理版本或获准发布时读取。默认发行路径是云端汇总上传草稿，验收后公开同一份附件、设为 Latest 并核验。用户明确限制发布范围时执行对应分支。下面命令按当前场景选用。

## 仓库、版本与文件名

本节及后文的构建、签名和 Release 命令针对桌面发行；移动端只在下方维护下载入口约定，不将桌面版本号、构建矩阵或 Latest 规则套用到移动端。

- 桌面版使用现有公开仓库 `wolf3c/homer` 的 GitHub Releases 分发，官网和 README 只提供下载入口。不新建分发仓库、下载服务、OSS 镜像、跳转接口或版本查询接口，不恢复 `models.super-tree.com` 的 Homer 下载入口；不为分发改变仓库可见性或扩大源码公开范围。以下命令中的 `OWNER/REPO` 均替换为 `wolf3c/homer`。
- 从目标源码提交的根 `package.json.version` 读取产品版本，与打包回执 `version`、安装包内部版本核对。正式标签采用 `vVERSION`；预发布采用如 `v1.2.0-rc.1`，对应产品版本也须一致。构建号是独立字段；正式构建必须以 `--build-number` 明确指定正整数，并事先核对已发行及已安装版本，确保递增。三平台同版使用同一构建号；同一 SHA 重跑保持原构建号，attempt 不是产品版本。候选包继续按提交历史计数。需要改版本时，先在授权范围内更新源码并重新构建、验收，不能只给旧包换标签。
- 同源码仓库发布时，远端标签解析到的实际 commit 必须等于构建 `gitSha`（annotated tag 要解引用到 commit）。创建或推送标签需在授权范围内；缺少标签时停止，不让 `gh release create` 自动从默认分支创建。禁止移动已发布标签或用不同字节覆盖已发布同版本附件；修复使用新版本，保留旧版固定链接供回退。
- 稳定附件名为 `Homer-mac-arm64.zip`、`Homer-mac-x64.zip`、`Homer-windows-x64.exe`；版本位于标签中，不在附件名重复。每个 Mac 架构同时提供 `latest-{arch}-mac.yml` 和 `RELEASES-darwin-{arch}.json`。新版通过 `files[0].url` 读取固定标签下的对应 ZIP，清单记录该 ZIP 的大小和用于下载校验的 SHA-512。旧客户端继续从 Forge JSON 的 `updateTo.url` 获取同一 ZIP。Windows 原生清单名为 `latest.yml`，指向同标签的 `Homer-windows-x64.exe`，保留真实 SHA-512 和大小。
- 草稿上传由 `scripts/github-release-draft.mjs` 核对原始回执、流式计算包摘要，使用固定名上传原字节，不解包、重打包或修改签名包。平台脱敏清单保留来源与摘要供合并；最终生成 `SHA256SUMS` 和 `release-manifest.json`，记录版本、build、源码 SHA、run / attempt、包名映射、字节数、SHA-256、签名及最低系统。Release 不上传含绝对路径的原始回执、凭据、用户数据或日志。

## 固定下载链接

本节统一维护下载入口，其他文档引用对应小节，不另建分发方案。每次以实际公开的 Release 为准；地址格式本身不能证明附件已发布或可用。

### 桌面端

官网与中英文 README 共用下表。`TAG` 为已发布标签，`ASSET` 必须与附件名大小写和后缀完全一致；URL 路径段按需编码。使用 GitHub 公布的链接，不保存其跳转后的临时存储 URL。

| 用途 | URL 格式 |
| --- | --- |
| 最新正式版页面，用户选择平台 | `https://github.com/wolf3c/homer/releases/latest` |
| 最新正式版 Mac ARM ZIP 直链 | `https://github.com/wolf3c/homer/releases/latest/download/Homer-mac-arm64.zip` |
| 最新正式版 Mac Intel ZIP 直链 | `https://github.com/wolf3c/homer/releases/latest/download/Homer-mac-x64.zip` |
| 最新正式版 Windows NSIS 安装器直链 | `https://github.com/wolf3c/homer/releases/latest/download/Homer-windows-x64.exe` |
| Mac ARM／Intel 新版原生更新清单 | `https://github.com/wolf3c/homer/releases/latest/download/latest-arm64-mac.yml` ／ `latest-x64-mac.yml`（同目录） |
| Mac ARM／Intel 旧版原生更新清单（过渡） | `https://github.com/wolf3c/homer/releases/latest/download/RELEASES-darwin-arm64.json` ／ `RELEASES-darwin-x64.json`（同目录） |
| Windows 原生更新清单 | `https://github.com/wolf3c/homer/releases/latest/download/latest.yml` |
| 固定版本页面 | `https://github.com/wolf3c/homer/releases/tag/TAG` |
| 固定版本附件，用于验收、复现和回退 | `https://github.com/wolf3c/homer/releases/download/TAG/ASSET` |

桌面正式发版将本次新版本设为 Latest。切换前须具备官网和 README 所列全部平台的固定名安装包、更新清单及摘要／分发清单，并通过完整性校验。缺附件时停止分发并排查。移动版明确使用 `--latest=false`，预发布版同时设置 `prerelease=true`。

桌面客户端从 Latest 读取更新清单，切换会将新版本提供给自动更新。按实际覆盖记录来源兼容、最终固定标签下载地址、适用签名、安全停止和资料保留测试，列出未运行的原生升级范围。发现已知更新或资料兼容故障时先停止受影响操作并报告。Mac 更新清单指向对应架构的固定标签 ZIP。Windows 未签名正式包保留 `latest.yml`，客户端按既有条件复核安装包大小和 SHA-512。客户端的[安全停止与重启](../../../../docs/desktop-app-update.md#6-安全停止后才重启)及[完整性与恢复门槛](../../../../docs/desktop-app-update.md#7-真实性完整性与恢复门槛)继续适用。

接入范围与顺序：

- 官网 `https://super-tree.com/homer` 沿用现有“下载桌面版”和系统识别，提供手动选择其他平台的入口；macOS 区分 Apple 芯片与 Intel，不能仅凭识别为 macOS 就默认下载 ARM 包。无法确定架构时让用户选择；手机或未知系统保留通用桌面下载入口。
- `README.md`、`README.zh-CN.md` 及官网下载入口固定使用桌面 Latest；详情跳到 Latest 页面，去掉写死的版本/build。保留旧 Latest 时，这些入口继续交付旧版，新测试版只用固定标签链接，不为每版改 README 或官网。
- 首次接入 Latest 入口需获准部署官网一次；之后常规发版仅核验 GitHub，无需交接 Yezi2、复制 feed 或再次部署。只有官网自身确需改动或旧客户端过渡时使用后文交接流程。
- Intel Mac 和 Windows 使用本节列出的固定附件名。Linux amd64 `.deb` 当前通过 Actions artifact 交付候选，Release 草稿、Latest、官网及 README 的 Linux 下载入口与 Linux 自动更新均待接入。候选构建与验收见 [Linux 桌面候选](../SKILL.md#linux-桌面候选)。既有本地包不能代替最新已审查源码的发行候选。

### 移动端

官网及桌面下载二维码共用固定地址：`https://super-tree.com/homer/app`；新版安卓 App 的更新按钮直接打开校验后的 APK，iOS 更新按钮保持原官网入口。复用最新官网首页的移动下载区域，不新增页面服务、跳转接口或分发仓库。

| 入口 | 接入约定 |
| --- | --- |
| Homer 官网首页 | 在跨设备区域提供“下载手机 App”，进入该固定区域，分别展示 Android 与 iOS 的安装入口和实际可用状态。 |
| 桌面 Homer「设置 → 移动设备」 | 提供“下载手机 App”按钮及编码同一固定地址的下载二维码。明确标注“下载安装”和“添加设备/扫码配对”，安装 App 后再按现有流程配对；下载码不含配对凭据。 |

固定的是官网地址及下载二维码，页面内的平台链接随正式发行更新：

- Android：使用现有 `wolf3c/homer` Releases 中已发布并验收的正式签名 APK，页面引用固定版本附件地址。移动 Release 使用不与桌面冲突的独立标签并保留移动端版本/build 序列，不覆盖旧附件，不设置为桌面 Latest，也不使用桌面的 `/releases/latest/download/…` 作为 APK 地址。APK 公开并验收后，按授权更新 Homer 的 `mobile/android-releases.json`，由 `https://raw.githubusercontent.com/wolf3c/homer/main/mobile/android-releases.json` 提供给安卓 App 及官网安卓入口。首次采用官网读取代码需单独部署；此后每版只更新 GitHub 清单，不逐版部署官网。iOS 和旧版安卓过渡数据仍保留在 Yezi2 原 JSON；不将旧记录回退为新版安卓来源，无需修改下载二维码。
- iOS：指向原 Homer AI 应用的固定 App Store 页面，仅在该页面实际可获取安装包后开放；上传、审核中不等于可下载。Android 与 iOS 独立展示状态，不要求两端同步发版。
- 首次接入前核对真实下载/商店状态；未发布的平台显示“准备中”，不提供失效链接。后续更新保留旧可用入口，待新包校验通过再切换。需验证两个入口定位到同一区域、下载二维码可打开正确页面、Android 下载摘要一致、iOS 指向原应用；不重复 TURN 长测。

执行阶段以用户当前授权为准；准备授权本身不包含上传或发布。Android/iOS 打包、签名、安装与上线复用 [homer-mobile-release](../../homer-mobile-release/SKILL.md)。新版提示行为与验证维护在 [既有实现文档](../../../../docs/mobile-app-update-notice.md)；本流程不新增另一套版本查询、轮询、自动更新或强制升级机制。

## 发布前验收

发布前核对来源、完整性、签名及本次要求的产品验收。失败、跳过与未运行分别记录，工作流成功只证明实际运行的步骤。

1. **来源与完整性**：所有承诺平台来自同一已审查源码 SHA，分别核对其完整 run ID / attempt 与请求平台集合；同一运行不能混用旧 attempt。包的版本、构建号、来源和哈希符合原始回执。若正式签名 / 公证另行改变了包字节，使用该获准流程产生的最终回执与哈希，并对最终包重新验收，不沿用候选包校验值。
2. **安装与运行**：对本次实际分发的每个平台，在其承诺系统 / 架构上验收首次安装、首次启动、登录、任务、文件与图片、重启、升级后数据保留及卸载行为。媒体、手机通信和系统权限按承诺功能单独选择专项。产品隔离验收使用独立测试目录 / 账号；日常安装需本轮另行授权，按[安装步骤](../SKILL.md#另行获准的本机安装)操作。本机手动安装与隔离验收、原生自动升级分别记证据；没有目标环境证据的平台不标记通过。
3. **签名与系统信任**：Mac 正式分发验证 Developer ID、公证、stapling 及真实下载后的 Gatekeeper 路径。Windows 当前按用户选择分发未签名 NSIS，须明确未签名及一次手动安装基线，验收双阶段完整性检查、确认后安装和原数据保留；签名路径继续验证发布者，不可把未签名包称为已签名。
4. **公开内容与附件集合**：公开包不含本机路径配置、凭据或个人数据；第三方许可证 / notices 随包保留。发行说明列出更新、最低系统、架构、安装方法、已知限制及回退版本。固定名附件、`SHA256SUMS` 和分发清单齐全，哈希对应最终字节；单个附件须小于 GitHub 当前的 2 GiB 上限。临时 Actions 产物不是长期用户下载入口。
5. **更新说明**。按[更新说明检查](#每次桌面正式发行的更新说明)逐条核对中英文草稿，再公开 Release。

正式发版包含 Latest 授权。将已验证的同一 Release 公开并设为 Latest，随后核验两个入口。原生升级按实际结果报告，未运行的范围列为未验。

验收记录保存到正常 `docs/`，记录日期、版本、来源、证据及未覆盖项；操作临时文件留在上述 scratch。公开材料仅保留非敏感字段。

### 每次桌面正式发行的更新说明

每个正式桌面版的 GitHub Release 正文是完整用户更新日志的唯一维护处。动笔前先打开 [Cindy v0.1.137](https://github.com/makecindy/cindy/releases/tag/v0.1.137)，查看标题和正文如何说明用户场景。再以上一已公开的桌面正式标签为基线，对照实际构建所用的固定 SHA 和验收记录，筛选已核实且用户能感知的变化。

正文先写中文「更新说明」，再写对应英文 “What’s new”。按用户场景合并同类改动，提交列表仅供核对。标题直接说用户何时能做什么，正文用一小段交代从哪里进入、具体怎么操作，必要时说明前后差别。篇幅和条目数随实际改动调整。

正文按“用户可感知的收益 → 常见问题修复 → 维护细节”排序：先展示常用任务有什么改善，权限继承、配置目录、引擎版本等通常合并到末尾“其他调整”或技术记录。将实现术语改成白话，并不自动构成值得优先展示的用户价值；收益不明确的改动不硬凑卖点。已知升级或资料兼容故障仍在正文前明确提醒，不因收益优先而后置。

写作时把每条技术变化转成“谁在什么情况下，能做什么／原来遇到什么问题，现在如何处理”。例如“精简审批上下文”“对齐推理强度”“使用系统 HOME”“原生会话连续性”只说明实现；需要解释对应的实际操作和变化。`HOME`、Code Mode Only、owner、feed、Latest、内部角色名及依赖版本等，只有用户操作确实需要时才在正文解释，否则放到末尾技术记录。不能为了通俗，凭空承诺更快、更稳定、不丢上下文或无损升级；没有可核实用户影响的维护项可以只留在技术记录。

写法示例（仍须核对对应版本事实）：有相应证据时，“切换模型后，接着处理原来的任务”比“原生会话连续性”更能说明用户收益。“恢复会话时读取明确配置的权限”适合作为其他调整，不因措辞通俗就排在首项。不要把“修复唤醒任务登记”扩写成“合盖后任务都能自动完成”。

系统要求、安装方式、签名和已知限制用中英文单独说明；将验收结论翻译成对用户的影响与建议，明确受影响版本和操作。已知升级或启动失败须优先说明是否应升级及已验证的处理方式，不能仅写“未验收”，也不能淹没在构建日志中。构建号、源码标识、校验文件及详细平台验证记录放在用户说明之后。

草稿写好后，逐条回查实际构建的固定 SHA 和对应验收记录，确认功能仍在，入口、操作和适用平台都与正文一致。按发版源码更新已改动的名称和入口，删去已移除的功能，明确未覆盖的验收范围。例如 v0.1.19 的图片 Preview 最终按面板宽度显示，候选阶段的手动缩放已移除，应从更新说明删去。

发布前以普通用户视角重读。只看标题能否知道改了什么？读正文能否知道何时会遇到、从哪里进入、怎样使用或有什么不同？对应英文保持相同事实、限制和操作建议。中英文都可在场景标题和重要提醒里适量使用 emoji，方便扫读。正文段落少用 emoji。逐条通过后才公开 Release。

草稿阶段拟好并核对双语正文，公开前确认它与固定标签、附件、实际验收一致；公开后读取该固定标签 Release，核对正文、状态和附件集合。仅获准构建时只在本地准备，不创建或更新草稿；获准草稿时可更新该草稿。编辑已公开 Release 必须有相应授权。不得因补写说明而更改标签、附件或 Latest。

## 云端汇总上传草稿

获准创建草稿及上传后，调用桌面工作流并传 `upload_release_draft=true`（默认）。仅构建时显式设为 `false`，避免将默认值当作额外授权。创建标签属于单独的远端写操作；工作流只接受已经存在且解析到 `expected_sha` 的标签，不自动创建或移动。

1. 规划阶段在安装依赖前校验版本、build、源码 SHA、远端标签及同标签 Release 的唯一性。创建或核定唯一空草稿，按 ID 回读正文，要求 `Source: SHA`、`Build: BUILD` 各一行、依次出现且与本次一致。确认后将 Release ID 和当前 attempt 交给汇总任务。已有任何附件或已公开时停止。
2. `desktop-three` 三个平台并行，各自按签名策略构建。`stage` 在原生 runner 核对回执、原包及更新清单，只暂存固定名原包、修正过 URL 的原生更新清单及脱敏平台清单。`desktop-stage-TARGET-SHA-RUN_ID-ATTEMPT` 和独立的 `desktop-receipt-TARGET-SHA-ATTEMPT` 各保留 1 天。构建 job 仅有仓库读取权限。任何平台构建、暂存或回执上传失败均跳过汇总，不写草稿附件。
3. 仅当全部请求平台成功，`verify-draft` 才从当前 run 下载本次 SHA / attempt 的暂存文件，在写入前核对计划、全部平台和文件集合、来源、字节数及 SHA-256。统一上传至同一草稿后，逐字节比对远端平台清单和本轮暂存原件，缺失或不一致即停止。对照清单完整流式回下载并核验大小和 SHA-256，再生成并复核 `SHA256SUMS` 和 `release-manifest.json`。默认三平台 13 个附件，双架构 Sparkle 为 15 个。Windows latest.yml 与四份 Mac 清单均进入摘要和下载验证。仅规划和汇总 job 使用临时 `GITHUB_TOKEN` 写草稿。
4. 只为指定平台从草稿下载并完成本次产品验收。补齐发行说明后公开同一 Release，并按正式发版或本次明确限制核验固定标签和 Latest。

公开仓库的 [Actions artifact](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) 可被已登录且有读权限的人下载，哪怕草稿未公开或其他平台失败。准备时说明这项可见性，并按各平台实际包大小评估单轮临时存储和重试的重叠占用。只从草稿取验收包。

同标签工作流按 [GitHub 默认并发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) 只保留一个等待项。新请求替换旧等待项，不取消进行中的运行。失败或缺平台时保留草稿，不自动公开。构建失败后须确认运行结束、标签未变、草稿唯一且无附件，再按授权整轮重试。汇总上传逐件写入，失败可能留下部分附件。已有附件（含 starter）时保留现场，不重跑、不覆盖、不删除。仅原计划内完整且字节数和摘要一致的平台附件集合可复用。换 SHA、build 或 attempt 不能混入原草稿；先核对已有结果，再按授权处理失败草稿或使用新版本，不能盲目整轮重跑。

## 手工上传备用路径与公开发布

先核对发布授权涵盖的仓库、标签、附件和发行类型。正式发版包含 Latest，无需单独确认。确认远端标签及 Release 状态。已有草稿时复用已验收附件，已有正式 Release 时只处理本次明确要求的状态。请求结果不明时先查询，确认缺失才补传。草稿不完整时保留草稿并报告。

只有已有包、旧工作流或关闭草稿上传时才使用下面的手工上传备用路径。将已核验原包仅重命名外层文件放入 `.codex/scratch/github-build/releases/TAG/`，准备脱敏分发清单和摘要；禁止解包重打包。示例针对 Mac ARM；实际平台清单以本次请求为准，显式列出文件，不上传整个 scratch。

```sh
gh release create TAG --repo OWNER/REPO --verify-tag --draft --latest=false --title "Homer VERSION" --notes-file .codex/scratch/github-build/releases/TAG/release-notes.md
gh release upload TAG --repo OWNER/REPO .codex/scratch/github-build/releases/TAG/Homer-mac-arm64.zip .codex/scratch/github-build/releases/TAG/SHA256SUMS .codex/scratch/github-build/releases/TAG/release-manifest.json
gh release view TAG --repo OWNER/REPO --json tagName,isDraft,isPrerelease,assets,url
gh release download TAG --repo OWNER/REPO --dir .codex/scratch/github-build/releases/TAG/draft-verification --pattern Homer-mac-arm64.zip --pattern SHA256SUMS --pattern release-manifest.json
```

手工上传须回下载比较字节数及 SHA-256；汇总上传已由 `verify-draft` 完成这一步，无需全平台重复下载到本机。两条路径都要确认附件集合、说明、标签及产品验收记录。发布前保留本次已完整校验的 Release ID / 标签、附件 ID、大小及 SHA-256。另在未登录状态记录原 Latest 的 Release ID / 标签及各附件的同类元数据，作为保留原 Latest 时的比较基线。紧邻发布前复核，发生变化先核对原因。

若原 Latest 不存在，从公开版本列表确认仓库可访问且没有已发布的正式版。单个 404、鉴权失败、限流或网络错误不足以证明原 Latest 不存在。发布检查通过后，桌面正式版使用：

```sh
gh release edit TAG --repo OWNER/REPO --verify-tag --draft=false --prerelease=false --latest
```

用户明确要求仅公开固定标签或保留原 Latest 时使用第一条。预发布使用第二条。

```sh
gh release edit TAG --repo OWNER/REPO --verify-tag --draft=false --prerelease=false --latest=false
gh release edit TAG --repo OWNER/REPO --verify-tag --draft=false --prerelease --latest=false
```

本次仅授权准备、构建或草稿时，在该阶段结束。宿主审批继续有效。

## 发布后的分支验收

匿名 API 限流时保留已取得的匿名基线，可用已认证 API 复核公开状态和附件元数据，页面及下载仍须匿名验收。若 Latest 页面跳转旧版，比对响应 Date 和 Location，用浏览器的 `Accept: text/html` 复查原 URL，并分别核对 API 和各下载入口。记录缓存差异，不重复发布。

默认复用同一 Release 在发布前的完整下载校验（云端 `verify-draft` 或手工回下载），发布后按以下步骤做匿名核验。

1. 核对固定标签版本页的公开状态及正式 / 预发布标记。用公开 Release API 核对 Release ID、标签及完整附件集合。逐项比对附件名称、ID、大小和 `digest`，与发布前的基线一致才复用完整 SHA-256 证据。
2. 对每个承诺平台的固定标签直链发匿名 GET，最多请求起始 1 KiB（`Range: bytes=0-1023`，较小附件的末尾按已知大小截断）。跟随 HTTPS 重定向，核对文件名、`206`、`Content-Range` 的起止位置及总大小、实际收到的样本长度。读响应体前确认 `206`，并限制读取大小。服务器忽略 Range 时中止抽查并排查，单凭 HEAD 或跳转不能判定通过。
3. 完整下载并比对 `SHA256SUMS`、`release-manifest.json` 和适用的更新清单，再按下表核验 Latest。

完整校验证据缺失、附件 ID / 大小 / 摘要变化，或公开下载异常需要排查时，按受影响附件补做完整下载并与预期 SHA-256 比对。出现不一致时先定位原因，不能用重算结果覆盖基线。用户明确要求发布后全量复核时按其要求执行。记录发布前的完整 SHA-256 校验和发布后的匿名抽查各自结果。

| 本次发布方式 | Latest 的验收标准 |
| --- | --- |
| 桌面正式版（默认） | Latest 的 Release ID / 标签须为本次版本。对照附件基线并匿名抽查各平台 Latest 直链，确认跳转至对应固定标签，更新清单与已校验附件一致。 |
| 未切换 Latest，且发布前已有 Latest（正式版或预发布均适用） | Latest 的 Release ID / 标签须保持发布前基线；按原 Latest 的附件基线比对公开元数据，并匿名抽查其已有下载入口。每条 Latest 直链须跳转到原附件的固定标签 URL。本次包只通过本次固定标签链接验收和交付。 |
| 首次只有预发布版，发布前已确认无 Latest | 确认本次为已公开预发布、没有正式版，Latest 继续不存在；Latest 页面 / 直链返回 404 属预期，不要求下载成功。本次固定标签直链仍按上文核验，不能把该处 404 豁免应用到本次包。 |

无法取得发布前基线、状态不明确、原 Latest 意外改变，或任何实际附件缺失 / 哈希不符时，保留未验收状态并定位，不通过擅自切换 Latest、重发或覆盖附件来迎合检查。只有本次固定标签下载与所选 Latest 分支都通过，才报告分发验收通过；未切换时明确说明 Latest 仍为旧版，首次只有预发布版时只交付固定标签链接，不宣传“最新版正式下载”。

保留 GitHub 标准下载 URL，不保存跳转后的临时地址或输出鉴权值。在 `docs/` 留下版本、源码与标签映射、附件名 / 哈希、原 Latest 基线（或确认不存在的依据）、本次切换决策、分支验收结果和下载链接。失败时明确区分“Release 已发布”和“分发验收通过”。

发现已发布问题时保留原包和证据，说明受影响版本。需要把 Latest 指回已验收旧版、修改公开说明或撤回发行时，按用户授权执行；不擅自删 Release、删包或移动标签。包字节修复仍走新版本流程。回退前核对仍在使用的 YAML 清单。Sparkle 首次正式发行后，Latest 的目标版本必须同时提供可匿名读取的 `sparkle-arm64.xml` 和 `sparkle-x64.xml`。回指缺少任一 appcast 的旧版会使对应架构的 Sparkle 客户端失去自动和手动检查入口。没有同时满足现行清单合同的已验收回退目标时，保留现有入口并准备新版本修复。切换 Latest 只能影响后续检查，已下载或暂存的更新及用户资料回退另行验收。

## Yezi2 配置交接与上线核验

常规发版只补齐 Homer 的发行记录并核验 GitHub Latest，不创建 Yezi2 聊天或修改官网。只有官网功能、系统支持／安装提示确需改变，或另获准一次性旧官网 feed 过渡时，才交接以下必要内容：

- 版本、build、标签、源码 SHA，以及本次选择的 Latest 策略。
- 已发布平台的附件名、标准下载 URL、字节数与 SHA-256、最低系统、签名状态和已知限制；未发布的平台不提供下载入口。
- 在发行记录和 Yezi2 交接中写明安装方式及旧资料限制。官网是否展示提示、展示什么文案，以用户对该版本的最新决定为准。
- 仅旧客户端过渡涉及官网 feed：列明原路径、最终清单与固定标签包、启用来源和已完成的原生验收。Mac v0.1.8 及以前仍内置旧官网 URL，新源码不会自动迁移它们；未获授权则保留原 handler／字节，通过手动安装新版过渡。旧未签名 Windows 需手动安装支持更新版本一次，不新增 Windows 官网 feed 或桥接服务。

确需交接且本轮允许创建聊天时，每个新发行版本在 Yezi2 项目新建独立聊天，例如「Homer vVERSION 官网下载接入」，不恢复跨版本旧长聊天。同版本已有目标时复用并记录标识；用户本轮指定目标或禁止新建时以该指令为准。

新聊天只接收本次发行记录路径、上列已核验的发行信息、本轮授权与禁止动作、受影响配置及完成标准，不搬运旧聊天记录或历史授权。产品与配置事实以当前仓库文件为准，发现并行改动先核对归属并保留。主聊天跟进到可审阅改动及下方本地验收结果；需要额外授权时，由主聊天汇总具体范围向用户确认。

既定交接授权仅用于上述实际需要改动的官网范围及本地验收；生产部署、提交推送、旧 feed 切换和 GitHub Latest 变更仍按本轮各自授权处理，不从旧聊天继承。用户明确限制本次不交接或不新建时不创建聊天，也不发送任务。

本地验收完成最小相关检查，在中英文桌面及 390px 视口渲染三平台 Latest 下载、发行详情链接、系统要求及安装提示；无固定版本/build 副本，Mac 架构无法识别时让用户选择。旧 feed 过渡另核对清单、标签、架构及原生升级证据。保留移动端配置和其他任务改动。

已获准部署时，沿用 Yezi2 的发布流程，上线后核验本次接入项：

1. 打开实际线上首页，确认 Latest 链接、详情入口、系统要求和安装提示；不凭初始 HTML 缺少文字判定客户端渲染失败。跟随三平台重定向核对桌面 Latest 的实际附件，不误用移动版。
2. 仅本次获准变更旧 feed 时，匿名请求 `/homer/updates/stable/darwin-{arm64,x64}/RELEASES.json`，核对状态、JSON MIME、原文、版本和同架构固定标签 URL；`200 text/html` 或 SPA 回退不能算通过。
3. 仅旧 feed 过渡检查官网 no-store、缺失 404 和 CDN 传播；GitHub Latest 的常规分发检查复用前文流程，不要求每版更新官网清单。

分别记录 Release 分发、Yezi2 本地配置与验收、网站部署和线上核验的状态。未部署或无法取得生产响应时明确剩余项。

## 官方依据

- [Release 下载链接](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)
- [Releases 权限与附件限制](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)
- [创建草稿及验证远端标签](https://cli.github.com/manual/gh_release_create)
- [发布及 Latest / prerelease 标记](https://cli.github.com/manual/gh_release_edit)
- [Latest 排除草稿和预发布版](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)
- [上传及覆盖附件的行为](https://cli.github.com/manual/gh_release_upload)

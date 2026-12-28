---
name: homer-github-build
description: 准备或执行 Homer 的 GitHub Actions 构建、Mac ARM 本机测试包验收、Linux amd64 .deb 候选打包及 GitHub Releases 正式分发，核对源码、平台、签名、版本及产物。不用于普通开发编译或开源许可评估。
---

# Homer GitHub 构建

**当前流程：**桌面正式发行采用云端构建、汇总上传草稿、完整下载校验和指定平台验收，再公开同一 Release。Mac 使用 Developer ID 签名及公证，Windows 使用未签名安装包。官网和桌面自动更新使用 GitHub Latest，常规发版无需部署官网。

在 Homer 仓库根目录工作。复用[构建准备说明](../../../docs/github-build-preparation.md)、[工作流维护模板](../../../packaging/github/homer-build.yml.template)和[平台规划入口](../../../scripts/github-build-plan.mjs)。`.github/workflows/homer-build.yml` 与模板同步。以 GitHub 与本地共用的 `main` 为源码主线，完整推送已提交内容，不按目录导出白名单或另建公开源码副本。隐私、凭据和内部运营材料保存在 Git 忽略的 `.codex/private/`，公开边界与历史整合记录见 [仓库公开与同步](../../../docs/repository-publication.md)。

## Mac ARM 本机测试包

- 明确请求 Mac ARM 本机测试包时，复用现有工作流，传 `kind=desktop`、`target=macos-arm64`、`upload_release_draft=false`，填写已核对的 `expected_sha`、与目标产品版本匹配的 `release_tag` 及正整数 `build_number`。`release_tag` 在此只用于打包，无需创建 Git 标签。仅交付 Actions artifact，不创建草稿、不上传 Release 附件、不公开发布或切换 Latest。
- 沿用正式应用 ID `app.homer.desktop`、`stable` 渠道及 GitHub Latest 更新源。测试包经 Actions 手动取包，正式版自动更新机制仍可能接续。复用下文的源码 SHA、run/attempt、包摘要和服务地址核验，以及 Mac Developer ID 签名、公证和系统信任验收。安装前保留上一份已验证的可回退包，核对是否已有原生更新暂存。
- 将测试包和对应回执下载到用户指定的本机路径，核对 ZIP 完整性及回执中的文件名、大小和 SHA-256，并完成下文的包核验。当前 workflow 将产物的自动保留期设为 1 天。确认本机包可用后即可删除远端包，无需等到自动到期或安装完成。
- 在有删除权限时，从原 run 的产物列表按 `desktop-macos-arm64-<SHA>-<attempt>` 核对唯一 artifact ID，通过 GitHub REST `DELETE /repos/{owner}/{repo}/actions/artifacts/{artifact_id}` 仅删除该包产物。细粒度令牌需 `Actions: write`，HTTP `204` 表示删除成功。保留本机已核验包，远端回执、其他产物、workflow run 和正式 Release 保持原样。结果不明时先查询原 run 的产物列表核对同一 ID，禁止盲目重放。无权限、失败或仍无法确认时，如实报告并交由自动到期清理。
- 本机测试包的构建与取包不授权安装或接管日常资料。获准安装后，复用「另行获准的本机安装」中的空闲确认、安全退出和停机备份，确认旧实例释放锁及后台职责后再启动，始终只有一个实例写入日常资料。核验原账号、历史、附件与任务，以及定时任务、渠道、手机、唤醒、快捷键和系统权限。回退前核对旧包对现有资料的兼容性和新版新增记录，无法无损回退时保留现有资料及备份。

## 默认入口与阶段推进

- 未指定其他范围而单独调用本 Skill 时，按正式桌面发行流程完成本地准备。默认 `kind=desktop`、`target=desktop-three`、汇总上传草稿，仅 Apple 芯片 Mac 做实机验收，沿用已确认的服务地址和系统基线。明确指定 Mac ARM 本机测试包或 Linux 桌面候选时，走对应的候选流程。用户明确要求只读咨询、检查、准备、维护 Skill 或其他构建范围时，以该请求为准，不执行未授权的构建或远端写操作。
- 未指定源码时，以本地最新已提交的 `main` 为候选，核对上版以来的完整发行差异并保留其他任务的未提交工作，不假设其他优化已经完成。没有指定版本时，已有未发行的产品版本优先作为候选，否则从上一桌面正式版推导下一补丁版本；build 核对已发行和可核对的已安装值后，取已核对最大值加一。检查标签占用与版本一致性后更新本地版本元数据和准备记录；存在冲突或缺少关键输入时先完成独立准备，再集中澄清，不猜测。
- 准备完成即给出可审阅的源码差异、版本/build、平台、服务地址、签名、验收范围及检查结果，并一次性确认尚缺授权的执行动作：提交、推送、创建标签、Mac 正式签名、公证、构建、草稿上传及相应验收。默认参数本身不构成这些动作的授权。本轮已明确授权的动作直接连续完成，不再要求用户重复说“开始构建”；不自动监控其他聊天或安排延时构建。
- 桌面发版止于分发验收。安装、替换、退出或重启日常 Homer 需用户本轮另行授权。未获授权时仅用独立资料验收，不等待日常实例空闲。
- 用户明确要求桌面正式发版时，授权包含公开同一 Release、将 Latest 指向本次新版本及分发验证，无需再次确认 Latest。满足本次构建、完整性校验和指定平台验收后连续推进。用户明确要求只到草稿、仅发布固定标签或保留原 Latest 时，按该范围执行。宿主审批继续有效。
- 将请求明确映射为 `kind=source`（源码编译）或 `kind=desktop`（桌面候选包）。源码 `dist/` 不是可安装桌面产品；用户要安装包时不能以源码编译产物替代。
- 平台范围优先沿用用户要求。系统最低版本、安装器格式或签名要求会改变交付而又未知时，先完成可独立进行的准备，再集中澄清。
- 仅构建时显式传 `upload_release_draft=false`。支持草稿上传的目标获准准备 Release 草稿或执行发行流程时传 `true`（工作流默认值），包含创建草稿和上传，不等于公开发布。commit、push、创建标签、正式签名、购买资源、公开发布及 Latest 变更仍须在当前授权范围内。

## Linux 桌面候选

- 用户明确要求打包 Linux 时，复用 `homer-build.yml`，选择 `kind=desktop`、`target=linux-x64`、`upload_release_draft=false` 和已核对的完整 `expected_sha`。构建矩阵使用 `ubuntu-24.04`。省略 `release_tag` 和 `build_number`，保留 `sparkle_updates=false`。版本取目标提交的 `package.json.version`，构建号取提交历史计数。获准构建时通过 Actions artifact 取包。Release 草稿、Latest 和 Linux 自动更新尚未接入。
- 从同一 run / attempt 下载 `desktop-linux-x64-<SHA>-<attempt>` 中的 `Homer-linux-amd64-VERSION.deb` 及对应 `.deb.sha256`，另取 `desktop-receipt-linux-x64-<SHA>-<attempt>` 中的 `desktop-build-result.json`。两个 artifact 均保留 1 天。按下文核对回执来源、文件名、大小与 SHA-256，再从 `.deb` 所在目录用 `sha256sum -c` 验证随包摘要。确认回执为 Linux x64，`preparation=false`、`publishable=false`，签名类型为 `unsigned Linux candidate`。
- 在隔离 Ubuntu 环境用 `dpkg-deb` 核对包内版本和 `Architecture: amd64`，完整解包后按解包目录中的 `opt/Homer/resources/desktop-manifest.json` 校验资源与可执行文件摘要，包含包内 AppArmor 配置。比对清单与回执中的 `gitSha`、版本、build 和服务地址，两处的服务地址均须与已确认的工作流构建参数一致。隔离安装与运行按 [Linux 方案的验收门槛](../../../docs/linux-desktop-support-plan.md#4-实施顺序和验收门槛) 执行，保留 Ubuntu 默认 AppArmor，分别记录 Chromium 沙箱和 Codex 受限命令结果。原生 GNOME Wayland 全链路、Xorg 基础回归、系统密钥环和数据升级回退仍是发行前验收项。

## 正式发版时并行判断移动端

桌面预检时同步评估 Android 和 iOS。按用户目标渠道，分别核实上次实际可安装的版本、build 和对应源码（含补丁），对比至本次已审查的目标提交。未首发时核对首发目标和候选。上传、TestFlight 与 App Store 正式可用分开记录。

- 检查原生壳、平台配置和依赖、配对及消息协议的新旧端兼容性，以及[随包内嵌的共享网页](../../../scripts/build-mobile-ui.mjs)。即使 `mobile/` 没变，`ui/` 的功能或修复也可能需要换包。按平台说明「需发／无需发／待核实」和依据。用户指定同步、目标功能需新包或旧端存在兼容问题时纳入相应平台。仅桌面变化且旧端兼容时无需发。基线或影响不明时列出缺口。
- 需要同步时立即调用 [homer-mobile-release](../homer-mobile-release/SKILL.md)，并行准备互不依赖的工作。用户明确要求一并发布且覆盖相应平台和阶段时，按已有授权继续构建、验收和分发，分别报告结果。仅桌面、测试包或只读请求不触发移动发行。签名、安装、商店提交、部署和额外费用逐项核对本轮授权，只确认缺项。移动端版本和两端 build 按移动流程管理，Android 独立标签不占桌面 Latest。

## 核对源码与入口

先核对 `origin` 仓库身份、当前分支、HEAD、工作区未提交改动及已有 `.github/workflows/`，再比较本地与远端主线的领先、落后和分叉情况。构建使用最新已审查的目标提交；有未同步提交时，按当前 commit / push 授权完整同步，随后回读远端 ref 并核对完整 SHA。未提交改动单独报告，保留其他任务的工作。

只读核对远端分支 SHA 与目标提交，并确保工作流固定 checkout 本次提交。记录仓库、ref、完整 SHA、目标平台及构建类型；提交标题或聊天中的“已 push”不能代替远端核对。

按本次目标核对平台规划入口、实际工作流和构建文件。准备说明中的历史适配表用于回查沿革。

- 源码编译：`.nvmrc`、根目录与 UI 的 `package.json` / 锁文件、构建脚本及工作流。Node 版本以仓库为准，不在 Skill 写死副本。
- 桌面包：额外检查 `scripts/build-desktop.mjs`、`scripts/prepare-desktop-dependencies.mjs`、`scripts/desktop-runtime.mjs`、`scripts/desktop-source.mjs`、Electron 配置及目标平台资源。核对 Node / Codex 归档、哈希、原生依赖、图片解码、凭据保存和子进程路径。
- Intel Mac：核对最低系统版本和 Swift 编译目标。现有 macOS 27 门槛不能直接用于 Intel；必须确定并验证可用的系统基线。

平台与 runner 以规划入口为准。桌面支持 `desktop-three`（两个 Mac 与 Windows）或单个平台，Linux 桌面单选 `linux-x64` 构建候选。桌面 `all` 和 Linux 草稿模式会在规划阶段失败。源码编译可选择单个平台或 `all`。

若目标平台尚不受支持，给出具体文件、失败路径及所需改动，不删除平台、完整性或权限校验来绕过。仅在用户已授权相应适配时实施；未就绪的平台保留未构建状态。

## 准备或启用工作流

仅首次启用前的准备任务将模板留在 `packaging/github/`，尚不创建 `.github/workflows/homer-build.yml`。工作流已存在时直接维护现有文件，并与模板保持同步。准备任务只做 YAML、路径和 Actions 引用等静态检查，不调用 workflow dispatch、安装依赖或运行可能编译的测试。

获准构建后，优先复用已有工作流。首次启用时，在授权范围内将模板放到 `.github/workflows/homer-build.yml`，并确保规划脚本和目标源码一起上传。没有 commit / push 授权时只准备文件并说明缺项，不擅自上传。

首次启用和每次调用前，只读检查：

1. 确认仓库身份、远端默认分支、Actions 可用及当前身份具有触发权限；不要假定默认分支叫 main。可用 `gh repo view OWNER/REPO --json defaultBranchRef` 查询。
2. 核对 `.github/workflows/homer-build.yml` 已在远端默认分支存在，包含 `workflow_dispatch`，且工作流未被禁用。GitHub 要求默认分支先注册该工作流；仅上传到候选分支不足以首次触发。用 GitHub 文件读取工具或 `gh api --method GET repos/OWNER/REPO/contents/.github/workflows/homer-build.yml -f ref=DEFAULT_BRANCH` 核对，缺失时报告需要上传到默认分支，不盲目 dispatch。
3. 将用户选定 ref 解析为完整 SHA，核对该提交也包含已审查的工作流、规划脚本及构建入口。只有满足这些前提才触发；`expected_sha` 必须传刚核对的完整 SHA。工作流会在规划阶段将它与 `github.sha` 比较，ref 漂移即失败，尚不安装项目依赖。

模板在依赖安装前核对 Node、架构和 Mac SDK，正式构建通过 `--distribution --release-tag TAG --build-number BUILD` 显式指定版本。Mac 签名与公证 Secrets 仅进入临时钥匙串并在结束时清理；Intel 显式设置最低 macOS 13，ARM 为 macOS 27。Windows 当前传 `--unsigned-windows`，仅跳过代码签名；正式包仍封存显式未签名的 app-update.yml，生成原生 latest.yml 并参与草稿校验。SDK 可编译不等于目标设备验收通过。

桌面构建必须显式同时传入 `--website-origin`、`--gateway-origin`，沿用本次确认的服务地址；缺少任一项应由构建入口拒绝，不省略参数或绕过校验。

工作流保持手动触发、固定源码及 Actions SHA。同标签默认只保留一个等待中的运行，新请求会替换先前的等待项，不取消进行中的运行。构建矩阵仅有仓库读取权限，只有规划和汇总 job 使用临时 `GITHUB_TOKEN` 的 `contents: write`，无需新增长期 Token；不自动公开、切换 Latest 或覆盖附件。构建运行不注入日常账户、生产模型凭据或本机 runtime。

## 执行、跟踪与取回

优先使用可用 GitHub 工具；缺少手动触发、运行跟踪或下载能力时使用已认证的 `gh`，不输出凭据。以下是获准构建后的命令形状，执行时将占位值替换为已核对的参数：

```sh
gh workflow list --repo OWNER/REPO
gh workflow run homer-build.yml --repo OWNER/REPO --ref REVIEWED_REF -f kind=source -f target=windows-x64 -f expected_sha=REVIEWED_FULL_SHA -f upload_release_draft=false
gh workflow run homer-build.yml --repo OWNER/REPO --ref REVIEWED_REF -f kind=desktop -f target=desktop-three -f expected_sha=REVIEWED_FULL_SHA -f release_tag=TAG -f build_number=BUILD -f upload_release_draft=true
gh workflow run homer-build.yml --repo OWNER/REPO --ref REVIEWED_REF -f kind=desktop -f target=linux-x64 -f expected_sha=REVIEWED_FULL_SHA -f upload_release_draft=false
gh run list --repo OWNER/REPO --workflow homer-build.yml --event workflow_dispatch --limit 10 --json databaseId,headSha,status,conclusion,url,createdAt,attempt
gh run view RUN_ID --repo OWNER/REPO --attempt ATTEMPT --json headSha,status,conclusion,jobs,url,attempt
gh release download TAG --repo OWNER/REPO --pattern Homer-mac-arm64.zip --pattern release-manifest.json --pattern SHA256SUMS --dir .codex/scratch/github-build/RUN_ID/ATTEMPT
```

按本次请求选择对应的触发命令。所跟踪运行的 `headSha` 必须等于 `expected_sha`；优先记录 dispatch 返回的运行 URL / ID，再核对工作流、输入目标、触发时间、操作者及 attempt。若需操作者信息，用运行详情 API，不从展示标题猜测。若 ref 漂移、运行 ID 不确定或触发请求结果不明，先核对已有运行，不盲目再次触发。长任务使用有界等待，保持进度更新。

草稿模式先核对远端标签和 SHA。规划 job 创建或核定唯一空草稿，核对正文中的源码 SHA 和 build 后，把 Release ID 和 attempt 交给汇总任务。仅 `desktop-three` 允许三个平台并行，单次触发，任一平台失败不取消其他平台构建，汇总任务跳过，工作流不写草稿附件。记录各 job 的排队、开始、结束和结论，以最晚开始至最早结束的交集判断是否实际并行。公开仓库核对 [标准 runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 和[计费规则](https://docs.github.com/en/billing/concepts/product-billing/github-actions)，分别记录计算和存储。

各平台将固定名安装包、更新清单和脱敏平台清单暂存为 Actions artifact，保留 1 天。公开仓库中，已登录且有读取权限者可在 Release 公开前下载临时包，失败时也可能留存。准备时说明可见性和存储量，要求保密时先协调。全部请求平台成功后，`verify-draft` 先核对同一 SHA / run / attempt 的全部文件，再统一上传草稿。汇总前逐字节比对回下载的平台清单与本轮暂存原件，完整回下载核对各文件大小及 SHA-256，最后上传并复核 `SHA256SUMS` 和 `release-manifest.json`。默认非 Sparkle 三平台共 13 个附件。按 [草稿流程](references/releases.md#云端汇总上传草稿) 验收。

按 run ID / attempt 隔离下载目录。草稿模式用 `gh run download RUN_ID --repo OWNER/REPO --pattern "desktop-receipt-*-SHA-ATTEMPT" --dir DIR/receipts` 取各平台原始回执（保留 1 天），每平台须唯一。只从该草稿下载指定验收平台的包及所需清单，保留原签名 ZIP，验收在副本中解压。源码或关闭草稿上传时从 Actions 取产物。所有平台必须同一 SHA / run / attempt。公开前复核附件基线，发布同一草稿，不重新上传。仅另获安装授权时保留验收包供安装复用。

桌面回执中的 `gitSha`、`preparation`、签名类型须符合本次请求。草稿模式按合并清单 `release-manifest.json` 的 `assets[].originalName` 匹配原始回执 `artifacts[].path` 的文件名，按同一项的 `name` 匹配下载包。仅构建模式直接按回执文件名匹配下载包。逐项核对字节数和 SHA-256，缺包、重名或不一致即失败，不将 runner 的绝对路径当作本地路径。记录运行 URL、源码 SHA、平台、文件名、大小和 SHA-256；非敏感且供后续发布使用的验证结论保存到正常 docs，凭据与原始敏感日志不进入文档。

核对 Mac ZIP 内目标应用的 `Contents/Resources/desktop-manifest.json` 和构建回执 `desktop-build-result.json` 中的 `account.websiteOrigin`、`account.gatewayOrigin`，两处均须与本次确认的构建输入一致；任一缺失或不一致即验收失败，不交付，不能仅凭构建成功判定配置完整。

## 另行获准的本机安装

仅在用户本轮明确授权安装时执行。适用于已通过上述校验和隔离验收、且符合本机系统与架构的正式发行流程。Mac ARM 本机测试包获准安装后复用安全交接步骤。源码编译、未通过验收的候选包及其他设备不适用。安装前重读日常版本；同一版本、build 和来源的正式包经完整性及运行核验通过后不重复替换，日常实例已升级到更新版时不自动降级。

1. **等待全部执行完成**：只读核对日常 Homer 的真实实例、数据路径及主 Agent、Worker、工具、正在处理工作的后台执行和当前可执行的待执行队列；常驻待命进程和未来未到期的定时安排不算正在执行，仍须保留其配置与安排。应用开着不等于正在执行，侧栏零任务或进程消失也不能单独证明空闲。有执行时保持当前任务继续等待并定期复核，直到全部执行完成；不强停、不取消任务、不清队列，不将等待记为安装完成。状态无法确认时保留安装包并报告具体阻塞，不把未知当空闲，也不另建定时任务或聊天代替本轮等待。
2. **安全退出与停机备份**：空闲后通过原生退出／安全升级流程停止日常实例；最终退出前再次核对执行、草稿和待生效配置，有新工作则取消退出并继续等待。未保存草稿或待生效配置无法无损保留时报告具体阻塞，不自动丢弃或擅自应用，也不将处理这些内容所需的用户决定变成再次确认安装。确认进程、owner、runtime／gateway 锁及 lease 均已正常释放，不强杀或删锁。识别实际资料根及采用的外部数据路径，将账号凭据文件、聊天数据库、附件、工作区和配置完整备份到 Git 忽略且访问受限的 `.codex/private/`，核对备份字节及数据库完整性，并保留替换失败时可恢复的旧应用；备份未通过不安装。凭据和原始聊天不进入日志、公开文档或提交。
3. **复用验收包安装**：核对同一 SHA / run / attempt 的版本、build、字节数、摘要、正式包标记、服务地址和适用的签名／系统信任后，替换实际日常应用。保留原账号、数据路径与全部历史资料，不初始化新日常 profile、不退出账号或重置配置。旧版自动更新不可用时使用已验证包手动替换，不修改签名包或绕过安全校验。
4. **启动后核验**：确认实际运行路径、版本/build、账号状态和原会话恢复；以停机备份核对原有消息、附件、任务等记录及用户文件，不能只比较总行数。核对配置和适用的更新入口，区分预期迁移、用户主动调整与异常丢失；保留用户在新版中的新增记录与设置，不为追求字节一致覆盖这些变更。不得为验收自动发送真实消息、调用付费模型或扩大系统权限。手动安装结果单独记录，不充当完整原生自动升级或其他平台验收证据。
5. **失败与收尾**：替换失败且新版尚未启动时恢复旧应用。启动或数据核验失败时保留备份和升级后的数据，先核对兼容性与新增写入再安全回退；无法保证无损时停止进一步变更并报告阻塞，不盲目用旧备份覆盖。安装核验成功后按 `work-cleanup` 清理正式发版验收的下载包和重复应用。Mac ARM 本机测试包按上文保留在指定本机路径。停机资料备份保留供升级故障回退，注明位置、用途及确认日常使用正常后的清理条件。分别记录构建、隔离验收、本机安装和数据保留核验状态。

## 失败处理

先核定失败阶段和全部 job 状态，保留草稿及回执。若 `prepare` 报 `release_plan_invalid`，核对创建响应可用信息、分页标签匹配、按 ID 查询的草稿、目标 SHA、build 和完整附件列表。创建可能已成功，单凭错误码不能断定列表延迟。创建后仅在确认唯一空草稿、标签未漂移、未发生上传且原运行已结束后，才可按下文整轮重试并复核同一 ID。见 [v0.2.17 实测](../../../docs/releases/desktop-0.2.17.md)。

有任何附件（含 `starter`）时不新开 attempt。同名同摘要仅在原计划内可复用。缺件、异轮、冲突或汇总失败时先定位，保留原件，不用 `--clobber`、删包或移动标签绕过。清理失败草稿或换版本须明确范围和授权。

构建或暂存失败时先确认所有 job 已结束、标签与唯一空草稿未变。若报 `release_draft_metadata_mismatch`，先核对正文中的 `Source` 和 `Build`，不自动改写或重跑。Actions 临时包不算草稿附件，新 attempt 不复用。尚未上传草稿附件时，重试采用本次请求的整轮工作流，不采用仅失败 job 或指定 job 重跑，也不自动重试。

源码与工作流未变、原因允许重试时，待运行结束后使用下面的整轮命令。它重用原始 SHA / ref，不传 `--failed`、`--job` 或 `-j`：

```sh
gh run rerun RUN_ID --repo OWNER/REPO
```

触发前记录旧 attempt，触发后确认 attempt 已增加，再跟踪新 attempt 的全部请求平台；不能把重跑启动前仍显示的旧结论当作结果。请求结果不明确时先查询运行状态，不盲目重复提交。只下载新 attempt 的完整产物集合；如果他人做了部分重跑或集合不完整，本轮不验收，定位后按授权范围整轮重跑。

如果修复涉及源码或工作流变更，旧运行的 rerun 不会使用新提交；在具备上传授权并核对新远端 SHA 后重新 dispatch，再完整验收新运行。规划输入错误、平台未适配或 SHA 不匹配时，先解决原因。

不运行真实模型、账户、通信、媒体或发布专项来追求全绿；按项目测试边界单独选择。

## GitHub Releases 分发

准备分发、管理版本或获准发布时，读取 [Releases 分发流程](references/releases.md)。正式桌面发行按云端构建、草稿完整校验、指定平台验收、公开并设为 Latest、固定标签与 Latest 核验推进。发布前完成[更新说明检查](references/releases.md#每次桌面正式发行的更新说明)。Release 正文维护完整更新日志，注明原生自动升级的实际测试结果及未验范围。

桌面下载统一使用现有 `wolf3c/homer` Releases；官网与中英文 README 使用参考文档中的 [Latest 地址约定](references/releases.md#固定下载链接)，详情链接 Latest 页面，不复制版本/build、不查询 GitHub API。固定标签链接用于验收、复现和回退；草稿不能作为公开入口。不得让移动版、预发布版或缺平台／任一原生清单的版本占用 Latest。

官网和桌面「设置 → 移动设备」的手机 App 下载入口统一引用[移动端约定](references/releases.md#移动端)。

发布前匿名保存原 Latest 的附件基线，用已授权身份保存草稿基线。按[发布后核验](references/releases.md#发布后的分支验收)复用完整 SHA-256 证据，并匿名检查固定标签及 Latest 的公开入口。

常规版本更新不再创建 Yezi2 聊天、修改官网版本号或复制更新清单。官网功能／系统声明确需调整，或另获准处理 v0.1.8 及以前客户端的旧官网 feed 时，才按 [Yezi2 配置交接与上线核验](references/releases.md#yezi2-配置交接与上线核验) 执行；源码切换不代表旧客户端已迁移或官网已部署。

## 完成标准

准备任务交付配置及现有工作流状态、准确的缺口说明与静态检查结果；首次启用前的配置保持未启用。构建任务逐平台报告成功、失败或未运行，并附运行及产物证据；源码编译、安装包生成、签名、安装和功能验收分别标记，不互相替代。

涉及源码同步时，回读确认远端 ref 指向本次目标提交，README、文档及工作流随完整提交同步，并报告尚未提交或未同步的工作。无需按目录或文件重新挑选发布副本。

构建任务交付相应产物，分别报告草稿上传、云端校验和指定平台验收。另获安装授权时单列安装、数据保留和未验范围。

正式发布任务报告固定标签分发、Latest 决策及核验、原生升级证据和未覆盖项；常规发版无需官网交接。实际涉及官网改动时另报本地验收、部署及线上核验，只有拿到对应证据才标记完成。用户本轮明确限制的动作不执行。

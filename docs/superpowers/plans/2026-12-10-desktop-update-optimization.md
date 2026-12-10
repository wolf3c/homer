# 桌面更新机制优化方案

2026-12-10。方案已独立复审，用户已确认 macOS 点击后下载。Sparkle 已接入候选源码，正式原生验收待完成。产品约束沿用[正式产品自动更新要求](../../20-product-update-requirements.md)，现行入口、发布合同及历史结果见[桌面自动更新](../../desktop-app-update.md)与[桌面关闭、退出与更新](../../desktop-update-on-quit-proposal.md)。

## 平台方向与证据

| 平台 | 现行路径 | 优化方向与验收范围 |
| --- | --- | --- |
| macOS Apple 芯片和 Intel | 主进程使用 `electron-updater` 的 MacUpdater 下载对应架构 ZIP，经 Electron/Squirrel 的 ShipIt 安装 | 采用 Sparkle 2.10.1，沿用 Homer 的检查入口和安全停机。先验证签名 Homer 候选接入、两种架构、停机门禁、原资料接管和换包后启动失败。 |
| Windows x64 | 完整 NSIS，按当前用户安装 | 保留安装身份、`latest.yml` 和现有恢复入口。保留原生 Windows 失败与资料接管验收。 |
| Linux | 当前无正式桌面发行包 | 确定发行格式和谁负责更新后，再定安装、重开及回滚语义。 |

本机 macOS 27.2 已用独立签名身份做过后台活动开启和关闭对照。两种测试身份的同一签名探针在开启时各记录 90 次心跳，关闭后均记录 2 次并提前退出，系统后台任务记录为 `disallowed`。关闭组中，可见安装器与 Sparkle 均拒绝了无效候选并保留 build 1。恢复相应有效候选后，两者均安装并自动重开签名 build 2，合成资料的 SHA-256 一致，启动后后台记录仍为 `disallowed`。可见安装器保留旧包。关闭组由测试驱动提交选择，执行的是 AppKit 可见安装器和 Sparkle 的原生安装路径。随后读回两项设置均已恢复 `allowed`，测试进程和回环服务器已退出。原始日志与夹具由测试任务保留。

上述证据覆盖独立 App 夹具、本机所测系统和候选校验失败后的恢复。正式签名、公证的 Homer 接入 Sparkle、Intel 隔离原生安装、Homer 唤醒服务在关闭状态下的收尾、真实旧版资料接管、换包成功但新版未就绪的恢复，以及 Windows 原生安装均须单独验收。保留现有签名 macOS ARM build 323→324 的原生结果，适用范围为现行更新器和未登录的独立资料。Homer 合成迁移与运行时交接另有 19 项通过，适用范围见下方验收。

## macOS 已选方案

用户于 2026-12-10 确认点击后下载，接受原生可见下载与安装窗口。采用 Sparkle 2.10.1 的标准交互、下载、验签、安装与重开。Homer 保留提示、确认、未保存内容检查、停机和唤醒清理。现有可见安装器夹具仍是技术对照。

后台检查只调用 Sparkle 的 `checkForUpdateInformation()`。Sparkle 自动下载在进入解包和暂存后，即使应用正常退出也会换包。独立测试中，`willInstallUpdateOnQuit` 返回允许并且未调用立即安装回调，测试仍从签名 build 1 换为 build 2，没有用户安装确认或 Homer 停机证明。首次下载请求必须位于 Homer 安全门之后。见 [Sparkle 安装流程](https://github.com/sparkle-project/Sparkle/blob/2.10.1/Documentation/Installation.md)、[下载与解包源码](https://github.com/sparkle-project/Sparkle/blob/2.10.1/Sparkle/SPUCoreBasedUpdateDriver.m)和[委托接口](https://github.com/sparkle-project/Sparkle/blob/2.10.1/Sparkle/SPUUpdaterDelegate.h)。

候选源码把薄助手放进签名应用内的独立辅助 App，分别给荷马和更新界面明确的系统身份。普通检查仅返回候选版本和 build。点击「下载并更新」后，Homer 先走既有确认、停机与唤醒清理。旧 Electron 壳启动助手，下载、验签及等待「安装并重开」期间拦截普通退出。Sparkle 收到最终决定并完成第二阶段准备后，助手用私有 stdout 管道发出一次退出回执，原进程才退出。若交接结果未知则提示退出可能完成已暂存安装，禁止自动重试。助手核对调用者是同一应用的主程序，用标准 `SPUStandardUserDriver` 显示下载与安装窗口。Sparkle 二次检查时拒绝和 Homer 提示不同的版本或 build，并只接受对应架构的固定标签 ZIP。 已暂存候选恢复会跳过 Sparkle 的委托检查，因此进入标准界面前再次使用同一校验。不匹配时结束本次交接，保留既有的安装结果未知处理。普通退出、检查中关闭、后台调度和未通过停机门的路径没有安装入口。见 [Homer 安装出口](../../../packaging/electron/main.mjs)和[原生助手](../../../packaging/macos/DesktopUpdate.m)。

### 当前实现验收

- 独立 Apple 芯片夹具的后台查询只请求 appcast。首次签名 ZIP 下载和换包发生于显式交接之后。早期助手与宿主共用应用身份时，系统用 `-609 connectionInvalid` 拒绝自动重开。安装目录上已是签名 build 2，合成资料摘要一致。此轮未完成自动重开。现将助手移至拥有独立 bundle ID 的内嵌辅助 App，待再次做原生验收。
- 两架构的原生助手均用固定校验的 Sparkle 归档编译，并核对了架构、嵌入路径、辅助 App 信息和本地签名。Intel 助手、电源客户端与服务、图像解码和截图辅助程序成功链接，实际 Mach-O 上的最低系统均为 13.0。Sparkle 官方签名工具使用一次性测试密钥签了测试 ZIP，独立 Ed25519 核验接受原文件并拒绝改动的 ZIP。
- 定向离线回归 237 项通过，覆盖停机及唤醒交接、下载中与等待安装时的普通退出、双架构 appcast 的持续发行门禁、Ventura 旧更新清单及版本提示。另有 1 项 Windows Worker 命名管道测试因缺少模拟模块 `membership-media.js` 失败，同样失败已用 HEAD 的源码和测试复现。开发者签名、公证、正式包首次迁移、Intel 原生、关闭后台活动时的新版助手以及换包后启动、真实资料迁移和 Windows 原生仍待验收。

## 检查、停机、安装与重开

1. **检查更新。** 复用桌面菜单、设置关于页、提示和主进程单一更新状态。沿用正式稳定渠道、当前系统与架构准入、后台检查错峰、休眠及手动去重。未下载时只称发现新版本。Sparkle 候选显示「下载并更新」，Windows 下载并校验成功后显示「已准备好」。普通退出保持原意图，仍沿统一退出保护。
2. **锁定本次候选和用户意图。** 主进程确认来源、版本、架构和目标包身份。复用 `quitAction`、`quitPending` 串行化菜单、页面、退出、账号切换和手动检查。工作进行中沿既有选项等待完成，或在用户明确选择后走 Codex 原生停止。取消或候选被替换时撤销本次安装授权。候选完整性和权属发生变化须重新核验。
3. **完成 Homer 安全停机。** 保留 `update-stop` 与 probe/prepare、最后复核、写入冻结和原 owner 退出验证。安装交接要求同一次 `update-stopped`、runtime 无信号退出且退出码为 0、写入租约已释放。忙、未知或超时沿原恢复；迟到回执只用于核对同一次停止，重新安装须重新确认。普通 `stopped`、窗口关闭、ACK 单独到达都不能放行。实际安装交接前保持 Electron 主进程及控制窗口可用。见[现行停机与安装出口](../../../packaging/electron/main.mjs#L1105)和[停止回执](../../../packaging/electron/main.mjs#L673)。
4. **完成本实例唤醒清理。** 发送 `update-stop` 前复用现有授权预检。helper 的系统状态为 enabled 而 XPC 不可达仍按 unavailable 拒绝进入停止。停止后分别完成 `close-for-update` 与 `preparePowerUpdate()`，确认本实例事件、未决写入与保活清理及共享 helper 的交接结果。未知时保留停机证明和清理重试入口。用正式签名 Homer 验证共享 helper 冷启动、关闭后台活动和其他实例连续性。无需切换后台设置，也不移除其他实例的唤醒。见[现行预检](../../../packaging/electron/main.mjs#L1165)、[现行唤醒准备](../../../packaging/electron/main.mjs#L107)及[唤醒清理候选](../../macos-wake-update-recovery-proposal.md)。
5. **交给唯一安装器。** 通过一个受原生主进程控制的薄接入调用 Sparkle，限定实际安装的 App 路径和对应已同意的候选。只有前几步全通过才提交进入安装阶段的决定。失败或已有安装结局未知时拒绝重复交接，旧版同一轮停止证明不能跨进程复用。正式候选不同时启用 MacUpdater/ShipIt 和 Sparkle。产品版禁用 Sparkle 自动安装，原有参数、调试入口或 Sparkle 默认 UI 都不得绕过此门禁。
6. **确认重开。** 框架受理安装或系统接受重开请求时，只记为已交接。成功以安装位置、签名、目标版本、新进程获得 owner 并完成 Homer 启动就绪为准。沿用现有启动和运行时回执，足够时复用已有诊断；确需跨进程传递的信息限定于安装身份、目标版本及状态，避免另建服务、数据库或完整安装账本。

## 失败恢复与资料接管

| 发生阶段 | 恢复行为 |
| --- | --- |
| 后台检查失败 | 当前 App 和资料保持可用，用户可从原入口再次检查。 |
| Sparkle 下载或验签失败 | runtime 已停止，框架显示错误，旧壳提供退出并重开。 |
| 安装尚未接管，旧 runtime 已安全停止 | 旧壳仍可报告「服务已停止，更新未完成」。校验失败先取得可验证候选，唤醒清理失败只重试失败阶段。退出或重开时按已有安全路径核对 owner。 |
| 安装器已接管、结果未知 | 不重复提交安装、退出或交接。通过安装路径、签名、版本、进程及启动回执查实；记录失败阶段，给出对应的重开或签名安装包修复入口。 |
| 应用已换包，新进程未就绪 | 先区分系统无法启动、应用启动后退出、资料迁移失败和 owner 争用。保留当前包、原资料及故障证据。第一版验收签名手动修复与原资料保全；自动回退需要证明旧版可以读取当前 schema、新版停止且未留下不兼容写入。 |

保留原 bundle ID、签名要求、安装位置及 Homer profile。安装器只更换应用包，资料由新版取得原 owner 后沿现有迁移入口接管。复核登录来源、Main／Worker 原线程、历史与引用、待处理输入、工作区、附件、偏好及必要回执。未确认副作用保留未知状态，不自动重放。失败保留迁移证据和既有备份，避免用旧备份覆盖升级后已有的新资料。见[桌面资料与 owner](../../../scripts/desktop-profile.mjs)、[基线迁移](../../../src/desktop-baseline-migration.ts)及[会话资料归属](../../architecture/conversation-data-ownership.md)。

## 签名、发行与旧版过渡

- 保持 Apple 芯片／Intel 的稳定入口、最低系统版本及不可变固定标签 ZIP。Developer ID 签名和公证覆盖 App 及 Sparkle 内嵌组件，归档保留框架链接。Sparkle 使用 Ed25519 公钥和 ZIP 签名；私钥在受控发行流程内使用。按架构生成 HTTPS appcast，验证版本/build、系统下限、固定附件 URL、实际长度和签名。此候选通过签名应用固定按架构的 HTTPS appcast 地址，Ed25519 校验覆盖完整 ZIP，appcast 元数据依赖 HTTPS 传输与 GitHub 发行权限。发行脚本核对清单与最终 ZIP 的版本、长度和固定链接。复用完整 ZIP、现有发行清单和验收链。见 [Sparkle 发布文档](https://sparkle-project.org/documentation/publishing/)。
- 保留旧 Mac 客户端实际使用的清单兼容路径。公开 v0.2.10 Intel 资产声明 macOS 13.0，YAML 的内核下限为 Darwin 22.0.0，旧 JSON 直接指向同一份 ZIP。候选继续以 macOS 13.0 构建 Intel，并将现行最低系统写入 YAML；旧 JSON 通过草稿校验阻止更高下限的包进入同一兼容路径。两份旧清单的真实直升仍要在 Ventura 隔离验收，接着由 Sparkle 升下一版。Latest 可能跳过单独的过渡发行，所以不能要求所有用户曾安装特定中间版本。直升不成立时，给旧清单提供固定、经过验收的中转，或保留手动签名修复入口。按真实旧版本核对现行 YAML 及仍受支持的历史 JSON 路径。schema 变化前复用 SQLite 一致备份与副本预演，验证原账号、原线程、队列和未决副作用。见[旧资料迁移预览](../../18-daily-migration-preview.md)。
- 隔离候选使用独立身份、路径、合成资料和专用更新源。当前 `--test-profile` 会禁用原生更新，不能代替候选原生链验收。发版前保持 GitHub Latest 的旧客户端合同和已发行平台完整资产集，先离线和隔离验收，再按独立授权发布。发行选择变化不能撤销已进入安装阶段的旧请求。见[正式更新契约](../../desktop-app-update.md#2-接口归属与对齐)与[更新准入](../../../packaging/electron/main.mjs#L704)。

## Windows、Linux 与实施顺序

**Windows x64**沿用完整 NSIS、按用户安装和原 APPDATA 资料路径，保持 `autoInstallOnAppQuit=false`。Homer 在下载后及交接前核对候选大小与 SHA-512；签名模式继续验证已配置的签名主体，未签名分发沿既有显式模式。安全停机后由 NSIS 静默安装并尝试重开，旧壳可见失败沿退出重开恢复。Windows 实机分别检查 UAC、锁文件、拒绝执行、安装中断、重开失败、资料和 owner 接管。见[NSIS 配置](../../../packaging/electron/forge.config.mjs#L104)与[交接入口](../../../packaging/electron/main.mjs#L1139)。

**Linux**待确定谁提供、签名和安装发行包。包管理器更新、应用内安装和手动覆盖各有不同退出、重开和回退语义。在对应发行方式确定后另写验收路径；当前无正式 Linux 包用于验证。

| 顺序 | 改动点与交付 | 通过条件 |
| --- | --- | --- |
| 1. 冻结产品体验和框架边界 | 确认下载方案，以独立身份验证 Sparkle 公开 API 如何在 Homer 安全停止前保持不可安装。 | 普通退出和拒绝停机时不允许下载或安装。已启动原生界面的取消、候选变化和下载失败须保留旧包。 |
| 2. 接 Homer 停机和恢复 | 主要接点在主进程 `requestUpdate`、`before-quit` 和 `finishQuit`，保留现有 host/runtime 及唤醒接口。复用 Electron shell、desktop-update-stop 和 desktop-update-runtime 的相关测试。 | 未确认停止、忙态、迟到 ACK、非零／信号退出、唤醒失败都无法进入安装。相同意图只交接一次。新旧进程无法并行取得资料 owner。 |
| 3. 接签名、包和发布合同 | 在原桌面打包、发行清单和完整下载校验处添加两个 Sparkle appcast 的隔离候选。用原下载资产和旧清单跑过渡对照。工作流的 `sparkle_updates` 同时构建两个 macOS 架构，首次启用前配置公开公钥和受保护的签名材料。任一公开稳定发行出现 Sparkle appcast 后，草稿的预检与最终校验要求后续发行包含两份 appcast 和三个平台；即使 Latest 回到更早的旧版，公开历史仍触发门禁。保留隔离构建的选项。 | ZIP、appcast 和实际包的版本、架构、大小、签名和来源一致。分别验证两种架构的签名链和最低系统。失败时不切换公开 Latest。 |
| 4. 真实原生及故障验收 | 用已获准的专用签名候选与合成资料，在 macOS Apple 芯片和 Intel 上跑开启／关闭、普通退出、旧版过渡、快速重开和故障。Windows 继续专项。 | 关闭组先确认策略对该测试身份有效，再确认换包、自动重开、资料接管和开关状态。补测换包后启动失败、运行中 owner 未释放和旧资料迁移失败；记录确证恢复及未决边界。 |
| 5. 才进入发行评审 | 归档各目标机器证据，更新上位验收状态。保留按版本和平台的运行结果及适用范围。 | 当前实际承诺的平台全部有对应证据，旧客户端过渡已核对，发布、Latest 与正式安装仍按授权办理。 |

离线回归按项目现有分类登记和执行。真实引擎、签名安装、后台设置和跨版本资料验收各用隔离场景，分别在[测试说明](../../testing.md)登记；默认测试通过不替代原生验收。

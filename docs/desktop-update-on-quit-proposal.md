# 桌面关闭、退出与更新方案

## 2026-11-26 已确定的方向

本节记录待隔离验收的实施方案。下方 11 月 24 日内容保留为历史。

1. macOS 使用 electron-updater 的 MacUpdater，Windows 沿用 NsisUpdater。两端后台下载并禁用退出安装。普通退出和应用设置后重启各自走原宿主停机。只有明确选择「重启并更新」才准许调用安装器。macOS 缓存就绪只表示 ZIP 已下载。已请求原生安装而结果未知时，退出并重新打开核对版本，同一进程不再次提交原生安装。
2. 确认退出或停止工作并更新后冻结新入口和领取，以原生 turn/interrupt 请求停止活动 Main 与 Worker，沿原终态记录及进程收尾处理。普通退出超时可继续等待或关闭外壳并保留归属证据。设置重启和安装要求确认旧进程收尾及锁释放。迟到的停止证明补充原结果，仍需等用户确认当前退出、设置重启或退出登录。
3. 桌面更新复用 update-stop。入口变更、写入仍在途或缺少归属交接证明时阻止交接。写请求的调用方超时后，仍等宿主返回原请求结果才允许安装。传输 journal 中未获接收回执的输入仍挡住安装，因为现有启动会尝试补送。已停止的历史未知效果保留原记录，后续核对且不重放。保留安装前包校验与 macOS 唤醒清理。开发版热切换仍用原空闲检查。
4. Mac 正式包在 Resources 带 app-update.yml。后台缓存使用架构专属目录，latest-arm64-mac.yml 和 latest-x64-mac.yml 各自指向同架构签名 ZIP。方案只验收含新实现的源与目标版本间安装。隔离夹具验证退出意图、停止与回执，原生替换和共享 helper 交接须在独立签名 Mac 或 VM 验证。

### 草稿与未保存内容

现有退出确认是通用保存提醒。外壳没有检查聊天草稿、批注、网页表单或 Preview 编辑。主对话输入框按会话使用 `sessionStorage` 保存，完整退出后能否恢复没有保证。见 [主对话草稿实现](../ui/homer-app.tsx#L101)和[退出确认](../packaging/electron/main.mjs#L1070)。

方案仅将桌面主对话普通输入框的正文补存到应用 profile，沿现有入口恢复和清理。接受最后一次输入到写入之间的极短损失窗口。退出流程无需检查草稿，未完成批注、网页输入和未提交的 Preview 编辑无需额外处理。实现范围、动态端口约束和验收见[主对话正文草稿跨退出](architecture/main-worker-chat-architecture.md#主对话正文草稿跨退出)。

### 旧进程占用的具体含义

「资料」指同一 Homer profile 内的聊天、任务、消息队列、操作回执与附件，以及原 Codex 会话历史。比如旧 `dev-host` 还持有 `runtime/cli.lock` 并能向 `homer.sqlite` 写 Worker 的回报。此时新版若也接管，可能重复领取同一任务或写入冲突的回执。再如旧 Worker 的 Codex 子进程仍能向该线程的原生历史追加终态，或批准过的工具仍在写工作区。先核验原租约及实际进程身份，再让新版接管。锁文件仍在并不能证明旧进程存活，窗口消失也不能证明后台停止。若旧进程已确认退出，只剩某次外发未知，该记录继续保留供核对，用户可以退出。[桌面 owner 核验](../scripts/desktop-profile.mjs#L166) · [进程身份与锁](../src/processes.ts#L28) · [原任务恢复](architecture/main-worker-chat-architecture.md#重启后原任务怎样继续)

### 待讨论与验收

- **macOS 暂存。** 在隔离的签名 macOS 验证缓存后普通退出不安装，以及明确发起更新后安全替换并重新打开。
- **拟验证。** 复用现有 shell、runtime、Codex 协议和启动恢复夹具，覆盖 Main 与多个 Worker 同时活动、ACK／终态错序、停止超时、按需续谈以及未知外发不重放。原生升级另外验证快重开、原进程与锁、忙时更新两个分支、Mac 唤醒和 Windows 候选复核。0.1.26 / build 314 只核对过本机安装包和源码，本轮没有触发停机、升级或实测恢复。

## 2026-11-24 原生退出后安装候选

2026-11-24 · 独立需求方案 · 已核对冻结源码、公开清单和固定上游实现，待评审和隔离原生验收。

## 结论与版本

建议沿用现有后台下载、更新就绪提示和安全停机。用户选择「退出荷马」时，若已有合格更新，在同一个退出确认中说明会安装，并保持关闭；用户下次从原入口手动打开。主动点「重启并更新」仍在安装后自动尝试重开。两平台的现有安装器都支持这两种动作，是否能发布取决于隔离原生验收。

- **0.1.23 / build 311 已经具备后台准备和主动重启更新。** Mac 已暂存时，普通退出也会进入「重启并更新荷马？」；Windows 已关闭库自带的退出即安装，两种入口都走主动重启路径。Mac 安装失败且服务已确认安全停止后，恢复弹窗里的「退出荷马」已经可能让 ShipIt 在退出后安装。这个恢复分支与日常退出入口的行为不同。 [0.1.23 冻结源码](https://github.com/wolf3c/homer/blob/71c64d89df514dd896332e44c88f656b068c924b/packaging/electron/main.mjs)
- **0.1.24 / build 312 未改变这条退出更新路径。** 对照发行提交 `71c64d89d` → `0840bbe1`，更新入口、停机确认、Mac 电源适配器和安装调用无相关修复。宿主有定时来源恢复和读取调整，不能据此推断系统唤醒服务已修复。0.1.24 已作为 Latest 提供，直接回读两份 Mac JSON 和 Windows YAML 均指向 0.1.24 的固定标签包。本机应用包元数据仍为 0.1.23 / 311。0.1.23 客户端仍用自己的退出逻辑完成这次交接。 [0.1.24 冻结源码](https://github.com/wolf3c/homer/blob/0840bbe1d14824abe3d265306fc2ec7ccd19a8eb/packaging/electron/main.mjs) · [发行记录](desktop-release-0.1.24-preparation.md) · [GitHub Latest](https://github.com/wolf3c/homer/releases/latest)
- **本机这次卡在 Mac 唤醒服务预检。** 已有独立调查记录 0.1.23 弹出「系统唤醒服务暂不可用，荷马仍在运行」，当时 ServiceManagement 显示 enabled，launchd 未找到服务，日志有 `fullPath is nil` / `No such process`。源码中这条提示出现在发送 `update-stop` 前，无法从提示确认后台已停、安装器已运行或安装包损坏。本方案沿用该门禁，唤醒服务为何异常和怎样恢复仍由专项调查确认。 [预检与失败分支](../packaging/electron/main.mjs#L989)

## 用户操作

| 操作 | 当前行为 | 首版方案 |
| --- | --- | --- |
| Mac 菜单「退出荷马」或 ⌘Q，Windows 主窗口关闭或正常退出，更新已就绪 | 进入重启更新确认 | 「退出并更新」或「取消，继续使用」。正文说明需先安全结束当前工作，安装完成后可以手动打开 |
| 提示条或菜单「重启并更新」 | 更新确认后尝试安装并重开 | 保留原行为 |
| 收起提示条 | 只改变提示可见性 | 仍保留菜单入口和退出安装资格 |
| Mac 红色关闭按钮、⌘W、隐藏 | 保留桌面进程和后台工作 | 维持该行为 |
| 无更新、已是最新版，或当前发行不支持原生更新 | 按原窗口与退出规则处理，手动检查时可提示已是最新版 | 保留原确认和普通停机，退出时无需再查网络 |

「正常退出」指用户从桌面入口发起并完成确认。退出登录、切换模型来源或应用已保存设置有各自的动作与确认。实现时应保留各自的意图，Mac 已暂存而无法安全执行原动作时沿用现有受控退出限制，明确提示用户先完成更新。强制结束、系统注销和断电交由原生与现有启动恢复路径处理，首版的安装承诺仅覆盖正常退出。 [现有退出与窗口入口](../packaging/electron/main.mjs#L969)

## 最小实现

1. **只在 Electron 主进程区分退出意图。** 复用现有 `quitAction` 表达显式「重启并更新」，让已有菜单和 `homer:update:restart` 先记录该意图再进入 `app.quit()`。普通退出使用默认意图。用现有 `quitPending` 串行确认，取消、失败时复位意图；同一次停止的 ACK 与退出码只供该次交接使用。复用现有弹窗、页面离开检查、窗口及导航身份复核与错误展示。普通退出确认进行中出现新就绪候选时，在停止前重新判断并按原退出意图确认，避免隐式转成重启。主要改动限于 `main.mjs` 的更新入口、`before-quit` 和 `finishQuit`，沿用现有 preload 接口。
2. **两种动作共用 `update-stop`。** 有资格安装时，绝不借普通 `quit` 路径停止再更新。复用现有 probe、冻结入口、排空读取与 prepare 二次判定。已有忙态和持久记录门禁覆盖 Main／Worker、待处理回执、未决操作、审批、入队和本地写入等，具体例外仍由现行门禁决定。忙碌就保留当前应用，用户处理后再退出。只有确认线程交接、所有者按原协议停止、锁和 lease 已释放、收到 `update-stopped` 且外层 runtime 实际退出 0、无信号，才调用安装分支。超时、失联或证据矛盾沿原恢复路径核对。 [runtime 协议](../scripts/desktop-runtime.mjs#L137) · [停止证明](../scripts/dev.mjs#L299) · [宿主二次判定](../src/dev-host.ts#L322) · [持久状态门禁](../src/recursive-tasks.ts#L904)
3. **沿用定时与唤醒清理。** 未来定时保留在原持久配置里。停机关闭定时器、停止渠道轮询、撤销本实例的系统唤醒并释放保活保护，不清其他 App 的唤醒。已入箱与未决操作走原恢复和去重规则。Mac 两种更新意图都走 `close-for-update`、`preparePowerUpdate()`，等 helper 注销或已不存在的证据再允许退出。当前唤醒服务不可用就留在原预检或清理失败分支，不能以 ServiceManagement 的 enabled 状态推断清理成功。普通退出里的「仍然退出」不能用在 Mac 可能已暂存的路径上。下次启动复用原启动与定时重查规则，完全退出期间没有 Homer 运行，错过触发按现有规则处理。 [唤醒适配器](../scripts/macos-power.mjs#L100) · [停机](../src/service.ts#L3636) · [定时规则](architecture/scheduled-tasks-architecture.md)
4. **Mac 用原生暂存语义。** 保留稳定渠道、架构专用 HTTPS 清单、当前应用签名准入和 Squirrel 签名验证。Squirrel 解包并验证后写入 `launchAfterInstallation:NO` 的请求，启动 ShipIt，之后 Electron 才报告下载完成。普通退出通过门禁后直接 `app.quit()`，由 ShipIt 等旧应用结束后替换；重启更新继续用 `autoUpdater.quitAndInstall()`，该入口将请求改为 `YES`。检查中、下载中或暂存状态可能不明时沿用现有阻断，清单为空、网络报错、Latest 切换都不能当作已撤销原生暂存的证明。若主动重启已尝试写入 `YES` 而结果未知，沿已有恢复流程核对，普通退出也无法承诺不会重开。 [Squirrel 准备与重启动作](https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLUpdater.m#L1070) · [ShipIt 等待与安装](https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/ShipIt-main.m#L90)
5. **Windows 显式调用现有 NSIS。** 保持 `autoInstallOnAppQuit=false`，避免库退出钩子绕开 Homer 的停机与复核顺序。继续在下载就绪前和启动安装器前复核同一个候选的大小、SHA-512、路径和文件变化，签名模式再校验 Authenticode 发布者。目前公开包是未签名的按用户安装，完整性校验基于 HTTPS 发布清单。正常退出使用 `quitAndInstall(true, false)`，主动重启使用 `quitAndInstall(true, true)`。固定版把第一项转成静默 `/S`，第二项为真才加 `--force-run`，匹配当前 one-click 模板。Windows 安装器启动是在 Electron 退出前发起，实际文件替换由 NSIS 处理；启动返回不能视作安装成功。 [Homer 校验](../packaging/electron/main.mjs#L668) · [固定版 NSIS 调用](https://github.com/electron-userland/electron-builder/blob/electron-updater@6.8.11/packages/electron-updater/src/NsisUpdater.ts#L126) · [固定版 one-click 模板](https://github.com/electron-userland/electron-builder/blob/electron-builder@26.18.0/packages/app-builder-lib/templates/nsis/installSection.nsh#L91)

复用方案只增加退出意图及既有路径中的分支。启用 Windows 自动退出安装会把复核交给更晚的库钩子，也无法解决 Mac 意图区分。自建安装器、启动器和跨平台更新状态会重复两套原生能力，因此首版保持现有依赖、菜单、提示条和发布清单。

## 快速重开与失败

- 安装进行中的立即重开属于独立竞态。旧 Electron 的单实例锁只覆盖它活着时的重复启动。ShipIt 等匹配路径的应用退出，安装前若发现应用又在运行可以中止。默认 NSIS 检测到同名进程时甚至可能关闭或强杀它，因此必须验证安装中的连续启动不会启用第二个资料 owner、打断新工作或造成部分安装。正常手动开启要核对实际运行版本。若极快重开时原生能安全拒开、延迟或保留完整旧版，继续使用原生路径；若发现新 owner 可被打断或留下部分替换，则阻止该平台放量，再评估最小启动协调方案。首版不以固定等待秒数或包曾经 ready 来推断安装完成。 [Mac 安装前检测](https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLInstaller.m#L364) · [Windows 进程处理](https://github.com/electron-userland/electron-builder/blob/electron-builder@26.18.0/packages/app-builder-lib/templates/nsis/include/allowOnlyOneInstallerInstance.nsh#L105)
- 安装前发现包损坏、候选变更或复核失败时保留原资料和已有失败提示。可安全退出的 Windows 已停机失败继续走现有「退出后重新打开」恢复。Mac 已暂存时须先确认停止和唤醒清理，失败后复用原生恢复与重试，实际版本以启动后核对为准。保留未知结果供核对，禁止通过删锁、删缓存、改写 ShipIt 请求或重放未决业务来求得成功。安装器接管后旧窗口无法保证报告安装结局，复用原启动错误或正式安装入口处理确证的失败；新旧资料格式兼容性按现有发行要求核对。 [现有恢复约束](desktop-app-update.md#旧客户端过渡)

## 最小验收

| 验收范围 | 所需证据 |
| --- | --- |
| 现有离线夹具 | 扩展 `electron-shell.test.mjs` 的退出矩阵，覆盖 Mac 关闭隐藏、普通退出与主动重启、Windows 两组 NSIS 参数、取消、重复请求、更新就绪竞态、未保存页面、无更新及下载失败。沿用 `desktop-update-stop.test.mjs`、runtime 及唤醒夹具核对忙态、未知回执、退出码、锁、清理失败均不能交接 |
| 隔离原生安装 | Apple 芯片、Intel Mac 和 Windows x64 分别用正式身份与兼容源／目标包，在独立系统用户或 VM 比对正常退出后静默安装并保持关闭、主动更新后重开、快速重开和安装异常。Mac 检查 ShipIt 日志、bundle 路径与签名、旧 helper 与计划唤醒是否已清理；Windows 核对 NSIS 实际启动结果、快捷方式、版本、校验失败、旧进程是否被强行关闭 |
| 资料与任务 | 每个平台复用同一份合成对话、Worker 交付、附件及定时夹具。核对安装前忙态可取消、空闲才交接，原 profile、线程标识、附件字节保留，无第二 owner、重复派工或重复定时触发。测试至少一条停机期间到期的定时和一条未来定时，按现行规则记录结果 |

Mac 使用独立系统账号或 VM 隔开同 bundle ID 的 ShipIt。现有 `--test-profile` 会禁用原生更新，只适合普通交互与资料检查。用隔离候选证明原生交接后，再核验最终公开固定清单及包的原生拉取。0.1.23→0.1.24 只能验证旧客户端已有的路径，需从包含本方案的源客户端升级到更高的兼容候选才能验收到普通退出安装。此轮只做静态核对和匿名请求，未执行合成测试或原生安装。

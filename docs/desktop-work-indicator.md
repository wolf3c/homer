# 桌面菜单栏、托盘与刘海工作头像

2026-12-24 · **已实现，桌面入口与头像代码经独立评审修订并复核通过。** 平台验证边界见文末。

用户希望在 macOS 顶部菜单栏和 Windows 对应位置随时打开 Homer，并参考 Cindy，在有刘海的 Mac 上用头像展示 Homer 正在工作。用 Electron 自带的 Tray 提供入口，在 Mac 上按需显示一个不接收输入的小面板。两处读同一份宿主状态。

## 用户看到什么

| 场景 | 候选行为 |
| --- | --- |
| macOS | 右上角系统状态区保留 Homer 图标，单击打开系统菜单。Dock 和原应用菜单照旧。 |
| Windows | 通知区域显示 Homer 图标，左击恢复并聚焦主窗口，右击打开同一菜单。系统可能将图标收入折叠区。 |
| 系统菜单 | 第一行只读状态，下方依次为「打开荷马」「设置…」「退出荷马」。悬停提示也给出状态。菜单中不展示任务标题、消息、账号或审批内容。 |
| 有刘海的内建屏 | 工作时在刘海左侧、菜单栏同一行显示一枚约 18 pt 的彩色 Homer 头像，轻微呼吸。开启「减少动态效果」时静止。没有工作或状态不明时撤下。头像不抢焦点，鼠标穿透，所有操作集中在 Tray。 |
| 仅等待用户 | 停止动画，菜单显示「当前无执行」。按已有通知偏好提示用户，点击原通知仍定位到对应请求。若另一项工作仍在执行，头像继续，通知照常。 |
| 无刘海、仅外接屏、合盖或位置无法确认 | 仅保留 Tray，不在屏幕中央模拟刘海。多屏也只画一枚头像。 |

主窗口隐藏或最小化不影响工作展示。保留[窗口关闭行为](../packaging/electron/main.mjs#L1536)，Mac 点红钮隐藏，Windows 点 × 走原退出确认。保留 [Cmd+W 预览优先与菜单关闭行为](../packaging/electron/main.mjs#L1699)。不新增开机启动、关闭到托盘选项、悬浮任务列表或审批入口。

## macOS 显示开关

在「设置 → 外观 → 菜单栏与刘海」可分别切换「显示菜单栏入口」和「显示刘海工作提示」。两项默认开启，设置即时生效并保存在本机桌面资料中。关闭菜单栏入口后，仍可从主窗口、应用菜单「荷马 → 设置…」或按 `⌘,` 打开设置。刘海提示仅在有刘海的内建屏上按工作状态显示。

## 怎样判定正在工作

[Homer 服务](../src/service.ts#L1054)按下表顺序判断。启动未就绪、宿主断连或读取失败直接用「状态待确认」。

| 状态 | 判断 |
| --- | --- |
| 工作中 | 有任一确认执行的 Worker，或主 Agent 正在处理用户或内部轮次。任一成立即可，不展示数量。 |
| 状态待确认 | 没有确认执行的工作，但主轮次为 `unknown`、正在执行的 Worker 失联，或主 Agent、Worker 的停止结果仍不明确。 |
| 当前无执行 | 其余情况。包括空闲、只排队、未来定时、暂停、等待审批或等待答复。此状态不表示事项已完成。 |

- **主 Agent** 先看 [mainActivityState()](../src/service.ts#L2991) 的 `preparing`、`native`、`compacting` 阶段。排除已请求停止、终态、收尾，与[电源逻辑](../src/service.ts#L1066)共用原生交互和主审批等待判断。确认执行就直接返回，省去 Worker 查询。[只看 isRunning 会漏掉内部轮次](../tests/waiting-activity.test.ts#L191)。
- **Worker** 直接判断 [runningTaskIds()](../src/service.ts#L1035) 是否非空。它与[事项运行标识](../ui/task-status.tsx#L410)同源，核对可见事项、最新 Run、实际引擎轮次和执行时钟。[等待时暂停计时](../src/service.ts#L4043)，另一个 Worker 仍在执行时继续显示。
- **执行不明** 即使主轮次上下文已清除，仍核对 [mainRecoveryError](../src/service.ts#L2436) 中未确认的停止、[slot.stopping](../src/service.ts#L4865) 和[停止未确认的引擎](../src/service.ts#L1100)。仅保留可能还在执行的情况。普通 [MCP 清理](../src/service.ts#L4618)或电源保护本身不参与判断。
- **等待用户** 沿用[原通知](../packaging/electron/main.mjs#L1132)及[请求是否仍可操作的判断](../src/worker-interactions.ts#L181)，无需再扫描待处理记录。

## 如何接入现有进程

1. **宿主计算。** [src/dev-host.ts](../src/dev-host.ts#L70) 已将 [onStateChange](../src/dev-host.ts#L271) 合并成 `state_invalidated`。仅桌面模式在合并发送时附带一个状态值。聊天就绪后发布首值，仅管理页就绪仍为未知。投影失败仍发送原刷新通知，不阻塞业务或电源确认。
2. **网关转发。** [scripts/dev.mjs](../scripts/dev.mjs#L351) 保留当前子进程校验和原 `publish()`，通过 `desktop.onEvent` 将首次值和变化值送入 [scripts/desktop-runtime.mjs](../scripts/desktop-runtime.mjs#L185) 的 stdout JSON 通道。当前宿主断连或退出时发未知并清除上次值。沿用通知发送错误处理，不传完整 WebState，不轮询，不依赖主窗口可见性。
3. **唤醒重发。** 网关仅在[睡眠唤醒](../scripts/dev.mjs#L160)时清除上次值。普通渠道检查（`afterSleep: false`）保留去重。宿主在[恢复处理](../src/dev-host.ts#L327)的 `finally` 中触发一次状态刷新。即使渠道恢复失败，也独立读取当前执行情况，确保睡前睡后同值仍可送达。
4. **桌面显示。** [packaging/electron/main.mjs](../packaging/electron/main.mjs#L1740) 在取得单实例锁、Electron 就绪且主窗口创建后持有一个 [Tray](https://www.electronjs.org/docs/latest/api/tray)。初始状态待确认。在[现有分发处](../packaging/electron/main.mjs#L1793)只接受约定值，更新工具提示和精简菜单。复用 [showWindow、openSettings](../packaging/electron/main.mjs#L1258)，显示前恢复最小化窗口。图标或面板不可用时仍能正常打开、使用和退出主应用。
5. **收尾。** 退出统一调用 [requestQuit()](../packaging/electron/main.mjs#L812)，保留[确认、取消、更新恢复与后台停止核对](../packaging/electron/main.mjs#L1375)。取消退出后入口继续可用。运行时关闭立即撤下头像、置未知，最终 `will-quit` 销毁 Tray。不要在首次收到 `before-quit` 时销毁入口。

图标和头像先用[随包奥德修斯 PNG](../assets/branding/odysseus-20261030/README.md)，经 [nativeImage](https://www.electronjs.org/docs/latest/api/native-image) 按目标尺寸和显示比例加载。[构建脚本](../scripts/build-desktop.mjs#L69)已复制整套素材。先验收浅色、深色和高 DPI 下的辨识度，再决定是否需要单独的 Mac 单色模板或 Windows 多尺寸 ICO。彩色全图保持原色。

## 刘海面板怎样做

Tray 的位置由系统安排。[Electron Display](https://www.electronjs.org/docs/latest/api/structures/display) 没有刘海几何信息。用 AppKit 直接读取屏幕布局并绘制头像，省去额外的 Chromium 页面和坐标转换。

- 在 [WindowCapture.swift](../packaging/macos/WindowCapture.swift#L518) 的现有签名程序中增加独立参数 `--work-indicator`，在截图初始化及其 macOS 14 限制之前分流。只复用 [NSScreen 和非激活 NSPanel 的写法](../packaging/macos/WindowCapture.swift#L224)，不启动截图选择器、不枚举其他窗口、不读取屏幕或辅助功能数据。无参数与 `--select` 仍走原流程。[现有编译和签名](../scripts/build-desktop.mjs#L127)可继续使用，需验证支持的 macOS 13 构建可加载该程序。
- **头像位置。** 用 `CGDisplayIsBuiltin` 找内建屏，结合 [safeAreaInsets](https://developer.apple.com/documentation/appkit/nsscreen/safeareainsets) 与左右顶部可见矩形确认缺口。头像在刘海左侧的 `auxiliaryTopLeftArea` 内垂直居中，右缘距离缺口 4 pt。该区域容不下完整头像时收起。这里可以绘制，但不为头像预留菜单空间。特别长的前台菜单可能与头像重叠，点击仍可穿透。
- **切换应用。** 辅助进程采用 `.accessory`，面板无边框、透明、非激活、忽略鼠标，不成为关键窗口。采用状态栏层级 `.statusBar`和 [hidesOnDeactivate = false](https://developer.apple.com/documentation/appkit/nswindow/hidesondeactivate)，切换应用后仍可见。普通桌面跨空间显示由系统 `.canJoinAllSpaces` 处理，屏幕参数变化时重新定位或收起。不沿用截图面板的 `.screenSaver` 和 `.fullScreenAuxiliary`。
- **启动。** 仅 Mac 工作中且有内建屏时，从包内固定路径启动一个辅助进程，读取包内头像。无刘海自然退出或启动失败时不循环重试。
- **结束与恢复。** 工作结束、状态丢失、锁屏、休眠或退出时关闭 stdin，辅助进程收到 EOF 即退出，父进程异常消失也能收尾。内建屏断开时也主动关闭。关闭期间若恢复显示需求，或显示变化与自然退出交错，旧实例退出后按最新状态复核一次。解锁按最近有效状态恢复，唤醒等待宿主重发。只用系统动画，空闲无面板、无动画定时器、无新增电源保护。
- **Homer 截图。** [区域截图](../packaging/macos/WindowCapture.swift#L401)只排除截图进程自己的窗口，独立头像进程不在其中。复用 [captureAbort、capturePanel](../packaging/electron/main.mjs#L605) 标记截图期间，先撤下头像，等头像进程关闭再开始采集。最多等 350 毫秒。若头像进程未能及时退出，优先继续截图，图片仍可能包含头像。等待结束后、采集前再次检查 [currentCapture(target)](../packaging/electron/main.mjs#L493) 和 `operation.signal.aborted`，若页面已跳转或请求已取消就停止。期间禁止重建，完成、取消或失败后等两者都释放，再按最新工作、锁屏和休眠状态恢复。

**Cindy 参考边界。** 固定版本 [`3da015ca`](https://github.com/makecindy/cindy/tree/3da015ca38f2aab45fa41d90e8effda4987d05b4) 的 [目标显示器集合](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/src/main/agent-island/service.ts#L3048-L3061)[默认包含所有屏幕](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/src/shared/agentIsland.ts#L206)。Swift 使用[屏幕安全区域](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/native/agent-island/macos-agent-island-helper.swift#L1810-L1889)、[中间留空的左右布局](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/native/agent-island/macos-agent-island-helper.swift#L2522-L2554)、[非激活面板](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/native/agent-island/macos-agent-island-helper.swift#L5186-L5200)及 [stdin 结束退出](https://github.com/makecindy/cindy/blob/3da015ca38f2aab45fa41d90e8effda4987d05b4/apps/desktop/native/agent-island/macos-agent-island-helper.swift#L7362-L7370)。Homer 仅在有刘海的内建屏显示左侧工作提示，沿用已装 Electron 与系统 AppKit，无需引入 Cindy 的会话面板、全局鼠标监听、私有属性探测或另一套状态系统。

## 验收清单

1. **先验位置。** 隔离 Mac 候选检查刘海左侧、菜单栏同一行的头像。切换前台应用、展开长菜单、自动隐藏菜单栏、最大化浏览器时，核对头像可见性、与菜单文字是否重叠、焦点和鼠标穿透。遮挡影响使用就重新评审位置。再验全屏、Spaces、多屏排列、缩放、镜像、合盖、减少动态效果和无录屏或辅助功能授权。
2. **接通状态和 Tray。** 扩展 [事项执行](../tests/task-status-progress.test.ts)、[主轮次](../tests/waiting-activity.test.ts)、[宿主事件](../tests/desktop-power-host-ipc.test.mjs)、[网关](../tests/desktop-update-stop.test.mjs)、[运行时](../tests/desktop-update-runtime.test.mjs)与[桌面壳](../tests/electron-shell.test.mjs)合成测试。覆盖首次就绪、内部轮次、仅等待与同时执行、停止未确认、引擎失联、渠道恢复失败时同值重发、旧宿主消息、重复通知、最小化、退出取消、更新重启。长流式回复检查查询次数、状态事件数量和响应时延。
3. **联调与打包。** 用隔离签名包验证工作开始、结束、快速切换、锁屏、休眠与恢复、父进程异常退出和更新。工作中立即截取包含头像位置的区域，检查最终图片无头像，取消后按最新状态恢复，头像异常不拖住截图。核对无刘海不循环拉起、空闲零残留、工作中最多一枚头像，记录辅助进程启动延迟、CPU 和内存。Windows 实机核对托盘折叠、左右键、缩放、关闭与退出确认。按[测试约定](testing.md)登记新增原生专项，合成测试不能代替真机验收。

## 隔离验证记录

- 2026-12-24，Node 22.22.0。9 个定向测试文件通过 675/675。`waiting-activity.test.ts` 曾在模型准备期间提前注入通知，基线 `bae16b12` 和候选均可复现。修正合成测试时序，在发出 `turn/start` 后、收到回执前注入通知，保留原有断言。临时移除事件缓冲时，两项早到通知测试均按预期失败。服务源码编译通过，`tsconfig.check.json` 的 21 条诊断与基线逐字相同。
- macOS 27.3，Electron 45.0.0。隔离运行实际托盘代码，系统返回布局后尺寸 34 × 33 pt，创建、启动头像、转空闲和销毁均成功。单独运行原生程序，刘海内屏上的面板为 18 × 18 pt，坐标与计算值相差一个物理像素，未改变前台应用，关闭管道后约 12 ms 退出。arm64 和 x86_64 均按 macOS 13 目标编译通过。
- macOS arm64 隔离候选包构建成功，ad-hoc 深度签名校验和 ZIP 完整性检查通过。包内主进程、网关脚本、运行时脚本及头像与源码副本一致。未安装、未公证。
- 独立代码评审后修正了普通渠道检查重复拉起头像、内屏恢复与进程退出交错时头像缺失的问题。网关、桌面壳与宿主电源通道的合成测试通过 576/576。上述 macOS 组件短测与打包在本次修正前完成，修正后未重新打包。
- 2026-12-25 按新位置单独运行原生程序，1470 × 956 pt 的内屏菜单栏安全区高 32 pt，头像窗口位于 (623, 7)，大小 18 × 18 pt，关闭管道后正常退出。此前验证记录对应旧位置。
- 未验完整应用中的视觉遮挡、点击与动画效果、真实截图、父进程崩溃、睡眠及多屏切换、macOS 13 运行、Windows 真机与长时间资源开销。

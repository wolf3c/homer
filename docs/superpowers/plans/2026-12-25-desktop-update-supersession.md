# 桌面更新 · 下载中和待安装时发现新版

2026-12-25 · **源码已实现，已做隔离验证，尚未发布。** 真实平台的安装及重开结果待验。适用于现有 Mac 和 Windows 后台下载路径。文中 A、B、C 是依次升高且适用于本机的正式版本，均高于当前运行版本。

## 用户会看到什么

**已确定的规则**

| 发现 B 时的情况 | Homer 应做什么 | 最终可安装什么 |
| --- | --- | --- |
| A 还在下载 | 立即取消 A，直接开始 B，不等 A 下载完成 | B 验证通过才提示。B 失败时没有完整的 A 可用 |
| A 已下载并验证通过 | 保持 A 的提示和安装入口，继续定期检查并后台下载 B | B 通过后台验证才替换提示和安装目标。检查、下载或后台验证失败均保留 A |
| A 可安装，B 下载中又发现 C | 取消 B，直接下载 C，保留 A | C 成功后提示 C，失败仍可安装 A |
| 用户点击安装 A，B 同时完成 | 锁定用户看到并选择的版本，确认框写明 A | 本次只允许交接 A。无法确认 A 时停止，不能换成 B |

“发现”指检查已返回一份有效且适用的更高版本清单。沿用定时检查，不承诺发布瞬间收到通知。取消未完成的包和保留已完成的包以**验证通过并切换可安装候选**为界。已收完字节、校验还没结束的 A 若被 B 取代，按未完成处理。

**保留 A 的范围止于 B 完成后台准备。** Mac 此时只验证 ZIP 完整性。B 替换 A 后，Squirrel 才会在安全停机后的安装阶段验证应用签名。若此时验签或安装失败，走原生安装恢复流程，不能承诺 A 仍可用。若要覆盖此类失败，需另验保留旧包及恢复安装是否可行。

**界面行为**

- 没有可安装包时，沿用「正在后台下载…」。从 A 转到 B 不弹取消或失败提醒。没有保底包且下载失败时，在「关于」提供原有重试入口。
- 有 A 时，提示条仍为「新版本 A 已准备好　重启并更新　×」，菜单和「关于」仍可安装 A。B 后台失败时继续显示 A，下一轮照常检查。首版不加额外提示，不写入表示安装失败的 `updateState.error`，也不显示「已是最新版本」。
- × 只隐藏当前候选。相同版本重复检查、页面重载、睡眠唤醒及 B 失败都不重弹 A。B 验证成功后显示一次新提示，旧 A 的关闭动作不能隐藏 B。保持同一条提示，不加第二个弹窗或第二套更新菜单。
- 例子：运行 0.2.15，0.2.16 已准备好，0.2.17 发布。采用本方案的客户端能在同一进程内直接准备 0.2.17。已经发行的 0.2.15 不会因服务器发新版获得新逻辑。

## 实施前的基线与适用范围

[0.2.17 / build 343 发行记录](../../releases/desktop-0.2.17.md)使用非 Sparkle 清单。核对 [v0.2.15](https://github.com/wolf3c/homer/blob/v0.2.15/packaging/electron/main.mjs#L740-L875)、[v0.2.17](https://github.com/wolf3c/homer/blob/v0.2.17/packaging/electron/main.mjs#L836-L971) 与[实施前的 main](https://github.com/wolf3c/homer/blob/70811caa6bfa2aabb2f60f4998814628be09ce95/packaging/electron/main.mjs#L834-L971)，只有 idle/error 可以检查。下载中不会继续查，ready 会清定时器。× 只改 noticeHidden，菜单改成重启更新。普通退出未请求安装时不自动安装，重开从 idle 重新检查。本次已更新[定时与退出测试](../../../tests/electron-shell.test.mjs)中 ready 时不再检查的旧预期。

| 路径 | 现状与适用边界 |
| --- | --- |
| 已发行 Mac arm64 / x64 | Electron 45.0.0、electron-updater 6.8.11 MacUpdater，按架构读 latest-arm64-mac.yml 或 latest-x64-mac.yml。ZIP 已缓存时原生 Squirrel 尚未收到安装指令。保留关闭退出安装、关闭差分下载、签名与电源清理要求 |
| 已发行 Windows x64 | NsisUpdater、latest.yml、完整 NSIS。关闭退出安装、差分和 Web Installer。v0.2.17 为显式未签名模式，不能宣称已验证发布者身份。已签名模式仍严格核对发布者 |
| 可选 Mac Sparkle 2.10.1 | 仅 manifest.sparkleUpdate 为 1 时启用。[此前确认方案](2026-12-10-desktop-update-optimization.md)要求点击确认并安全停机后才下载。后台自动暂存曾导致普通退出也换包，禁止直接开启。详见下文 |
| 旧客户端、移动端和 Linux | 不改变旧客户端的 JSON 清单、已安装的检查逻辑或移动更新合同。Linux 无本次发行路径 |

沿用[正式产品更新要求](../../20-product-update-requirements.md)、[关闭与安全交接](../../desktop-update-on-quit-proposal.md)和[发行清单生成](../../../scripts/github-release-draft.mjs#L128-L162)。本方案不解决通用数据库迁移、备份或回退，不扩大可升级来源范围。

## 设计阶段的依赖实验

Node 22.22.0，使用锁定依赖、临时 AppAdapter 及独立缓存。合成清单 1.0.1、1.0.2、1.0.3 使用相同文件名和不同内容、摘要。替换网络、Electron 原生对象和 HTTP 监听，使用真实文件读写。以下包括本轮复验及独立依赖实验，均未访问真实安装器。

| 实验与观察 | 对设计的约束 |
| --- | --- |
| 两次未结束的检查共用一次 Promise。A 下载挂起时能查到 B，但默认 B 的下载返回 A 的文件，取消 B 的 token 也不会取消 A。关闭自动下载后，先查 A 再查 C，拿 A 的 token 调下载会得到 C | 检查和下载各自合并；token 不绑定版本。关闭 autoDownload，后台保存不可变的清单快照 |
| 同一 pending 里 B 成功会覆盖同名 A，B 下载抛错会清空 A 文件和 helper 引用。进程内命中可能只查存在。新实例共用目录也不能保底 | 已准备文件独立保存，确认前不让库处理第二份 pending，缓存命中仍须复验 |
| 配合 token 的模拟传输能取消 A 后下载 B。换成真实 ElectronHttpExecutor 配假请求，在响应前、响应中取消，Promise 均拒绝，底层 abort 次数均为 0。随后补写，临时文件分别读到 tail、Atail | 不能以 Promise 拒绝证明连接关闭。需要实际终止请求和写入，隔离旧路径 |
| 模拟传输忽略取消时，B 仍能完成并发出 Windows 下载事件。Mac 连续准备会关闭旧代理并绑定新代理。Windows 安装读取内部 installerPath | 迟到的完成、失败或清理不能决定候选。版本名和外部路径本身无法约束实际安装器 |
| 两端分目录保存 A 后，B 失败、取消后迟到成功及 C 成功均未改变 A 字节。独立状态模拟覆盖 A→B→C、重复完成、隐藏、过期点击、安装锁及退出后迟到回调 | 证明隔离和身份核对有用。主进程另有下文的隔离回归 |
| 注入支持 AbortSignal 的假请求并以 Node pipeline 写文件，在响应前和写入中取消，均收到中止，写入中的源流销毁且文件关闭 | 验证可中止流的处理方式。Electron 回环实测见下文，Windows 文件占用仍待验 |

依赖依据见 [AppUpdater](https://unpkg.com/electron-updater@6.8.11/out/AppUpdater.js) 的 checkForUpdates、downloadUpdate、executeDownload，[缓存 helper](https://unpkg.com/electron-updater@6.8.11/out/DownloadedUpdateHelper.js)、[ElectronHttpExecutor](https://unpkg.com/electron-updater@6.8.11/out/electronHttpExecutor.js)、[builder-util-runtime 9.7.0](https://unpkg.com/builder-util-runtime@9.7.0/out/httpExecutor.js) 的 doDownload 与 configurePipes、[MacUpdater](https://unpkg.com/electron-updater@6.8.11/out/MacUpdater.js)、[BaseUpdater](https://unpkg.com/electron-updater@6.8.11/out/BaseUpdater.js) 和 [NsisUpdater](https://unpkg.com/electron-updater@6.8.11/out/NsisUpdater.js)。

## 当前实现

### 1. 让后台检查独立运行

复用[主进程更新入口](../../../packaging/electron/main.mjs#L834-L1017)和唯一的一次性定时器。继续限制为启用更新的正式包。保留 GenericProvider、checkForUpdates()、系统及发布范围判断，关闭库的自动下载。将当前界面状态拆成主进程持有的三项事实，界面由它们推导。

| 事实 | 生命周期 |
| --- | --- |
| 正在检查 | 至多一个。定时、现有手动入口和唤醒共用，检查结束即安排下次，不等待包下载 |
| 正在下载或验证的目标 | 至多一个有效任务，持有清单快照、独有临时路径和中止句柄。旧任务收尾不占用新目标 |
| 已准备候选 | 至多一个，持有已验证的文件与对应清单、候选标识及隐藏状态。点击后由退出流程持有这一对象，冻结替换 |

启动后 0–5 分钟错峰，之后每次检查结束（包括异常、无更新和发现更新）起 55–65 分钟再查。检查时不清空已有下载或提示。睡眠暂停计时，唤醒保留未来到期时间，过期仅错峰补查一次。下载断网按本次失败收尾，保留已有可安装包。暂停退出或安装时不发新检查，取消后恢复一次调度，避免错过到期检查或重复补查。

检查结果按本次 Promise 和任务身份提交。库的全局事件不得直接覆盖 UI 或清空已准备的候选。锁定安装或开始退出时使旧检查失效。若界面显示「正在检查更新」，同步通知界面恢复空闲状态，避免取消退出后按钮仍被禁用。安装直接使用锁定文件，不等待旧检查，也不再调用会合并旧请求的 checkForUpdates()。旧检查的迟到结果和错误只做收尾，不混入安装结果。保留脱敏错误监听和真正的原生安装失败处理。

### 2. 先判断清单，再决定取消谁

1. 仅从现有 GitHub Latest 对应平台清单发现版本。接受当前渠道的正式三段版本，按三段数字比较（0.2.10 高于 0.2.9），同时满足库的适用性、平台、架构及来源兼容要求。拒绝预发布、降级、异常版本、错误平台及不适用目标。Mac 的 `minimumSystemVersion` 必须是有效的三段 Darwin 版本。库可能放行缺失或不可比较的值，Homer 须在抢占前自行核对。字段缺失、格式错误、无法比较或本机低于要求时拒绝 B，不取消在途 A，也不替换已准备的 A。
2. 只接受一份预期完整包，大小为正安全整数且 SHA-512 格式有效。按平台和版本核对固定 HTTPS 路径，例如 `https://github.com/wolf3c/homer/releases/download/v0.2.17/Homer-mac-arm64.zip`。按[发行合同](../../../scripts/github-release-draft.mjs#L21-L24)只接受与版本精确对应的 `v0.2.17` 或 `0.2.17` 两种标签形式，保留清单原地址。拒绝 latest 浮动地址、额外包、Web Installer 和清单声明要求提权的目标。
3. 与运行版、已准备包及在途目标比较。只有更高且有效的版本能抢占。同版本同内容不重下、不重弹，同版不同摘要、长度或来源也不替换。旧响应、低版本、检查失败及不适用结果不替换正常任务。失败的目标可以在下一次有效检查重试，不做紧循环或自动回头下载已取消的 A。
4. **撤回边界待确认。** Latest 回落本身不能证明撤销。不据此自动降级，也不自动删除已验证包。明确禁止升级或确认包失效时禁止安装并说明原因。当前清单没有独立撤销指令，不承诺识别所有撤回；需要强制撤回时另定发行合同。

### 3. 取消下载并安全切换

- [完整包下载](../../../packaging/electron/desktop-update.mjs)使用更新器的专属会话和 Electron 的 net.request，手动跟随至多 10 次 HTTPS 重定向，不携带登录凭据。60 秒无进展、异常响应或被新版抢占时终止请求，通过 AbortSignal 和 pipeline 停止流式写入。
- 在 userData 下按架构隔离的更新缓存内为每次下载建立独有临时文件，和库的 pending 分开。发现 B 后同步撤销 A 的提交资格，终止当前请求、响应和写流，直接启动 B，不等慢速 A 自行结束。异步收尾等待句柄关闭后只清 A 本次临时文件。若旧请求仍持续传输，取消验收失败。连续发现 C 时同样处理，尚未发出的 B 可省略。
- 检查响应状态、实际长度和 SHA-512，超量即停，禁止整包读入内存。校验普通文件、大小和文件身份稳定，拒绝链接和越界路径。Windows 复用 [verifyWindowsUpdate](../../../packaging/electron/main.mjs#L1017-L1042) 及随包签名模式。Mac 在此阶段验证 ZIP 完整性，应用签名仍由原生安装路径把关。未签名 Windows 的摘要不证明发布者身份。
- 每次下载直接写入独立随机文件，无需再改名。校验后核对任务未被取消且进程未退出，随后一次性换掉可安装引用和提示，最后释放已无人使用的旧文件。过期回调只能收自己的文件，不得改提示、移除新对象或把失败归给下一轮。磁盘不足、超时、权限错误或验签失败只丢弃新目标，不能为腾空间牺牲 A。
- 正常占用一份已准备包和一份在途包，取消收尾、安装交接可能短时多占空间。只回收已确认不在使用的本功能文件。不要清空共享缓存、旧安装器仍可能读取的文件或用户资料。

### 4. 点击和安装必须指向同一份包

1. [预加载桥接](../../../packaging/electron/preload.cjs#L129-L137)的 restart、dismiss 必须传入显示的版本号，state、check 仍零参数。一个进程内只允许严格递增的版本替换候选，因此版本号足以识别过期动作。[主进程](../../../packaging/electron/main.mjs#L1059-L1077)校验调用页面、参数和候选身份，不接受路径或 URL。[提示条](../../../ui/homer-app.tsx)和[关于](../../../ui/desktop-permissions.tsx)共用回调，菜单也绑定创建时的版本。旧 A 点击到达时若已切 B，刷新并让用户重新选择。
2. 点击命中 A 即同步锁定对象，早于任何异步预检。暂停调度，撤销在途替换并中止其传输，重复点击合并。确认框明确「重启并更新至 A？」。取消或未保存检查失败时释放尚未交接的锁，保留 A 及隐藏状态，恢复检查。已确认后不得因 B 完成而改目标。
3. 确认后复验 A 并完成下述本地复制、摘要和适用的验签。异步操作期间可能新增未保存内容。**紧邻发送 update-stop 前**，复用[现有离开检查](../../../packaging/electron/main.mjs#L1505-L1547)，再次检查 beforeunload，返回后核对原窗口、页面存活、导航、当前退出意图与锁定对象。任一失效即取消交接、解锁并恢复调度，不停止工作、不调用安装器。
4. 沿用[安全停机](../../../packaging/electron/main.mjs#L1404-L1480)的唤醒预检、停止授权、工作中断与归属交接。必须收到本次 update-stopped、无信号 exit 0，并完成适用的电源清理和 Mac 助手注销。超时、busy、证据缺失或迟到回执都不能触发未经当前确认的安装。
5. 安装前复验实际交接文件和锁，确保停机证明仍有效。Mac 只在此时调用 quitAndInstall()，Windows 保留 quitAndInstall(true,true)。服务已停或原生交接不明时沿用退出重开、核对实际版本等已有恢复路径，不自动重交、不换包。

### 5. 用锁定文件接入现有安装器

**[更新器适配](../../../packaging/electron/desktop-update.mjs)显式传入锁定快照。** 复用[已有夹具](../../../tests/electron-package.test.mjs)调用的 `doDownloadUpdate(options)` 和 [AppUpdater 的受保护接口](https://unpkg.com/electron-updater@6.8.11/out/AppUpdater.d.ts)。无需在安装时重查 Latest、切换 provider、修改库私有字段或另起清单服务。

1. 后台 `checkForUpdates()` 仅在结果非空、`isUpdateAvailable === true` 且返回清单与当前 `updateInfoAndProvider.info` 一致时，保存已核对的清单副本及当次 GenericProvider。可用标记为假时也可能返回版本信息，不能据此选包。安装时重新核对锁定版本、文件身份、来源、平台和系统要求，对该快照调用 `isUpdateSupported` 与 `isUserWithinRollout`。任何一项不通过就终止。
2. 把锁定的 `{info, provider}` 作为 `updateInfoAndProvider` 显式传给平台 `doDownloadUpdate`，带有效取消令牌、空请求头并禁用差分与 Web Installer。交接只读本地文件。此路径绕过 `downloadUpdate()` 的下载互斥和错误转发，沿用现有安装锁保证一次只交接一份，直接处理返回的 `updateFile` 及 Promise 拒绝，不能依赖 downloaded 事件判成功。
3. 在 executeDownload 中核对解析出的唯一固定包与锁一致，沿用父类的缓存、完成回调及平台交接。只将任务里的网络取包换成从 A 到库临时文件的独立本地复制，校验实际副本后才允许完成。**替换 task 会跳过库原来的网络摘要和 NSIS 任务内校验**，必须显式拒绝 Web 包、附加包和提权要求，并对副本执行长度、摘要及适用的发布者校验。库命中缓存可能完全跳过 task，所以还须独立复验最终路径及实际文件，失败禁止原生调用。
4. Mac 在 executeDownload 中包装 done 回调，先复验最终文件，通过后才调用原回调绑定内置 ZIP 代理。代理绑定早于下载 Promise 返回，原生检查仍须等安全停机且再次复验通过。Windows 的 BaseUpdater 会覆盖 done，须在下载返回后核对内部 installerPath 与返回路径一致并复验该文件。任何错配阻止安装。本地复制可能额外占一份包。交接失败时复核独立候选。若候选丢失或完整性校验不符，停止本次安装、移除失效候选并恢复检查入口，同一版也可以重新下载。复制失败、库缓存损坏或临时读取失败不能单独作为删除候选的依据。不得将这次库事件当作新的后台提示。

Windows 拒绝清单提权要求，但 [NsisUpdater](https://unpkg.com/electron-updater@6.8.11/out/NsisUpdater.js) 启动安装器报 `EACCES` 或 `UNKNOWN` 时仍可能调用 `elevate.exe`。遇 `ENOENT` 会改用 `shell.openPath`，其失败可能只返回非空错误字符串。调用返回或未收到 error 都不能证明安装成功，重开后须核对实际版本。

**显式快照交接实验。** MacUpdater、NsisUpdater 各测三种情况，B 的检查挂起、已返回或迟到报错。真实 GenericProvider 配合合成清单，每例仅查询 A、B 两次，无安装阶段重查或远程取包。六例均完成本地复制和摘要检查，Mac 假监听器调用库的代理处理函数读到 A，Windows 的 installerPath 指向 A 字节。迟到错误仍触发库 error 事件，未覆盖文件。另模拟系统或发布范围不适用，均在交接前拒绝。未调用原生安装器。

**缓存反例与复验。** 成功交接一次后，将库中副本改成同长度的 B，再次交接 A。两个更新器均复用该文件并再次发出 downloaded，Mac 假代理实际读到 B。加入上述复验后，Mac 拒绝第二次绑定，Windows 在 installerPath 上检出摘要不符。先前已绑定的代理仍可能读到变更后的文件，失败必须禁止原生检查和安装。确认未提交原生安装且文件不再使用后，仅隔离失效的库副本，保留另存的已验证 A。未测真实签名、原生调用和停止流程串联。

该方案依赖锁定版的受保护接口，尤其 NsisUpdater 的声明另标有 `@private`。升级依赖时必须复验。若无法保持适用性、验签或缓存安全，停止采用并复评，不自动切回读取 Latest 的路径。

## 退出、重开和 Sparkle

- 普通退出、设置重启、账号切换维持原意图。暂停检查，取消已确认退出时的传输，收尾不改变退出动作。取消退出则恢复调度。关闭窗口、重载界面不等于进程退出。不把下载完成事件当成安装授权。
- **首版只在同一进程保底。** 重开时不继承 ready、隐藏记录、安装锁或停止证明。从当前实际运行版本重新查清单，缓存须与可信清单匹配且复验通过才复用。程序正常退出时尝试删除候选，下次进程第一次准备包前清理上次残留的独立文件。仅有本地文件不能自动恢复为可安装版本。若希望重开后 B 失败仍可离线安装 A，需要另行确认跨重启保底、可信元数据及撤回策略。未签名 Windows 尤其不能仅信可改写的本地摘要。
- [Sparkle 助手](../../../packaging/macos/DesktopUpdate.m)的 --probe 只查版本。待点击期间继续探测，更新提示为「发现新版本 B　下载并更新」。锁定后暂停探测，安全停机后才由 --install 下载。复核版本、build、架构和固定 URL，appcast 变更而 A 不可用时拒绝暗换 B。已启动的原生下载和暂存仍按原流程处理，不中途抢占。该分支不提供本方案的后台双包保底，不能用它替代当前发行路径验收。

## 隔离验证与待验事项

| 层次 | 本次证据 |
| --- | --- |
| 传输与取消 | 在独立 Electron 45.0.0 会话使用本地 HTTPS 合成包。A 经 302 重定向、无 Content-Length，写入中取消后服务端观察到连接关闭，A 临时文件消失，B 完整写入。另用 [Node 流测试](../../../tests/electron-package.test.mjs)断言 abort 次数、源流销毁和临时目录清理 |
| 锁定的依赖 | [electron-package](../../../tests/electron-package.test.mjs)使用实际 6.8.11、临时 AppAdapter、合成清单及假原生接口。B 检查挂起或完成后，仍交接 A，未重查。篡改库副本后拒绝，独立 A 可重新交接。另验标签、版本、大小、摘要格式及清单提权拒绝 |
| 主进程和用户动作 | [electron-shell](../../../tests/electron-shell.test.mjs)用模拟时钟与传输验证下载中及 ready 后继续检查、唤醒错峰、A→B→C 取消和迟到回调、无效系统门槛、B 校验失败仍安装 A、隐藏后换版与过期点击。Sparkle 只探测。配合[界面测试](../../../tests/desktop-update-ui.test.mjs)及独立 Electron 隐藏窗口，用真实提示条片段和 preload 验证关闭 A、点击 B 时传递各自版本号 |
| 安全停机 | [主进程](../../../tests/electron-shell.test.mjs)、[停止](../../../tests/desktop-update-stop.test.mjs)与[运行时](../../../tests/desktop-update-runtime.test.mjs)隔离测试覆盖复制期间新增未保存内容或导航、busy、超时、迟到回执、异常退出、电源清理失败、普通退出和重新打开。安装器为模拟对象 |

**发布前仍须专项验收。** 两种架构的签名 Mac 包验证 Squirrel 接管版本、后置验签失败的恢复和重开结果。Windows x64 验证真实文件占用、完整 NSIS、签名及未签名模式、EACCES、UNKNOWN 和 ENOENT 回退。两端还需验证真实睡眠唤醒、断网及磁盘不足。Sparkle 如启用，另验变更拒绝和退出回执。

本次未访问日常资料，未下载线上更新或执行真实安装、重启。隔离回环和合成测试不代替原生验收。新增专项遵循[项目测试边界](../../testing.md)。

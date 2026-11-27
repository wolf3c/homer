# 桌面与移动端外观主题方案

2026-11-27。新版 OLED Demo 的视觉方向已通过审阅。本文记录实现与验收条件。桌面和手机主题已接入正式组件及原生外壳，安装包和真机待验。

## 设计目标

桌面沿用工作状态、主对话、Preview 的现有组合和窄宽切换。移动端沿用现有主对话、工作状态入口、事项详情和返回方式。桌面深色采用暖黑画布，移动深色以纯黑铺底。两端采用同一组文字、状态和交互颜色，以不同层级的表面区分导航、正文、消息和输入。

| 角色 | 桌面深色 | 移动深色 | 对应界面 |
| --- | --- | --- | --- |
| 画布 | `#10100F` | `#000000` | 主对话留白、输入区背后、事项页面的画布层。手机 Homer 安全区与空白兜底也用纯黑 |
| 内容面 | `#1B1B19` | `#151514` | 助手气泡、输入框、卡片和局部浮层 |
| 导航面 | `#161614` | `#0C0C0B` | 顶栏、分栏导航和现有工具条。各面沿真实组件的相邻关系取值 |
| 用户气泡 | `#2A2722` / `#423B31` | `#22201C` / `#3A342B` | 背景 / 边线，延续用户正文与助手答复的层次 |
| 细分隔 / 控件轮廓 | `#34332F` / `#777169` | `#2B2A27` / `#6E6960` | 低对比度分隔线与需要辨认的输入边界分别取色 |
| 选中背景 / 描边 | `#302B23` / `#8D7A60` | `#2A261F` / `#8D7A60` | 当前事项、Preview 标签或设置选项，随现有语义状态着色 |
| 正文 / 次要文字 | `#EEEAE3` / `#B9B1A6` | 同桌面 | 正文、时间、说明、占位符及弱化图标 |
| 链接 / 焦点 | `#E3C095` / `#D4AE7C` | 同桌面 | 链接、成果入口、键盘焦点，保留现有下划线和可访问标签 |
| 主操作底 / 字 | `#E8DFD2` / `#26221D` | 同桌面 | 可用的发送、确认等主操作 |
| 运行 / 完成 / 错误 | `#D7BA8F` / `#A8C5AC` / `#F0A4AF` | 同桌面 | 使用现有文字、图标和状态来源，阻塞、失败、停止与未知可辨认 |

以上色值来自新版 Demo。浅色沿现有暖灰画布 `#F6F5F2`、白色内容面、炭灰文字及深色按钮，作为回归基线。实装以真实组件中的对比度、阅读和操作为准。Demo 的切换工具条用于审阅，产品入口位于设置。图标、品牌图像、真实事项和对话沿各自现有契约。

对照材料为此次已审阅的 `homer-dark-theme-demo-oled-20261127/index.html`，以及同目录六张截图 `desktop-dark.png`、`desktop-light.png`、`mobile-chat-dark.png`、`mobile-chat-light.png`、`mobile-work-dark.png`、`mobile-task-dark.png`。这些材料用于核对设计。实装将用真实组件重取截图。

## 模式、首屏与持久化

设置提供「浅色」「深色」「跟随系统」。桌面复用 `ui/desktop-permissions.tsx` 中 `DesktopSettings` 的 Tabs，移动在 `ui/mobile-settings.tsx` 的现有 Dialog 中加「外观」分组。三项用原生单选语义，沿用现有焦点和触摸行为。移动在扫码或断开时采用已保存的外观，选择入口沿已连接对话的设置。

设备只保存偏好 `light | dark | system`，每次从偏好与当前系统外观推导有效主题 `light | dark`。缺失、无效、读取失败或旧版升级时跟随系统，系统外观不可读时以浅色兜底。系统变化只在跟随模式更新有效主题，从手动选项切回跟随系统时取最新系统值。各设备独立存储。

选择即发起保存，一次只允许一笔在途保存。复用设置内的待保存状态，结束前暂时禁用这组三个选项。设备端写入成功后发布同一份已确认的偏好与有效主题，设置选中项、原生壳和 Web 一起采用。保存失败时就地提示、恢复可选，并继续显示上次已确认的选择与主题。例如深色已保存，随后浅色保存失败，设置、界面和重启后均为深色。

| 入口 | 最小接线 | 首屏和恢复 |
| --- | --- | --- |
| 桌面 Electron | 主进程向 `desktop-profile.json` 合并一个偏好字段，沿用 `scripts/desktop-profile.mjs` 的合并与原子替换。Renderer 经 `homerDesktopSettings` 读取已确认状态和提交合法值。系统变化用 `nativeTheme.updated` / `shouldUseDarkColors`，有效主题变化时通知受信主框架。现有 `webPort:0` 和非持久 Electron partition 无法用页面存储可靠跨次启动恢复 | 在创建窗口前读取并解析偏好，用结果设置 Homer 窗口底色与支持的标题区颜色。现有同源 Web 入口先读取同一有效主题、应用根属性，再挂载 React 并显示内容。等候期间露出匹配的原生底色，避免未着色文档闪过，仍走现有 CSP |
| iOS / Android | `mobile/App.tsx` 通过 `useColorScheme` 跟踪系统，使用现有 SecureStore 的独立键。原生按同一已确认状态渲染安全区、连接界面与系统栏，并给随包 WebView 投递外观。Web 设置经既有消息桥提交枚举 | 先恢复偏好，再显示本方首屏。沿用当前加载遮盖和就绪路径，WebView 的每个新文档先应用首份有效主题，确认根属性已应用后才揭开同色底。此条件与原连接状态一同决定内容可见性 |
| 普通浏览器 | 共用 Web 根节点逻辑，系统输入取 `matchMedia('(prefers-color-scheme: dark)')` | 首期沿系统值初始化，隔离验收用桥接替身覆盖手动选择及保存回执。浏览器独立外观设置和偏好存储留待有产品需求时加入 |

手机现有 `onLoadEnd` 结束页面加载，Web 的 `ready` 消息可晚于它，绑定恢复也可独立完成。主题复用这两个就绪入口的同步时机，保留当前文档一次「主题已应用」的确认供现有加载层使用。主题同步独立于绑定读取结果，保持固定 `source` 和现有 `key`。切换及系统变化只更新外观状态和根属性，不发出会调用 `start()` 的 `homer-mobile-connect`，也不重新加载或改变配对。正常前台恢复及重连仍由原连接逻辑负责。

现行桌面 Electron 与手机随包 Web 共用 `ui/index.html` 和 `ui/homer-app.tsx`。手机由 `scripts/build-mobile-ui.mjs` 将同一 Vite 入口打成单 HTML，由 `mobile/App.tsx` 加载。主题统一应用到受信 Web 文档的 `html[data-theme]` 和有效 `color-scheme`，确保 Portals、原生表单控件和滚动条有一致基础。移动画布覆写由已有随包 `meta[name="homer-mobile"]` 标记或据此投影的根属性限定，桌面窄分栏依旧使用桌面色板。

桌面读写和通知沿 `permissionCaller` 校验当前受信主框架及导航代际。手机沿现有内部导航检查与消息类型校验，外观应用确认和保存使用独立的 WebView 文档 nonce。主题就绪同步与凭据恢复独立，Android 页内片段变化保留当前文档的确认和连接。两个桥都只暴露外观枚举及确认状态。主题不会改变主对话、草稿、队列、事项和批准的配对。存储不进业务库、账号、配对载荷或服务协议，也无需数据迁移。

桌面优先让操作系统管理真正的菜单、系统对话框和窗口装饰，Homer 管理自有窗口底色、标题区及控件。Electron 的全局 `nativeTheme.themeSource` 也会影响同进程内容的 `prefers-color-scheme`。本方案保持它的系统默认，因而 Preview 独立网页仍可遵从自身或操作系统外观。若后续要让所有原生菜单也跟随 Homer 手动覆盖，先验证外部页面的影响范围，再决定是否扩展。[Electron nativeTheme](https://www.electronjs.org/docs/latest/api/native-theme)

## 共享 Web 变量与正式组件

先在 `ui/homer-styles.css` 维护一套 Web 语义变量。沿用 `--canvas`、`--surface`、`--ink`、`--muted`、`--line`、`--strong-line`、`--soft`、`--focus`、`--link`、`--control` 和错误变量。仅为确有区别的角色增加变量，例如主按钮前景、用户气泡和选中描边。浅色先保留原值，深色覆盖同组角色，移动只覆盖画布与必要的相邻表面。Homer 主 UI 采用根主题选择器，局部样式和生成工具类都消费同一有效主题。设计原则沿用 [电脑与移动端共同视觉原则](../../ui/DESIGN.md#2026-10-31-电脑与移动端共同视觉原则)。

| 表面 | 已有接点 | 改动 |
| --- | --- | --- |
| 对话与输入 | `ui/homer-styles.css`、`ui/homer-composer-input.css`、`ui/homer-message-queue.css`。用户气泡 `#ebe7df/#dcd5c9`、阻塞输入 `#faf9f7`、主操作白字与 hover、浅色阴影是现有固定值 | 按语义替换，核对输入正文与占位符、Lexical 光标/选区、草稿恢复、引用和附件状态，以及发送、停止、禁用、失焦 |
| 工作状态与事项 | `ui/task-status.tsx` 的 `.homer-task-status` 覆盖顶栏入口、浮层 Portal 和固定侧栏。`ui/vendor/task-status/source.css` 自有 HSL 色板，`scripts/build-task-status-css.mjs` 对系统深色做了顶栏例外，`ui/task-status.css` 还对固定侧栏强制浅色前景 | 将 `@theme inline` 的 background/card/popover 接 `--canvas` 或 `--surface`，foreground 接 `--ink`，muted 前景接 `--muted`，primary 及前景成对接入，border/input/ring 对应 `--line` / `--strong-line` / `--focus`。同步改 `ui/task-status.css` 中 `hsl(var(--muted-foreground))` 等消费者，移除侧栏固定前景与局部 `--muted` 对全局文字色的遮蔽。把仍需的 `dark:` 工具类连到根有效主题，移除只为浅色顶栏保留的例外。改源和脚本并重生成 `components.css`，保留作用域、当前/归档、运行圆环、Worker 数与打开详情的结构；用 `ui/task-conversation.css` 核对事项对话和详情 |
| 助手组件与弹层 | `ui/vendor/assistant-ui/*.source.css` 的 `@theme inline` 已将多数颜色映射到宿主。Base UI / Radix / cmdk 提供交互与焦点；Lexical 沿现有 CSS。官方 Diff Viewer 提供 `--diff-add-bg`、`--diff-del-bg`、增删边线/文本等局部变量 | 先改宿主映射或已公开样式钩子。检查编译出的 `dark:`、固定红绿蓝工具类及透明遮罩，实际使用的分支改随有效主题。覆盖审批危险操作、问题选择、工具失败、菜单 Portal、附件 Dialog、来源与计划；补局部规则时以稳定 `data-slot` 或现有类为界。生成样式由现有编译链更新 |
| 设置、导航与 Preview 外壳 | `ui/homer-styles.css`、`ui/canvas-panel.css` 中有设备名输入、账户/权限/扫码、配对状态、选中标签、源码定位、选区、遮罩和回退固定浅色，导览遮罩还有独立系统深色判定 | 外壳、表单、反馈提示、空态与控件换用主题角色，扫码二维码保留自身明暗对比。对来源与样式资产（如导览图片）保留原像素。使用真实窄栏验证背景和 Portal，不重做布局 |
| 正文与成果 | `ui/homer-app.tsx` 导入 highlight.js 的 `github.css`，`ui/canvas-panel.css` 有 Preview 源码令牌局部色，`ui/mermaid-diagram.tsx` 已映射 `--pele-*` | 代码块和只读源码分别应用受根主题控制的浅/深语法色，并核对命中行、滚动和复制。优先验证 Mermaid 已有变量是否全覆盖其生成图，只有具体不生效的机型或语法再补局部适配。验证 KaTeX、Markdown 表格、引用、链接和 Patch 增删 |

先复用现有变量、组件属性、样式插槽和编译作用域。视觉目标可以通过局部明暗、层次及焦点表现达成。现有的字号、圆角、动效、排版与触控几何为实现基线。固定色逐个按其语义判断，主题切换不得重挂会话、输入、弹层、预览或列表。

现有事项、审批卡与 Patch 预览的生成 CSS 都含按系统深色匹配的规则。将 Homer 组件的 `dark:` 在现有 Tailwind 源和生成器接到 `html[data-theme="dark"]`，统一覆盖组件根节点、后代和挂在正文下的 Portal，保留原有作用域。同步更新受影响的生成 CSS。`scripts/build-mobile-ui.mjs` 直接运行 Vite 并消费这些文件。用干净候选分别构建桌面 Web 与移动单文件，核对随包 `chat.mjs` 中已内联本次样式，并以系统与手动选择相反的组合验证两端命中同一套规则。

## 移动原生壳

- `mobile/App.tsx` 当前 `StatusBar` 固定 `dark-content`，`StyleSheet` 中安全区、WebView、扫码、连接和通知使用固定浅色。保留布局和入口，将原生实际使用的少量颜色集中为浅/深常量，对照 Web 的画布、面层、前景、边线、按钮和错误。由原生偏好快照直接驱动。深色的 safe-area、WebView 容器和加载兜底为 `#000000`，状态栏图标按有效主题取反；Android 底部系统导航按当前 edge-to-edge 行为实测图标与底色。键盘和系统弹窗使用系统支持的外观。
- `mobile/app.json` 目前缺少 `userInterfaceStyle`，应用依赖未声明 `expo-system-ui`。实施时按 Expo 的 `automatic` 接系统外观，用项目固定 SDK 核对 Android 所需的 `expo-system-ui`、生成配置和版本，iOS 核对构建后的 plist。手动浅深优先驱动 Homer 自有视图和状态栏，系统控件是否能随应用偏好独立变化以两端候选包为准。[Expo 外观配置](https://docs.expo.dev/develop/user-interface/color-themes/) · [Expo 系统栏](https://docs.expo.dev/develop/user-interface/system-bars/)
- Android 先核对 Expo 生成工程和候选包。当前 target SDK 为 37，随项目 WebView 的 `forceDarkOn` 调用旧 `setForceDark` API，单设为 `false` 无法证明算法暗化关闭。用实际应用浅深两种手动覆盖验证没有双重暗化，只在发现平台有额外暗化时补对应原生配置。启动闪屏及相机、相册、系统分享仍须原生验收，纯黑像素验收限 Homer 自有界面。[Android WebView 深色](https://developer.android.com/develop/ui/views/layout/webapps/dark-theme)

## 批注和嵌入内容

- Homer 自有 `AnnotationCommentForm` 在 `ui/annotation-comment-form.css` 使用独立深色样式，文本、图片和网页路径共用表单。首期保留经确认的弹层外观与蓝色工具强调色，验收正文、占位、错误、按钮对比及暗图/亮图上的边界。需要调整时通过表单自有变量在各挂载点做同一最小变化。 `ui/image-annotation.tsx` 的 Annotorious 已使用 `ImageAnnotator.style` 控制选区颜色与描边，必要时从该接口和现有标记样式补可视性，保留编号、选区、手柄和草稿。
- 网页批注 `ui/browser-annotation.tsx` 挂在自有 Shadow DOM，受控样式随构建注入。即使以后让它跟随主题，颜色也只投递给工具宿主，网页根样式保持页面所有。附件 HTML 的 `ui/annotation-frame.tsx` 使用固定 Agentation 3.1.2，工具栏有自身主题切换，`AgentationProps` 没有受控主题属性。源码声明中的 `lightMode` 属于单独的 `AnnotationPopupCSS`，工具栏 `className` 是定位和层级接口。保留工具自带外观及既有窄屏适配；有具体可读性问题再局部修正，无需为同步换主题改写 Shadow DOM 或扩展第三方补丁。
- 外部网站、HTML 成果和 PDF 由各自页面或阅读器决定配色，图片、截图和视频保留原像素。只调整 Homer 预览边框、加载遮罩、标题、操作和空态。外部 `WebContentsView` 与附件 iframe 的导航、CSP、sandbox、预加载和批注权限沿原契约。首期不做网页反色、CSS 注入换肤或 PDF 重绘。源码视图与 Homer 渲染的 Markdown 属于本方界面，随主题切换。参见 [Preview 架构](preview-architecture.md)及[现有批注设计](../2026-10-25-annotation-comment-form-unification.md)。

## 实施次序与成本

1. 先用正式 Web 组件打通三态、根语义变量与设置控件，使用隔离浏览器和桥接替身对照桌面三栏、窄窗口、手机主对话和工作状态/事项，定下画布与表面的边界。
2. 同一候选补齐事项生成 CSS、固定颜色、Markdown/源码、浮层及批注边界。先验证在真实界面出现的固定色与覆盖规则，对照浅色基线；只向实际消费者补变量。该段工作量主要在状态覆盖、生成样式的作用域与层叠。
3. 接通原生持久化、首屏与系统外观，跑桌面和移动打包形态的复验。移动涉及 Expo 原生配置重建及 iOS/Android 差异，成本高于 Web 色板更换。最小方案用一份 Web 色板加对应的少量 RN 常量，逐项核对两端色值。先用简单映射，等出现实际同步成本再评估共享生成流程。

复用现有布局、组件、桥接与数据 owner。新增工作集中在一个设备偏好字段、少数样式变量及必要原生接线，避免新增主题服务、全局状态库、通用桥或第二套组件。增强系统菜单联动、第三方工具皮肤和跨设备同步均有单独成本，留给有明确需求的后续方案。实际工时待正式组件及两端原生探针后估算。

## 验收

| 层级 | 后续必验 |
| --- | --- |
| 定向离线 | 三态解析、缺失/无效偏好、重启读取、系统改变时显式覆盖优先。模拟连续操作与「先成功保存深色、再保存浅色失败」，核对在途禁用、同一已确认状态与重启结果。验证桌面受信框架、移动内部导航/nonce、非法值；校验干净构建的桌面和移动产物包含同版生成 CSS，并维持移动无外部样式资源 |
| 隔离浏览器正式组件 | 桌面可容纳三栏的宽度、窄桌面及 390/320 CSS px 手机尺寸，分别核对浅色、深色、跟随系统及与系统相反的显式设置。覆盖首屏、热切换、设置/Portal、主对话气泡与输入、运行/阻塞/错误/空态、事项当前/归档/详情、审批、附件与 Preview。复核滚动、草稿、选中项、焦点和正在查看的预览在切换后保留 |
| 对比度与可用性 | 最终 DOM 中普通文字至少 4.5:1，大字至少 3:1，需要辨认的控件边界、选中标记与焦点至少 3:1。Demo 选中底与导航面约 1.3:1，选中描边与选中底桌面约 3.40:1、手机约 3.64:1。事项、Preview 标签和设置单选依赖可见描边、勾选或既有等效标记，并保留键盘焦点和可访问选中语义。手机输入轮廓对内容面约 3.35:1，普通分隔线约 1.27:1，仅作装饰性分隔。正式界面仍需按实际相邻背景、叠加透明度以及触摸、字号、减少动画和强制颜色实测。[WCAG 2.2](https://www.w3.org/TR/WCAG22/) |
| 桌面 Electron 候选 | 隔离 profile 遍历浅系统下保存深色、深系统下保存浅色的冷启动，核对跨端口恢复、窗口底到首屏同色、热切换及系统变化。macOS（按交付平台验 ARM/Intel）、Windows 记录整窗截图及安装版本，复验 Preview 外部网页/附件配色、批注、遮罩与键盘 |
| iOS / Android 候选真机 | 用两种与系统相反的已保存选择冷启动，检查安全区、状态栏、底部系统区、启动闪屏，以及 WebView 新文档首屏。OLED 设备用截图抽样本方纯黑聊天留白并现场确认观感。验证热切换不触发 WebView 重载或连接启动，以及原生连接/扫码/拒绝/重连/更新、键盘、旋转、前后台与系统切换。记录有无白闪、双重暗化或草稿丢失，以及机型、系统、构建号和选项 |

验证使用隔离资料目录和合成内容，复用 [Homer 测试入口](../testing.md)里的组件与 Preview 专项。浏览器截图只能确认 Web 表现，实机和安装版各自记录。

### 实施验证记录

- Node 22.22.0 下桌面 Web 构建、移动单文件构建与原生 TypeScript 检查通过。iOS、Android Metro 均导出 Hermes bundle。Expo introspect 核对 iOS `UIUserInterfaceStyle=Automatic`、Android `expo_system_ui_user_interface_style=automatic` 与 Activity `uiMode` 配置。
- 桌面 shell 合成检查覆盖窗口初始底色、跟随系统、显式偏好、写失败和受信主框架。定向联合检查 477/481，通过项包括新外观和任务状态组件检查，4 项 adoption runtime 失败在基线同样复现。手机原生模拟套件 42/42，覆盖安全区颜色、写入未确认时的界面、失败后重启、文档 nonce、Android 片段跳转和重载。
- 隔离 Chrome 以合成数据核对实际组件。桌面 1440／760 CSS px，手机 390／320 CSS px，覆盖桌面热切换、草稿与 Preview 保留、手机 OLED 画布和事项详情，以及设置回执。手机浏览器使用同一随包 HTML 与合成消息桥，切换前后连接启动一次。手机单文件专项两项通过。Chrome 退出码为 0，未强制停止或触发 teardown watchdog。
- 首屏的实际原生合成、系统栏、键盘、Android 双重暗化、OLED 屏显、签名安装及发布待验证。

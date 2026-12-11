# Codex 原生审批与问答接入方案

2026-11-27 · 已按方案接入隔离源码候选，待独立代码审查和安装验收。实施基线为 Homer 随包 Codex `0.171.0-alpha.7`。本方案覆盖固定版 app-server 发给宿主的全部请求方法，对每项给出接入或明确的条件。验收以 Main 和 Worker 从收到原生请求到 Codex 收到正确响应的完整链路为准。Codex 负责 MCP、工具执行、沙箱和原生策略，Homer 负责展示、请求归属和用户决定回传。标准 MCP 表单和 URL 可以使用现有引擎。

## 统一操作权限

2026-12-11 用户确认分两阶段推进。桌面「设置 → 操作权限」提供两档，Main 和 Worker 使用同一档。取消严格档及其 Codex 修改探索。

### 第一阶段

| 模式 | 行为 |
| --- | --- |
| **Full access** | 使用随包 Codex 的 `danger-full-access` 与 `never`。原生操作可使用系统和托管策略允许的文件及网络。 |
| **Approve for me** | 沿用 Homer 原有审批流程和 Codex 配置。显式设置的沙箱（包括命名权限配置）、联网开关、审批策略及审核者按原有优先级生效。Worker 的请求到达宿主后，继续由 Main 按当次委托决定或交给本人。 |

两档均保留 Homer 自有工具的校验与审批、用户业务授权、标准 MCP 本人交互、系统权限、设备身份及外部服务授权。账号管理引擎沿用专用控制权限。

新建正式资料沿已确认的 Full access 默认值，已有、接管及测试资料沿用 Approve for me，已有显式档位保留。旧候选档 `ask-for-approval` 在读取时回到原权限路径，无需写入迁移。切换复用桌面确认与安全停机流程，确认停机后只写桌面档案，重启应用。Codex 原配置和授权文件留在各自来源。Full access 在新建、续办及供应商切换时核对原生返回的沙箱和审批策略，托管策略拒绝时可在设置中切回 Approve for me。

固定版可在冷续办及供应商分叉时继承旧线程的权限。明确切回 Approve for me 后，Homer 在继续旧线程前传入并核对当前显式配置。配置缺项时，以托管默认与允许范围为先，采用可确认已有信任决定的项目工作区沙箱，明确标为不受信任时恢复原生的相应审批策略。Windows 和无法确认信任根的目录（例如缺少明确目录选择的链接工作树）在缺项时使用只读沙箱。保留按本次申请审批的路径。模型轮开始前核对返回值，设置页展示档案选择。Windows 原生沙箱关闭时接受 Codex 将显式工作区档缩为只读。

第一阶段验收覆盖档案兼容、切换确认、未确认停机、续办及生效值。同一版本的真实模型、生产安装与配对设备联验另行记录。

### 第二阶段

在 Approve for me 中探索可核对和可撤销的授权记忆。优先复用 Codex 原生规则和现有本人回执。仅在能够准确说明被允许的对象、动作、参数覆盖、项目或目录、账号和有效期，并能验证保存与撤销后的实际生效状态时，开放对应授权。每次决定按原来的作用域和有效期处理。代审与自动审核继续按原流程执行。

此前随包版隔离试验观察到，命令前缀可跨进程匹配，也会覆盖后续参数及工作目录，原生共享规则文件难以证明相同条目的写入归属。原生 MCP 持久许可按服务器与工具保存，可跨参数复用，仍需证明稳定的工具与账号身份及配置来源。文件会话授权仅覆盖同一热会话，冷恢复后需重新核验。浏览器、Preview 和系统能力的存量授权沿各自入口。后续方案应先做范围和撤销验证，并区分规则状态、原请求回执及操作实际结果。

## 协议清单与接入边界

以固定版的 [生成类型](https://github.com/openai/codex/tree/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/schema/typescript) 和 [请求/响应定义](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/src/protocol/common.rs#L1907) 为准。JSON-RPC 请求 ID 的字符串和数字类型原样保留。以下响应形状只列业务字段，实际封包使用原请求 ID。

| 原生请求 | 当前 Homer | 本次实现目标和响应 |
| --- | --- | --- |
| `item/commandExecution/requestApproval` | Main 和 Worker 已接。当前支持单次接受和拒绝，Worker 可在既有委托内由 Main 审核。 | 复用审批卡，核对命令或实际输入、目录、网络及附加权限。当前入口按固定版选择回传 `{decision}`。批准需要 `accept` 可用，原生请求如显式列出决定还须提供 `decline`。会话允许和策略变更保持不可用。审阅不足时明确显示不可批准，尤其是 `writeStdin` 缺少可核对的实际输入或目标。实验性 `humanCommand` 需要 `requiredHumanApproval`，现有初始化未声明，维持条件未满足。 |
| `item/fileChange/requestApproval` | 已接单次决定。现行路径不批准 `grantRoot`。 | 复用审批卡，完整展示目标、移动及补丁，回传 `{decision}`。扩大根目录的决定要有单独、可审阅的授权语义。 |
| `item/permissions/requestApproval` | 已接临时权限。宿主核对所选文件系统和网络权限是原请求子集，限定本轮。 | 继续回传 `{permissions, scope:"turn"}`，拒绝回传空授权。卡面解释所请求和最终授予的范围。 |
| `item/tool/requestUserInput` | 已接当前普通输入，支持题目 ID、选项和自由文本。秘密输入被明确拒绝。 | 复用原题目与答案链路，使用 `{answers:{[id]:{answers:[...]}}}`。保留选项及自由输入语义。秘密输入走下方条件。 |
| `mcpServer/elicitation/request` | 仅接受带已支持审批标记的空 `form`，要求活跃轮次。普通工具审批和插件安装有各自的授权规则。 | 同次补齐可确定归属的通用标准 `form` 和 `url`，明确识别缺少可验证作用域的调用。回传 `{action:"accept"|"decline"|"cancel",content,_meta}`，结构化数据按原 schema 校验。保留插件安装的目标校验及本人回执要求。 |
| `item/tool/call` | 已接当前会话注册的动态工具。 | 维持原工具归属检查与 `{success,contentItems}` 结果。无需用户卡。 |
| `account/chatgptAuthTokens/refresh` | 未接外部托管 ChatGPT 令牌刷新回调。 | 维持现行账号路径。只有 Homer 承担外部托管账号且具备会话绑定的刷新实现时，才按固定版响应类型回传令牌。 |
| `attestation/generate` | 初始化明确配置 `requestAttestation:false`。 | 维持关闭。若将来接入，需要真实平台证明及对应原生响应。 |
| `applyPatchApproval` | 旧版启动接口使用的文件审批。 | 现行 `turn/start` 使用新版文件审批。历史记录继续按旧数据读取。 |
| `execCommandApproval` | 旧版启动接口使用的命令审批。 | 现行 `turn/start` 使用新版命令审批。历史记录继续按旧数据读取。 |

命令和文件审批按现有权限政策交付。固定版出现会话批准、扩大根目录或修改策略的决定时，应在同一入口准确识别并说明是否可用。一次批准只覆盖当前请求，禁止把会话允许等决定转换成单次允许，或反向扩大授权。是否增加会话级授权属于明确的产品政策选择。

固定版还有 `openai/form`、`openaiForm` 和 `openai/userVerification`。前两者需要分别核对其能力协商、字段和响应，可在同一表单框架内加经验证的模式。设备验证需要受支持的平台验证和真实 proof。当前无端到端证据，本候选须明确呈现不支持并保持对应能力未声明。原生问答的 `isSecret` 也保持明确不支持。要支持它，答案需要从用户输入直接交给仍在等待的原生回调，避免进入通用消息、持久回执、日志和通知。标准 MCP 表单用于非敏感数据，敏感交互使用 URL 模式。 [固定版模式定义](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/src/protocol/v2/mcp.rs#L814) · [MCP Elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)

标准表单能否送达还受 Codex 运行策略约束。固定版上游测试覆盖 `approvalPolicy: never` 加全权限的组合。具备标准表单输入扩展、符合条件的交互线程可以收到请求，未声明能力或不适用的线程来源仍可能由引擎直接拒绝。具备用户交互回调的 Homer 连接按固定版 `InitializeCapabilities.extensions` 声明 `openai/standard-form-input`。Main 与 Worker 的固定引擎默认配置均在真实轮次完成合成回环。既有线程来源与审批策略继续适用，其他来源与权限组合受原生引擎限制。专用表单和证明能力继续各自独立。 [初始化能力](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/schema/typescript/InitializeCapabilities.ts) · [固定版转发条件测试](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/tests/suite/v2/mcp_tool.rs#L521) · [Homer 初始化](../../src/engine.ts#L602)

## 实现路径

1. 在 [engine.ts](../../src/engine.ts) 继续统一分派。以固定版生成类型约束方法、模式和响应，运行时沿 [worker-interaction-protocol.ts](../../src/worker-interaction-protocol.ts) 校验入站字段。区分操作审批、普通输入、MCP 表单和链接。现有 `codex_approval_kind` 仅用于已有审批语义。通用标准模式根据 schema 和调用归属路由，无须逐个服务器登记。未知方法、模式或本客户端未支持的 schema 明确返回失败，日志只留错误类别和归属标识。
2. 沿 [worker-native-requests.ts](../../src/worker-native-requests.ts) 绑定原 app-server 实例、当前 Main 或 Worker 的真实调用作用域、线程及请求 ID。固定版会把当时的活跃 `turnId` 补给部分原本无轮次的请求，入站 `turnId` 只能校验一致性。独立 `mcpServer/tool/call` 只用于测试及诊断，运行中的模型轮次与独立调用互斥，无法归属的标准回调直接结束。本次在可归属的产品轮次接入标准模式，独立直调列为有明确入口后才验收的路径。若加入直调，发送前在同一请求桥登记连接、线程、服务器、出站调用和有效期，并让直调与同作用域活跃轮次互斥。回调协议没有通用父调用 ID，无法唯一归属时结束请求而不显示可操作卡。调用结束、取消或进程退出立即失效，等待期间纳入现有安全退出和引擎重建门禁。 [固定版轮次补填](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/src/bespoke_event_handling.rs#L917)
3. 复用现有待答卡、[交互记录](../../src/worker-interactions.ts)和[网页待答投影](../../src/web-homer.ts)。标准 Elicitation 在既有用户决定入口增加按模式校验的结构化分支，用原交互 ID 绑定活跃回调，提交 `{action,content}`。接受表单携带 JSON 对象，接受 URL 和拒绝、取消使用 `content:null`，标准响应固定 `_meta:null`。现有字符串问答与操作审批继续使用各自的响应。标准 MCP 输入显示在真实用户的待答界面。当前授权模型没有可核验的字段级代答授权，表单数据和打开外链由用户明确决定。服务端 `_meta` 只辅助识别既有审批，目标、范围和本人回执仍按原路径核对。用户提交后的持久记录只保留动作、来源和状态等必要回执，表单值及完整 URL 仅用于授权待答和活跃请求回传，不写聊天正文、通知、诊断日志或模型可见的 Homer 信箱。供 Main 在委托内代答的字段只向其投影已授权的必要信息。交给 MCP 的值及结果由远端按其协议处理。
4. 复用 [ElicitationForm](../../ui/vendor/assistant-ui/elicitation-form.tsx) 的布局、焦点和提交状态，用现有控件覆盖固定版扁平 schema。支持文本和声明的格式、布尔值、整数、数字、单选、多选、旧版 `enumNames` 和带标题选项。宿主集中校验必填、长度、范围、选择数量及合法值。显示标签与回传值保持独立。默认值可以预填，经明确提交后发送。未填可选字段省略，保留有效的 `false`、`0` 和空数组。标准空表单明确提交后回传 `{}`。现有工具和插件审批沿各自的原生响应。
5. URL 卡必须在任何网络访问前显示来源、目标域名和完整 HTTP(S) 地址，禁止预取。由作出决定的设备打开系统浏览器。桌面复用外链原生确认与 `shell.openExternal`，手机复用 `Linking.openURL`，两端都要让打开结果可用于原回调。浏览器流程与可被客户端或模型读取和操作的 Preview、内嵌网页隔离。最终确认前复核卡仍有效，取消系统确认时不发送 `accept`。明确的打开失败显示失败，如卡仍在可由用户再次选择。打开结果不明时保留已发的打开权，重连后可明确取消原请求，宿主只回传一次原生取消。取消仅结束 MCP 等待，已发出的打开操作仍可能启动系统浏览器。打开前会核对本机最新收到的待答状态，其他设备的决定尚未送达时仍可能发生交错。卡片同时显示宿主提供的主对话或事项标题。跨端先由宿主确认当前设备获得本次决定权，避免两个设备各打开一次。`accept` 表示用户已同意导航，身份验证或服务端授权是否完成由远端流程决定。 [MCP 安全打开要求](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation#safe-url-handling) · [桌面外链入口](../../packaging/electron/main.mjs#L1187) · [手机外链入口](../../mobile/App.tsx#L261)
6. 刷新与短暂断线时，从仍有效的原回调恢复同一待答卡。区分用户决定已提交、Codex 回调已结束和 MCP 服务收到的结果。固定版在解析响应及提交 `ResolveElicitation` 前就发出 `serverRequest/resolved`，格式错误还可能转为拒绝。`deliveredAt` 可复用为原生回调结束时间，界面只显示对应事实。用户拒绝、取消和等待超时时，宿主对仍归属且存活的标准请求一次回传 `decline` 或 `cancel`，同时让旧卡失效。原生先取消、所属轮次或直调已结束、进程退出时，只关闭原卡和等待。宿主重启只读取历史状态。发送结果不明确时记录不确定，不重放决定、调用或浏览器打开。 [固定版回执顺序](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/src/bespoke_event_handling.rs#L1807) · [现有回调结束处理](../../src/worker-native-requests.ts#L118)

历史审批与问答沿现有读取路径。桌面与配对手机共用宿主决定和回执。活跃标准卡通过新投影传给支持的界面，旧待答页保留旧字段。旧手机包在同一请求上的回退行为、升级提示和跨端决定仍待实测。对话和授权沿[主 Agent 与 Worker 会话架构](main-worker-chat-architecture.md)，跨端兼容沿[移动设备配对契约](mobile-device-pairing-architecture.md)。

### Worker 审批与本人交接

[统一 Worker 宿主审批](main-worker-chat-architecture.md#统一-worker-宿主审批)在隔离候选中保留普通 MCP 代审，并为插件安装强制核对本人回执和安装前目标。标准 Worker 表单和外链先登记原 Run 的 Main 待答。Homer 只读取模式、外链主机、固定用途提示和决定状态。服务自由文本及未独立核验的服务名仅供本人卡片和原回调使用。Homer 升级后用户通过专用卡操作，宿主以首次有效提交记录简短决定并送入原待答的 Main 输入。表单值留在原活跃回调，由宿主在 Homer 回复匹配决定后核验并回投。外链沿用作出决定的设备和原打开回执，服务端认证另行核对。宿主在 Homer 回复前发现原请求失效时丢弃暂存值。Main 自身的标准请求继续由用户直接处理。

## 审批与提问统一展示

2026-12-11 已确认以下展示与作答方向，并接入待提交源码候选。适用于对话中用户可见的待答卡与对应回执。旧界面与历史实现见[问答流程简化与官方组件实施](../2026-10-23-question-flow-simplification-implementation.md)。

### 已确认

- 所有审批共用一套展示层，问答沿用同样的标题、内容和操作布局。主 Agent 和 Worker 使用同一套样式。支持命令、命令联网、文件改动、本轮额外文件或网络权限、MCP 工具、插件安装、桌面窗口和预览定位。MCP 表单仍显示原字段，链接仍显示目标域名和完整地址、经本人确认后打开系统浏览器。
- 问题正文直接显示在卡内。自由答复在卡内输入，省去「回答此问题」和切换主输入框的步骤。可自由填写且有固定选项时，输入框放在选项末尾，不另设标题。输入内容后在框内显示完成按钮，也可按回车提交。输入法组字和选词期间的回车只交给输入法。单题省略进度。
- 去掉「Homer 提问」「原请求」和单独的灰色说明区。关联事项采用现有对话气泡的标题样式。用户作决定所需的目标、理由、风险和有效范围留在卡内，较长的命令、路径、补丁或参数可沿用现有详情展开。区分当前操作、本轮、指定目标及实际支持的持久范围。
- 题卡跟随对话气泡宽度，按实际对话列自适应。审批与问答的主操作放在操作区最右侧，窄窗也要保证文字、表单和按钮可读可操作。
- 复用原请求身份、路由、授权校验及回执。业务答复仍交主 Agent，Codex 结构化问答仍按原题目 ID 回传，操作审批仍按原权限协议回传，MCP 表单或链接仍走专用回调。保留现有待答可见范围和本人决定要求。每张卡的输入和提交绑定原请求，历史回执只读，并区分决定已接收、原回调已结束、回传未确认和原请求已失效。

### 普通 MCP 工具审批按钮

已确认普通 MCP 工具审批只在卡内显示「拒绝本次操作」和「允许本次操作」，允许仍受原有可批准条件约束。移除卡外的「取消本次请求」按钮。拒绝继续映射为 `decline`，允许继续映射为 `accept`。

协议层继续支持 `cancel`，兼容仍能提交取消的旧客户端，并保留原有取消回执和失效处理。标准 MCP 表单和外链另用现有取消入口来结束服务的输入等待，包括外链打开结果未确认的场景。命令审批仅提供原生 `cancel` 作为不批准选项时，继续提示拒绝可能中断当前轮。

普通工具审批发生在工具实际调用之前。现有 `decline` 和 `cancel` 回传的 `content` 和 `_meta` 都是 `null`。固定版 Codex 将前者解析为拒绝、后者解析为取消，并分别把“用户拒绝了这次 MCP 工具调用”和“用户取消了这次 MCP 工具调用”作为当前调用的结果交给模型。两条路径都跳过本次调用，服务都收不到这次 `tools/call`。取消另有内部度量标记。旧请求过期不会变为允许或被重放，两种决定都不会持久禁用该工具。后续是否提出新调用由 Agent 根据任务和用户指示决定，并重新适用届时的授权策略。 [Homer 回传](../../src/worker-interaction-protocol.ts#L166) · [固定版决定解析](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/mcp_tool_call.rs#L2507-L2543) · [固定版调用跳过及度量](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/mcp_tool_call.rs#L307-L404)

在随包 Codex `0.171.0-alpha.7` 的隔离试验里，主 Agent 和 Worker 各自在同一轮对同一个合成工具先拒绝、再取消、最后批准。合成模型端分别收到 `user rejected MCP tool call` 和 `user cancelled MCP tool call`，只有最后获准的调用到达 MCP 服务，两轮均完成。后续调用由合成模型脚本指定。这项实验证实引擎允许继续，真实模型如何选择仍取决于任务和指示。标准 MCP 表单或链接发生在服务请求用户输入时，其拒绝和取消交给服务解释，另见下方既有隔离验收。

### 实施验收

实现沿现有 `ApprovalCard`、`QuestionFlow` 和 `ElicitationForm`。`QuestionFlow` 的可选底部区域用于在固定选项后放自由答复。卡片从原待答投影取事项 ID，具备 ID 时才提供跳转。旧主输入框草稿恢复为普通草稿，原问题的答复草稿从同一事项对应的卡片恢复。卡内待确认答复保存交互 ID、提交 ID 和草稿版本。回执按原 ID 查询，卡片先于回执消失也继续核对，只有匹配的已接收回执能清除对应版本。展示接入沿现有权限策略，命令前缀的永久批准准入由统一操作权限事项决定。

- 用现有组件和隔离合成数据核对全部类型及代表状态。覆盖桌面宽窗、窄窗、侧栏和 Preview 同时打开、长内容、键盘焦点和实际中文输入法。检查有无选项、单题与多题、长表单、框内完成按钮与回车只提交一次。
- 核对主对话与事项中的既有可见范围和配对手机入口。覆盖多个待答并存、切换对话、刷新或断线重连、草稿恢复、旧客户端兼容与桌面手机同时提交。普通聊天及其草稿保持独立；旧请求的迟到回执不能影响新问题或其他卡片。
- 核对允许、拒绝、取消、超时、失效、未知回执和准确重试。使用原请求 ID 验证只回传一次，按实际请求保留不同权限范围，确认历史按原决定显示，回执含义与实际操作结果一致。记录隔离渲染、安装版和配对真机各自的证据和未验项。
- 普通 MCP 审批专项覆盖主 Agent 及 Worker 升级到用户的待答卡。检查允许和拒绝都在卡内、允许在右侧、卡外无取消，拒绝只回传一次 `decline` 且工具未启动，允许仍按原请求回传 `accept`。检查旧客户端的有效取消仍对应原请求、旧取消回执保留、失效决定不重放。另核对标准表单及外链取消仍结束原等待，命令审批仅支持取消时仍显示原有后果提示。

候选定向组件、上游适配及原生交互协议测试通过。隔离 Chrome 在 1440、390 和 320 CSS px 通过卡内问答、未知回执、原卡消失后的回执恢复、多题、输入法组字事件防提交及草稿分离，浏览器正常退出。相同视口中，普通审批卡与对话列分别同为 760、374 和 304 CSS px，允许位于拒绝右侧，且无卡外取消。审批原请求链接聚焦超时也在改版前源码复现。标准 MCP 和交互完成态的浏览器专项出现退出 watchdog，保留待复验状态。实体输入法、安装版和配对真机待验。

## 验收与版本约束

| 层级 | 验收证据 |
| --- | --- |
| 固定版契约 | 对照完整 `ServerRequest` 清单，验证所有已接请求的真实原生响应，包括数字与字符串 ID、批准与拒绝、合法权限子集、当前不支持的扩大授权、秘密输入、专用表单、设备验证、未知方法及变体。引擎升级时重新生成并核对请求、字段、响应和能力声明差异。 |
| 宿主与本地回环 | Main 和 Worker 的真实宿主入口分别覆盖命令、文件、权限、问答、MCP 审批、插件安装、通用表单和 URL。使用固定二进制与隔离服务，验证 legacy `elicitation/create` 和现代 `input_required`、stdio 和 Streamable HTTP、实际 Main／Worker 来源及权限组合、字段值和三种动作回传。加入同线程同服务器的直调与活动轮次重叠测试，证明补填轮次无法把直调误绑到活跃轮次。独立调用端到端通过才标为支持。新版按对应传输的配置独立开启。 |
| 回执与恢复 | 覆盖重复请求、ID 冲突、跨事项和跨线程、网页重连、跨端同时提交、晚到响应、拒绝和取消、用户等待超时、停止、宿主退出、进程重启及结果不确定。逐项核对实际回调次数、原生解析、合成 MCP 服务实际收到的结果、历史展示、表单值和 URL 不进入持久回执、旧卡失效和无重放。 |
| 界面与产品候选 | 桌面宽窄窗和配对手机覆盖真实渲染、键盘、触屏、长表单、焦点、数字和多选、域名展示及拒绝／取消。macOS ARM64 安装候选、适用的 Intel／Windows 分别记录证据。iOS 和 Android 各验证一条标准表单和系统浏览器闭环，覆盖第二次确认取消、打开失败及旧卡失效。现有审批用定向回归覆盖。合成回环可以证明协议和接线，真实服务兼容应以获准专项另行确认。 |

现有基线证据为 macOS ARM64 随包二进制的隔离 stdio 试验，标准表单和 URL 在旧版及新版协议均完成原生往返。该次用 `mcpServer/tool/call` 触发，请求的 `turnId` 为空。新版显式启用 `mcp_2026_07_28`，并给合成 stdio 服务声明 `CODEX_MCP_PROTOCOL_VERSION=2026-07-28`。本方案文档轮复跑了目前的请求解析和回调测试，共 22 项通过。新宿主接线、HTTP、桌面候选与移动真机均待实现后验收。MCP Skills、Tasks 和 Files 有各自的客户端扩展，本方案的交付范围是 app-server 用户交互。 [固定版协议开关](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/features/src/lib.rs#L1764) · [固定版无轮次回环测试](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/tests/suite/v2/mcp_tool.rs#L703) · [Homer 测试边界](../testing.md)


### 隔离源码候选验收（2026-11-27）

- 固定 Codex `0.171.0-alpha.7` macOS ARM64。Main 和 Worker 使用真实活跃轮次，通过合成 Responses 和 MCP 服务完成 32 种组合，覆盖 stdio、Streamable HTTP、旧版 `elicitation/create` 和新版 `input_required`，验证了表单与 URL 接受、表单拒绝、URL 取消、回调关闭及合成服务实际收到的值。活动轮次内的独立调用被拒绝。
- 新版 URL 兼容性。固定引擎仍要求 `elicitationId`。按新版规范示例省略该字段时，Main 的新版 stdio 对照收到 `unsupported MCP input request`，请求未到达 Homer。新版启用条件与其余权限策略沿用引擎。 [MCP 2026-07-28 URL 请求](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation#url-mode-elicitation-requests)
- 如已提交本次决定，界面可以区分回调尚未结束、Codex 回调已结束、回传结果未确认。适配层与用户界面不将 Codex 回调结束解释为 MCP 服务成功，URL 接受也只表示用户同意导航。
- 桌面 UI 生产构建、移动内嵌 UI 和移动 TypeScript 检查。1440／390／320 CSS px 隔离 Chrome 验证实际表单、长地址、键盘及触屏、系统二次确认取消、打开失败后重试及接受回执。系统浏览器使用合成桥，桌面原生入口由 Electron 壳契约测试覆盖。
- 待验 macOS 安装候选、Intel／Windows、Android／iOS 新旧真机、系统浏览器真实打开及常用 MCP 服务兼容。真实账号、模型和远端服务未用于本轮验收。

# Homer 内部链接规范

2026-12-10 · 消息链接已接入源码候选，待独立代码复审。主对话历史搜索是首个接入方。后续事项等模块可以复用同一格式和导航入口。

## 链接格式

使用普通 Markdown 链接承载 Homer 聊天页面内的 URI fragment。RFC 3986 将 fragment 的解析交给客户端，RFC 8288 提供了由响应交付链接目标的设计参考。Homer 由资源所属的宿主接口发出完整链接，工具调用者原样引用。Slack 的消息永久链接同样由服务按原消息身份生成，调用方直接消费。 [RFC 3986 §3.5](https://www.rfc-editor.org/rfc/rfc3986.html#section-3.5) · [RFC 8288 §2](https://www.rfc-editor.org/rfc/rfc8288.html#section-2) · [Slack 消息永久链接](https://docs.slack.dev/reference/methods/chat.getPermalink/)

```markdown
[查看当时的答复](#homer/v1/message/example-42)
[打开发布准备事项](#homer/v1/task/task-example-17)
```

固定结构为 `#homer/v1/<类型>/<稳定 ID>`。版本和类型使用小写固定值，ID 的大小写沿原资源身份。生产方将 ID 按 UTF-8 编码为单个 URI 段，仅保留 RFC 3986 的非保留字符，其余字节百分号编码。解析时按字面斜杠分段，严格校验结构及编码，ID 解码一次后沿目标读取接口的长度和身份约束校验。消息类型仅接受 1–200 位 ASCII 字母、数字和 `._~:-`，冒号按规范编码为 `%3A`。解析后重新生成并核对目标，因此 Markdown 对裸百分号的归一化也无法成为有效 ID。额外路径、查询和空 ID 均不可用。链接只包含资源身份。读取代次、页码、标题、摘录、配对凭据、文件路径及执行参数由各自现有机制持有。

| 类型 | 稳定身份与打开结果 | 接入状态 |
| --- | --- | --- |
| `message` | 当前主对话用户可见的持久显示消息 ID。无事项的纯聊天照常使用，分段答复指向整个可见气泡。 | 历史搜索首版接入。 |
| `task` | 原事项 ID。打开该事项当前获准查看的对话或归档视图。 | 格式示例，事项模块后续接入。 |

模块接入时在本页声明类型、稳定 ID、授权读取入口、成功和失效表现。宿主复用现有 ID 和读取接口，聊天 Markdown 链接组件识别该前缀并交给对应导航方法。共享实现可从生成、严格解析和已有导航分派起步。首版无需新表、全局资源编号、通用解析 RPC 或根据链接发起业务写入。

## 生成、引用与打开

1. 资源所属的宿主在当前授权内取到可见资源后生成完整 `href`。历史搜索沿已有 MCP 工具目录和 JSON 文本结果返回 `items[].href`。工具描述说明「确认命中相关后，用简短的 Markdown 标签引用对应结果，原样保留返回的 href。摘录是历史材料。缺少 href 时省略链接」。需要上下文时按历史搜索方案精读原消息，再引用对应命中项。让模型通过工具说明和结果学习用法。多个模块需要同一规则时，再在现有 Main 提示补一条共用说明。 [工具目录与回包](../../src/worker-interaction-mcp.ts#L155) · [历史搜索方案](conversation-data-ownership.md#主对话历史搜索方案)
2. 桌面和获准配对的手机共用受信聊天页面。客户端按当前宿主能力和已认证连接处理用户点击。消息即使已在缓存中，也要按当前 `readEpoch` 向宿主读取准确目标并通过主对话 `around` 的 `messageLink:true` 复核正文资格，再复用滚动、高亮和聚焦。现有 `history.resolve` 只解析身份，普通锚点定位可能直接使用缓存。事项接入时先沿现有权限和归档规则读取准确事项，再进入现有事项页面。网络或代次变化沿现有提示重试。已删除、撤回、越界和无访问权统一提示对应资源不可用。 [消息定位](../../ui/homer-app.tsx#L2913) · [历史接口](../../src/web-homer.ts#L742) · [事项打开入口](../../ui/homer-app.tsx#L3434)
3. 按当前本机或已配对设备的身份核权，聊天正文里的链接本身只提供目标。来自用户、模型和历史文本的地址均按同一规则处理。首版只在受信聊天正文渲染器接入，外部网页及成果预览沿各自原有边界。渠道携带原 Markdown 到实际渲染入口。微信和钉钉发送原样文字标签，图片标签取替代文字；Telegram 从原 Markdown 节点直接输出标签，并用代码实体保留可能自动链接的文字。兼容引用式、实体和反斜杠目标。主对话继续保存原链接。共享模型会话沿原有产品边界，外送降级仅处理链接传输。 [配对授权](mobile-device-pairing-architecture.md#4-配对与授权保留单表替换-cookie-依赖) · [历史搜索的读取授权](conversation-data-ownership.md#读取授权)

## 兼容与跨应用入口

同一地址在支持版本上持续指向同一资源，资源可用性由当前权限及存续状态决定。增加类型沿用 `v1`。确需改变既有语义时增设版本，同时保留旧地址的原有含义和解析。识别内部前缀但不支持类型或版本的客户端保留文字标签并提示版本不支持，禁止交给外部浏览器或其他目标处理器。尚无新解析器的旧客户端可能仍将其显示为普通 Markdown 链接。现有 `#message-` 引用继续沿原有处理路径，借助不同命名空间避免误跳。历史搜索原草案中的 `#history-message-` 尚未上线，首发直接采用本规范。 [URI 设计与所有权](https://www.rfc-editor.org/rfc/rfc8820.html) · [现有引用跳转](../../ui/homer-app.tsx#L353)

如果以后需要从邮件、IM 或系统入口打开 Homer，先确定如何选中正确的已授权主端，以及未安装、未配对和主端离线时的表现。届时可评估自有域名的 HTTPS 地址配合 Apple Universal Links 和 Android App Links，并映射到同一资源身份，聊天中的既有链接无需改写。自定义 URI scheme 也能提供系统入口，但需要各平台注册与处理，且现有配对 WebView 导航会拦截它。系统分发入口仍须沿原权限读取业务资料。 [Apple Universal Links](https://developer.apple.com/documentation/Xcode/allowing-apps-and-websites-to-link-to-your-content) · [Android App Links](https://developer.android.com/training/app-links/about) · [RFC 7595](https://www.rfc-editor.org/rfc/rfc7595.html) · [配对 WebView 导航](../../mobile/connection.mjs#L24)

## ChatGPT 的批注与复杂交互

用户提供的截图中，`Annotation 1` 显示一个浮层，内有选中文本和用户评论，旁边另有批注数量。OpenAI 产品更新日志确认了同类的回复批注功能，支持在选中文本上添加或编辑备注，再点编号回看。截图和公开资料没有给出这张界面的消息序列化、Markdown 标记、模型提示格式或渲染协议，因此不能据此指定可让模型生成同款浮层的语法。 [ChatGPT 与 Codex 更新日志](https://learn.chatgpt.com/docs/changelog#:~:text=Improved%20response%20annotations)

| 需求 | 可用机制与边界 |
| --- | --- |
| 点击查看原资源 | 普通 Markdown `[标签](href)`。Homer 的内部地址由本规范定义，点击时按当前权限打开。 |
| 显示选区、批注或来源信息 | 采用受信结构化数据，由客户端呈现。Homer 已有 `AnnotatedQuote` 保存原消息、选区摘录、位置和备注，可复用现有批注渲染。OpenAI 的 Responses API 另有结构化的 `output_text.annotations`，例如网页引用带类型、范围、标题和 URL。另有公开网页批注 API，网页可标记支持文本选择的区域或请求批注编辑器。这两项公开接口各有场景，均无法据以确认截图的内部格式。 [Homer 批注结构](../../src/web-history.ts#L12) · [现有批注展示](../../ui/homer-app.tsx#L3831) · [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/retrieve) · [网页批注扩展](https://learn.chatgpt.com/docs/annotations-extensibility) |
| 表单、卡片、交互图表及带状态的工作流 | OpenAI 对第三方插件公开了 MCP Apps 路径。服务将工具与 UI 资源关联，ChatGPT 在 iframe 中渲染，通过宿主桥与工具交换数据或发起调用。将来 Homer 若有这类需求，应按具体操作和权限评估受控组件。链接可继续提供只读导航，操作沿现有工具、回执与授权。 [OpenAI 插件 UI](https://developers.openai.com/plugins/build/chatgpt-ui) |

## 验收

- 用合成历史验证工具说明能让实际模型原样引用准确的 `href`。覆盖多条近似命中、精读后引用、空结果和无事项分段答复。
- 在隔离客户端验证普通链接与旧引用、键盘和触屏、已加载和未加载目标、缓存后撤回、错误线程、重启、代次过期及配对撤权。覆盖畸形编码、额外段、未知类型或版本，以及外部渠道文字降级。
- 分别检查新版客户端配旧宿主、旧客户端配新版宿主、支持能力齐全的配对组合。事项接入时补测准确事项、归档与失效。真实模型、安装端和配对真机待验。

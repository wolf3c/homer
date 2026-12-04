# 复用 Codex 历史与统一对话投影

2026-11-30 · 本期技术范围和公开源码对照已独立复核。候选基于 Homer `5b26ade5`，完成共享正文投影及隔离验证。原生协议仍依据随包 Codex `0.171.0-alpha.7`，持久记录及日常数据路径保留现行做法。

## 数据归属

Codex 保存原生执行历史，Homer 保存接单、协作和正式交付事实。桌面与配对手机通过现有宿主读取同一份按页计算的对话投影。接单、进程通信、传输与渲染都是链路中的步骤，真正需要收敛的是原生正文的重复持久化和多处展示判定。

| 归属 | 内容与依据 |
| --- | --- |
| Codex | 非临时线程的原生轮次、消息项和可读工具历史。rollout 是原生持久记录，分页模式下由 Codex 物化 SQLite 索引。通知用于实时显示。已保存项可通过 App Server 读取，本期历史页继续读宿主记录，原生冷读限于隔离研究。 [固定版存储实现](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/thread-store/src/local/live_writer.rs#L427-L467) |
| Homer | 原始用户输入、引文及附件版本、接受与去重回执、请求和原生轮次的归属、事项和 Run、Worker 信箱、审批决定、渠道路由、发布正文、附件与撤回。模型输入可能拼入宿主上下文，不能用于还原原始用户提交。已经发布的内容按宿主提交记录查询和补送。 [接单](../../src/web-history.ts#L286) · [存储](../../src/store.ts#L60) · [交付契约](final-answer-delivery-design.md) |
| 展示投影 | 根据本页授权事实确定行、可见正文项、引用、链接和回执。现有分页 TEMP 索引保存身份与位置，前端历史窗口缓存已加载数据，虚拟列表管理挂载和阅读位置。 [分页读取](../../src/web-history-pages.ts) · [历史虚拟化](conversation-history-virtualization.md) |

`publicMainNode:v1:*` 目前混存宿主过程事实与原生消息项。原生文本增量更新 `items[].text` 并重写节点 JSON，末段又进入 `finalCandidate`，结案后可进入 `final`。同一请求收尾还会保存可能含过程文字的聚合回复到预留回复行及 `requests.response`。这些记录的内容可以重叠，消费者不同。旧回复回退、同 requestId 结果查询、文件与引文验证都要在减写前核对。Worker 的 `workerOutput`、`workerTerminal` 用于恢复，正式信箱消息提交后已清除，保留现行规则。 [过程写入](../../src/main-process.ts#L189) · [请求收尾](../../src/service.ts#L1689) · [重复请求读取](../../src/service.ts#L1542) · [Worker 回传](../../src/recursive-tasks.ts#L415)

## Codex 客户端源码对照

2026-11-29 核对三个仓库的默认分支，将下述证据固定到当时的提交。日期为提交时间（UTC）。对照范围是源码中可见的路径，发行包、真机和实际性能均未验证。

| 项目 | 已核对的路径与对 Homer 的取舍 |
| --- | --- |
| **Cindy** · `f4bc91ed`（11-29 15:17） | Codex 续聊用持久线程 ID 和原生 rollout。宿主处理流式文本，符合插件进度条件且匹配当前持久化 ID 的 Codex `commentary` 完整文本快照会触发宿主消息落库，历史按消息表游标读取。跨设备历史缓存写入前核对请求开始时的所有者和失效标记。续聊准备在部分原生文件缺失时，可从未删除会话的宿主消息合成只含用户和助手文本的 rollout，原生工具细节无法据此恢复。Homer 沿现有页身份和 revision 验收，核对请求开始时记录的范围与响应应用时的范围。Cindy 的设备缓存和合成恢复服务于其自身的离线显示与续聊，超出本期范围。 [原生续聊](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/maker-host/index.ts#L3247-L3253) · [流式处理](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/maker-ipc/sessionEventStreamCore.ts#L70-L107) · [历史游标](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/localDb/chatHistoryReader.ts#L449-L495) · [跨端缓存](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/renderer/lib/remoteHistoryCache.ts#L23-L62) · [恢复范围](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/maker-host/codexLocalSessionsCore.ts#L1186-L1218) · [排除已删除会话](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/maker-host/codexLocalSessionsCore.ts#L3661-L3679) · [选择消息与合成文本](https://github.com/makecindy/cindy/blob/f4bc91ed2058760db9fd28fb3cc36de028164b1b/apps/desktop/src/main/maker-host/codexLocalSessionsCore.ts#L3915-L3991) |
| **CodexMonitor** · `dd61b9ab`（03-26 07:01） | 工作区 RPC 直接接 `thread/resume`、`thread/read` 和 `thread/archive`。客户端用续聊响应、已加载项和活动轮状态计算合并结果。远端客户端按工作区和线程监听实时事件，并在满足条件时聚焦刷新或轮询。这条路径适合直接查看和继续原生线程。Homer 还要保全撤回、审批、事项归属与已提交正文，并限制历史页的调用及字节成本，因此本期翻页继续由宿主提供。 [读取与续聊](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src-tauri/src/shared/codex_core.rs#L267-L308) · [归档](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src-tauri/src/shared/codex_core.rs#L363-L373) · [活动轮合并](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/features/threads/hooks/useThreadActions.ts#L227-L296) · [实时事件监听](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/features/app/hooks/useRemoteThreadLiveConnection.ts#L334-L409) · [条件刷新](https://github.com/Dimillian/CodexMonitor/blob/dd61b9abd37de5ded86e82b9fe8a83fd49d46fa5/src/features/app/hooks/useRemoteThreadRefreshOnFocus.ts#L82-L138) |
| **T3 Code** · `ec111d00`（11-29 15:43） | 服务端 Codex 适配器用原生线程 ID 续聊，接收增量及轮次完成。WebSocket 从宿主投影给出快照和后续事件，客户端声明 `acceptBoundedSnapshot` 时使用有界快照。断线可按序回放，游标失效或回放事件数、字节超预算时回退到快照。删除记录宿主线程删除状态，另产生宿主内容清理请求。Homer 用现有状态快照、`before/after/around`、`readEpoch` 和 revision 验证重连后收敛。 [原生续聊](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L8163-L8187) · [Codex 增量](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L5356-L5391) · [轮次完成](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts#L7947-L7977) · [快照开关](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/ws.ts#L834-L839) · [回放与回退](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/ws.ts#L1084-L1165) · [删除状态](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/orchestration-v2/ThreadDeletion.ts#L55-L67) · [内容清理](https://github.com/pingdotgg/t3code/blob/ec111d006e198bce58a91b857350e7bff403e657/apps/server/src/orchestration-v2/ThreadDeletion.ts#L195-L244) |

三段归属的收益是两端显示和引用共用判定，宿主仍能核对交付与撤回，历史翻页成本与 Codex 连接解耦。代价是本期仍有宿主持久正文和流式写入，切换时要核对实时项与历史页的衔接。把三个竞品的取舍落实到现有验收即可。露出什么以宿主的授权和交付状态为准，已观察项如何合并以原有身份和版本为准。事项归档与宿主撤回分别沿现有语义处理。原生归档和硬删除的保全检查纳入原生读取的隔离研究。

## 本期实施范围 · 共享正文投影

以现有 `WebHistoryPages` 和 `projectConversation` 为入口。先沿原 `before/after/around` 选有限历史范围并核对行及来源，再一次确定每条消息的有序正文项。普通回复沿经过确认的 `final_answer` 项及既有历史兼容规则显示；正式交付从实际提交的正文以及对应附件读取。活跃轮沿用逐项合并，保留原 ID、顺序、完成状态和 revision。`full` 更新命中的项并调整对应位置，未命中的已观察项照旧；`summary` 和 `notLoaded` 沿用现有处理。前端使用选定的项做现有 Markdown 和 assistant-ui 适配。复制、选文、引用验证和文件链接读取应使用同一份正文选择规则。两端以现有 `finalAnswers` 传输唯一一份原生分段正文，保留原项 ID、顺序、完成状态、revision 和引用来源身份。用户输入、已提交答复及独有的旧回复继续使用行 `text`。先切换事项资格判定、复制与选文、阅读签名、定位、Preview 和文件入口，再去掉原生正文的聚合 `text`、`process.items` 内同文副本及前端的二次选择。过程项身份和宿主校验证据沿原路径保留。 [既有投影](../../src/conversation-projection.ts#L18) · [原生整项与流式合并](../../src/engine.ts#L1041) · [前端正文](../../ui/process-message.tsx#L14) · [引用文本](../../src/message-quote.ts#L34)

**历史行的出现与定位。** `projectConversation` 和分页 TEMP 索引都用节点的答复事实判定是否隐藏预留回复；`around` 用同一身份关系定位。本期保留持久字段及分页谓词，也保留仅有的旧回复正文。核对同一请求多节点、空项、唯一旧回复及 `before/after/around`。 [投影](../../src/conversation-projection.ts#L25) · [分页索引](../../src/web-history-pages.ts#L103) · [定位](../../src/web-history-pages.ts#L198)

**正文转交只影响其归属节点。** 分页先批量核对已确认的宿主 `request_final` 回执与同线程正式行。请求、节点、轮次和回复 ID 均匹配时，才由正式行承载该节点的正文。共用回复 ID 的其他节点保留独立的原生正文及项身份。撤回影响链接过滤和事项访问，已转交的正文保持正式行归属。

**链接保留原身份。** 现有 `link-N` 按原行正文生成，Preview 按消息、链接 ID、URL 和标题核验。统一投影可以收敛选择和校验，但须保留既有引用的解析结果。原行正文仍可稳定生成原编号时直接复用现有解析。本期继续读取原数据。正式行从发布正文取链接。仅对投影正文为空的处理行，用现有批量关联读取正式回复，核对 `request_final` 的请求、节点、轮次及答复，并确认正式行同线程、在当前视图授权范围内可见、已完成且未撤回。核对通过后只过滤规范化网址相同的项，保留原编号、标题、顺序及独有链接。正式行是否同页不影响判定。缺少可靠关联时保留原列表，事项页沿自己的归属与资源校验。 [关联行批读](../../src/web-history-pages.ts#L241) · [回执写入](../../src/service.ts#L1699) [链接编号](../../src/message-links.ts#L121) · [转交契约](main-worker-chat-architecture.md#正式答复转交后的链接归属) · [Preview 校验](../../src/service.ts#L308)

**保留引用和文件的校验证据。** 复用接单事务、队列编辑和现有 Preview 入口。旧草稿显式引用的连续项仍可按历史 `commentary` 核验。正式转交后的文件须分别证明原项包含目标、发布正文允许该目标。继续由宿主校验撤回、事项范围和资源权限，保留兼容分支所需的本地正文。 [引用校验与接单](../../src/web-history.ts#L240) · [队列编辑](../../src/recursive-main-inputs.ts#L415) · [文件链接核验](../../src/service.ts#L2511)

**复用现有读取范围。** 主聊天保留消息身份、顺序、`readEpoch` 和 revision。事项对话仍先以已确认来源核定范围，再返回本页允许公开的正文和派生资源，不能用同轮、同标题或相邻位置推断归属。主对话沿现行规则保留已进入历史的正文，撤回后的事项可见性和资源访问分别由宿主的事项投影、Preview 与文件入口按当前权限判定。页面、实时刷新和引用定位共用选择规则。沿用现有 SSE、移动状态通道、活动过程索引和虚拟列表，避免每次流式通知重投影已加载的全部历史。 [事项历史](task-conversation-design.md#现有数据与历史边界) · [状态刷新](host-state-refresh-performance.md) · [会话窗口](../../ui/history-window.ts) · [主对话分页谓词](../../src/web-history-pages.ts#L44) · [事项撤回](../../src/task-conversation.ts#L79) · [资源校验](../../src/service.ts#L308)

**同一纪元的数据顺序。** 隔离复现显示，接纳 revision 12 的 `updateExisting()` 后仍会接受 revision 11 的快照。应用刷新时同步推进现有 revision 下限，并拒绝更旧的响应。事项页在应用 `around`、最新页或整轮范围结果前，与当前已接纳及最新已观察版本比较，继续用原范围替换规则。主对话仍保留现行历史正文，资源入口继续由宿主核对撤回。 [主对话窗口](../../ui/history-window.ts#L80) · [事项范围刷新](../../ui/task-conversation.tsx#L140)

本期统一正文选择，并按已有转交回执处理重复链接。改动保留现有持久化，使用定向回归核对旧正文、空正文的独有链接、引文与文件入口。

## 长期方向 · 减少重复持久化

每类事实由其所有者保存，展示按页派生。Homer 必须保全的同一份正文逐步收敛为一份可验证的宿主记录。预留回复、`requests.response` 和节点正文目前各有消费者。仅在逐项证明语义等价、现有消费者有可用读法且实测有收益时，才合并重复写入。这项整理可独立于原生冷读研究推进。

**近期减写候选。** 共享投影验收后，单独验证普通用户节点的 `finalCandidate.text` 和原生 `final.text` 能否从现有项读取。内存 SQLite 已复现唯一 `final_answer` 被完整快照改为 `commentary` 后，先前的候选仍落入 `final`，而分页会用该字段判定 `hasFinal`。优先对照结案时从当前项计算候选，同时保留仅有旧正文的读取路径。逐一核对节点收尾、空项、旧记录读法及分页 `hasFinal`，保留项身份、排序和出现条件。后台 Worker、定时结果的自 ID `final` 用于发布和恢复，预留回复与 `requests.response` 用于同 ID 回执和渠道补读，继续由宿主保存。该候选缩小节点，现有流式更新仍逐次重写节点。 [过程收尾](../../src/main-process.ts#L240) · [后台发布](../../src/service.ts#L1825) · [重复请求](../../src/service.ts#L1538) · [渠道补读](../../src/service.ts#L2381)

**原生冷读仅作隔离研究。** 在现有控制连接上先核对 `capabilityHome` 与目标实际 `codexHome` 一致，按原生段、轮次、项逐项对照冷读，避免普通 `request` 将逻辑根改写为当前 fork。固定版 `thread/items/read` 限同一轮 1–100 项，无响应字节预算。普通回包超过 2 MiB 可致连接失败。对照多轮、超大单项及活动轮，记录页级调用数、字节、等待及共享连接影响。没有现成路径可以保证预算和隔离时，结束研究，继续读现有宿主历史。 [线程绑定](../../src/native-thread-bindings.ts#L72) · [控制连接](../../src/service.ts#L726) · [精确读回](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/src/request_processors/thread_processor.rs#L3798-L3845) · [宿主帧预算](../../src/engine.ts#L822)

**保全决定存储归属。** 固定版先写 rollout 再物化 SQLite，物化失败可只记警告，硬删除会移除 rollout 和状态库记录。一次冷读成功仍无法证明长期可用。凡 Homer 需要继续保全的现有正文，即使 Codex 会话独立删除，也应保留一份可验证的宿主正文。若日后有明确范围可以依赖原生保存，再单独验证删除及保留语义、索引暂缺、预算、来源授权、事务外补读及提交时复核、崩溃和成套恢复，通过后才评估改存引用。普通翻页不接恢复执行或索引修复。 [固定版落盘](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/thread-store/src/local/live_writer.rs#L427-L472) · [固定版硬删除](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/thread-store/src/local/delete_thread.rs#L1-L8)

### 旧消息工具活动表退役

新建宿主库省略 `conversation_tools`。已有库保留原表、主键索引及全部行，宿主不再更新旧活动状态。消息中断恢复继续在 `conversation_messages` 中收敛，现行工具过程和未知结果继续由 `MainProcessHistory` 保存与恢复。消息投影省略旧 `toolActivities` 字段。 [消息存储与恢复](../../src/web-history.ts) · [过程恢复](../../src/main-process.ts#L255)

### 单条消息赞踩移除

宿主移除了单条消息赞踩的 Web 和 IPC 入口、历史读取字段以及评分变更触发器。设置中的「问题反馈」仍通过普通输入草稿发起。 [消息接口](../../src/web-contract.ts) · [设置入口](../../ui/settings-about.tsx)

宿主初始化对话历史时，在现有 schema 事务内执行 `DROP TABLE IF EXISTS main.conversation_feedback`。首次使用新版打开兼容的旧库时，旧评分和更新时间随表删除。离线迁移预演在 `removedTables` 记录这张表，仍逐表核对其余数据和 schema。合成旧库验证了重复初始化、历史读取、附件、收藏、旧工具表保留和备份恢复。提交失败时回滚本次历史 schema 事务。宿主初始化失败会关闭数据库并释放运行锁。 [对话历史](../../src/web-history.ts) · [离线预演](../../scripts/database-migration-preview.ts) · [迁移回归](../../tests/database-migration-preview.test.ts)

用安装版 0.2.1 build 319 的历史模块验证，旧版初始化已迁移的合成库时会补建空评分表，消息仍可读。原评分可从迁移前的匹配备份恢复。表删除会改变存储 schema 指纹，使用旧 schema 生成的固定回退清单会拒绝直接使用迁移后的库。日常运行库、整机升级及整机回退未验。 [固定回退校验](../../scripts/pinned-build.mjs#L129)

合成新库及含旧表的合成库已验证。旧表的 schema、记录顺序和各状态值在重复恢复后保持原样。用安装版 0.2.1 build 319 的历史模块在内存库验证，旧版初始化会为新库补建空表，随后可读取消息并恢复旧活动。固定版本回退仍校验存储 schema 指纹。按旧表存在状态生成的固定清单是否适用于新库，需要单独核对。已安装应用的整机升级与回退尚未验证。 [回归](../../tests/official-sources-history.test.ts) · [固定回退校验](../../scripts/pinned-build.mjs#L129)

## 关联影响与落地顺序

| 关联部分 | 影响与配套调整 |
| --- | --- |
| 主对话、过程详情与流式预览 | 最新状态与历史页共用正文选择。`history.resolve` 沿用身份解析，`history.process` 沿用按需过程详情。可移除前端重复选择正文的分支。过程工具、处理中提示和后台结果的临时预览分别复用原事实来源。回归覆盖流式转定稿、旧回复回退、隐藏行锚点和按项详情。 [宿主历史入口](../../src/web-homer.ts#L490) · [渲染适配](../../ui/homer-app.tsx#L1609) |
| 事项对话、工作状态和 Worker 原文 | 事项页会用正文和已完成项校验来源，再裁剪过程和相关资源。切换展示字段时同步调整这些消费者，并验证有回执无正文、范围刷新及主对话跳转。事项归属由已确认关系决定，本期按宿主历史筛选，原生补读只在隔离研究中评估，且须先核定事项范围。工作状态沿用活跃过程、事项和 Run，Worker 原文沿用信箱。 [事项投影](../../src/task-conversation.ts#L66) · [任务归属](../../src/web-homer.ts#L162) · [Worker 原文](../../src/task-overview.ts#L111) |
| 引用、批注及 Preview | 复制、选文和定位消费同一批有序正文。实际打开网页、路径、图片和附件时继续由宿主核验来源及权限。旧链接 ID、明确项引用、交付附件版本与转交文件双重证明沿本期兼容规则。回归同时核对原消息、旧 Preview 重开、刷新后撤回和文件变更。 [复制与选文](../../ui/message-details.tsx#L145) · [预览来源校验](../../src/service.ts#L308) · [Preview 契约](preview-architecture.md) |
| 桌面、普通 Web 与配对手机 | 同一候选切换宿主与实际使用的客户端，确认消费者已切换后删除旧字段。查看实际安装的主端和手机版本，核对普通 Web 刷新及配对端升级后复连。正文合同不兼容时，沿用客户端接收快照时的 `CONVERSATION_VIEW` 检查及更新提示。手机刷新只会重载 App 内嵌页面，切换时核对安装包已更新，再用原凭据复连、补页并定位。复用当前传输、历史窗口、`readEpoch` 和 revision，覆盖断线补页与迟到应答。 [Web 状态](../../src/web-server.ts#L44) · [移动状态](../../src/mobile-gateway.ts#L19) · [历史合并](../../ui/history-window.ts#L34) |
| 接单、回执、审批和交付 | 接单、编辑排队消息和审批继续依据宿主事实。桌面通知与渠道补读仍从提交结果取正文及附件。统一展示时回归普通答复、后台答复、定时结果、纯附件及失败提示，核对重复请求结果及补发次数。这些入口无需接入原生历史读取。 [接单事务](../../src/web-history.ts#L286) · [交付合同](final-answer-delivery-design.md) · [渠道补读](../../src/channel-plugin.ts#L709) |

### 一次切换，保全现有资料

- **本期只切投影合同。** 宿主与实际客户端同一窗口更新，删除无人使用的重复正文和旧展示分支。历史记录沿现行薄读法，无需迁移、双库或长期双合同。旧回复的唯一正文、已保存链接和草稿明确项继续可读。
- **切换与回退。** 先在隔离副本比较投影切换前后的实际历史、引用、文件与回执。日常切换另行授权，择空闲窗口确认原执行和交付所有者已退出，保留排队、草稿及未知回执，成套备份 Homer 数据、Codex 会话及实际涉及的文件引用。核对受管文件与本地原件路径的可达性，备份消息引用只能恢复关系。现有正常启动会做恢复对账并自动调度 Main、Worker 和渠道，因此读回和回退演练在隔离副本完成。没有验证过的现有入口能阻止写入和调度时，日常资料上的正常启动即为正式接管。接管前可退回匹配的原版本和快照。接管后先保全新增消息、文件和回执，再走已验证的恢复路径。旧版无法保全新增事实时，保留新资料并向前修复。 [启动对账](../../src/service.ts#L1345) · [自动调度](../../src/service.ts#L1410) [既有备份与预演证据](main-worker-chat-architecture.md#信箱与业务处理边界schema-8)

**现场草稿。** 切换前逐端核对未发送草稿、未确认请求和队列编辑草稿，更新或刷新后确认可按原作用域和请求 ID 找回。页面和会话存储独立于宿主备份。无法确认可恢复时，先在原端保留草稿内容与引用，待核对后再关闭会话或更新。未确认请求沿原 ID 查回执。 [草稿持久化](../../ui/homer-app.tsx#L838) · [队列编辑草稿](../../ui/homer-app.tsx#L2683)

实施时记录删项、保留原因及对照结果，并更新架构索引、历史分页和事项入口的验收状态。

## 验收与停止条件

| 阶段 | 复用的验证和通过条件 |
| --- | --- |
| 投影 | 复用历史分页、正文部件和隔离桌面及配对前端夹具。覆盖两个节点共用答复 ID、正式行不在同页或被撤回、旧 Preview 重开及网页标题变化，核对重复网址过滤前后旧 ID、标题、顺序及独有链接。正式回复在相邻页且不属于当前事项时，事项投影须保留原行链接。核对多段正文、流式转定稿、引用跳转及文件入口。同一隔离用例在末段增量与正式提交之间断线。桌面与配对端重连后重取并收敛到同一正文、顺序和引用目标，分别让旧页晚于新快照、旧快照晚于新页到达，正文都保持最新。同一 `readEpoch` 内撤回已加载旧范围的交付，再用现有分页重读该范围并核对主对话留存正文、事项可见性和资源访问结果与宿主一致。 |
| 权限与交付 | 覆盖旧草稿重发、撤回与视图刷新、同 epoch 发布变化、跨事项来源及原文件变更。同 ID 同内容重复返回原正文和 Run 回执，冲突请求拒绝。在直办过程已收尾、`request_final` 发布事务尚未提交时退出并重启隔离宿主。已保存正文按既有投影读回，未提交发布仍待核对。核对正式附件和渠道补读、发送次数均以原提交回执为准。Worker 回传沿现有收尾验证。 |
| 投影成本 | 同机同数据测响应字节、首屏与 `before/after/around` 延迟及流式转定稿。先用重复基线确定测量波动和允许的 p95 增量，记录实际收益和是否过线。配对端用长中文、多段答复和活跃节点测完整序列化状态包及历史页，正常状态包与分页响应须符合 RTC 16 MiB 上限。分别构造状态推送超限和分页 RPC 超限，核对前者断连、后者返回超限回执，并用预算内数据验证前台复连、补页及后续发送。候选最新状态持续超限时停止切换。 [分页错误回执](../../src/mobile-session.ts#L37) [包预算](../../src/mobile-channel.ts#L1) · [状态推送](../../src/mobile-rtc.ts#L109) |
| 节点减写候选 | 单独对照普通用户节点的重复字段，比较写入字节、节点和 WAL 大小，写入次数单列。核对旧记录、预留回复和锚点，收益低于测量波动时保留原写入。 |

### 2026-11-30 隔离候选验证

- `CONVERSATION_VIEW` 升为 5。分页只在 `finalAnswers` 传原生分段正文，保留项 ID、顺序、revision 和完成状态。用户输入、发布正文和唯一旧回复继续使用行 `text`。按需过程详情及旧引用的持久校验证据仍可读。显式旧过程引用继续按原连续项验证。
- 定向用例覆盖跨页答复归属、独有链接及旧 Preview 重开、同纪元迟到快照与页、事项资源裁剪和发布故障后的重启读回。既有浏览器事项回归在 1440、390 和 320 像素宽度完成 183 项断言。另在 1440 和 390 像素宽度通过分段流式转定稿、原项 ID 和复制验证。事项定位及返回最新另外用延迟应答验证。观测到新 revision 后，旧页无法替换当前范围，重试可读取新页。三轮 Chromium 的退出码均为 0，未触发 teardown watchdog。
- 同机 200 条合成历史，每页 40 个单位，每种读取预热 6 次后取 36 次样本，重复三组。状态 JSON 从 3,065,265 字节降至 1,049,105 字节，三个方向的页面分别约从 3.06 MB 降至 1.05 MB。以基线三组 p95 中位数加上基线极差或 0.5 ms 的较大值作为阈值。状态、before、after、around 的候选最高 p95 分别为 15.482、14.327、14.463、13.682 ms，均低于对应阈值 16.079、15.416、17.247、14.956 ms。
- 本机隔离 RTC 以长中文多段答复和活跃轮验证状态 7,844,466 字节、分页应答 7,843,722 字节。超限分页收到 `mobile_packet_size_limit`，超限状态推送关闭连接。沿原测试凭据复连后补页、读取完成正文并提交一条合成输入。移动内嵌 HTML 构建与运行检查另通过。
- 相关测试仍有可重现的 HEAD 基线失败，包括 5 条合成宿主附件断言、定时处理标题断言及旧浏览器披露入口断言。独立代码 review、真实资料对照及桌面和移动安装端切换仍待完成。减少节点写入和原生历史冷读另行验证。


独立审查后的修正版复现并通过了共用回复 ID 的两节点正文回归和先局部刷新再收到同版本快照的 stale 回归。两项默认 UI 用例按分段正文验证，保留原身份和单次渲染断言。Node 22 构建、137 条定向用例和 4 条宿主文件与发布回滚用例通过。使用最终构建复跑事项浏览器的三档宽度，183 项断言通过，Chromium 退出码为 0，watchdog 为 false。Electron 及 macOS 的答复等待条件已切换至分段正文，专项验收仍待验证。修正版待独立复审。

## 消息收藏

收藏在宿主 SQLite 的 `conversation_favorites` 保存唯一 `messageId`。ID 引用原消息，删除原行时级联移除。旧库启用时建空表。桌面与配对移动端经现有授权和读代次访问同一宿主，写入提交明确的收藏状态。客户端在同一 ID 写入期间停用操作，收到结果或未确认时重读，恢复连接后重新核对宿主状态。

收藏资格和回原文沿主历史的精确 ID 投影。用户气泡沿首个用户过程的显示位置排序，同一位置先用户后回复。列表以当前位置分页，仅投影命中的收藏；主视图和事项镜像按当前渲染消息读取状态。撤回的收藏在可信位置显示可取消的占位，列表会隐藏已撤回的关联来源。宿主状态中的可见性修订号触发已打开列表重读，覆盖消息撤回和物理删除。

桌面顶栏通过书签图标打开收藏 Preview，配对移动端用现有窄屏 Preview。列表复用消息气泡、附件与操作区，DOM 使用独立标识。移动端确认原消息可定位后收起 Preview，失败时保留页面。

定向离线验证覆盖旧库升级、宿主重启、分页边界、撤回与删除。隔离 Chrome 验证了桌面键鼠和 390／320px 触屏，经同机 RTC 配对核对了共用宿主、丢回执和禁用配对后的访问。安装版、真机和跨网络配对待验。

### 收藏消息打开事项

2026-12-04 诊断确认，桌面 v0.2.2 build 320 和当前源码都复用 `AssistantMessage` 渲染收藏与主对话。两处都使用宿主投影的事项来源。收藏自首次接入起遗漏了事项导航上下文，已验证标题也被渲染为静态文字。截图中的「核查消息按钮位置」仍关联到宿主确认的事项来源，归档后的事项摘要可读。安装包脚本的合成渲染和打开方法已离线核对。 [消息标题](../../ui/homer-app.tsx#L405) · [收藏投影](../../src/web-homer.ts#L659) · [事项摘要](../../src/task-overview.ts#L126)

**实现。** 在 `favoriteContent` 的 `FavoriteReader` 外接入现有 `TaskPreviewNavigationContext.Provider`，传入与主对话相同的 `canOpenTask ? openTaskConversation : undefined`。接入范围限于收藏。标题沿用共享组件对 `previewVerified` 或已验证事件目标的判定，缺少可信目标时沿现有静态标题或待确认提示。现有已展示且带目标的事项回执和「已新建」行经共享组件的既有回退使用同一回调，「已更新」继续沿现有规则省略。点击使用当前按钮作为触发元素，沿原入口按事项 ID 读取摘要、激活或复用事项标签，可再进入「事项详情」。当前和已归档事项使用同一路径，读取归档事项时没有恢复或写入动作。沿用宿主现有授权接口和打开方法的连接、导航代次、摘要 ID 校验及标签焦点处理。摘要失败沿用主对话提示，窄屏 Preview 模态开启时提示位于面板外。 [回执与标题判定](../../ui/homer-app.tsx#L455) · [能力条件](../../ui/homer-app.tsx#L2893) · [打开事项](../../ui/homer-app.tsx#L3062) · [收藏接入点](../../ui/homer-app.tsx#L3513)

**验收。** 沿用事项浏览器专项的合成宿主和归档、摘要异常夹具，加入收藏用例。先确认同一条已验证收藏在 build 320 显示静态标题，再验证候选桌面键鼠和窄屏触控对当前、归档事项标题及已展示且带目标的事项回执均可打开对应标签并查看详情。确认收藏标签可切回、重复激活复用标签，缺少可信目标、撤回占位及功能关闭时无事项打开动作。用夹具延迟摘要读取和返回错误事项 ID，核对切换标签后迟到响应不抢占，ID 不匹配时仍可浏览收藏并重新点击标题。核对「在主对话查看」继续定位原消息。运行事项专项时设置 `HOMER_TASK_FAVORITES_ONLY=1`。build 320 在已验证标题的按钮断言上复现问题。修复候选在 1440／390／320 CSS px 通过 27 项检查，Chrome 退出码为 0，未触发退出看门狗。装有修复的桌面包及移动真机待验。 [事项对话夹具](../../tests/task-conversation.browser.mjs)


### 消息气泡的更多菜单

**2026-12-04 用户已通过独立交互 Demo，产品源码已实施并通过定向验收。** 气泡保留直接「引用」，以「更多」替代直接复制和气泡右上角的收藏按钮。菜单依次显示「复制消息」和「收藏消息／取消收藏」，两项各带左侧图标，已收藏时菜单书签为实心。只有已收藏的消息显示小书签，放在气泡右下角时间的右侧，时间向左让位。两者利用原有底部留白。

1. **在共享消息操作区接入菜单。** 由现有 `MessageDetails` 接入主对话、事项对话和收藏 Preview 的消息操作。复用项目已有的 Base UI `Menu`，沿用 Preview 更多菜单的触发、定位和焦点用法。现有复制回调在菜单点击或键盘激活的手势中直接执行，沿用全文来源、写入剪贴板及成功和失败反馈。引用、已有「在主对话查看」及各自的可用条件继续走原入口。菜单只渲染可适用的命令，无命令时省略入口。有收藏资格但无可复制正文的气泡仍可通过菜单收藏。撤回占位继续提供直接取消收藏，省去单项菜单。 [消息操作](../../ui/message-details.tsx) · [现有菜单用法](../../ui/preview-more.tsx) · [撤回占位](../../ui/homer-app.tsx#L2166)
2. **复用现有收藏状态和时间。** 菜单项与气泡标记共用现有 `FavoritesContext`、`FavoriteStatusContext` 和同一 `messageId`，复用资格、连接、状态校验和在途守卫，经原 `set` 写入明确的目标状态，沿原路径重读。读结果尚未确认时沿用现有状态显示及禁用语义。保留收藏 Preview 入口和原文定位。标记用静态图标提供「已收藏」语义，无额外焦点或点击区域。时间保留现有 `time` 元素、完整时间说明和可达性。已收藏时桌面常显时间和标记，取消收藏后恢复时间的位置及悬停、聚焦显隐。触屏时间依现有规则常显。实现只涉及现有视图及样式，沿用当前存储、接口和跨端同步。 [收藏状态](../../ui/message-favorites.tsx) · [消息时间](../../ui/message-timestamps.tsx) · [气泡时间样式](../../ui/message-timestamps.css)
3. **复用布局并保护原交互。** 桌面沿用气泡两侧的 36 CSS px 操作目标，短消息能放下时横排，多行竖排并随所属气泡滚动停靠。菜单打开时触发按钮保持可见，窄窗内菜单避让可视边缘。鼠标右键在普通气泡上打开同一菜单，从触发按钮可直接键盘打开；选中文字、链接和交互控件上的右键沿系统或既有逻辑处理。用 Base UI 处理方向键、Enter、Esc、外点关闭及焦点返回。触屏以可见的「更多」进入，沿用气泡下方至少 44 CSS px 操作目标，正文长按仍用于系统选词和划词引用，空白处长按为 Demo 实验入口。实现时让单行测量识别时间与标记区域，更新正文末端选区对气泡元信息的识别，并检查顶部引用卡针对旧书签的留白规则。时间和标记不得增加气泡行高或遮字。 [操作布局](../../ui/message-details.css) · [选区边界](../../ui/message-source-selection.ts) · [引用卡样式](../../ui/canvas-panel.css)

**实施验收。** 复用[消息操作与时间专项](../testing.md)及收藏历史的离线夹具，覆盖可复制的流式正文、无正文但可收藏的气泡、不可收藏消息、撤回占位、失败与重连。用实际产品组件在桌面 1440 CSS px、窄分栏及 390／320 CSS px 触控模拟验证短长气泡、已收藏和未收藏切换、菜单边界与滚动停靠、复制全文、引用及回原文、键盘与右键、正文末端划词，以及收藏 Preview 中取消收藏后焦点可继续操作。同机配对复核双方读取同一收藏状态。实际组件已通过 1440／390／320 CSS px 的 80 项定向浏览器断言，另通过三档宽度的收藏后划词专项及独立代码复审。验证使用合成消息和触控模拟，安装版和移动真机待验。既有完整消息操作专项的旧分组断言在候选和 build 320 均超时。

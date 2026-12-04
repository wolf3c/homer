# 历史引用跳转与消息引用入口

2026-10-28，Asia/Shanghai。维护源码与合成验收；本记录随引用功能源码提交。未安装、未部署、未更新或重启运行中的 Homer，未访问运行数据库或调用真实模型。

## 范围与行为

- 历史灰色摘录直接点击或 Enter 跳到准确来源消息；消息 ID、原生条目 ID 不显示在正文、按钮标题或可访问名称中，内部引用 payload 保留。用户消息、查看原请求及旧草稿恢复复用同一 QuoteSource。
- 复用现有 locateMessage、历史 around 分页、readEpoch、DOM 提交判断与 claimPosition，不按文字相似查找。精确选区继续由原 locateSourceQuote 校验哈希、偏移、上下文与 itemIds；重复句只定位记录的那一次。
- 旧引用没有选区时仍能跳消息；选区无法核对、消息缺失或读取失败时给出原有历史/定位提示，保留摘录、批注和主草稿。选文复制不会激活摘录链接。
- 连续引用定位、迟到哈希、迟到历史请求、较新导航与读者手势沿统一位置所有权；只有最新分页读取能结束其 busy 状态。
- 复制旁恢复原 MessageActions 的引用按钮，沿 appendQuote 追加，不回滚既有多条引用、文件批注共存或可信来源改造。可引用正文使用原 sourceQuote/previewQuoteText，保留准确来源及现有 16000 字符前段与预算校验；保留复制成功、失败、重入和流式复制行为。
- canQuoteMessage 统一承担已有“先保存或取消引用评论”的拒绝逻辑，避免新入口清理仍在编辑的选区。

当前用户要求覆盖提交 43c799f 中旧“仅复制”决定，只恢复相应接线；没有回滚该提交的其他文件。Popover 精简、主输入框引用摘要是独立事项，本次未实施；开始时已有 message-quote-editor class 及其他脏改动保留。引用与共享滚动文件的写入按任务完成状态串行处理；独立滚动提交 dadcdf5 完成后核对组合日志，再以其组合构建复跑消息动作浏览器检查。滚动提交不包含引用代码。

## 提交前审查与独立候选验证

用户随后授权代码审查、提交和合入 main。以当前 main 的 e9ac3f2 为基线，仅应用本项差异块构建独立候选，排除原有 message-quote-editor class、其他 DESIGN.md 段落及全部无关脏改动。当前工作分支已是 main，无需额外分支或合并提交；本项提交仅包含引用功能、对应测试和这份说明。

独立审查没有发现已确认的产品代码缺陷，发现并修正一处测试假阳性：reader-scroll 的延迟定位夹具未绑定 locateSourceQuote，异常被正常降级路径捕获，旧断言未实际等待定位。强化测试后先得到两项 0 !== 1 的失败，再补齐接线；现验证真实定位调用、后续手势取消且不写入选区，以及有效定位恢复准确 Range 并滚动。独立复审通过。

最终使用 Node 22.22.0 在独立候选运行：main-composer、quote-navigation-ui、reader-scroll、message-quote、HistoryWindow 共 91/91 通过；动作浏览器 51/51、导航浏览器 36/36 通过，覆盖 1440/390/320 宽度。UI 类型检查 exit 0；预览运行时及 Vite 构建通过，保留既有超过 500 kB 的大包体提示。初次独立候选缺少 node_modules 链接及预览生成文件，导致夹具缺文件与构建失败；复用现有依赖并执行原 build-preview-annotation 前置步骤后重跑通过，没有安装依赖或修改产品以绕过失败。

性能审查确认没有新增依赖、轮询、后台扫描或引用文本预处理；正文解析在引用动作时执行，哈希和选区遍历只在定位时执行，历史读取复用现有 around API。引用组件去掉原逐条状态、ref 和 effect，继续使用现有消息缓存与阅读位置 owner。本次未做性能基准测试，不将功能验收推断为吞吐量或真实长历史耗时结论。

本轮可复核证据在 `.codex/scratch/quote-review-20261028/`：基线、仅本项补丁、独立候选、修正测试的红绿日志、91 项测试、类型/构建日志、两组浏览器 results.json 和截图。历史实现阶段的验证记录保留如下。

## 验证

全部输入为内存合成数据，使用本项目已有隔离 Chrome/CDP 流程、本地 HTTP/SSE fixture 和现有依赖，没有安装依赖。Browser skill 未提供；额外尝试的内置浏览器清单读取超时，未用于验收。

| 检查 | 结果 |
| --- | --- |
| 新组件回归旧实现 | 3 项按预期失败，修复后通过 |
| 未保存引用评论的 canQuote 守卫 | 旧路径实际失败，修复后通过 |
| 本项候选 main-composer / quote-navigation-ui / reader-scroll / message-quote（滚动合入前） | 79/79 通过 |
| dadcdf5 组合 reader + HistoryWindow；引用 UI/来源合同（核对独立对话实际日志） | 57/57；15/15 通过 |
| 最终组合 message-actions.browser，1440/390/320 | 51/51 通过，含 console.warn/error 采集 |
| quote-navigation.browser，1440/390/320 | 本项候选 36/36；dadcdf5 组合联验 36/36 通过 |
| UI TypeScript 检查 | 通过，进程 exit 0、无诊断；组合对话记录亦通过 |
| 最终 Vite 隔离构建 | 通过，保留原大包体提示 |

导航浏览器检查涵盖页面身份、非空界面、无框架错误覆盖层、无运行异常、截图、真实点击与键盘操作；同文消息身份、重复句第二次出现、复制选区、无位置旧引用、哈希漂移、缺失来源、历史加载、逆序哈希和迟到历史响应均有状态断言。动作浏览器检查涵盖官方几何、复制失败/重入/成功、主草稿和焦点、多条追加/移除、刷新恢复、准确发送 payload、流式复制及截断提示。

早期动作浏览器检查有两处测试前提失败：Lexical 空编辑器 innerText 为换行而非空字符串；当前阅读页受保护时新流式页需要明确回到最新。已据真实 UI 状态修正夹具断言/操作，未为此修改产品行为。期间机器 I/O/调度延迟还导致一次 Chrome CDP 连接超时；该次不计通过，最终组合动作浏览器完成 51 项，退出码 0。未跑全库测试，不声称生产或已安装 App 验收；实体移动设备、真实历史服务与 Electron 安装版未测。

## 可复现检查与证据

```sh
node --import tsx --test tests/main-composer.test.mjs tests/quote-navigation-ui.test.mjs tests/reader-scroll.test.mjs tests/message-quote.test.ts
node node_modules/typescript/bin/tsc -p ui/tsconfig.json --noEmit
node node_modules/vite/bin/vite.js build ui --config ui/vite.config.ts --configLoader runner --outDir "$PWD/.codex/scratch/quote-navigation-20261028/candidate-web"
HOMER_COMPONENT_BUILD=.codex/scratch/quote-navigation-20261028/candidate-web HOMER_BROWSER_EVIDENCE=.codex/scratch/quote-navigation-20261028/actions-browser node tests/message-actions.browser.mjs
HOMER_COMPONENT_BUILD=.codex/scratch/quote-navigation-20261028/candidate-web node tests/quote-navigation.browser.mjs
```

本次实际使用 Node 22.22.0。临时证据保留在 `.codex/scratch/quote-navigation-20261028/`：文件前像、红绿回归、构建及类型日志、浏览器 results.json 与三种宽度截图；最终动作证据为 combined-actions/。最终组合构建与导航 36 项复验在 `.codex/scratch/scroll-integration-20261028/web/`、`quote-browser/`，对应维护记录为 `docs/2026-10-28-reader-scroll-cue.md`。收尾源码哈希保存在本项 source-identities.sha256。产品源码、维护测试和本说明为可审源；截图/构建输出不是发布采用证明。

只回退本次源码块及对应测试/说明；不要整文件恢复共享 homer-app.tsx 或 DESIGN.md。

## 2026-12-04 事项引用与消息引用同排方案

**状态：隔离候选已实施，待集成。** 截图中每个用户气泡都有一张「事项引用」和一张「消息引用」。已合入主线的 `17808d22` 只为相邻的两条或更多整条消息引用创建横向滚动区。当前 `main`（核查时为 `9beb5a83`）仍由 `UserMessage` 单独渲染事项卡，再由 `MessageQuotes` 渲染引用。单张整条消息卡也直接输出，两张卡因此在纵向气泡中分别占一行。macOS 安装包 0.2.1 build 319 的打包 JS 和 CSS 已核实包含横排实现及相同的混排路径。包清单标记的 `17e53ae5` 在本地 Git 中无法解析，提交祖先关系未核实。 [渲染入口](../ui/homer-app.tsx#L315) · [滚动区样式](../ui/canvas-panel.css#L190)

### 预期行为

| 气泡内容 | 展示和操作 |
| --- | --- |
| 一张事项卡或一张整条消息卡 | 保持现有紧凑尺寸，无额外滚动区。 |
| 一张事项卡紧接一张或多张整条消息卡 | 事项卡在前，消息卡按原顺序跟随。卡片单行排列，放不下时只滚动这一行。 |
| 多张相邻整条消息卡 | 沿用现有横排。带批注的整条引用，批注完整留在该卡下方并随卡滚动。 |
| 片段引用夹在整条引用之间，或片段紧随事项卡 | 片段仍按相邻同源分组并保留摘录与批注。片段分隔前后的整条引用，保持原顺序。 |
| 事项卡与消息引用之间有「回复 Homer 的问题」说明 | 保留这段说明的位置。说明后的相邻整条消息卡继续按现有规则排列。 |

正文仍在引用下方。事项卡打开工作状态面板并聚焦对应事项行，整条消息卡回到对应原消息，消息片段保留原有选区定位和缺失来源提示。桌面继续支持横向滚轮或触控板、Tab 聚焦、方向键滚动和 Enter 激活，窄屏可触摸横滑或点按。保持现有焦点样式和卡片宽度上限，气泡与页面可用宽度不由卡片撑开。

### 最小实现

1. 在 `UserMessage` 继续构造原有 `TaskReferenceSource`。仅在普通用户气泡、事项卡紧邻首条整条消息引用时，把该卡作为可选的首项传给现有 `MessageQuotes`。其余情况保留事项卡原位置。查看原请求、旧草稿恢复和独立交互回执继续使用现有入口。
2. 在 `MessageQuotes` 的首组整条引用中把可选事项卡计入卡片数。总数大于一时，将事项卡置于现有 `message-reference-strip` 内的第一项，然后依序渲染整条引用。复用原卡片、批注容器、片段分组及定位回调。这样一张事项卡与一张带批注的消息卡也复用现有的卡片和批注容器。
3. 沿用与 Composer 共用的滚动样式，以及现有 `ReferenceCard`。渲染接线集中在上述两个入口。合成界面定位到收藏按钮覆盖首行卡片右上角，因此仅给带收藏按钮且位于气泡最上方的滚动行留出必要的顶部内边距。无需另建组件、滚动监听、数据字段或历史迁移。定时入口、附件与资源批注继续走各自的现有布局。

### 验收顺序

1. 扩充现有 `tests/quote-navigation-ui.test.mjs`。先证明「事项卡＋一张整条引用」当前不会生成共同滚动区，再验证组合后顺序、批注归属及两个打开动作各自收到原始目标。覆盖单卡、无事项的多卡、以片段开头、整条与片段交错，以及问题说明分隔和气泡外入口。继续运行 `tests/message-quote.test.ts` 及 UI 类型检查。
2. 在隔离 Web 构建用合成会话复现截图结构，对照修复前后。启用工作状态面板，由合成服务提供包含被引用事项的列表，断言激活事项卡后面板打开且焦点落在对应行。激活整条消息卡和片段摘录时，分别断言跳到准确原消息和选区。1440 px 按截图打开侧栏，390、320 px 检查窄屏。覆盖单卡、混合两卡、多卡、批注和片段，确认宽处两卡同排且完整可见、窄处横滚限于卡片行、正文在下方。实测横向滚轮、Tab、方向键、Enter、模拟触摸横滑和点按，同时验证纵向翻阅仍可用，横滑不会触发跳转。带收藏标记时核对气泡右上角的收藏热区，确认卡片可见区域及点按目标与收藏操作互不干扰。 [事项行定位](../ui/task-status.tsx#L153) · [收藏热区](../ui/message-favorites.css#L1)
3. 保留窄屏和桌面截图、检查结果和浏览器退出回执。源码修复与安装包采用分别核对。安装版与移动真机留待后续验收。

独立审查的基线记录中，引用测试 9/9、用户气泡测试 16/16 通过。时间戳测试有 10 项既有失败，源码抽取夹具缺少 `MessageQuotes` 或 `TaskReceiptNavigationContext` 绑定，审查时相关源码和测试与 HEAD 一致。以上均为候选实施前的结果。 [时间戳夹具](../tests/chat-timestamps.test.ts#L214)

隔离候选的定向回归 27 项、UI 类型检查和 Vite 构建通过。1440 px 验证打开侧栏时的混排、滚轮与键盘，并核对片段选区。390、320 px 验证模拟触摸横滑、纵向翻阅和点按。三个宽度均核对事项行和原消息焦点、收藏按钮与卡片右上角的命中区域。浏览器正常退出。候选复跑的时间戳失败与前述基线记录一致。

主要风险是把片段卡或问题说明错误并入滚动行，或把现有批注与所属卡拆开。以上分组边界和真实界面检查用于约束这两处。

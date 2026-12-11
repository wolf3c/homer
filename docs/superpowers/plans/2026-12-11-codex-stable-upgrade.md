# Homer 升级 Codex 公开稳定版实施方案

> 当前状态为方案。Homer `0.2.11` 已发布，以该版为发行对照，使用独立候选验证 `0.177.0`。实施、真实账号验收和发布各沿现有授权流程。

**目标**　用 OpenAI 公开稳定版替代随包预发行版，保留 Homer 的 Main／Worker 身份、权限、模型选择、会话和回执。沿用 app-server stdio、现有测试夹具、历史桥和发布流程。本次升级只处理引擎差异。

## 版本和证据

| 对象 | 核查结果 |
| --- | --- |
| Codex 稳定版 | 2026-12-11 **03:03 UTC（北京时间 11:03）**独立复核，GitHub Latest 为 `rust-v0.177.0`（`bc9a4ef`，发布于 00:32:06 UTC），npm `latest` 同为 `0.177.0`。GitHub 的 `0.178.0-alpha.1` 标为预发行，npm `alpha` 为 `0.178.0-alpha.2`。实施前复核频道，测试和构建始终锁定精确版本。 [官方发布](https://github.com/openai/codex/releases/tag/rust-v0.177.0) · [npm 标签](https://registry.npmjs.org/-/package/@openai%2fcodex/dist-tags) · [预发行](https://github.com/openai/codex/releases/tag/rust-v0.178.0-alpha.1) |
| Homer 发行 | 2026-12-11 北京时间 11:29:55，`0.2.11` build 337 成为 GitHub Latest，发行提交为 `375a451a3315`，三平台构建成功。以该标签作隔离 A/B 的发行对照，以本地已提交 `059b7f8d` 作代码集成基线。发行的构建、内置工具、运行时及握手均固定 `0.171.0-alpha.7`，Node 为 `22.22.0`。上一轮已核对本机 build 336 的清单及随包引擎摘要。 [正式发布](https://github.com/wolf3c/homer/releases/tag/v0.2.11) · [候选版本锁](https://github.com/wolf3c/homer/blob/375a451a3315330cb26d5b9517a98fc4ed4957f6/scripts/prepare-desktop-dependencies.mjs#L8) · [发行构建](https://github.com/wolf3c/homer/actions/runs/48701684588) |
| ChatGPT 客户端与模型 | 上一轮检查的本机 ChatGPT macOS 客户端为 `26.1204.51411`（build `36969`），内嵌 CLI 为 `0.176.0-alpha.10`。OpenAI 公开各产品共用 harness 架构，其他客户端及云端的精确部署版本仍未知。GPT‑6.2 Astra／Sol 的 CLI 门槛为 `0.166.0`，现用版本已超过门槛，`0.177.0` 的内置目录补齐这两个模型。实际选型仍取决于原生 `model/list`、账号、工作区和上游能力。荷马会员与 DeepSeek 沿各自的目录和网关。 [OpenAI 架构](https://openai.com/index/unlocking-the-codex-harness/) · [模型说明](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [固定版目录](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/models-manager/models.json) · [稳定版目录](https://github.com/openai/codex/blob/rust-v0.177.0/codex-rs/models-manager/models.json) |

优先验证压缩期间的补充消息、审批路由和权限修复。新版的 stdio 解析、插件启动及 MCP 回退可能改善局部可靠性。当前没有 Homer 延迟、用量或回答质量的 A/B 数据。公开高危公告 GHSA-w5fx-fh39-j5rw 的受影响范围截至 `0.38.0`，不涉及现用固定版。 [安全公告](https://github.com/openai/codex/security/advisories/GHSA-w5fx-fh39-j5rw)

| 上游范围 | 与 Homer 相关的变更及验收影响 |
| --- | --- |
| `0.171.0-alpha.7 → 0.171.0` | 两个 tag 的直接比较显示 186 个补丁。`0.171.0` 发布摘要以 `0.170.0` 为起点，其中各项需要核对是否已在固定 alpha 中。优先验证迟到完成事件不会撤销下一轮审批、切换 cwd 能保留权限，以及目录可见性。 [固定版到正式版补丁](https://github.com/openai/codex/compare/rust-v0.171.0-alpha.7...rust-v0.171.0.patch) · [0.171.0 发布](https://github.com/openai/codex/releases/tag/rust-v0.171.0) |
| `0.172–0.174` | Code Mode host 统一使用 gRPC，MCP 连接复用和延迟启动、恢复请求背压及审批策略刷新均应走既有夹具。校验 Linux／Windows 路径限制与签名插件归档校验适用范围。 [0.172](https://github.com/openai/codex/releases/tag/rust-v0.172.0) · [0.173](https://github.com/openai/codex/releases/tag/rust-v0.173.0) · [0.174](https://github.com/openai/codex/releases/tag/rust-v0.174.0) |
| `0.175–0.176` | `-c` 的 legacy key 检查明确豁免 app-server，实际以原启动参数和 `config/read` 判定。上游默认审批路由经这两版变迁，`0.176` 默认人工，显式 `auto_review` 仍受支持。用 Homer 的 start／resume／fork 和 managed requirements 检查实际审批人。关注 Code Mode schema 约束、旧 MCP 初始化回退和 stdio 解析。 [0.175](https://github.com/openai/codex/releases/tag/rust-v0.175.0) · [配置变更](https://github.com/openai/codex/pull/65357) · [0.176](https://github.com/openai/codex/releases/tag/rust-v0.176.0) · [审批默认变更](https://github.com/openai/codex/pull/66480) |
| `0.177` | 压缩期间排队的 steer 应进入压缩后第一条模型请求。Hook 可拦截的命令或补丁参数受到模型元数据保护，原生 Worker 恢复有工作区元数据保护。Homer 的 Worker 由自身宿主编排，需按实际原生路径判定修复是否适用。 [steer 修复](https://github.com/openai/codex/pull/66531) · [Hook 修复](https://github.com/openai/codex/pull/66517) · [Worker 恢复修复](https://github.com/openai/codex/pull/66576) |

### 既有验证

固定 `0.171.0-alpha.7` 的记录包括原生连续性 7/7、双角色会员 Code Mode 40/40、原生 Auto Review 20/20。另有 `0.173.0` 的 macOS ARM64 独立回环对照，验证稳定版直连仍发送异源明文推理项，走历史桥的对照为零。受管工作区路由与 fork 丢回执已有单独的失败样本。以上证据用于重跑对应场景，`0.177.0` 的实际适配、性能、真实服务与各平台安装版均待验。 [固定引擎验收](../../testing.md#codex-01710-alpha7-源码升级) · [稳定版回环对照](../../testing.md#候选引擎原生直连与桥接验收) · [账号连接与审批](../../architecture/account-and-model-connection.md#桌面原生自动审批2026-11-19)

## 阶段 1　锁定基线与隔离 A/B

- [ ] 发行结束后，从已验收的 Homer 提交建立独立候选。A 用 `0.171.0-alpha.7`，B 用 `0.177.0`。保持同一 Homer 基线、Node、角色配置、模型、回环上游和输入，给两组独立 HOME、CODEX_HOME、临时目录、工作区和数据库。涉及冷恢复时复制同一份停机的合成种子。网络只访问回环 fixture。
- [ ] 在隔离目录核对 npm 通用包及平台包与官方发布产物。记录版本、来源、归档 SHA‑256、npm SHA‑512 SRI、LICENSE／NOTICE 和可执行文件摘要。分别用两个确切二进制运行 `codex app-server generate-json-schema --experimental --out <隔离目录>`，核对 `initialize`、配置、账号、审批、线程、轮次、事件和工具交互。公开 schema 已观察到 `Turn.clientTurnId`、账号更新 `reason` 及动态工具 `supportedResultFormat` 等增量。以生成的实验 schema 和真实回包补足差异。 [固定版 schema](https://raw.githubusercontent.com/openai/codex/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/schema/json/codex_app_server_protocol.v2.schemas.json) · [目标版 schema](https://raw.githubusercontent.com/openai/codex/rust-v0.177.0/codex-rs/app-server-protocol/schema/json/codex_app_server_protocol.v2.schemas.json)
- [ ] B 在隔离候选内联动更新构建版本与校验值、`desktop-runtime` 清单和 `desktop-resources` 门禁、内置工具锁、`initialize.userAgent`／`codexHome` 校验、原生追踪、Worker 冷恢复终态版本识别和相关登录／验收脚本。A 保留原锁。保留严格版本和 HOME 校验。按 `config/read` 及 `configRequirements/read` 核对 provider、目录、权限、审批人和压缩配置，检查停机与进程收尾。 [构建入口](../../../scripts/prepare-desktop-dependencies.mjs) · [依赖锁](../../../packaging/macos/dependencies-lock.json) · [内置工具锁](../../../packaging/builtin-tools/runtime-lock.json) · [运行时](../../../scripts/desktop-runtime.mjs) · [引擎](../../../src/engine.ts)
- [ ] 首次启动前，从停机的发行版合成资料留存一致快照。既有资料已生成 `gateway/transport.sqlite` 时，在现有桌面 owner 与网关排他边界内复核 transport schema、无 pending、同一主线程和当前账号／数据路径推导出的精确旧绑定。只允许该旧值条件更新到新版绑定。保留业务队列和已知／未知回执，保留无关绑定和待处理记录。采用外部资料的入口沿同一精确校验。以网关 pending、异源摘要、线程不符、重复启动为反例。
- [ ] 用 `native-protocol.engine.test.mjs` 和 `native-main-async-compaction.engine.test.mjs` 先跑最小闭环。复用压缩 fixture 补足断言，让补充消息在压缩后的第一条请求中出现一次，记录终态、接收时刻及请求次数。用 A 的结果判断当前 Homer 路径是否会遇到该问题，并保留 B 的实际请求证据。

**通过条件**　两组实际引擎、配置和 HOME 均可证实，B 正常启动、停机，原有权限与角色配置通过出站断言。未解释的协议差异或候选配置漂移先解决，再进入连续性验收。预计半至一个工程日。

## 阶段 2　连续性、身份、审批及网关

优先定向运行下表入口，按 [测试说明](../../testing.md#codex-01710-alpha7-源码升级) 使用候选绝对路径、合成 HOME fixture 和本地上游。复用固定版本测试时同步其候选断言。旧种子和旧二进制用各夹具原有参数，增加 `0.171.0-alpha.7 → 0.177.0` 的验证时保留原 `0.163.0` 迁移覆盖。显式选择回环文件，整个 `engine` 组包含真实账户或实模入口。

| 验收项 | 要观察的结果与主要入口 |
| --- | --- |
| Main、Worker 和控制连接 | 同源冷恢复保持原生线程 ID。跨源 fork 保持逻辑会话、父子关系和 provider，原生轮次仍归属于准确角色。核对旧历史、压缩项、附件、目标、记忆、队列、已完成工具回执和动态工具目录。子线程已落盘但 fork 回包丢失时保留原绑定。需要权威回执确认再续办，禁止自动重放或以候选父子关系猜测归属。 [连续性](../../../tests/native-thread-continuity.engine.test.ts) · [回执门禁](../../../tests/native-thread-fork-gate.test.ts) · [Worker 问答](../../../tests/worker-message.engine.test.ts) · [目录升级](../../../tests/host-tool-upgrade.engine.test.ts) |
| 审批和沙箱 | 分别跑 start／resume／fork 的显式人工、显式 `auto_review`、当前产品默认、托管约束和 `never`，核对实际 reviewer、sandbox、网络和写入根。保留许可／拒绝／终止、Worker 主端答复、晚到及重复回执、停止时结果未知和允许前缀的现有约束。使用合成文件验证权限拒绝及允许路径。 [自动审核](../../../tests/native-membership-auto-review.engine.test.mjs) · [Main 审批](../../../tests/main-native-approvals.test.ts) · [Worker 原生请求](../../../tests/worker-native-requests.test.ts) · [前缀规则](../../../tests/command-prefix-rules.test.ts) |
| ChatGPT 身份与历史桥 | 用合成登录验证账号／workspace 更换和退出使旧目录失效，`model/list` 分页、显式模型与速度档保留。默认与受管工作区记录最终 origin、路由头和来源约束。覆盖登录取消／晚到回执、额度读取、HTTP/SSE、WS 和降级。跨源恢复时检查异源明文推理项不会发往目标，工具断线后只执行一次。保留现有历史桥，账号主体由现有认证证据确认。 [账号控制](../../../tests/native-account.test.ts) · [模型选择](../../../tests/model-config.test.ts) · [来源恢复](../../../tests/desktop-source-resume.test.mjs) · [历史桥](../../../tests/native-history-bridge.test.ts) |
| 荷马会员与 DeepSeek | Main／Worker 各用角色别名、对应的合成凭据、正确的上下文与压缩阈值。会员 Code Mode 走随包 host，在 HTTP/SSE 与 WS 中核对 `exec` 目录、嵌套工具结果及一次回传，审核请求保留经现有配置选定的身份及模型。DeepSeek 继续原生函数目录，复验压缩、冷恢复及失败传播。覆盖 401／429、断连和未知回执，检查凭据不进入工具环境或错误日志。 [会员 WS](../../../tests/native-membership-websocket.engine.test.mjs) · [会员审核](../../../tests/native-membership-auto-review.engine.test.mjs) · [DeepSeek 固定配置](../../../tests/deepseek-pinned.test.ts) · [DeepSeek 连续性](../../../tests/deepseek-continuation.test.ts) |

**通过条件**　已覆盖场景均保留正确的身份和权限。越界出站、已完成副作用重放及未知结果自动重试均为零。用实际日志核对正确线程、角色、请求与回执。任何跳过均记录为待验。预计一至两个工程日。

## 阶段 3　平台包、迁移与回退演练

- [ ] 分别构建 macOS ARM64、macOS Intel 和 Windows x64 候选，复用现有 CI。核对最终清单中 Codex、Node、平台、签名状态、散列和许可，检查 Code Mode host、沙箱 helper 和所需资源齐全。Mac 验证签名、公证、各自最低支持环境与安装更新。Windows 验证当前分发签名策略、NSIS 安装及实际沙箱启动。Linux ARM64 在本次发布涉及使用该引擎的服务端容器时单独验证其镜像与启动。 [正式构建](../../../.github/workflows/homer-build.yml) · [包内运行时回归](../../../tests/macos-desktop-runtime.test.mjs) · [更新运行时回归](../../../tests/desktop-update-runtime.test.mjs)
- [ ] 在独立系统账户或虚拟机中走成品正式入口。`--test-profile` 会替换随包引擎并关闭原生更新，仅用于合成验证。执行旧包停机、留存一致快照、升级、继续旧会话、新开会话、冷重启与回退。停机须确认角色和子进程退出，保存相互一致的 Homer 数据库、原生 SQLite（含必要的 WAL 状态）、rollout、profile 与有关本地配置。仅记录脱敏摘要和备份位置。对照升级前后的线程绑定、历史窗口、目标、记忆、队列和操作回执。特别检查宿主直接读取的 `state_5.sqlite` 和新增 `0064` 索引迁移。验证迁移后状态能否被旧包读取，再决定回退能否直接保留升级期间数据。 [原生 SQLite 迁移](https://github.com/openai/codex/blob/rust-v0.177.0/codex-rs/state/migrations/0064_thread_listing_indexes.sql) · [Homer 原生记忆读取](../../../src/native-thread-memory.ts) · [桌面更新边界](../../desktop-app-update.md)
- [ ] 若旧包无法可靠读取升级后状态，在隔离副本演练成套恢复上一构建与升级前快照。回退前先单独封存升级后资料和新回执，标明快照后新增范围，保留可追溯的恢复路径，避免通过重放找回未知操作。已分发后的回退沿现有更新渠道发布更高 Homer 公开版本及 build 的修复包，仍须验证新旧资料的接续方案。
- [ ] 真实服务有单独授权时，仅用批准的测试身份和限额核对所承诺的登录、模型目录、工作区以及两角色最小网关闭环。进入分发前保留三平台安装与迁移回退证据，以实际承诺的平台及账号路径决定放行范围。预计一至两个工程日，另计构建、公证和可用测试环境等待。

**停止或回退条件**　出现身份或历史串线、权限扩大、审批变更未经确认、旧资料或队列丢失、重复或未知操作被自动重放、无法证明旧进程退出、迁移后资料无法安全回退、任一拟发布平台包体不完整或更新失败时停止扩大范围。先保存现场与回执，按已验证路径处理已采用候选的实例。通过后的实施与验证状态更新至 [架构索引](../../architecture/README.md)、[账号与模型连接](../../architecture/account-and-model-connection.md) 和 [测试说明](../../testing.md)。

## 候选验证记录

- 官方通用包与 Apple 芯片包的实际归档均通过发布 SHA‑256 和 npm SRI 双校验。Intel、Windows 锁定官方归档元数据，实际构建、安装和更新待验。原生两版实验 schema 已从独立 HOME 生成。新版 ARM64 原生握手、停机、系统 Skill 名称目录、MCP、插件、原生工具和现有后台压缩路径均有隔离证据。
- 网关日志 7/7 和原生连续性 7/7 通过，含 0.163 历史、两角色记忆／目标和跨源冷恢复。另用已校验的 0.2.11 签名包内引擎生成合成历史，用新版继续后，旧引擎读到了新增内容。恢复旧版停机快照到原绝对路径后，旧引擎再次读到原历史和回执，升级后副本另行保留。该结果覆盖原生存储与回放，公开更新器与发行包整套接续仍需独立验收。
- 新版最初在显式压缩项完成后立刻开启下一轮，收到原生 `ActiveTurnNotSteerable`。宿主改为同时确认匹配的压缩项和轮次成功终态，两角色原线程换模型用例均通过，失败轮次和不相干事件仍被拒绝。后台压缩与前台连接回环已通过，压缩中排队 steer 的专项仍待验证。
- 会员 WS／HTTP 正常路径 8/8，含同线程冷恢复与一次工具回执。故障套件结果 25/40，剩余 15 项的原生握手次数上限在发行 A 与候选 B 都失败，原有断言保留。人工／受管审批回调 4 项在两版均失败，已核对配置路由，未将实际回调判为通过。以上是回环结果，套餐登录、线上网关、Intel／Windows 成品和公开高版本回退均待验。
- ARM64 封装运行时定向复验 3/3。正常资料和采用资料均自动转换精确旧绑定，保留对应线程，采用资料保留未知操作。用签名 0.2.11 包和新版测试运行时对同一份合成资料实际排队，验证原线程、历史及队列保留，封存升级后新增记录，再在原路径恢复停机快照和旧包。退出回执均确认 owner、运行时锁、网关锁和租约已释放。这批使用 `--test-profile`，完整 Electron 构建另受打包器连接 GitHub 下载超时阻断。正式入口、签名更新器和其他平台仍待验。

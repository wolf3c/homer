# Homer 账号与模型连接

2026-11-16 ChatGPT Main 用量优化源码候选：已撤回未经降耗对照证明的 200K 提前压缩值；Homer 不再为 ChatGPT 来源注入压缩阈值、scope 或模型窗口，未设置时使用 Codex 模型默认，显式原生配置继续生效。Worker 和网站来源保持原策略。权限继续归专属原生配置；旧线程恢复会显式采用启用层中已选择的权限及审批策略，工作区可写与网络开关独立于业务授权。与模型／速度选择分开处理，不复制另一 Codex 实例的整份配置或 trust。具体授权、目录和审批输入投影见[主协作架构](main-worker-chat-architecture.md#用量与权限配置2026-11-16)，验证见[测试说明](../testing.md#用量优化与原生权限2026-11-16)。尚未安装发布，未以真实模型验证套餐节省。

更新：2026-11-13。荷马来源沿用普通 New API 用户及每位网站用户的有限额度原生 Token；ChatGPT 来源的本机角色配置见下节。

用户在系统浏览器登录 yezi2，Homer 自动接收本人模型 Token 和运行配置，正常重启后生效。主 Agent 和 Worker 直接访问网关，设置里展示个人 Token 额度。

2026-11-03：删除开发阶段手填 Token 的桌面实验入口和日常版默认模型分支。荷马来源仅采用网站授权交付的账号与配置，充值使用该网站账号原有的 Token 映射。仅含 Token 的测试文件不再作为有效连接，不查询其余额，也不迁移或删除；网站授权成功后才原子保存正式连接。授权取消或失败保留原文件，应用继续沿原安全停止与重启流程，不改变历史、主对话和 Codex 登录。本机原测试连接是否已完成网站授权须单独核验，源码通过不代表账号已对齐。

- yezi2：网站身份、网站用户与 Token 的私有映射、一次性授权码交付和运行配置。
- AMH：一个专用普通归属用户，复用原生 Token、模型、价格与计费；共享用户需有足够额度，每人的 Token 仍有限。
- Homer：本机秘密、subject 校验、角色配置、个人 Token 额度及原有历史数据保全。

暂不自动充值，不建设设备 grant、每人独立网关钱包、充值去重表或内部 Homer API。购买保持关闭。

详细边界见 [MVP 需求](../33-account-payment-model-gateway-requirements.md)；源码改动及验证见 [原生 Token MVP](../2026-10-29-homer-native-token-mvp.md)。三方接口只采用 yezi2 维护的 v1-r5 合同，旧合同和旧联调结果只作为历史。

网站向公开配置接口和 PKCE 兑换返回同一套经过校验的配置。主 Agent 与 Worker 各自声明运行参数。字段、取值和能力校验见[会员配置契约](../2026-11-04-membership-context-config.md#通用边界与能力)。

## 会员模型随包配置

此节为历史方案，已由[会员模型选型与随包目录](member-model-selection.md)取代。

## 会员模型配置简化

以下两步记录保留作历史，分别已完成源码提交与本地验证。后续实施以[会员模型选型与随包目录](member-model-selection.md)为准。

2026-11-19，Homer 第一阶段已接入源码并通过本地联调。AgentModelHub 的 rc.49 本地候选 `c3e0c84` 已验证受限 Token、旧响应兼容和带斜杠的模型 ID。`GET /v1/models` 仍列出当前 Token 可用的模型，能力通过同一个 Token 请求 `GET /v1/models/{model}` 获取。详情已能声明图片输入、推理档和原生搜索等能力，Codex 工具发现和 Responses WebSocket 仍缺少对应字段。候选尚未部署，生产能力仍须按实际网关路由验收。

### 第一步：接入模型详情

1. 网站的配置 GET 和 PKCE 兑换继续返回[现有完整格式](../2026-11-04-membership-context-config.md#通用边界与能力)。Homer 在登录或现有配置刷新时，用会员 Token 查询受信网关的模型列表，确认所选 ID 可用，再按精确 ID 查详情。相同模型查一次，带斜杠的 ID 按单个路径段编码。详情 HTTP 200 仍须检查响应体错误和返回的 `id`，因为不可见的内置模型可能仍返回基础详情。
2. 将 `image_input`、`reasoning.supported_efforts` 和 `tools.web_search` 投影到现有目录与搜索选择。显式 `false` 生效，例如关闭原生搜索后恢复会员 `web_search`。详情临时不可用或字段缺省时沿用完整网站配置。若有效列表明确缺少所选模型，或已声明的档位列表不含所选档位，拒绝采用该选择并提示配置问题。`default_effort` 表示网关默认档，角色的显式档位仍由网站决定。`toolSearch` 和 `supportsWebSocket` 继续取完整网站配置。
3. 结果只应用于发起查询时的连接、Token 和选型。两角色一起通过校验后，沿用现有私有连接文件原子保存和安全重启。每个 Codex 进程继续生成本角色的目录，保留 Luna 审核条目和既有工具、附件及审批边界。首步沿用会员窗口 `272000`、压缩阈值 `244800` 和 `total` 口径。后续采用 `max_input_tokens` 时只用于收紧输入预算，总上下文窗口仍按 Homer 策略设置。PDF 输入、结构化输出和引用另行处理。见[现有保存路径](../../src/homer-account.ts#L268)与[目录生成](../../src/model-catalog.ts#L18)。

一次模型发现最多等待 3 秒，Token 只发往受信网关。网关明确拒绝 Token 时保留原连接文件并提示凭据失效。网站没有能力对象时，只有网关给出至少一项有效声明才生成能力对象，其余字段采用纯文本、显式角色档位和关闭未声明工具的默认值。网站指定 `effort: null` 时保持无显式档位。

本地联调用 `c3e0c84` 的候选二进制、独立 SQLite 和合成 Token。合成网站保持完整 GET 与 PKCE 兑换格式。用 `vendor/model` 和 `gpt-6.1-terra` 验证编码 ID、角色能力差异、受限 Token 拒绝选型、无效档位和本地缓存读回。固定 Codex `0.171.0-alpha.7` 的两个独立进程回读了目录、图片、推理档、搜索、工具发现与上下文设置，均保留 Luna 审核条目。未执行模型轮或验证线上能力。离线回归入口见[账号测试](../../tests/homer-account.test.ts)和[桌面刷新测试](../../tests/electron-shell.test.mjs)。

账号、桌面壳、角色配置和会员工具定向回归 497 项通过，桌面设置渲染回归 103 项通过。生产源码和 UI 类型检查通过。整仓类型检查在本次未修改的 [历史窗口测试](../../tests/web-history-maintenance-contract.test.ts#L28)报 `WebState` 类型转换错误。

### 第二步：按版本交付精简配置

Homer 与 yezi2 的版本协商已在源码接入。线上启用前，由 AgentModelHub 核实名单内拟启用模型的必需元数据和实际路由。客户端按精确模型 ID 读取 `capabilities.responses` 下的 `image_input`、`reasoning.supported_efforts`、`tools.web_search`、`tools.tool_search` 与 `websocket`。三个工具或传输开关及图片输入须为明确布尔值。旧格式下 `toolSearch` 和 `supportsWebSocket` 继续由网站提供。

最终配置示例中，`models` 是 Homer 支持的会员模型 ID 列表，角色的 `model` 必须出现在其中。未来界面可以展示该名单与当前 Token 可用模型的交集。Homer 只解析当前选用的角色模型来生成各自的 Codex 目录，新增候选 ID 不会自动成为原生子 Agent 的选项。

```json
{
  "models": ["gpt-6.1-terra"],
  "main": { "model": "gpt-6.1-terra", "effort": "medium" },
  "worker": { "model": "gpt-6.1-terra", "effort": "high" }
}
```

新版从受信任的随包网关地址得到 `baseUrl`，采用现有会员标准档。运行窗口为 `272000`，压缩口径为 `total`，阈值按窗口的 90% 得到 `244800`。网站继续决定模型与档位，网关详情提供其他模型能力。已兼容模型的切换和回退通过网站选型完成，刷新并安全重启后生效。

配置 GET `/api/homer/v1/config` 和兑换 POST `/api/homer/v1/token` 使用同一份角色选择及版本投影。客户端用 `X-Homer-Config-Version: 2` 声明支持精简格式，沿用 `X-Homer-Config-Features: responses-websocket`。网站将两个头纳入 `Vary`，维持 `Cache-Control: no-store`。只有 `private.homer.clientConfigVersion` 和请求版本同时为 2 才使用精简格式，名单取 `private.homer.clientModels`。关闭开关或缺省、未知请求版本返回旧格式，旧版 WS 字段继续按原请求头投影。兑换正文及 Token 响应外层保持原合同，只有协商后的 `config` 使用精简结构。

新版兼容旧响应。精简响应解析后保存为现有本地角色快照。缺少必需资料时拒绝保存新快照，临时刷新失败可沿用同一连接的旧快照。有效网关列表或档位声明明确撤销已缓存的选型时，冷启动保留凭据文件并停用该快照。明确为 `false` 的能力按新值生效。

本地联调用 yezi2 实际配置、HTTP 和兑换处理代码、Homer 实际请求与私有缓存，以及合成的网关详情。已核对旧客户端投影、V2 登录与刷新、同模型详情去重、斜杠编码、缺失与 `false`、切回旧格式以及 Token 和账号保留。固定 Codex `0.171.0-alpha.7` 在两角色回读了工具发现和 WebSocket 的开启与关闭设置，未执行模型轮。Homer 498 项定向回归与生产源码类型检查通过，yezi2 31 项定向回归通过。线上精简下发尚未开启，生产网关声明和链路须独立确认。

### 回滚与验收

- **配置回滚。** 网站恢复上一份已验证的模型、档位和完整配置，并对所有请求返回旧格式。若问题来自网关声明，先纠正该值，或清除该字段以恢复完整网站配置中的值。新版刷新后沿原安全重启流程生效，运行中的会话使用原快照直到退出。两套投影共存期间保留旧版需要的完整字段及路由。回滚保留 Token、本机资料和原线程。若还需降级到不认识已有 WS 缓存字段的客户端，先按[既有 WS 回退流程](../2026-11-04-membership-context-config.md#会员-websocket-兼容交付2026-11-14)刷新并关闭该能力，再降级。
- **迁移验收。** 用候选网关和合成 Token 覆盖旧客户端连接新网站、新客户端连接旧网站，以及 GET 和兑换的两个版本投影。验证同模型去重、不同模型分别取值、受限 Token、斜杠 ID、缺省和显式 `false`、过期查询结果、非法档位及刷新失败。用固定 Codex 核对图片、搜索回退、目录与角色配置，再验证换模型、重启恢复、回滚和原线程及回执保全。已有[会员配置回归](../../tests/desktop-deepseek-engine.test.mjs)可作为入口。
- **异步压缩独立验收。** 会员继续沿用常规压缩。Luna 的异步实测和 Terra 的显式压缩证据见[会员专项](member-model-selection.md#异步压缩专项验收)。后续启用范围和验收见下节，配置迁移可以独立发布。

## 主 Agent 异步压缩方案（2026-11-27）

**源码已接入，正式候选待验。** Homer 为 ChatGPT 套餐来源的 Main 根会话提供 Codex 原生 `async_compaction` 默认值，采用随包默认后台阈值 **65%**。普通自动压缩阈值由模型和原生配置决定。

### 最小接线

- `CodexEngine` 在 `thread/start`、`thread/resume` 和 `thread/fork` 的共享线程参数中设置 `"features.async_compaction": { "enabled": true }`。判定条件是宿主 Main、ChatGPT 来源和内置 `openai` 供应商。原生 `features.async_compaction_root_only` 限定根会话，排除继承配置的原生子会话和 Guardian。Worker 和配置管理连接直接采用各自的原生配置。已有会话在安全空闲重载时采用设置。产品回退可撤销线程默认注入后沿该流程恢复原线程。 [线程参数入口](../../src/engine.ts) · [原生子会话范围测试](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/session/async_compaction_tests.rs#L226-L247)
- `config/read` 提供有效原生设置，已有的布尔值和表优先，包括仅设阈值的表。`configRequirements/read` 提供托管策略，主开关存在明确要求或无法确定策略时采用原生配置。已有或托管要求的 `root_only: true` 直接沿用，未配置且无策略约束时补 `true`。明确关闭根会话限制时采用原生配置。原生执行托管校验和 `token_budget` 等门槛。 [配置策略 RPC](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/src/protocol/v2/config.rs#L392-L445) · [原生 feature 门槛](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/session/async_compaction.rs#L37-L47)
- 固定引擎的前台推理请求带 `stream_request` 日志跨度。Main 只用本线程带该跨度的 `POST /responses` HTTP 诊断更新连接状态，后台压缩请求不会触发前台 HTTP 恢复流程。前台实际切换到 HTTP 时沿用空闲恢复机制。 [固定引擎前台采样](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/session/turn.rs#L3004-L3035) · [宿主连接观察器](../../src/engine.ts)

| 来源 | 随包 Codex `0.171.0-alpha.7` 能力与首批范围 |
| --- | --- |
| ChatGPT 套餐 | 内置 `openai` 按原生规则默认具备 V2。恢复会话沿用现有历史兼容代理，该代理可转发 HTTP `POST /responses`，仍须验证真实套餐路由的后台响应、回放和冷恢复。 [供应商能力](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/model-provider/src/capabilities.rs#L30-L50) · [现有代理](../../src/native-history-bridge.ts#L45) |
| Homer 会员 | `homer` 供应商当前未主动声明 V2。历史实测覆盖 Luna 后台压缩和 Terra 的 `default` 组渠道 6 显式压缩。Terra 65% 后台压缩、故障切换、其他模型及 DeepSeek 路由仍需单独验收。回显模型 ID 和普通 Responses 成功无法证明 V2。未来启用时按已验证路由声明能力，禁止按 GPT 名称或整个会员网关一律打开。 [会员专项](member-model-selection.md#异步压缩专项验收) |
| 自定义连接 | 普通自定义 Responses 供应商默认走常规文本摘要。固定版识别的 Azure 连接可默认走 V2，其他网关也可显式声明 V2，实际部署须接受 `compaction_trigger` 并能回放返回的压缩项。微软公开的 `/responses/compact` 和阈值式压缩不足以确认这条协议。DeepSeek 官方直连当前支持普通 Responses，兼容表中未列出的输入项会被忽略，普通文本摘要可继续使用。 [Azure 识别](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/codex-api/src/provider.rs#L4-L25) · [微软 Responses](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/responses#context-compaction) · [DeepSeek 兼容表](https://api-docs.deepseek.com/guides/responses_api/#compatibility-details) |

### 验证与上线条件

后台压缩是独立的流式 HTTP 请求，携带发起时的活动历史快照。有效结果安装时只替换对应前缀，保留截点后按原序追加的问答、工具输出和状态变更。模型、认证归属或历史代次变化可使候选失效。普通阈值已到时，前台可能等待候选或运行常规压缩，开启后仍可能出现等待。后台请求增加并发、请求体流量和模型用量，完成的请求即使被丢弃也可能计费。 [后台请求与候选](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/session/async_compaction.rs#L106-L199) · [前缀安装](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/core/src/session/compaction_replacement.rs#L35-L98)

实施前已用 macOS ARM64 安装包内的固定引擎、临时 HOME／CODEX_HOME、独立线程和回环 Responses 验证线程配置。合成 V2 供应商在新建、重启后恢复原 ID、跨来源 fork 切回 V2 时均收到后台触发请求。同进程及冷恢复的无覆写对照、普通自定义供应商、显式关闭和只设阈值表的对照均未发出后台请求。另已观察到前缀快照、并行续聊与回放，以及非 V2 达到普通阈值后等待文本摘要。该次内置 `openai` 的合成 API Key 对照完成普通轮，后台压缩在后续候选验证中观察到。

Homer 源码验证已覆盖新建、原线程恢复和跨来源 fork 的默认参数，以及显式用户设置、合成托管策略、策略不可读和 Worker／自定义／控制连接。Apple 芯片随包 `0.171.0-alpha.7` 搭配候选源码、合成 API Key 和回环 Responses，已观察到 65% 默认门槛以上的后台 HTTP 压缩、并行前台 WebSocket、压缩项回放、经历史代理冷恢复同一线程，以及前台断线后实际降级 HTTP。真实 ChatGPT 套餐、正式桌面候选、其他平台及真实托管环境待验。真实套餐专项还需核对工具回执、提示词更新、限流和用量。 [隔离验证入口](../../tests/native-main-async-compaction.engine.test.mjs)

跨供应商或模型的压缩历史兼容是同步和异步压缩共有的议题，单独验收。线程切换时的默认参数已通过合成验证，压缩后的密文能否被其他会员供应商或模型接收和有效使用仍需逐路由确认。

## 会员记忆模型（2026-11-19）

会员连接沿用 Codex 原生的记忆模型选型。固定引擎 `0.171.0-alpha.7` 在默认配置下使用 `gpt-6-luna / low` 提取记忆，使用 `gpt-6.1-terra / medium` 整理记忆。两个阶段继续沿会员 Responses 连接鉴权，由网关按模型用量结算。

源码已更新。51 项定向离线回归通过。固定引擎回环使用 Sol 作为会员角色模型，捕获到带合成会员 Token 的 Luna / low 提取和 Terra / medium 整理请求，同时核对新会话默认记忆模式、续办模式和已有笔记。真实会员调用、账单及安装版均未验收。[回环验证入口](../../tests/native-memory-defaults-offline.test.mjs)

## 真实 HOME 与独立 CODEX_HOME（2026-11-16）

源码候选将正式桌面的 `HOME` 改为系统 `userInfo().homedir`；Windows 的 `USERPROFILE` 与之保持一致。Electron 启动 runtime，runtime 校验并重建环境，Main／Worker／账号控制连接继续传递这个 HOME。测试 profile 仍使用 `profile/host-home`，独立测试及诊断入口使用新建的合成 HOME，不读取真实用户的工具配置。

`CODEX_HOME` 仍指向 Homer 原来的专属 Codex 目录，账号、原生配置、历史、runtime 和附件不迁移、不复制；旧 `host-home` 保留。不会采用普通 `HOME/.codex/auth.json` 作为 Homer 登录。Git 等工具现在可以按自身规则读取真实 HOME 下的配置，仓库本地配置、`includeIf` 及系统配置仍遵循工具自身的优先级；没有配置身份时仍可能无法提交，不增加默认身份或自动写入。

引擎启动前要求 HOME 是已存在的绝对目录，仅创建自身的 CODEX_HOME。除了 App Server 的进程环境，还显式设置原生 `shell_environment_policy.set.HOME / CODEX_HOME`（Windows 加 `USERPROFILE`）：隔离原生测试已证明，单独设置 App Server 的 HOME，在 `inherit=none` 下不能保证实际命令使用该 HOME。现有环境过滤和提供方令牌排除保留，其余 shell 设置不覆盖。

HOME 是工具环境，cwd 与项目根仍沿原有规则；本次不更改文件权限、审批、trust 或 Worker 工具接口。普通 `HOME/.codex/config.toml` 不成为独立 CODEX_HOME 的用户配置，但在无 Git 且以真实主目录兜底根的场景，它仍可能按原生规则成为祖先项目配置；是否加载取决于原有项目边界与信任，不额外绕过或屏蔽。

独立 CODEX_HOME 不表示所有用户上下文隔离。固定 0.171 仍发现 `$CODEX_HOME/skills` 和 `$HOME/.agents/skills`；主目录进入项目配置层时，其 `.codex/skills` 也可能作为项目 Skill 来源。全局 AGENTS 从 CODEX_HOME 获取，`HOME/AGENTS.md` 仅在项目根到 cwd 的路径包含主目录时参与；Homer 仓库的 `.git` 根会截断上层项目指令。根准备只接入 Worker，Main 继续按自身 cwd 与原生配置发现，不因 HOME 改动自动继承 Worker 的兜底根。这里不新增过滤或自动禁用用户 Skill。依据见[固定版本 Skill 根解析](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/ext/skills/src/host_roots.rs)及[宿主接线](../../src/service.ts)。

早期独立 0.163 候选的 HOME 原生 5/5、目录原生 10/10 通过。随后在完整冻结的 `0.171.0-alpha.7` 候选上重新构建，HOME 原生 8/8、目录原生 10/10、生产绑定／旧版续办 6/6 及完整类型检查通过；旧历史包含真实 0.163 引擎与原适配器生成的 Main／Worker。核对原线程、历史字节前缀、附件及账号文件保全，比较 Main／Worker 的实际完整权限快照，并实际验证目录外写入、命令联网仍被拒绝。控制连接只采用自身合成账号，不回退普通 HOME 的账号。所有模型响应来自本地替身，目录驱动仅零付费自检；未再修改 HOME 运行实现，未操作日常实例。命令、源码／引擎摘要及未验证边界见[0.171 HOME 补验](../testing.md#0171-home-补验2026-11-16)，不替代整个升级或安装版验收。

剩余 HOME 片段按当前 main 单独整理，本地提交候选的定向离线 490/490、服务编译及 16 份 MJS 语法检查通过；复用上述原生和冻结全量证据，不重复下载或运行引擎。共用已提交测试与其他工作区修改保持独立，详见[提交整理记录](../testing.md#home-剩余改动提交整理2026-11-16)。日常安装版及真实账号验收边界不变。

## Codex 0.171 升级候选（2026-11-16）

桌面升级入口最小修复：profile 中的 `codex` 保留为建档版本，复用实际数据库格式和原生线程校验，不再要求它与包内引擎版本相等，不主动重写资料标记。共享副作用判定只排除有同轮原生 completed 凭据的历史 webSearch unknown，其他未知副作用及停止证据继续保留。源码验证与正式包验收分开记录，见[两处升级门禁修复](../desktop-app-update.md#2026-11-16-两处升级门禁的最小修复)。 2026-11-17 已完成 v0.1.17 / build 302 本机升级；先停机、完整备份，再按明确授权仅 CAS 转换一条旧网关绑定。原账号配置、主会话、历史/工具回执和记忆逐条保留，原生格式新增迁移与缓存变化分开记录，见[发行验收](../desktop-release-0.1.17-preparation.md)。

源码固定为 `0.171.0-alpha.7`，会员 GPT-6.1 家族目录启用 `code_mode_only`，DeepSeek 仍为 `tool_mode: null`；未安装或重启日常 Homer。新版原生恢复禁止切换供应商，因此同来源继续 resume，ChatGPT／会员跨来源使用原生 fork，Homer 会话、任务、Worker 和历史关联保持原身份。

按用户确认的方案已接入持久分支映射、当前执行所有者检查和准确原生轮次事实；发布前确认供应商、父分支、记忆及原生目标，不能用 fork 绕过审批或未知操作。Main／Worker 续办均精确保留父记忆模式，只从固定版本 `CODEX_HOME/state_5.sqlite` 只读获取；不改写原生历史或数据库。Worker 关闭只清理预先捕获且身份仍匹配的子进程，并保留最终空组证明。生产适配器的旧 0.163 迁移／双角色记忆／原生目标 7/7、实际 Homer 渠道与双向来源连续性 2/2 已通过，最终共享工作树核心 2737/2737、完整类型检查通过。维护成本、其他证据和未验证项见[跨来源会话兼容方案](../superpowers/specs/2026-11-16-codex-0.171-provider-continuity-design.md)及[测试说明](../testing.md#codex-01710-alpha7-源码升级)。最终源码已用实际会员配置补验 HTTP 闭环：Main Terra／medium、Worker Terra／high，共6个请求全部200，模型生成代码、本地执行与随机结果回传均通过，日常配置／进程不变，见[实网报告](../member-code-mode-live-validation-2026-11-16.md)。历史验收仍对应其记录的旧引擎。


### 来源切换与工具线程迁移（2026-12-04）

**现行路径。** 本机 0.2.2 build 320 随包实现与当前源码均采用同一规则。ChatGPT 与 Homer 会员使用各自已有的授权连接，经「应用并重启」停止旧后台、保存来源，再由 Main 启动或 Worker 实际续办时按 `openai`／`homer` 执行原生 fork，保留同一 Homer 会话及完整历史关联。同 provider 的现有会话继续 resume。来源保存与各线程绑定是先后两步。发布绑定前准备失败时会话头继续指向旧段，桌面选择可能已是新来源，实际接续状态以绑定和启动回执为准。 [桌面应用](../../packaging/electron/main.mjs#L1058) · [引擎接续](../../src/engine.ts#L770)

**实施决定。** 已识别旧动态工具合同的线程按当次确认的目标连接迁移。当前空目录继续沿现有接续流程。旧操作及回执沿原轮核对，待处理业务输入沿现有队列和暂停边界处理。 [工具线程迁移与验收](host-tool-upgrades.md#codex-持久化动态工具迁移)

**身份范围。** provider 表示模型路由。相同的 `openai` 可以对应不同 ChatGPT 用户或工作区，相同的 `homer` 可以对应不同会员主体。ChatGPT 登录和工作区由 Codex 管理，会员凭据由网站授权。保留 provider 或换一个线程 ID 都不能据此证明身份一致或有权把旧历史发送到目标工作区。支持同 provider 下跨用户或组织接续前，须先确认实际目标身份和允许转交的历史范围；本方案维持现有来源切换范围。工具交接材料和已有操作回执只按当前权限读取，凭据及审批留在原处理入口。 [原生认证实现](https://github.com/openai/codex/blob/73c4af9125a8d5e9aabe5aa900eecf70214ba856/codex-rs/model-provider/src/auth.rs#L207) · [会员连接装载](../../scripts/desktop-runtime.mjs#L75)

工具迁移已接入源码。原生 fork 的混合历史桥接及压缩兼容沿用各自验收范围。干净线程跨真实套餐和工作区的双向首轮、签名安装版和系统级中断恢复仍待专项验证。

## ChatGPT 模型设置（2026-11-11）

「设置 → 账号 → ChatGPT 套餐」分别配置 Homer（内部 `main`）和 Worker。产品默认值集中在 `src/model-config.ts`：2026-11-15 起 Homer 为 `gpt-6.1-terra / medium / null`，Worker 为 `gpt-6.1-sol / high / null`（`null` 为默认服务档位，界面显示标准）。仅无角色覆盖时采用新默认，已保存的显式选择保持原值；恢复默认时采用上述新值。CLI 默认值、荷马服务的角色合同及首次登录欢迎页保持原职责。

2026-11-17 提交复审：仅含本项六个代码／测试文件的独立 HEAD 候选使用 Node 22.22.0，通过模型配置、桌面 profile、会员／ChatGPT 来源兼容、设置组件、Electron 壳与账号服务六文件定向离线检查 672/672，零失败／取消／跳过；源码／测试及 UI 类型检查通过。验证包含标准服务档位、旧 Terra 显式覆盖保留及恢复默认。沙箱内进程身份与锁恢复检查曾失败，获准在沙箱外原样复跑通过，未修改断言或锁实现。使用独立合成 HOME／CODEX_HOME、协议引擎与回环服务；未调用真实模型，未安装、重启或部署。

现有私有 `desktop-profile.json` 增加可选 `chatgpt`，按 `main / worker` 保存完整的 `{model, effort, serviceTier}` 覆盖。等同产品默认的角色不保存，全部默认时移除该字段。切换来源保留另一来源的配置，不迁移资料、不新增文件或表。运行配置中的 `serviceTier: undefined` 沿用原 `fast` 语义，`null` 明确清除加速档，字符串采用原生档位 ID。

现有账号桥的 `nativeModels()` 返回保存值、产品默认值和权限过滤后的目录；`applyCodex(roles?)` 有参数时只接受完整两角色草稿，无参数保留原来源切换行为。它们沿 Electron、desktop runtime、dev-host、service 和原生 control 管道传递。宿主只允许可信主窗口、限定接口参数个数和字段，不提供任意 RPC。目录通过 `model/list` 读完分页并排除隐藏模型，合并 `configRequirements/read` 的速度限制，只投影模型 ID、名称、深度、默认深度及服务档；不向界面转发原始账号响应、邮箱或凭据。

速度须同时得到模型和账号许可。原生 `planType: promax` 对应 Pro $500；现有明确的企业按用量／自动化套餐标识还须管理员显式允许 Ultrafast。未知、旧式企业／教育标识不据名称推断资格。原生权限不能确认时目录读取失败或不开放该档，不增加套餐查询服务。

界面采用固定官方 standalone ModelSelector／ModelSelectorEffort，关闭搜索，外观及交互见 [UI 约定](../../ui/DESIGN.md#2026-11-11-chatgpt-模型设置)。打开页面、原账号变更通知及手动重试时读取目录，不轮询。同一 ChatGPT 来源内选择模型、深度、速度或恢复默认后自动保存，两角色一次校验和持久化，不再显示「应用并重启」。保存失败保留选择，单次重读目录并提供「重试保存」；模型失效、登录未确认、磁盘写入失败及保存结果未知分别提示，不把保存失败当作登录失败。已保存配置失效时要求用户处理；切换模型保留兼容参数，其余采用目录默认深度和标准速度并说明；无可调深度时使用目录声明的默认值。

`applyCodex(roles)` 沿真实 preload、Electron、runtime、dev-host 的现有账号管道传递完整参数；同来源使用 `apply-models`，不发停止请求。服务重新读取目录及权限，校验完整组合后用既有 profile 写入器原子保存，再同步替换内存角色覆盖；失败保留原文件和内存。写入器先取得既有 `.pending` 排他文件，再读取合并，防止与主进程快捷键保存互相覆盖。可信桌面入口单独传递实际 `desktopProfile` 路径，兼容 `appData` 仍指向旧资料的采用场景。无参数调用仍保留来源切换合同，不向网页开放账号写入。

各引擎在下一轮开始时读取同一份角色配置，用现有 `thread/settings/update` 确认后更新本轮快照，逐轮显式传模型、深度和服务档；当前运行或准备中的轮次保持原参数。图片能力沿现有缓存按模型判定，标准档显式发送 `serviceTier: null`，不继承旧 Fast／Ultrafast。正常切换沿用原线程和进程，不重建会话、runtime 或 CODEX_HOME。原生更新失败时不推进快照；服务仍按原故障合同关闭并恢复不确定的引擎，后续请求重新加载已保存配置，不承诺故障后的进程不变。跨来源仍由「应用并重启」进入原确认、安全停止、原子保存及重启流程；取消、确认失效、停止未确认或保存失败均保全原配置。

2026-11-12 修复已补充真实 preload 源码与已注册主进程处理器的组合回归，以及 runtime 完整参数、实际 profile 写入失败和活跃轮次隔离回归。固定 Codex 0.163.0 的隔离模型替身验证同一原生线程内模型、深度及三档速度切换和标准清除；实际设置组件复验自动保存及窄屏。复验命令与结果见[测试说明](../testing.md#chatgpt-模型设置)。本次未安装或发布，真实 Pro $500 资格与调用、打包后的平台验收仍待单独安排。

## ChatGPT 套餐额度（2026-11-23）

**状态：已接入源码。** 与仓库锁定版本一致的 Codex `0.171.0-alpha.7` 协议已核对。合成原生控制进程、可信 Electron 账号桥及实际设置组件的定向验收通过。设置组件在 1100、390 与 320 像素宽度验证双周期、单周、无数据、失败、迟到回包与断线。真实账号及安装版待验。

2026-11-24 已在源码补充「积分」行。已从本机 build 311 随包 Codex 生成协议核对字段，合成账号服务、可信账号桥和设置组件回归通过；隔离浏览器在 1100、390、320 像素验证周额度耗尽后仍展示余额，并验证无窗口时长余额可换行及切换会员页后不显示 Codex 积分。未读取真实余额、安装或发布。

### 额度来源与展示

- 在桌面「设置 → 账号 → ChatGPT 套餐」的登录说明下方用一行文字展示每个额度周期，供已经通过原生 ChatGPT 登录的用户查看。即使尚未将 ChatGPT 应用为当前模型来源，也可查看已登录账号的额度。未登录、仅使用 API Key 和登录尚未确认时沿用已有账号提示。
- 通过 Homer 专属 Codex 目录中的原生控制连接调用 `account/rateLimits/read`。请求传 `excludeResetCreditDetails: true` 省去额外的重置券详情查询，保持 `supportsLunaReserve` 默认值。优先读取 `rateLimitsByLimitId.codex`，兼容旧的 `rateLimits`，只有其 `limitId` 为 `codex` 或缺失时才作为通用额度使用。其他分桶可能属于特定模型或功能，首版不汇总到套餐用量。
- 从 `primary`、`secondary` 取实际返回的有效窗口。每个窗口显示其 `windowDurationMins`、剩余百分比（`100 - usedPercent`，显示范围为 0–100%）和 `resetsAt`（Unix 秒，按本机时区显示）。周期时长确定标签，`300` 分钟显示「5 小时额度」，`10080` 分钟显示「周额度」。其他时长按实际值显示，时长缺失用「额度周期」；重置时间缺失时显示「重置时间未知」。已用比例缺失或无效的窗口不显示百分比。套餐窗口没有可换算的绝对总量或剩余消息数，任务消耗随模型和任务变化。
- **有些账号没有五小时限制。** 如果只返回周额度，只显示周额度；`primary` 也可以是周额度。窗口缺失或为 `null` 时省略对应行，不推断该周期无限制；查询成功但未返回有效窗口时显示「暂无额度数据」。
- 同次读取、同一选中桶的 `credits` 在额度下方显示为「积分」，不受窗口缺失或额度为零影响。明确 `unlimited: true` 优先显示「不限量」，否则合法十进制余额字符串原样显示（包括零、负数和小数）。没有可读余额且两个标志明确为 `false` 时显示「无可用积分」，其余显示「余额未知」。不据此推断扣费、购买资格或套餐窗口无限制。这不是荷马会员积分、个人支出上限或重置券，移动端不新增入口。

依据见[官方 App Server 协议](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)、[固定版本字段](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server-protocol/src/protocol/v2/account.rs#L345)、[固定版本读取实现](https://github.com/openai/codex/blob/rust-v0.171.0-alpha.7/codex-rs/app-server/src/request_processors/account_processor.rs#L1191)与[官方套餐用量说明](https://learn.chatgpt.com/docs/pricing#included-usage)。

### 账号边界与刷新

沿用可信桌面账号桥、runtime 白名单与服务的 `NativeAccount` 控制连接。原生 Codex 管理登录与凭据。宿主用 `account/read` 确认已登录 ChatGPT，只向设置页投影窗口和积分展示字段。账号及工作区标识仅在宿主内用于核对。快照仅留在当前设置页内存。此路径无需创建模型会话、发起模型请求或访问荷马会员钱包。见[原生账号管理](../../src/native-account.ts)、[控制连接](../../src/service.ts)与[桌面账号桥](../../packaging/electron/preload.cjs)。

首次进入 ChatGPT 套餐页、确认登录完成或在页面内收到原生账号更新时自动读取。重新读取前清空已有窗口和积分；账号更新、断线与页面卸载后丢弃旧结果。同一账号的并发请求合并，协议同时提供工作区标识时在宿主对照。断线后在下次进入该页或原生账号更新时恢复读取。界面没有进度条、刷新按钮或常驻轮询。

读取中显示「正在读取额度」，网络、权限、超时或整次协议错误显示「暂时无法读取额度」，此时不显示独立积分状态。固定协议的 `usedPercent` 是取整值，剩余比例和重置时刻只表述该窗口的用量，不代表是否正在使用积分。

### 最小验收

1. 用合成 app-server 核对单周额度（分别置于 `primary`、`secondary`）、双周期、其他周期、空窗口、缺时长／重置时间、明确耗尽、多分桶及兼容返回。确认窗口缺失和额外积分的 `unlimited` 均不产生「五小时无限制」。
2. 沿实际 preload、Electron、runtime 和服务验证可信入口、仅登录 ChatGPT 时读取、登录完成补读、页面重进、同账号合并、超时和协议错误、账号或工作区切换后拒收旧结果。验证设置页窄窗和本地时区，确认原生请求中无模型轮，界面与诊断日志无凭据或原始账号载荷。复用[原生账号测试](../../tests/native-account.test.ts)、[桌面账号桥测试](../../tests/electron-shell.test.mjs)和[设置页测试](../../tests/desktop-permissions-ui.test.mjs)。
3. 获准后，在固定引擎的隔离桌面环境用已登录 ChatGPT 的账号只读对照官方 Codex 用量页。分别验证有五小时窗口和只返回周窗口的账号形态；缺少对应测试账号时保留该项未验证。验收记录只保留匹配结论与脱敏状态。

## 2026-11-05 授权结束与配置对齐

以 build 266 为支持基线，网站须交付 main、worker 的完整 `context`。本次只读检查发现线上网站 `6.1.36 / 6136` 的运行代码及 settings 仍为旧四字段配置，安装版真实校验器返回 `INVALID_REQUEST`；只补入本地现有 context 即接受。yezi2 当前源码已共用配置生成函数供公开配置与 Token 兑换使用，本次不增加服务端协议或客户端默认值。线上修复需要另行授权发布对应代码及 settings，之后重新发起授权，不能重放旧授权码。

本机 loopback 收到合法回调立即提示“授权请求已收到，请返回 Homer 查看连接结果。此页面可以关闭。”，最终连接状态以 Homer 为准，不增加网页结果同步。当前授权兑换及保存成功或失败后，账号状态更新再复用 `showWindow()` 显示并聚焦窗口；原正常重启生效规则保持不变。

开始退出时中止当前授权并通知账号状态，防止兑换中的迟到结果保存凭据；取消退出后需从 Homer 重新发起授权。已取消、已被新操作替代、退出中的结果不发布连接或抢焦点。PKCE、Host/state、单次消费、私有原子保存及失败保全规则不变。

本地定向检查：`node --import tsx --test tests/homer-account.test.ts` 58 项通过；`node --experimental-vm-modules --test tests/electron-shell.test.mjs` 289 项通过，含成功/兑换失败/保存失败聚焦，以及取消/替换/退出后的迟到成功及失败。两组在系统 Node 26.9.0 与安装版自带 Node 22.22.0 上均通过，后者直接执行源码测试，不启动日常账号。桌面入口 Node 22 语法检查与本次 `git diff --check` 通过；保留原实验 VM 警告。

未构建、安装、部署或执行真实账号/收费模型验收，未验证系统实际聚焦与 Safari 安装 PWA 关闭。该桌面改动需要后续安装版更新。网站端退出操作与完整验证记录见 yezi2 的 `docs/homer/2026-11-03-authorization-submission-local-validation.md`；两端使用合成数据的本地通过不表示线上或当前安装版已生效。

## ChatGPT 恢复会话的模型传输

2026-11-13 源码实现，尚未安装或发布。新 ChatGPT 会话继续走 Codex 原生连接；恢复的 Main／Worker 会话继续经过现有历史桥，现在同时支持 WebSocket 与 HTTP/SSE。会员来源另按下述显式能力直接连接会员网关。`nativeHistoryBridge(proxy, dispatcher?)` 及 `{baseUrl, close}` 接口不变，无新配置、数据库或会话缓存。

桥仅监听回环，只接受原有认证及来源边界。WS 上游固定为 ChatGPT Codex 的 Responses 地址；真实上游 101 成功后才接受下游升级。两跳握手由 `ws` 分别校验生成，保留端到端会话头和实际子协议。只将 `response.create.input` 交给现有 `nativeHistoryInput()`；预热、增量、工具及原生加密推理保留，原 rollout 不改写。`createWebSocketStream()` 保持文本消息边界并提供背压；请求与消息上限为 64 MiB，压缩继续关闭。

HTTP／HTTPS 代理使用直接依赖 `https-proxy-agent@7.0.6`，SOCKS 使用 `socks-proxy-agent@8.0.4`，保留代理优先级、远端 DNS、代理认证及 NO_PROXY。HTTP 仍复用 Undici。代理失败不直连；握手 15 秒截止返回 504，网络失败返回 502，上游拒绝状态及正文原样返回。426、服务错误、断线和重试均由固定 Codex 原生处理，不将所有失败转换为 HTTP 降级。桥不重发模型请求或工具动作。关闭、取消及拒绝后的半开 socket 均回收；已接受的边界是尚未完成的 SOCKS 协商由库按最多 30 秒释放，取消后不发送模型消息。

实现参考 [Cindy 的握手与错误语义](https://github.com/makecindy/cindy/blob/19184428ffbb6ec25d143050af4568a85deae68c/packages/anthropic-compat-proxy/src/server.ts) 与[完整消息转换边界](https://github.com/makecindy/cindy/blob/6afea2c125a2a087a432bcd6d226e2a776586875/packages/anthropic-compat-proxy/src/websocket-message-transform.ts)，使用已有 ws 处理帧和分片。没有移植其路由注册、握手缓存、回探或附件外置体系。

### 原生图片请求（2026-12-02）

恢复会话的内建生图曾在本机历史桥收到空响应体 404。现有桥在源码中接通 `POST /images/generations` 和 `POST /images/edits`，复用现有回环校验、代理、取消和 64 MiB 请求体限制，将原始 JSON 转发到固定 Codex 上游，保留上游状态和请求 ID。桥每次收到一个请求只向上游派发一次，Homer 会员媒体继续经过会员网关。

固定 Codex `0.171.0-alpha.7` 合成验证了内建工具、生成和编辑的出站请求、完成项、PNG 落盘和 Homer 消息读取。丢回包时，Codex 原生客户端在该样本中共发起 5 次请求。真实套餐、安装版和撤桥后的候选引擎直连仍待验。 [定向验收](../testing.md#2026-12-02-历史桥原生图片请求) · [实现](../../src/native-history-bridge.ts)

### 默认 ChatGPT 工作区的固定前缀转接（2026-12-02）

恢复 ChatGPT 会话时，从同一 App Server 的 `account/read` 读取原生路由。仅 `backendOrigin=https://chatgpt.com`、`accountRoutingOverride=NO_CONSTRAINT` 且账号 ID 已确认时，给原生恢复或跨源 fork 设置带 `/backend-api/codex` 前缀的线程级 Base URL。桥对这个前缀校验逐跳头过滤后的账号头，保留 Responses 的历史转换，普通 HTTP/SSE 和 WebSocket 共用固定上游转发。桥移除通用转接的 3xx `Location`，保留状态和正文，避免原生客户端重定向到前缀以外。每次冷启动重新读取路由，查不到结果或受管工作区沿既有桥接方式。新建 ChatGPT 会话、原生 `chatgpt_base_url` 和 Homer 会员连接沿用原入口。 [实现](../../src/native-history-bridge.ts)

跨 provider fork 前在现有绑定元数据记录逻辑线程的父 ID 和目标 provider。收到并核对原生 ACK 后，绑定发布与清除标记在同一事务内完成。若进程退出或回执不足，旧绑定及标记保留，下一次跨源启动报告 `native_thread_fork_unconfirmed`。原 provider 可继续沿原 ID 恢复。人工核对使用已有原生只读接口及宿主回执，现有查询无法把同父同 provider 的未归属子线程关联到特定 RPC，证据不足时保留阻塞。标记只覆盖由此版本派发的 fork。回退前先核对未决标记，旧版本无法保全该门禁。本期无需新增表或自动认领入口。

固定引擎回环表明，受管样本的原生直连发往所选 origin 并带 `us`，已有根地址桥和带前缀地址均未继承该决策。本期通用转接限默认工作区。账号路由切换覆盖冷启动，真实套餐、热切换、受管路由保全及安装版仍待验。 [验证记录](../testing.md#2026-12-02-固定前缀转接与工作区门禁)

### 历史兼容代理复核（2026-11-26）

**保留当前桥接条件。** Homer 0.1.26（build 314）随包 Codex 0.171.0-alpha.7 已能同来源原 ID 恢复、跨来源 fork 并继承历史。切回 OpenAI 时，原生请求仍携带会员来源的明文 `reasoning.content`。按历史拒绝规则构造的回环上游对直连返回 HTTP 400。同一历史经桥转换为助手消息后续聊成功。这一差异也出现在未分支的旧式混合历史样本。实验经过、出站断言及未验范围见[固定引擎复核记录](../testing.md#2026-11-26-历史兼容代理固定引擎复核)。

最小删减范围限于**能够证明全程为原生 OpenAI** 的恢复线程，可在这些线程上跳过桥及其专用连接覆盖和压缩设置。当前分支为 `openai` 或绑定链上没有 `homer` 记录，均不足以证明旧根线程从未混用来源。混合与来源未知的线程继续走桥。实施前须对照隔离 Main／Worker 的纯来源、旧式未知和双向混合线程，检查首次冷恢复实际请求、线程身份、上下文、代理和回执，并另行授权验证真实套餐路由。异源密文的可读性仍待上游验证。 [桥接启用条件](../../src/engine.ts#L504) · [线程绑定](../../src/native-thread-bindings.ts#L30)

若后续启用绕过，回滚时在下一次安全冷恢复重新启用原桥接条件，沿用已登记的当前原生分支，无需迁移历史。结果未知的轮次先对账，禁止自动补发。保留宿主的审批、未决副作用和原进程退出门禁。 [来源切换门禁](../../src/service.ts#L1317)

### 主 Agent 从 HTTP 恢复 WebSocket（2026-11-14）

源码在 `src/engine.ts` 识别原生传输事实，在 `src/service.ts` 复用 Main 串行队列及 `retireMain()`／`recoverMain()`。不新增业务实体、数据库、设置、依赖或传输重试器；Worker 只提供成功信号，生命周期保持原样。

- ChatGPT 来源的有效 `openai` provider 支持 WS，或会员来源明确声明且原生回读确认 `homer.supports_websockets:true`，并且当前 Main 已确认使用 HTTP 时参与。未声明能力的会员及其他 provider 不参与。未知传输不推测为 HTTP。
- 同来源 Worker 当前子进程、原生根线程的 WS 请求成功后，还必须收到无错误、输出 token 大于零的 `response.completed`，每个 Worker 子进程只提示一次。预热、HTTP 完成、其他原生子 Agent、旧子进程和停止中的 Worker 都不触发。采用固定 Codex **0.163.0** 的 [`codex_otel.trace_safe` JSON stderr 元数据](https://github.com/openai/codex/blob/rust-v0.163.0/codex-rs/otel/src/events/session_telemetry.rs)；不转发或保存原始行，整行最多 64 KiB，错误、非 JSON、越界行丢弃且不影响执行。升级引擎前须复验该信号合同。
- Worker 提示与周期触发共用两次实际尝试时间，任意滚动 10 分钟最多重建 Main 两次。距离上次实际尝试满 15 分钟可再尝试；首次从确认 HTTP 起计时。仅一个非保活定时器，无轮询、合成消息或补发积压尝试。限频只约束 Homer 发起的重建，Codex 内部原生重试不变；宿主重启后内存计时重新开始。
- 没有新消息也可提前恢复，但只在 Main 完整业务任务退出、回复交付结束，且无本机工具／反向 RPC 回执、Main MCP 调用及端点响应连接、原生交互、后台终端、准备／压缩、账号与配置操作时进入。恢复与用户消息、Worker 回传进入同一串行执行边界；先恢复，再认领下一条持久输入，恢复期间到达的输入继续排队。运行中的 Worker 不因 Main 维护而被重建。MCP 客户端提前断开时仍等待正在执行的回调；账号异步登录完成、断开与超时释放安全门后会重新唤醒调度器。
- 复用原线程 ID、工作目录及当前配置。旧进程退出未确认时不启动替代进程；关闭 Homer 后不再启动。新进程启动与原线程恢复失败沿现有失败保全处理，不重放已执行工具或失败业务。新进程已加载且版本未变化的原生配置不会在下一轮重复冷恢复；恢复期间的新配置修订仍保留待应用。

定向离线测试、固定引擎及整仓验证结果见[测试说明](../testing.md#2026-11-14-主-agent-自动恢复-websocket)。本次未安装、发布或调用真实模型；该策略让新的 Codex 进程重新尝试 WS，不能保证服务端始终接受 WS，也不承诺固定提速。

### 会员 Responses WebSocket（2026-11-14）

网站仍是唯一能力来源：现有 main／worker 角色各增加可选布尔值 `supportsWebSocket`，缺省或 false 继续 HTTP，只有 true 才启用。该字段独立于 `capabilities`，不增加开关界面、传输 URL、连接桥或数据库。新客户端在配置 GET 和 PKCE 兑换上都发送 `X-Homer-Config-Features: responses-websocket`；网站仅向精确声明此能力的请求交付 true，旧请求保留原有精确字段结构。两入口使用同一投影，保持 `Cache-Control:no-store`，并声明 `Vary`。兑换正文仍为原五字段。显式非布尔值拒绝，false 在响应和本地缓存规范化为字段缺省。

客户端沿原校验、原子保存、角色投影和安全重启采用配置，直接在现有 `homer` provider 设置 `supports_websockets`。出站仍是受信任会员 baseUrl 的 `/responses`，由 Codex 维护 WS、HTTP、认证、预热、增量和会话；ChatGPT 历史桥不参与。启动时回读 provider 和 true 能力，不被引擎采用则拒绝启动。ChatGPT 和原生配置控制连接清除会员能力；未声明能力的旧缓存、新客户端连接旧网站均保持 HTTP。

支持 WS 的会员 Main 复用上述空闲恢复。Worker 的有效根线程 WS 完成信号仍须通过当前子进程、版本、停止状态及正输出 token 校验，且其角色快照的 baseUrl、model 必须与 Main 一致；不同模型或地址不提供提前提示，Main 仍可按自己的 15 分钟周期尝试。消息认领、工具回执、交付、安全门和滚动限频不新增一套状态。

会员请求及流重试仍显式为 0，宿主不重发 `response.create`。固定 Codex **0.163.0** 的预热失败和部分断线可自行降为 HTTP；实测 426、401／429／503、错误帧和工具回执后断线的原生行为须按专项核对，不能把“非 426 绝不回退”当作客户端保证。不会把真实拒绝状态改成 426，也不以握手成功代表已生成或已结算。

计费继续归会员网关：每次 create 独立鉴权、预占和结算；连接、预热与业务生成分别计数，重复终态不能重复扣款。`generate:false` 不承诺免费：按 token 的价格使用实际 usage，按请求定价仍可能收费。客户端不估算或缓存余额，也不自行重发生成请求；Codex 原生预热仍按网关价目结算。源码与合成验收边界见[会员配置契约](../2026-11-04-membership-context-config.md#会员-websocket-兼容交付2026-11-14)和[测试说明](../testing.md#2026-11-14-会员-websocket)。本次没有启用网站正式设置；上线前仍须验证实际部署网关及上游协议和计费。

本轮以 `c6f8fd2` 加精确差异的独立候选、Node22.22.0／Codex0.163.0 验证：原生专项31/31、完整类型检查通过；核心2423/2425，两项图片预览失败在未改基线2413/2415同样复现。网站Node22回归29/29，本地网关真实源码的合成计费123项测试／子测试通过。独立审查的证据归属问题已修正，生产代码无阻断项；不以本地结果代替线上验收，本轮提交范围仅限源码；未安装、发布或启用正式设置。

2026-11-15 已提交源码 `c9b6d28` 完成会员WS隔离实模验收：现有Azure Key在独立原生网关的OpenAI兼容type1路径完成真实Responses WS。Main／Worker原thread ID、原历史及回执恢复，工具一次、协作操作一次，Worker工具期间消息入队只执行一次；重启后重复提交原request ID没有新增生成。HTTP流程也通过。6.4K／31.4K／35K三组交叉顺序共12个性能会话完成；35K三轮JSON减少67.5%，后续两轮平均5.364s→4.258s，但含预热三轮为HTTP 8.045s、WS 9.287s，不能承诺整体提速。续验123条账单的完整usage、价目、Token、用户与渠道用量一致，按价目计入此前费用累计等值1.4923098元，未超5元。固定会员协议专项20/20和观察器／额度5项通过。没有改正式入口、Azure type3、网站能力、生产源码或安装发布；正式启用及供应商最终账单仍未验。见[隔离续验记录](../testing.md#真实会员隔离续验2026-11-15)。

### 实施与验证边界

- Node 22.22.0；macOS ARM64 包内 Codex 0.163.0。生产源码独立编译、桥及目标测试严格类型检查通过。生产依赖清单复制检查已包含两个代理库及传递依赖，无打包流程改造。
- 桥离线测试 29/29、测试边界及驱动故障回归 22/22，合计 51/51 通过，覆盖握手、历史投影、分片、背压、错误透传、代理、64 MiB、半开拒绝和取消。实模专项另有初始化及生成中取消、授权文件变化、关闭异常的默认离线故障回归；假引擎与假凭据均不触达模型服务。
- 固定引擎 10 个场景整批通过，覆盖 HTTP 426 回退、纯原生及混合来源原线程冷恢复、预热与增量、模型设置、工具一次执行；401／429／503、断线和 1009 达到原生终态；合成 `server_is_overloaded` 错误帧验证原生失败终态，不产生模型生成或工具重放。额外断线发生在工具已执行之后，恢复后仍只执行一次。混合来源使用合成上游，未进行真实网站模型推理。
- 源码 Homer + 真实 CodexEngine 的隔离验收通过：创建一个 Worker 计算 17×19，安全关闭并重启，同一 Main 和同一 Worker 继续计算 323+1；两个 run 成功，恢复阶段共观察到两次真实 101，无宿主错误。该验收未操作日常 Homer、渠道、系统电源或桌面工具。最后的拒绝半开及测试收尾修复由离线回归复核。
- 独立只读复核已完成。修复并验证了拒绝半开连接、错误路径凭据清理、子进程退出确认和测试超时后继续样本等问题；提交前再次独立审查未发现阻塞问题，独立定向测试 51/51 通过。
- 此前含并行未提交改动的整仓核心回归 2406/2412：六项失败位于 channel-plugin、message-image-preview、process-nodes-ui、reader-scroll 测试；完整类型检查报 `tests/channel-plugin.test.ts:606` 的 never.part 和 `tests/web-history-window.test.ts` 的 null/string 错误。没有为全绿修改这些断言或跳过案例。
- 提交前从 `c8517ef` 冻结基线，仅叠加本轮 12 个文件的精确差异，在独立目录显式使用 Node 22.22.0：完整 `npm run typecheck`、定向 51/51 及固定 Codex 10/10 通过；默认核心 2382/2384，无取消或跳过。两项图片预览失败均在未加本轮改动的同一基线单独复现，不属于模型传输路径；本轮没有修改相应代码或断言。混合工作区的并行改动未纳入本提交。

桥源码 SHA-256：`f8c5d4d533445cd0836ea10cf66d1e7278c547a063e56637878ed3f9a7b41c8f`。该指纹用于定位本次实现，不代表已安装或发布产物。

### 实模性能记录

使用独立 HOME、runtime 和工作目录，读取用户允许的现有测试授权后只在私有测试目录临时使用。模型固定为 `gpt-6.1-terra / high / 标准档`；每个完整样本包含三个 turn 和一次合成常量工具调用，共四次有输出响应。WS 另有一次零输出预热。上传量包括预热，按应用层 JSON 计，不含 TLS/TCP/WS 帧开销。三轮耗时为 turn/start 到 turn/completed 的累加，不含启动引擎、目录读取和历史注入。

首次候选完整执行八个样本；中等上下文第一对的初始系统输入相差约 4,815 token，排除该对的耗时比较。后续驱动关闭项目文档自动注入、先读取模型目录，并校验初始输入 token 的差值不超过 64（允许临时路径等元数据差异），避免将不等上下文当作提速证据。

首次候选约 37.3 万 token 组四个样本均完成，三轮上传约从 7.35 MB 降至 1.84 MB，减少约 75%；首次实际任务请求后，WS 后续请求约 2 KB。逻辑 input usage 仍约 37 万 token。耗时有明显波动：该批 HTTP 平均 35.77 秒、WS 平均 27.75 秒，仅为两个样本的观察，不能承诺固定提速比例。

关闭修复后的补测两次收到 `server_is_overloaded`。第一轮旧驱动约 5 秒收到错误后仍等到 180 秒，被主动停止；最终驱动匹配生产有限重试设置，收到模型错误立即结束整个专项，避免继续付费样本。最终第三批在第 3 个样本停止，**完整实网性能专项未通过**；不能用较早成功样本覆盖该结果。以下保留全部成功、失败和中止记录。本机存在日常任务及并行回归负载，时延不是受控的协议性能归因。

### 实模批次 1

| 顺序 | 传输 / 上下文 | 初始输入 token | 完整三轮耗时 | 上传字节 | 结果 |
|---|---|---:|---:|---:|---|
| 1 | http / 约3.5万 | 30508 | 20.43 s | 627,071 | 完成 |
| 2 | ws / 约3.5万 | 35323 | 12.60 s | 187,905 | 完成 |
| 3 | ws / 约3.5万 | 35323 | 15.10 s | 187,905 | 完成 |
| 4 | http / 约3.5万 | 35323 | 13.50 s | 725,207 | 完成 |
| 5 | http / 约37.3万 | 373329 | 30.25 s | 7,349,934 | 完成 |
| 6 | ws / 约37.3万 | 373329 | 41.51 s | 1,844,087 | 完成 |
| 7 | ws / 约37.3万 | 373329 | 13.98 s | 1,844,089 | 完成 |
| 8 | http / 约37.3万 | 373329 | 41.29 s | 7,349,916 | 完成 |

### 实模批次 2

| 顺序 | 传输 / 上下文 | 初始输入 token | 完整三轮耗时 | 上传字节 | 结果 |
|---|---|---:|---:|---:|---|
| 1 | http / 约3.5万 | 35323 | 11.07 s | 724,381 | 完成 |
| 2 | ws / 约3.5万 | 35323 | 12.08 s | 187,906 | 完成 |
| 3 | ws / 约3.5万 | 35323 | 11.41 s | 187,909 | 完成 |
| 4 | http / 约3.5万 | 35323 | 39.12 s | 724,388 | 完成 |
| 5 | http / 约37.3万 | 373329 | 66.49 s | 7,349,917 | 完成 |
| 6 | ws / 约37.3万 | — | — | 1,837,816 | 上游过载；旧驱动等到本组超时 |
| 7 | ws / 约37.3万 | — | — | 1,837,818 | 上游过载；旧驱动等到本组超时 |
| 8 | http / 约37.3万 | 373329 | — | 5,510,728 | 主动中止，样本未完成 |

### 实模批次 3

| 顺序 | 传输 / 上下文 | 初始输入 token | 完整三轮耗时 | 上传字节 | 结果 |
|---|---|---:|---:|---:|---|
| 1 | http / 约3.5万 | 35322 | 14.03 s | 724,385 | 完成 |
| 2 | ws / 约3.5万 | 35322 | 37.87 s | 187,909 | 完成 |
| 3 | ws / 约3.5万 | — | — | 181,637 | 上游过载；专项立即停止 |

真实验收的临时凭据和运行目录已清除，源授权文件未被本测试写回。服务容量恢复后使用现有显式专项复验；不通过增加生产重试实体或改写 426 掩盖过载。没有安装、重启日常实例或发布。

## 桌面原生自动审批（2026-11-19）

Homer 会员和 ChatGPT 登录的 Main 与 Worker 共用同一个默认审批人 `auto_review`。显式审批人和原生权限策略继续生效。托管配置仅允许人工审核时采用 `user`。新建、续办和切换来源均按当前配置决定审批人；账号控制连接和自定义 API 连接保持各自的配置。

ChatGPT 登录沿用 Codex 原生审核模型选型，其模型目录中的 `codex-auto-review` 支持 `low`。Homer 会员目录指定审核模型 `gpt-6-luna`，走所属角色的会员 Responses 地址及 Token。Codex 在 Luna 支持 `low` 时优先使用该推理档。

固定 Codex `0.171.0-alpha.7` 的隔离专项 20/20 通过，覆盖双角色会员审核请求、ChatGPT 新建和续办、来源往返、显式人工、模拟托管限制及 `never`。会员回环验证 Terra 会话使用带合成会员 Token 的 Luna / low 审核请求。ChatGPT 核对了原生线程的审批配置及本机模型目录，真实审核和计费待验。[引擎专项](../../tests/native-membership-auto-review.engine.test.mjs)

## 会员原生 Auto Review（2026-11-17）

11 月 17 日的实现仅对会员 Main 与 Worker 默认启用 `auto_review`，并由会员目录指定 `gpt-6-luna`。当前源码采用上文的[桌面原生自动审批](#桌面原生自动审批2026-11-19)。

生产改动限 `src/model-catalog.ts` 和 `src/engine.ts`：目录元数据与线程审批参数接线，读取原生线程响应确认模式。原生审核允许／拒绝在引擎内处理，仍需人工的提示沿原回调；Worker 业务提问、TaskVersion、停止及操作回执保留。无 272K 费用防御或 Homer 计费逻辑，Agent Model Hub 负责消费结算；也不补旧配置兼容。

源码已实现，相关离线回归 30/30；打包 Codex `0.171.0-alpha.7` 的隔离回环已验证 Main／Worker 的允许、拒绝、401、无效 JSON、显式人工、never、同名 Luna、停止后晚到 allow、正常恢复及来源往返；补充当前 Terra Code Mode Only 路径。完整案例数与命令见[测试说明](../testing.md#会员原生-auto-review2026-11-17)。目录／请求正确不等于真实会员线上审核或账单已验证：本次零真实模型调用，未安装、重启日常服务、提交或部署。[实施方案与结果](../superpowers/plans/2026-11-17-membership-auto-review.md)。

## 会员媒体工具接入

2026-12-04 · 隔离源码候选。Main 和 Worker 通过现有 `homer_interactions` 接入 `generate_image`、`generate_video`、`generate_audio` 和 `create_markup`。会员工具复用[网关客户端](../../src/membership-web-tools.ts)，本地 Markup 对非会员开放。网关凭据和文件字节留在宿主，模型收到原件路径、回执和文本元数据。

- **注册与恢复。** 新线程以空动态工具目录启动。会员音频目录按启动时同一网关的模型探测开放。未探测到 `homer-tts` 但有已确认 MP3 的会话开放仅回执取回。旧线程按原指纹恢复此前的动态目录，跨来源原生 fork 沿用历史声明。旧回调指引使用 MCP，调用它不会提交网关。账号切换沿现有安全冷重启加载该来源的目录。 [固定版目录边界](../2026-11-17-tool-refresh-research.md)
- **付费意图和原件。** 模型按原始用户请求判断是否生成，意图不清时走现有对话。新 schema 使用媒体业务参数。宿主核对原生调用开始事件、轮次、参数、当前会员连接与未撤回的用户来源，每个调用编号只消费一次。Worker 沿已确认派工、steer 或补充答复核对来源和事项版本，Main 处理 Worker 回报时沿同一授权链路追溯。参考素材使用本轮已选附件、明确选定的原件，或同一轮按用户意图接续使用的生图与 Markup 原件，复用原件读取及当轮目录快照。同轮生成原件以回执的 SHA-256 核对字节，路径内容被替换时拒绝上传。只读回执沿原归属和摘要校验。
- **图片与 Markup。** 默认优先使用 Codex 原生生图，用户明确要求会员生成、会员模型或会员参数时用会员工具。会员默认 Sunburst，优先速度选 Flare。开放图片数量、尺寸、画质、背景和 PNG／JPEG／WebP 输出。编辑以 JPEG／PNG 原始字节和 EXIF 上传，使用独立的 multipart `image` 和可选 `markup`。透明 PNG 标注须与方向修正后的原件匹配，至少有一个全透明像素。Markup 可独立绘制矩形及标签并写入本轮目录。图片整批校验后保存，Main 直接交付和 Worker 回报均可链接全部原件。提交结果不明和网关返回后本地保存失败分别报告，暂停自动重提或切换入口。
- **视频。** 固定 `wan3.0-video`，默认 5 秒、720P、16∶9、有声。支持文生、首帧、首尾帧和带参考图，素材按类型放入 JSON 的 `metadata.input.media`。JPEG／PNG／WebP 单张至多 20,000,000 字节，序列化总请求至多 32 MiB。网关 POST 只提交一次。收到任务 ID 后持久化原回执，首次写入异常时回读同一归属的记录，必要时用原 ID 补写一次。持续失败时返回核对编号与网关 ID。正常情况下轮询最多 330 秒，成功后校验并保存 MP4。超时或下载中断可凭原回执取回，视频丢失可沿原任务 ID 下载并核对已确认摘要。
- **音频与交付。** 保留四种音色、原文朗读及语气指令。不同合法调用各自生成，音频收到有效 MP3 后的保存或确认失败返回 `output_unavailable` 和核对编号。Main 可按会话原回执取回。Worker 按同事项、同版本、同 Worker 归属跨运行取回，历史音频可沿原用户请求匹配。交付复用原文件链接、原件校验与渠道出口。

验证范围与命令见[会员媒体 MCP 专项](../testing.md#会员媒体-mcp)。真实模型选型、生产网关扩展参数和额度、实际渠道及安装版待验。

## 2026-11-18 会员语音合成

以下记录描述旧宿主实现及当时的测试。

会员宿主启动时使用现有模型 Token 只读查询同一网关的 `GET /v1/models`。只有目录包含 `homer-tts` 时才向 Main 和 Worker 注册 `generate_audio`。目录拒绝、超时或无效时隐藏该工具；切换会员连接或重启宿主后重新查询。官网的角色配置协议没有新增字段。Homer 向 `POST /v1/audio/speech` 发送固定别名；具体供应商模型、音色映射及定价由 AMH 管理。

首版每条原始请求允许一次生成，支持精确朗读原文、`gentle`（默认）、`narrator`、`bright`、`character` 四个预置音色和本次语气指令。文本和指令分别限制 1,000、300 个 Unicode 字符。宿主复用会员生成确认卡，详情显示实际朗读文本及语气指令，确认后才向网关提交。Main 与 Worker 共用同一原始请求的生成记录。成功后将校验类型和大小的 MP3 保存到本轮授权目录，沿消息附件、播放、下载交付。补发只需原核对编号，宿主在原授权范围内验证已确认的 MP3 原件并交回同一路径，不调用网关。提交消息时校验实际写入附件的字节，避免路径上的文件在取回后被替换。原件无法验证或结果不明时不补发，也不重新合成。

AMH 此前单次验收了百炼 `gentle`、语气指令、可播放 MP3 及积分实扣。复审修订已在隔离 Homer 与限额 AMH Token 上验证真实 Main 写稿不调用语音、选择 `narrator` 并原样朗读交付。真实 Main 对已确认本地样本的单独补发验收通过。首次合跑中的补发结果未确认。详见[测试说明](../testing.md#2026-11-18-会员语音合成)。

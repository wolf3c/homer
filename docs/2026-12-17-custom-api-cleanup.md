# 自定义 API 清理方案

2026-12-17 · 独立复审发现的两处问题已修正，待复核。基于 `main` 的 `44fcb707` 及当日工作区，行号对应清理前的定位，复审以符号为准。

**一个账号使用一个自定义推理地址、一把密钥和五项模型选择。引擎启动时确定连接，变更与 ChatGPT／会员切换共用确认、停止、保存和重启流程。** 删除进程内切换自定义连接和按用途分流的整条链。不兼容旧格式，不做自动迁移。保留[目录检测和保存方案](2026-12-17-custom-api-plan.md)已经确认的行为。

## 1. 清理起点与升级影响

| 版本 | 已完成 | 本次清理对象 |
| --- | --- | --- |
| `3643ba17`，随 `v0.2.14` 发布 | 五项用途可分别配置地址、密钥和模型，运行中切换 | 去掉逐行存储、解密、分流、编辑及运行时重绑定 |
| `f9be0b1f` | 新配置统一连接，保存时实测五项用途，逐模型记录 UA | 统一配置仍借用五行结构，旧路由仍可运行 |
| `b87fc1a9` | 删除 `custom-switch.ts`、`switchService`、`switchCustomService` 和 `applyCustomModels`，改为冷重启 | 引擎每轮仍判断连接变化，调度仍有相应重排分支 |
| `44fcb707` | 删除工具往返、模拟审批、记忆库及作业核验，只做两模型一组的目录短测 | 单个探测仍先构造完整五项配置，测试仍模拟热切换 |

**发布事实。** [桌面发行记录](releases/desktop-0.2.14.md#L3)记载 build 340 包含按用途配置，[发布验收](releases/desktop-0.2.14.md#L13)记录标签和构建源码为 `6571e9a5`，已公开并在当时设为 Latest。对照该标签，已连接会员可从 [设置页](https://github.com/wolf3c/homer/blob/v0.2.14/ui/desktop-permissions.tsx#L668)进入编辑器，经 [Electron](https://github.com/wolf3c/homer/blob/v0.2.14/packaging/electron/main.mjs#L213) 发起检测和保存，由 [宿主](https://github.com/wolf3c/homer/blob/v0.2.14/src/dev-host.ts#L335) 写入配置，[桥](https://github.com/wolf3c/homer/blob/v0.2.14/src/custom-model-bridge.ts#L79)按用途选取地址和密钥发出请求。后续统一方案未包含在该标签中。[发行记录末尾](releases/desktop-0.2.14.md#L29)注明真实自定义服务未实测。无法据此推断用户数量或已保存配置存量。

**影响范围。** 使用旧分用途配置的正式版账号需要重新设置。使用五行结构的统一测试版也需重设。没有自定义记录的账号沿用会员偏好。ChatGPT 来源、会员登录、积分和独立媒体接口保持原行为。保留会话、任务、附件及其他账号资料。发布说明应明确重新配置要求。

## 2. 目标结构与旧记录处理

沿用 [profile 的账号隔离和原子更新](../scripts/desktop-profile.mjs#L61)。在现有账号位置只存一份连接，不增加数据库、迁移任务、常驻服务或第二套设置界面。

| 数据 | 约束 |
| --- | --- |
| 连接 | 一份规范化 URL 和连接版本。一次保存只生成一个新版本。用单版本核对编辑、确认、写入和读回，保留账号修订号及会员偏好并发检查 |
| 检测批次 | 一份 `available`、`compatible`、`engine`、`catalog`。按实际模型选 UA。保留“上次结果”和批次过期的语义 |
| 五项选择 | Homer、Worker、提取、整理、审批各存模型和深度。前两项使用目录档位，后三项固定 low、medium、low。不再重复保存连接字段 |
| 密钥 | 一份密文绑定账号、URL、版本、批次和五项选择。仅运行时解密，页面只收脱敏投影。仅同账号、同规范地址可沿用已验证密钥 |

### 旧记录处理与切换确认（已确认）

在[读取和解锁](../src/custom-models.ts#L35)边界只识别最新结构。区分无记录、有效记录、存在但不可用三种情况。无需解析各旧用途、比较旧地址或者选取某一行。

1. 无记录正常走会员。有非空记录但结构不支持或密文校验失败时，复用配置不可用提示，阻止该连接的前台及后台推理。不得把它当成空配置、自动转会员、自动试探旧地址或在启动时删除。旧记录全部停用也按非空记录处理。有效新格式仅目录或引擎过期时，仍允许按现有规则刷新。
2. 按已通过的 Demo 在对话输入区上方与账号设置内提示“自定义服务配置已失效”。可选“重新设置”“切回会员服务”“暂不处理”。重新设置打开空白表单，不沿用旧密钥。切回会员可直接确认。暂不处理收成“自定义服务仍不可用”和账号设置入口，不改盘、不发业务请求。
3. 复用普通来源切换的一次确认和普通退出。明确提示当前工作会停止、未完成的 Worker 可能中断，历史内容、待发消息和记忆作业可能交给目标服务并产生费用。取消保留原配置。确认后检查身份和版本，旧宿主正常停止且退出才按账号原子替换或清空，写入回执不明先读回。所有失效记录均按原记录摘要核对至原子写入，即使版本号没变也能识别密文修复。页面仅收到失效标记和摘要。确认期间保留同账号的失效提示，禁止重复操作。
4. 不再用升级空闲预检拒绝排队 Worker，不增加迁移标记、队列、自动续办或补发。普通关闭中断执行，按既有桌面启动规则恢复。保留历史不保证未完成任务自动继续。现有普通升级的安全限制不变。

## 3. 按依赖链清理

### A. 去掉自定义连接热切换

现在仅由[桌面启动](../scripts/desktop-runtime.mjs#L57)注入自定义配置。旧的进程内赋值入口已删除。[回环测试](../tests/custom-model.engine.test.mjs)改为关闭引擎、用新连接重开原线程，移除直接改写运行中 `config.customModels` 的模拟方式。

| 位置 | 删除或收敛 | 必须保留 |
| --- | --- | --- |
| [桥](../src/custom-model-bridge.ts#L26) | 删除 `routeVersion`、`customGeneration`、`bridgeLayout`、`latest`、动态 `snapshot` 和 `beginTurn`。连接固定到引擎退出 | 启动时检查会员来源、运行范围和连接可用性。保留在途请求收尾、关闭和临时目录文件回收 |
| [引擎启动](../src/engine.ts#L588)、[对话](../src/engine.ts#L1560)、[压缩](../src/engine.ts#L1709) | 删除因连接变化触发的引擎重建、两处轮次代际检查、压缩代际检查及 `CustomSelectionDeferred` | 保留 `applyTurnModel`、会员动态偏好、ChatGPT 账号校验、切换工作目录的关停与恢复、能力刷新及其忙碌检查。不能整段删除共用的 `drain`、`replaceEmpty` 或线程绑定逻辑 |
| [主任务](../src/service.ts#L2627)、[Worker](../src/service.ts#L4567)、[未发送重排](../src/recursive-tasks.ts#L604) | 移除自定义变更专属异常类型、捕获和 `selectionChanged` 参数，恢复普通迁移判断 | 保留 `ChatGPTSelectionUnavailable`、`MainModelSelectionDeferred` 的其他用途、`migrationUnsent`、`requeueUnsent`、退出确认、租约和回执保护 |

### B. 去掉旧分用途连接

| 位置 | 具体调整 |
| --- | --- |
| [类型](../src/model-config.ts#L14)、[存取](../src/custom-models.ts#L6)、[选型](../src/custom-service.ts#L60) | 收敛 `CustomRows`、`RuntimeModels`、`StoredModels`。删逐行 `open`、无 `main.batch` 的旧解密路径、`disabled`、`savedAt`、五版本数组 `customVersions` 和跨用途复用密钥。保留 `customUses`、`customChoices`、有效批次校验及本地选型 |
| [设置 IPC](../ui/desktop-account-state.ts#L8)、[桌面壳](../packaging/electron/main.mjs#L203)、[存储声明](../scripts/desktop-profile.d.mts#L5)、[启动注入](../scripts/desktop-runtime.mjs#L92) | 删除 `source: CustomUse`。同步调整草稿版本、未变化判断、确认文案、密文读回、启动载荷和脱敏返回值。保留同地址密钥复用、空地址切回、过期刷新和意外回执读回 |
| [配置解析](../src/config.ts#L126)、[服务](../src/service.ts#L925)、[宿主](../src/dev-host.ts#L373) | 按连接判断可用性、按角色取模型。同步保护 Main、Worker 和后台作业。移除 `custom_legacy_queued` 及其旧格式判断，移除自定义设置专用空闲预检，保留普通升级忙碌检查 |
| [桥与目录](../src/custom-model-bridge.ts#L47) | 删除 `alias`、`helpers`、`enabled`、隐藏别名副本、请求用途猜测、逐用途地址和 Key、会员凭据回落、模型及深度改写、轮次元数据删除。移除桥的 `memberKey` 参数和 `customRole`，引擎按是否使用自定义桥区分错误来源。保留真实辅助模型配置、审批目录覆写、历史共享记忆过滤、代理、请求头清理、禁止重定向和正式 SSE 转发 |
| [检测](../src/custom-models.ts#L108)、[隔离探测](../src/custom-probe.ts#L99)、[宿主并发](../src/dev-host.ts#L355) | 单次尝试只传该连接、目标模型和默认档位、UA 选择。沿用原生引擎和桥，隔离模式下禁用后台作业，必要辅助字段取固定默认。去掉每次 `serviceRows` 后覆盖主模型的做法。检测结束才计算正式五项选择 |
| [设置页](../ui/desktop-permissions.tsx#L466)、[样式](../ui/homer-styles.css#L574) | 删除 `legacy`、`legacyModel`、旧来源按钮、逐用途地址展示、`.custom-legacy`、`.custom-model-action`、`.custom-model-group` 和失配布局。保留统一编辑器、五项选型、HTTP 明文警告、费用提示、取消、刷新及会员媒体区 |

### C. 不随清理扩大改动

- 删除自定义独有的 settings 停机协议、专用可重启输入筛选、空段交接标记和配套测试。保留普通升级、真实进程退出核验、渠道绑定检查、正常会话恢复和 Codex 其他场景需要的空段替换。
- 保留服务不可用、过期、刷新零通过的差异。只有在验证写盘失败、重开页面和重启后行为一致时才合并失效状态。
- 不改会员媒体与登录凭据、ChatGPT 历史桥、原生记忆调度、审批权限或渠道投递规则。正式请求不自动换模型、换 UA 或换服务。

## 4. 实施顺序与验收

1. **冻结对照。** 实施前核对 HEAD、暂存区和工作区。盘点时 `engine.ts`、`service.ts`、`dev-host.ts`、`config.ts`、Electron、设置页、部分测试及架构文档已有并行修改。保留原差异，重叠片段先协调。先补充下表的冷启动和不可用记录用例，记录现状。
2. **先拆热切换。** 用关停、重建引擎和读回配置替代测试里的运行时赋值，再按 A 清理桥、引擎、异常和任务重排。复核非自定义路径。不要通过删除原有安全断言让测试通过。
3. **再统一数据和路由。** 按 B 将存储、桌面壳、宿主、设置页、探测及桥一起改通。先验证非空无效记录不会发出业务请求，再检查新配置保存和冷启动。不得交付读写格式不一致的中间版本。
4. **收尾。** 检索残留符号，核对差异。实施时同步[统一服务正文](architecture/unified-inference-service.md)、[账号与模型](architecture/account-and-model-connection.md)、[架构索引](architecture/README.md)和[测试说明](testing.md#L1470)。移除过时测试筛选词和用途核验说明，保留有日期的历史证据。提交、安装和发布另按当次授权执行。

以下文件均位于 `tests/`。用隔离目录、合成账号及回环服务，分开记录普通离线检查、固定引擎专项和浏览器专项的实际结果。

| 验收组与入口 | 通过条件 |
| --- | --- |
| 配置与存储 · `custom-model.test.mjs`、`desktop-profile.test.mjs`、`electron-shell.test.mjs` | 无记录、旧多地址、全停用、旧统一测试记录、损坏密文、过期批次分开验证。无静默投递，无自动改盘。重设与清空仅影响目标账号。拒绝串账号、换址沿用旧密钥和过期提交。页面与日志无密钥 |
| 目录检测 · `custom-model.test.mjs`、`custom-model.engine.test.mjs` | 每组最多两个，组内乱序不改变目录结果。单次含启动限 30 秒，明确失败才换一次 UA，断流或超时不重发。取消一次并等双路退出，迟到结果不提交。拦截工具和重定向，零通过保留原配置 |
| 选型和界面 · `desktop-permissions-ui.test.mjs`、`fixtures/desktop-model-settings-browser.mjs` | 仅一个地址和一把密钥。八个目录模型分别单独可用时均可保存。仅 Flash 时整理仍用 medium 并标未确认。单改选择零推理请求，相同有效配置不重启。宽窄窗验证重设、明确清空和取消 |
| 真实引擎隔离回环 · `custom-model.engine.test.mjs`、`native-memory-defaults-offline.test.mjs`、`native-membership-auto-review.engine.test.mjs` | Main、Worker、提取、整理和审批共用同一端点和 Key，按模型使用已存 UA。保留固定档位、审批拒绝和异常不执行、历史过滤与会员凭据隔离。验证首次发言前连续重启、历史续接、换 Key、切回会员及在途作业收尾 |
| 重启与任务 · `desktop-update-stop.test.mjs`、`electron-shell.test.mjs`、`worker-chat-start.test.ts`、`schedule-host.test.ts`、`channel-host.test.ts` | 工作中仍可确认普通停止。身份变化、停机失败或退出不明均不写入。写入回执丢失只读回。未发送主输入保留 ID 和顺序，渠道失效不发送，未知效果不重放。验证排队不阻止普通退出，不承诺自动续办 |
| 普通路径 · `native-account-service.test.ts`、`engine-thread-bindings.test.ts`、`recursive-main-inputs.test.ts` | 会员与 ChatGPT 选型、切目录、压缩、空线程和历史绑定、迁移失败恢复及来源校验不退化 |

## 5. 当前验证结果

- 固定 Codex 0.177.3 隔离回环 43 项通过。另用独立合成账号在完整前端验证主界面、账号页、暂缓、重设和窄窗布局。设置组件测试 120 项通过。
- 首轮独立候选通过前后端编译检查。复审修订后，剔除并行改动的补丁通过后端编译与 116 项定向测试。新增回归覆盖探测、停机、写入前修复同版本密文，以及确认期间余额刷新。隔离 Chrome 连接 Electron 合成夹具，取消后仍可重新设置，未发出退出或保存操作。测试范围有重叠，不合计。
- 宿主与调度回归 151 项中 150 项通过。归档后才收到原生 Worker 启动回执的用例，预期 `task_history_not_visible`，实际为 `interaction_not_live`，在未修改的 `44fcb707` 同样失败。包含测试的 `tsconfig.check.json` 有 21 条既有诊断，候选与基线输出一致。
- 未验证真实账号、付费推理、供应商档位兼容、自然记忆重试、系统安全存储或安装包完整重启。以上是分项验证，不代表发版验收。

# 跨事项等待的工具契约与反查

2026-12-12 源码候选已接入。生命周期、回传事件和验证见[跨事项等待 Waiting](main-worker-chat-architecture.md#跨事项等待-waiting)。本页记录工具字段、查询和隔离 SQLite 测量。

## 工具参数

下列为合入各工具现有 `inputSchema.properties` 的完整增量，根对象的 `required` 和 `additionalProperties: false` 沿用现有声明。宿主验证模块已经支持 `oneOf`、嵌套对象及数组元素校验。当前数组校验未执行 `minItems` 和 `maxItems`，在 Waiting 分支额外检查数组长度及按事项 ID 去重即可。现有 `work_inspect` 入参保持现状。 [工具声明和校验](../../src/recursive-tools.ts)

```json
{
  "task_update": {
    "waiting": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "nextStep": {
              "type": "string",
              "minLength": 1,
              "maxLength": 1000,
              "pattern": "\\S"
            },
            "dependencies": {
              "type": "array",
              "minItems": 1,
              "maxItems": 8,
              "items": {
                "type": "object",
                "properties": {
                  "taskId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" },
                  "condition": { "type": "string", "minLength": 1, "maxLength": 500, "pattern": "\\S" }
                },
                "required": ["taskId", "condition"],
                "additionalProperties": false
              }
            }
          },
          "required": ["nextStep", "dependencies"],
          "additionalProperties": false
        },
        { "type": "null" }
      ]
    },
    "waitingId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" },
    "waitingEvidence": {
      "type": "object",
      "properties": {
        "taskId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" },
        "reviewedMessageId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" },
        "messageId": {
          "oneOf": [
            { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" },
            { "type": "null" }
          ]
        }
      },
      "required": ["taskId", "reviewedMessageId"],
      "additionalProperties": false
    }
  },
  "worker_open": {
    "waitingId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" }
  },
  "worker_message": {
    "waitingId": { "type": "string", "minLength": 1, "maxLength": 200, "pattern": "\\S" }
  }
}
```

| 调用 | 宿主契约 |
| --- | --- |
| `task_update({taskId, waiting: {nextStep, dependencies}})` | 登记与现有目标、笔记、暂停或恢复调用分开。A 必须可见且开放，前置事项可读并属于当前实例。拒绝 A 等自身、重复前置和无有效原委托。同一工具调用沿现有幂等回执。同一有效 Waiting 的相同内容沿原登记，依赖比较按事项 ID，数组顺序不影响身份。不同内容需要按当前 ID 清除旧条目后再登记。 |
| `task_update({taskId, waiting: null, waitingId})` | 必须带当前 ID，仅修改这条等待。可见暂停事项可显式取消等待，归档事项沿现有恢复后编辑入口。结果不明时，以原登记和动作回执核实。取消未开始的后续安排仍可进行，已派出的 Worker 和未知副作用保留各自状态。 |
| `task_update({taskId, waitingId, waitingEvidence: {taskId: B, reviewedMessageId, messageId?}})` | 按顺序结算本依赖的一条原回报。宿主核验 Main 已完整收到或精确读回该消息、归属 B 且为当前版本的下一条未核对回报。省略 `messageId` 保留已有确认，`null` 撤回确认，给出与 `reviewedMessageId` 相同的 ID 才确认条件。禁止以这次核对为由确认另一条回报。只有本依赖本条核对推进游标。读取、交付、主过程关闭均不推进。 |
| `work_inspect({taskId})` | 授权的 Main 在结果顶层读取 `waiting: Waiting \| null`。沿用原 `task`、`version` 和原委托查询。旧库迁移后给出 `null`。事项列表以显式公共字段投影，原始 `waitingJson` 只存在存储层。其他消息查询与外送沿原投影。 |
| `worker_message` 或 `worker_open` 带 `waitingId` | 在 Waiting 复核中向宿主已匹配的 A 派工时，宿主要求提供当前 ID，缺少 ID 返回 `invalid_tool_arguments`。查到同一登记下已受理或未知的原派工，直接返回原回执及当前状态。优先续接已确认空闲的原 Worker，确需首次委派才新开。原 Worker 正忙时沿现有 `worker_not_ready` 等回报，首版 Waiting 续办不走即时 steer。A 自己的 Worker 正式回报、登记轮或主动补查发起同一待续动作，也沿用当前 `waitingId`。其余派工仍沿现有入口。 |

登记、条件确认与清除沿用 `task_update` 的 `{taskId, version, revision, state: "updated", targets: [], operationKey}`。首次登记的原回执另存 `waiting`、`dependencyEvidence` 和 `waitingReceipt: [{taskId, title, condition}]`。登记与 `work_inspect` 的 `dependencyEvidence` 与依赖同序，每项为 `{taskId, taskVersion, state, historyState, nextReport}`。`nextReport` 为下一条待核对的原回报 `{taskId, taskVersion, messageId, workerId, seq}`，或 `null`。成功核对返回更新后的投影。提交顺序不对时返回 `{state: "blocked", reason: "waiting_evidence_out_of_order", dependencyEvidence}`，不写入任何依赖游标或确认。`dependencyEvidence` 使用相同查询及字段，Main 可直接用返回的 ID 补读。`waitingReceipt` 标题取登记时宿主核验的事项标题，条件为该次登记的原文。条件确认返回当前 `waiting`，清除返回 `waiting: null`。续办保留各派工入口原回执形状，附 `waitingId`。已受理时两者均有 `state: "queued"`、`messageId`、`runId` 和 `operationKey`，只有 `worker_message` 续接返回 `route: "followup"`。返回的消息身份为核查入口，等待是否解除由 Homer 判断。

字段形状或参数互斥错误用 `invalid_tool_arguments`。任务不可见或不可写沿原任务错误，前置事项不可读或原授权无法核验沿现有来源权限错误。`waiting_conflict` 表示 A 已登记另一条等待，`waiting_stale` 表示 ID 或目标版本已变化。已有派工结果不明沿 `operation_uncertain` 并提供可读回原回执的 `operationKey`。清除 Waiting 后，原派工和未知效果仍由 A 下的操作回执约束，重新登记同一后续动作须先对账。拒绝、冲突及未知都保留原状态。

仅宿主写入 `Waiting.id`（首次登记操作键）、`taskVersion`、`sourceRequestId`、各前置的 `reviewedThroughSeq` 和可选的 `confirmedMessageId`、`dispatchOperationKey`。检查游标从零开始。确认状态由有效的 `confirmedMessageId` 派生，原消息可回读，因此无需另存状态枚举。原授权来自 A 的用户来源和宿主核验的委托，调用不能自填。操作 ID 仍由原生线程、轮次和工具调用身份生成。清除后保留原操作历史。存储版本 14 支持首次建库和旧库迁移。可选字段由现有宿主 MCP 工具目录提供，持久原生动态工具指纹保持不变。 [操作身份和现有读取入口](../../src/recursive-tools.ts) · [存储迁移](../../src/desktop-baseline-migration.ts)

**派工事务。** 两个入口共用当前登记身份、读取原回执和入队检查。复核上下文中的目标 A 必须传 `waitingId`，即使正文因预算只给了定位。绑定 A 当前版本的原委托后，保留触发本轮的输入消息 ID，沿原事务提交派工、Run 和 `dispatchOperationKey`。后台轮不借用 B 的委托。优先续接已确认空闲的现有 Worker，首次派工沿 A 当前版本的获准目录。同样的原工具调用沿已有幂等记录。新调用先查 Waiting 的原派工，排队、已发送和结果未知均返回同一原 `operationKey` 及实际状态，不因新证据而另受理。用 `work_inspect({operationKey})` 核对 `queued`、`sent`、`uncertain` 或 `not_sent`。未知先对账。旧派工明确未发送时，新调用才复核当前条件和资格后再次受理。清除后 A 未解决的旧派工继续约束重新登记。入队和原生 `beforeStart` 共用最新依赖证据检查，发现还没核对的新回报由 Main 处理，尚未发起的 Run 沿原未启动回执结算。执行 Git 前仍以该时刻有效的窗口和授权为准。

**原回报与复核入口。** 可确认的原证据为当前版本、经宿主验证的 Worker 正式回报。上下文和登记回执返回 `{taskId, taskVersion, messageId, workerId, seq}`，用 `worker_read({workerId, messageId})` 精确回读，正文分页跟随原入口。提问、审批、答复和归档可提示复核，事件本身不作为条件确认引用。只送达定位时保留待核对状态。主轮显式核对更新一个依赖的游标；多条原回报按序检查，已确认依赖的更新同样需要处理。现有主信箱按不同操作键承接两类补查。未核对证据使用 `waiting-review:<waitingId>:<seq>`，按依赖返回下一条原回报。已核对待派工使用 `waiting-dispatch:<waitingId>:<maxReviewedSeq>`。二者不能互相抵销。原回报先到且仍在队列时，沿原输入处理。补查轮自身失败只等待后续新事实或用户核查。

**界面读取。** 助手气泡沿现有回执行，按 `waitingReceipt` 中每项前置投影一行「等待 · 事项标题：条件」，用原操作键和前置事项 ID 去重。只接受已确认且归属于该气泡的首次登记回执。每条导航到对应前置事项，按现有可见性校验；失去导航资格时保留当时的文字。标题和条件读原回执，不受后续改名、确认、暂停或清除影响。事项详情读当前 Waiting，在事项名后显示原因，每条保留等待图标，只列尚未确认或仍有待核对新回报的项，后者由当前证据游标与 `nextReport` 派生「待核对」。条件齐备从有效的证据引用和已核对的最新回报派生，续办已安排从实际派工受理回执派生。成果核实后清除当前 Waiting。长标题和原因自然换行。 [现有回执投影](../../src/message-receipts.ts) · [现有回执行](../../ui/homer-app.tsx#L542)

## B、C 怎样找到 A

由宿主在领取可归属于 B 的业务消息时执行查询，参数使用宿主确认的 B ID。C 用同一条查询。B、C 的 Worker 正常回报即可，Main 收到匹配的 A。查询和后续读回使用确切的任务 ID，A 的等待内容须通过现有 Main 可读范围校验。一个 A 对同一 B 只有一个匹配结果。

```sql
CREATE INDEX tasks_active_waiting ON tasks(id)
WHERE state = 'open' AND historyState = 'visible' AND waitingJson IS NOT NULL;

SELECT t.id
FROM tasks AS t
WHERE t.state = 'open'
  AND t.historyState = 'visible'
  AND t.waitingJson IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM json_each(t.waitingJson, '$.dependencies') AS d
    WHERE json_extract(d.value, '$.taskId') = ?
  );
```

推荐首版用 `waitingJson` 和这个部分索引。索引让宿主只扫描当前有等待的开放事项，SQLite 再展开每条等待的依赖数组。该查询返回候选，附给 Main 前核对 A 当前目标版本、登记及可读范围，派工入队时再次核对。表达式索引或生成列能索引固定路径的单个值，`json_each` 则会为一行生成多项，常规 SQLite 索引无法通过它为每个数组元素直接建立索引项。Waiting、任务状态和清除沿同一 SQLite 行及原操作事务更新，部分索引由 SQLite 维护。迁移只需加可空列和部分索引，现有等待文字也继续作为笔记。

如果活跃等待量在目标设备上确实推高主队列领取延迟，可保留 A 的原字段，加一张仅承载反向查询的 `waiting_links(b, a)` 表，主键 `(b, a)`，另用 `(a, b)` 支持按 A 清理。按 B 做等值查找后 JOIN 当前 A，再检查暂停、归档、版本和等待身份。登记、变更和清除必须在同一事务写 JSON 与替换关联行。迁移从 JSON 核验重建；暂停和归档保留关系，读取时过滤，减少双写入口。关联表为读路径服务，增加了存储和写入维护成本。先测真实队列延迟及活跃等待量，再决定是否引入。

### 隔离合成测量

Node 22.22.0 的 `node:sqlite`，SQLite 3.50.4，内存库。只读统计当前本机资料为 529 条事项、108 条可见、104 条开放且可见；合成记录未使用实际事项内容。每条等待含 3 个依赖，轮转分布于 100 个前置 ID。每种查询热身 12 次、计时 300 次，交替查询目标 ID 和不存在的 ID，计量含返回 A 的 ID。大样本每个前置可命中多条 A。每档核对 JSON 查询、部分索引和反向表查询的返回集合一致，另用 `EXPLAIN QUERY PLAN` 核对部分索引扫描与反向表主键等值查找。

| 总事项／开放可见／等待 | JSON 扫描 P50／P95 | 部分索引＋JSON P50／P95 | 反向关联表 P50／P95 |
| --- | ---: | ---: | ---: |
| 529／104／10 | 0.029／0.038 ms | 0.013／0.017 ms | 0.001／0.002 ms |
| 529／104／104 | 0.143／0.164 ms | 0.130／0.149 ms | 0.002／0.003 ms |
| 10,000／2,000／200 | 0.582／0.656 ms | 0.256／0.288 ms | 0.004／0.006 ms |
| 10,000／2,000／2,000 | 2.775／2.929 ms | 2.538／2.782 ms | 0.031／0.042 ms |
| 100,000／20,000／20,000 | 27.821／30.212 ms | 25.573／27.506 ms | 0.394／0.528 ms |

复测可用上面的谓词和索引，分别以未建索引的同一 SELECT、加部分索引后的 SELECT，以及 `SELECT t.id FROM waiting_links w JOIN tasks t ON t.id=w.a WHERE w.b=? AND t.state='open' AND t.historyState='visible' AND t.waitingJson IS NOT NULL` 比较。关联表基准仅用了按 B 查找的主键，未计按 A 清理索引、写入或迁移成本。测量仅覆盖本机热缓存读查询，未覆盖磁盘冷读、WAL 写入竞争、宿主队列或安装后的端到端延迟。隔离验收需再覆核事务可见性、回报与等待登记交错和多 A 同时匹配，再以目标设备上的领取延迟决定是否更换数据结构。

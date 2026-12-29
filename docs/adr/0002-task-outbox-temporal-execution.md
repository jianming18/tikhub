# task_outbox 是唯一账本，Temporal 负责投递与执行

API 在业务事务内写入 `task_outbox`，不直接调用 Temporal；dispatcher 只对到期且已排队的行启动 workflow，Temporal 负责投递、执行、超时、心跳、并发与可观测。任务状态机、业务重试、退避、耗尽与 `manual_review` 规则仍由数据库单点决定，不保留其他执行引擎或回滚开关。

## Considered Options

- API 直接调用 Temporal 客户端：会形成数据库与 Temporal 双写，事务失败时任务与业务状态不一致。
- 保留 BullMQ 或双引擎：增加第二套状态与运维面，违背替换目标。
- 用 Temporal Schedule 直接触发定时发布：改期/取消需要双写；改为 dispatcher 从 Outbox 按 `runAt`/`dispatchAfter` 启动。

## Consequences

- 定时发布由 dispatcher 门控；改期与取消继续走数据库事务与投递代次隔离。
- 周期维护由 Temporal Schedule 每 15 秒触发，执行维护与导览清理。
- 执行端在主库核对代次与状态，避免双层重试。

# Temporal 服务运维与引擎切换

> 阶段二默认 `WORKER_ENGINE=temporal`，BullMQ 代码与依赖保留作为回滚开关。切换采用受控停旧启新，Web 不停。

相关文档　[生产部署与安装指南](install.md) · [日常运维与故障排查指南](operations.md) · [系统架构总览](../architecture/overview.md)

## 服务与初始化

生产编排内置 `temporal`（`temporalio/server:1.33.0`）与一次性 `temporal-admin-tools`（`temporalio/admin-tools:1.33.0`，`profiles: ["tools"]` 不随 `up` 启动）。Temporal 复用 `postgres` 的 `temporal` 与 `temporal_visibility` 数据库，仅在内网 `tikhub` 网络提供 7233 端口，不映射宿主机端口，也不启用 Elasticsearch 或默认 UI。Temporal 镜像使用上游发布，不由 CNB 构建。

安装器在启动 Temporal Server 前通过一次性 `temporal-admin-tools` 容器初始化 schema，健康检查通过后创建 `TEMPORAL_NAMESPACE`（默认 `default`）。Worker 默认使用内置 Temporal 服务（`WORKER_ENGINE=temporal`、`TEMPORAL_ADDRESS=temporal:7233`、`TEMPORAL_NAMESPACE=default`），无需在 `.env` 中重复配置。回滚到 BullMQ 时在 `.env` 增加 `WORKER_ENGINE=bullmq` 并执行 `docker compose up -d worker`；恢复 Temporal 时删除该行或改为 `temporal` 后重启 Worker。

管理端健康接口暂不汇总 Temporal 状态；Temporal 不可用会通过 Worker 日志、`outbox_backlog` / `queue_backlog` 告警和 `docker compose ps` 暴露。检查服务与 namespace：

```bash
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator cluster health
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator namespace describe --namespace default
```

## 切换步骤

1. 备份 PostgreSQL（含 `temporal` / `temporal_visibility` 库）与部署配置，记录 `deployment.json` 的 `revision`、`webImage`、`workerImage`。
2. 执行[对账 SQL](../../deploy/reconcile.sql)并保存输出。
3. `docker compose stop worker`，等待日志 `Worker stopped` 或最多 50 秒；核对 `worker_heartbeats` 为 `stopped`。Web 保持运行，期间新任务继续写入 `task_outbox`。
4. 再次对账；若有 `running` 且租约未到期的行，等待其完成或租约到期（最长 120 秒）。不要手工把发布记录改为 `published`。
5. 按安装流程升级到包含 Temporal 的版本（安装器会初始化 schema、启动 Temporal 并创建 namespace），或对已有部署执行 `docker compose up -d --wait temporal` 后创建 namespace，再 `docker compose up -d --wait worker`。
6. 核对 Worker 心跳 `running`、Temporal Worker 已轮询、`tikhub-maintenance` Schedule 已创建、dispatcher 开始处理到期行；再次执行对账 SQL，确认未来排期数量/时间一致、无活跃 dedupe 重复、各业务表均有活跃任务。

## 回滚步骤

1. `docker compose stop worker`，等待在途 activity 结束或租约到期；Temporal 服务可保留运行。
2. 在 `.env` 设置 `WORKER_ENGINE=bullmq` 后 `docker compose up -d worker`（或切回旧镜像/旧 compose）。
3. 等待租约过期（≤120 秒）或旧 Worker 维护 `recoverLeases` 处理遗留 `running` 行：发布结果不明转 `manual_review`，其他按现有 `failJob` 规则重试/失败。
4. 再次执行对账 SQL，核对平台结果；无需恢复数据库（无 schema 变更）。

仅回滚 Worker 引擎（阶段二，不换镜像）时，旧 BullMQ 路径会重新投递 `task_outbox` 中 `queued` 行，旧 Redis 延迟消息由 `claim` 按 `deliveryId`/状态忽略。Temporal 服务可保留运行（不消费），观察窗口结束后再清理。

## 对账 SQL

对账 SQL 位于 [deploy/reconcile.sql](../../deploy/reconcile.sql)，只读，可在切换前后与灰度期重复执行：

```bash
docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < deploy/reconcile.sql
```

## 备份与恢复

Temporal 的 `temporal` 与 `temporal_visibility` 数据库与业务库位于同一 PostgreSQL 实例，建议一并备份（Temporal 历史可按需从 `task_outbox` 重建，但备份可保留 workflow 历史与 Schedule 状态）：

```bash
for db in temporal temporal_visibility; do
  docker compose exec -T postgres sh -ec "pg_dump -U \"\$POSTGRES_USER\" -d $db --format=custom" > "/var/backups/tikhub/${db}_$(date +%Y%m%d_%H%M%S).dump"
done
```

恢复时先按[日常运维与故障排查指南](operations.md#数据库恢复步骤)恢复业务库，再在隔离环境恢复 Temporal 数据库并核对 namespace 与 Schedule 状态。

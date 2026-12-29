# Temporal 服务运维

> Worker 通过 Temporal 执行事务 Outbox 任务与周期维护；仅手工升级 Temporal 组件时采用受控停旧启新，Web 与 API 不停；整体升级按[安装指南](install.md)暂停 Web/API。

相关文档　[生产部署与安装指南](install.md) · [日常运维与故障排查指南](operations.md) · [系统架构总览](../architecture/overview.md)

## 服务与初始化

生产编排内置 `temporal`（`temporalio/server:1.33.0`）与一次性 `temporal-admin-tools`（`temporalio/admin-tools:1.33.0`，`profiles: ["tools"]` 不随 `up` 启动）。Temporal 复用 `postgres` 的 `temporal` 与 `temporal_visibility` 数据库，仅在内网 `tikhub` 网络提供 7233 端口，不映射宿主机端口，也不启用 Elasticsearch 或默认 UI。Temporal 镜像使用上游发布，不由 CNB 构建。

安装器在启动 Temporal Server 前通过一次性 `temporal-admin-tools` 容器初始化 schema，健康检查通过后创建 `TEMPORAL_NAMESPACE`（默认 `default`）。Worker 使用内置 Temporal 服务（`TEMPORAL_ADDRESS=temporal:7233`、`TEMPORAL_NAMESPACE=default`），无需在 `.env` 中重复配置；连接外部 Temporal 时可在 `.env` 覆盖 `TEMPORAL_ADDRESS` 与 `TEMPORAL_NAMESPACE`。

管理端健康接口暂不汇总 Temporal 状态；Temporal 不可用会通过 Worker 日志、`outbox_backlog` / `queue_backlog` 告警和 `docker compose ps` 暴露。检查服务与 namespace：

```bash
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator cluster health
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator namespace describe --namespace default
```

## 升级步骤

以下步骤仅用于手工升级 Temporal 组件（Web 与 API 不停）；整体升级按[安装指南](install.md)由安装器暂停 Web、Worker 与 API，并完成迁移、Temporal 初始化与重启。

1. 备份 PostgreSQL（含 `temporal` / `temporal_visibility` 库）与部署配置，记录 `deployment.json` 的 `revision`、`webImage`、`workerImage`、`apiImage`。
2. 执行[对账 SQL](#对账-sql)并保存输出。
3. `docker compose stop worker`，等待日志 `Worker stopped` 或最多 50 秒；核对 `worker_heartbeats` 为 `stopped`。Web 与 API 保持运行，期间新任务继续写入 `task_outbox`。
4. 再次对账；若有 `running` 且租约未到期的行，等待其完成或租约到期（最长 120 秒）。不要手工把发布目标改为 `published`。
5. 按安装流程升级到包含 Temporal 的版本（安装器会初始化 schema、启动 Temporal 并创建 namespace），或对已有部署执行 `docker compose up -d --wait temporal` 后创建 namespace，再 `docker compose up -d --wait worker`。
6. 核对 Worker 心跳 `running`、Temporal Worker 已轮询、`tikhub-maintenance` Schedule 已创建、dispatcher 开始处理到期行；再次执行对账 SQL，确认未来排期数量/时间一致、无活跃 dedupe 重复、各业务表均有活跃任务。

## 旧队列数据清理

从旧版本升级并确认没有旧 Worker 运行、回滚窗口结束后，清理 Redis Core 中遗留的旧队列键（默认前缀 `tikhub`，对应 `tikhub:v1:queue:*`；如修改过 `REDIS_KEY_PREFIX`，按实际前缀替换）。先 `SCAN` 核对，再逐个删除，不要使用 `FLUSHDB`，保留其他前缀键：

```bash
docker compose exec -T redis-core sh -ec '
  REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --scan --pattern "tikhub:v1:queue:*"
'
docker compose exec -T redis-core sh -ec '
  REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --scan --pattern "tikhub:v1:queue:*" |
    while IFS= read -r key; do
      REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli del "$key"
    done
'
```

## 回滚说明

Worker 仅使用 Temporal，不再提供引擎切换开关。需要回退到旧版本时，按[版本回滚](operations.md#版本回滚)切回旧镜像与配套编排；旧版本 Worker 会重新投递 `task_outbox` 中 `queued` 行，Temporal 服务可保留运行（不消费）。无需恢复数据库（无 schema 变更）。

## 对账 SQL

对账 SQL 位于 [deploy/reconcile.sql](../../deploy/reconcile.sql)，只读，可在升级前后与灰度期重复执行。生产部署目录只含 `docker-compose.yml`、`Caddyfile`、`.env.example` 与 `.env`，不含 `reconcile.sql`：先从仓库或 CNB 获取文件；在仓库根可用 `docker compose --env-file <部署目录>/.env -f deploy/docker-compose.yml exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < deploy/reconcile.sql`，或复制到部署目录后执行：

```bash
docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < reconcile.sql
```

## 备份与恢复

Temporal 的 `temporal` 与 `temporal_visibility` 数据库与业务库位于同一 PostgreSQL 实例，建议一并备份（Temporal 历史可按需从 `task_outbox` 重建，但备份可保留 workflow 历史与 Schedule 状态）：

```bash
for db in temporal temporal_visibility; do
  docker compose exec -T postgres sh -ec "pg_dump -U \"\$POSTGRES_USER\" -d $db --format=custom" > "/var/backups/tikhub/${db}_$(date +%Y%m%d_%H%M%S).dump"
done
```

恢复时先按[日常运维与故障排查指南](operations.md#数据库恢复步骤)恢复业务库，再在隔离环境恢复 Temporal 数据库并核对 namespace 与 Schedule 状态。

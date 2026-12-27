# 环境变量与配置分层

按[本地开发指南](local.md)选择模式，对照[环境变量示例](../../.env.example)。

## Redis 连接与隔离

[Redis 配置](../../packages/shared/src/server/env.ts)由 Worker 启动时和 Web 首次使用 [Redis 服务](../../apps/web/src/server/redis.ts)时独立校验。两端必须使用相同的地址与前缀。测试使用独立实例和前缀。

- `REDIS_CORE_URL` 和 `REDIS_CACHE_URL` 必填，使用 `redis://` 或 `rediss://`，主机和端口组合须不同。省略数据库编号、查询参数和片段。
- `REDIS_KEY_PREFIX` 默认 `tikhub`，允许 1 至 64 个英文字母、数字、下划线或连字符。修改前缀会同时改变队列、限流、锁、会话辅助存储和查询缓存的命名空间。
- `REDIS_CONNECT_TIMEOUT_MS` 和 `REDIS_COMMAND_TIMEOUT_MS` 分别默认 2000 和 1000 毫秒，均接受 100 至 30000 的整数。[阻塞消费连接](../../packages/redis/src/client.ts)单独配置。

本地按[环境样例](../../.env.example)使用回环端口，可在独立终端分别启动两个临时实例。以下命令仅用于本地测试，退出时清除容器。

```bash
docker run --rm -p 127.0.0.1:6379:6379 redis:8.2.3-alpine redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy noeviction
docker run --rm -p 127.0.0.1:6380:6379 redis:8.2.3-alpine redis-server --save "" --maxmemory 256mb --maxmemory-policy allkeys-lfu
```

环境变量统一经配置模块使用 Zod 校验后导出，**严禁在业务代码中散读 `process.env`**。数据库命令读取进程环境和仓库根目录的 `.env`，进程已设置的变量优先，只要求 `DATABASE_URL`。可参照 [环境变量样例](../../.env.example)。Web 在真实认证模式下读取并校验启动配置，Worker 启动时使用独立的 [workerEnvSchema](../../packages/shared/src/server/env.ts) 校验。开发环境 Mock 开关在 Web 启动时读取。

Web 可选 `TRUST_CADDY_CLIENT_IP` 为 `true` 或 `false`，默认关闭。仅当 Web 只允许受信 Caddy 访问且代理会覆写 `X-Tikhub-Client-IP` 时启用。直接启动 Web 时保持关闭，仍执行全站与身份限流。

## 启动期环境变量清单

除上述两个 Redis 地址外，下表的必填项以真实模式 Web 为准。Worker 另需 `DATABASE_URL` 和 `ENCRYPTION_MASTER_KEY`，可选 `BETTER_AUTH_URL`。Web 和 Worker 都校验三项并发配置，取值范围为 1 至 100。

| 变量名                       | 必填 | 说明                                                                                          |
| :--------------------------- | :--- | :-------------------------------------------------------------------------------------------- |
| `NODE_ENV`                   | 否   | 运行环境：`development` / `test` / `production`，服务端 Schema 默认 `production`              |
| `DATABASE_URL`               | 是   | PostgreSQL 连接串，例如 `postgresql://tikhub:tikhub@127.0.0.1:5432/tikhub`                    |
| `ENCRYPTION_MASTER_KEY`      | 是   | 32 字节（64 位十六进制）AES-256-GCM 主密钥，用于加密平台令牌、API 密钥、R2 与 SMTP 凭据       |
| `BETTER_AUTH_SECRET`         | 是   | Better Auth 会话签名密钥（至少 32 字节，去除首尾空白后校验）                                  |
| `BETTER_AUTH_URL`            | 是   | 本地或生产站点访问根地址（本地通常为 `http://localhost:3000`）                                |
| `SETUP_TOKEN_FILE`           | 否   | Compose 专用，设置后只读取 `/var/lib/tikhub-setup/setup-token`。                              |
| `SETUP_TOKEN`                | 否   | 本地开发与测试使用，首个管理员创建后失效，开发环境的 `.env` 由开发者维护。                    |
| `YOUTUBE_WEBHOOK_MODE`       | 否   | YouTube 推送，默认 `off`，可设为 `observe` 或 `recheck`                                       |
| `TIKTOK_WEBHOOK_MODE`        | 否   | Web 的 TikTok 发布回调模式，默认 `observe`，可设为 `recheck`                                  |
| `CADDY_ADMIN_URL`            | 否   | Caddy Admin API 内网地址（本地无 Caddy 时可留空，管理页域名同步返回未配置提示）               |
| `ENABLE_MOCK_AUTH_SWITCHER`  | 否   | 仅 `development` 生效，默认 `true`。设为 `false` 可关闭开发角色切换器、Mock 会话及接口        |
| `WORKER_PUBLISH_CONCURRENCY` | 否   | Worker 发布任务并发兜底默认值（默认 `3`，优先读取 PostgreSQL 运行期配置）                     |
| `WORKER_MEDIA_CONCURRENCY`   | 否   | Worker 媒体探测并发数，默认 1。仅启动时读取，部署镜像见 [Dockerfile](../../deploy/Dockerfile) |
| `WORKER_SYNC_CONCURRENCY`    | 否   | Worker 数据同步并发兜底默认值（默认 `5`，优先读取 PostgreSQL 运行期配置）                     |
| `WORKER_CLEANUP_CONCURRENCY` | 否   | Worker 对象清理并发兜底默认值（默认 `3`，优先读取 PostgreSQL 运行期配置）                     |
| `WORKER_ENGINE`              | 否   | Worker 执行引擎：`temporal`（默认）或 `bullmq`（回滚开关）。阶段二默认 `temporal`             |
| `TEMPORAL_ADDRESS`           | 否   | Temporal Server 地址，默认 `127.0.0.1:7233`，格式为 `host:port`                               |
| `TEMPORAL_NAMESPACE`         | 否   | Temporal namespace，默认 `default`                                                            |
| `TEMPORAL_TLS`               | 否   | 是否启用 Temporal TLS，`true` 或 `false`，默认关闭                                            |
| `TEMPORAL_API_KEY`           | 否   | Temporal API key（可选，连接 Temporal Cloud 或启用鉴权时使用）                                |

Worker 使用站点设置的域名为通知邮件生成链接，未配置站点域名时读取 `BETTER_AUTH_URL`。部署模板向 Web 和 Worker 提供同一个 URL。默认 `WORKER_ENGINE=temporal`，Worker 连接 `TEMPORAL_ADDRESS` 指定的 Temporal Server 并创建 `tikhub-maintenance` Schedule；回滚时设置 `WORKER_ENGINE=bullmq`。Web 不读取 `TEMPORAL_*` 与 `WORKER_ENGINE`。本地启动方式见[本地开发指南](local.md#temporal-开发服务器)。

生成本地随机密钥示例：

```bash
# 生成 32 字节十六进制主密钥（ENCRYPTION_MASTER_KEY / BETTER_AUTH_SECRET）
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

> 运行期配置（站点主域名、TikTok/YouTube 应用密钥、R2 存储节点、OpenAI 兼容 API、SMTP 邮件服务、套餐及调度阈值）均存放在 PostgreSQL 中，由网站管理员在网站管理页维护，不写入 `.env`。

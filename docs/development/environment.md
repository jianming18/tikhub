# 环境变量与配置分层

按[本地开发指南](local.md)选择模式，对照[环境变量示例](../../.env.example)。

## Redis 连接与隔离

[Redis 配置](../../packages/shared/src/server/env.ts)由独立的 `parseRedisEnv` 校验，不与 `apiEnvSchema` 混在一起：API 与 Worker 在启动时校验，Web 在首次使用 [Redis 服务](../../apps/web/src/server/redis.ts)时校验。各服务必须使用相同的地址与前缀；测试使用独立实例和前缀。

- `REDIS_CORE_URL` 和 `REDIS_CACHE_URL` 必填，使用 `redis://` 或 `rediss://`，主机和端口组合须不同。省略数据库编号、查询参数和片段。
- `REDIS_KEY_PREFIX` 默认 `tikhub`，允许 1 至 64 个英文字母、数字、下划线或连字符。修改前缀会同时改变限流、锁、会话辅助存储、平台门控和查询缓存的命名空间。
- `REDIS_CONNECT_TIMEOUT_MS` 和 `REDIS_COMMAND_TIMEOUT_MS` 分别默认 2000 和 1000 毫秒，均接受 100 至 30000 的整数。

本地按[环境样例](../../.env.example)使用回环端口，可在独立终端分别启动两个临时实例。以下命令仅用于本地测试，退出时清除容器。

```bash
docker run --rm -p 127.0.0.1:6379:6379 redis:8.2.3-alpine redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy noeviction
docker run --rm -p 127.0.0.1:6380:6379 redis:8.2.3-alpine redis-server --save "" --maxmemory 256mb --maxmemory-policy allkeys-lfu
```

环境变量统一经配置模块使用 Zod 校验后导出，**严禁在业务代码中散读 `process.env`**。数据库命令读取进程环境和仓库根目录的 `.env`，进程已设置的变量优先，只要求 `DATABASE_URL`。可参照 [环境变量样例](../../.env.example)。Web 与 API 读取并校验启动配置，Worker 启动时使用独立的 [workerEnvSchema](../../packages/shared/src/server/env.ts) 校验。

Web 与 API 可选 `TRUST_CADDY_CLIENT_IP` 为 `true` 或 `false`，默认关闭。仅当服务只允许受信 Caddy 访问且代理会覆写 `X-Tikhub-Client-IP` 时启用。直接启动 Web/API 时保持关闭，仍执行全站与身份限流。

API 使用 `apiEnvSchema`（在 `webEnvSchema` 基础上扩展）校验配置，读取与 Web 相同的数据库、Redis、Better Auth、Setup 与 Webhook 变量，并额外支持 `API_PORT`、`API_HOST`、`API_BODY_LIMIT` 与 `API_DISABLE_BACKGROUND_JOBS`；Compose 的 `api` 服务默认传入 `API_PORT=3001`、`API_BODY_LIMIT=16mb`、`API_DISABLE_BACKGROUND_JOBS=false`，可在 `.env` 覆盖。API 的 `apps/api/src/config/env.ts` 是唯一允许读取 `process.env` 的 API 文件，开发环境会尝试加载仓库根目录 `.env`；校验失败直接抛出 `EnvironmentValidationError`，不静默降级。

## 启动期环境变量清单

下表的必填项以 Web/API 为准。Worker 另需 `DATABASE_URL` 和 `ENCRYPTION_MASTER_KEY`，可选 `BETTER_AUTH_URL`。Web、API 和 Worker 都校验三项并发配置，取值范围为 1 至 100。

| 变量名                        | 必填 | 说明                                                                                                                       |
| :---------------------------- | :--- | :------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | 否   | 运行环境：`development` / `test` / `production`，服务端 Schema 默认 `production`                                           |
| `DATABASE_URL`                | 是   | PostgreSQL 连接串，例如 `postgresql://tikhub:tikhub@127.0.0.1:5432/tikhub`                                                 |
| `REDIS_CORE_URL`              | 是   | Core Redis 连接串（`redis://` 或 `rediss://`），与 Cache 的主机和端口组合须不同                                             |
| `REDIS_CACHE_URL`             | 是   | Cache Redis 连接串（`redis://` 或 `rediss://`），不可与 Core 共用实例                                                      |
| `REDIS_KEY_PREFIX`            | 否   | Redis 键前缀，默认 `tikhub`，允许 1 至 64 个英文字母、数字、下划线或连字符                                                 |
| `REDIS_CONNECT_TIMEOUT_MS`    | 否   | Redis 连接超时（毫秒），默认 `2000`，接受 100 至 30000 的整数                                                              |
| `REDIS_COMMAND_TIMEOUT_MS`    | 否   | Redis 命令超时（毫秒），默认 `1000`，接受 100 至 30000 的整数                                                              |
| `ENCRYPTION_MASTER_KEY`       | 是   | 32 字节（64 位十六进制）AES-256-GCM 主密钥，用于加密平台令牌、API 密钥、R2 与 SMTP 凭据                                    |
| `BETTER_AUTH_SECRET`          | 是   | Better Auth 会话签名密钥（至少 32 字节，去除首尾空白后校验）                                                               |
| `BETTER_AUTH_URL`             | 是   | 本地或生产站点访问根地址（本地通常为 `http://localhost:3000`）                                                             |
| `SETUP_TOKEN_FILE`            | 否   | Compose 专用（Web/API），设置后只读取 `/var/lib/tikhub-setup/setup-token`。                                                |
| `SETUP_TOKEN`                 | 否   | 本地开发与测试使用，首个管理员创建后失效，开发环境的 `.env` 由开发者维护。                                                 |
| `YOUTUBE_WEBHOOK_MODE`        | 否   | YouTube 推送，默认 `off`，可设为 `observe` 或 `recheck`                                                                    |
| `TIKTOK_WEBHOOK_MODE`         | 否   | API 的 TikTok 发布回调模式，默认 `observe`，可设为 `recheck`                                                               |
| `TRUST_CADDY_CLIENT_IP`       | 否   | Web/API 可选，仅受信 Caddy 且代理覆写 `X-Tikhub-Client-IP` 时设 `true`，默认关闭                                           |
| `CADDY_ADMIN_URL`             | 否   | Caddy Admin API 内网地址（本地无 Caddy 时可留空，管理页域名同步返回未配置提示）                                            |
| `WORKER_PUBLISH_CONCURRENCY`  | 否   | Worker 发布并发兜底默认值（默认 `3`，优先读取 PostgreSQL 运行期配置）                                                      |
| `WORKER_MEDIA_CONCURRENCY`    | 否   | Worker 媒体探测并发数，默认 1。仅启动时读取，部署镜像见 [Dockerfile](../../deploy/Dockerfile)                              |
| `WORKER_SYNC_CONCURRENCY`     | 否   | Worker 数据同步并发兜底默认值（默认 `5`，优先读取 PostgreSQL 运行期配置）                                                  |
| `WORKER_CLEANUP_CONCURRENCY`  | 否   | Worker 对象清理并发兜底默认值（默认 `3`，优先读取 PostgreSQL 运行期配置）                                                  |
| `TEMPORAL_ADDRESS`            | 否   | Temporal Server 地址，默认 `127.0.0.1:7233`，格式为 `host:port`                                                            |
| `TEMPORAL_NAMESPACE`          | 否   | Temporal namespace，默认 `default`                                                                                         |
| `TEMPORAL_TLS`                | 否   | 是否启用 Temporal TLS，`true` 或 `false`，默认关闭                                                                         |
| `TEMPORAL_API_KEY`            | 否   | Temporal API key（可选，连接 Temporal Cloud 或启用鉴权时使用）                                                             |
| `API_PORT`                    | 否   | API 监听端口，默认 `3001`                                                                                                  |
| `API_HOST`                    | 否   | API 监听地址，默认 `0.0.0.0`；本地可设 `127.0.0.1`                                                                         |
| `API_BODY_LIMIT`              | 否   | API 全局 raw body 上限，默认 `16mb`，接受字节大小字符串                                                                    |
| `API_DISABLE_BACKGROUND_JOBS` | 否   | 设为 `true` 时关闭 API 后台循环（测试/特殊环境显式关闭），默认 `false`                                                     |
| `API_INTERNAL_URL`            | 否   | 仅 Web 使用：Next `fallback` rewrite 的 API 目标；开发默认 `http://127.0.0.1:3001`，生产默认 `http://api:3001`，构建时固化 |

API/Auth 使用站点设置的域名（未配置时回退 `BETTER_AUTH_URL`）生成认证邮件与管理员告警邮件链接，Worker 不生成邮件链接。部署模板向 Web、API 和 Worker 提供同一个 URL。Worker 连接 `TEMPORAL_ADDRESS` 指定的 Temporal Server 并创建 `tikhub-maintenance` Schedule。Web 与 API 不读取 `TEMPORAL_*`；API 复用 Web 的站点与认证配置，Compose 已把 `setup_data` 卷（`SETUP_TOKEN_FILE`）挂载到 Web 与 API。本地启动方式见[本地开发指南](local.md#temporal-开发服务器可选)。

Next 代理配置在 `apps/web/next.config.ts`：`experimental.proxyTimeout` 为 `90_000` 毫秒（Next 默认 30 秒），`experimental.proxyClientMaxBodySize` 为 `20mb`（Next 默认 10MB），使 API 的 `API_BODY_LIMIT` 成为权威校验。`API_INTERNAL_URL` 只影响 Next 服务端 rewrite，不暴露给浏览器。

生成本地随机密钥示例：

```bash
# 生成 32 字节十六进制主密钥（ENCRYPTION_MASTER_KEY / BETTER_AUTH_SECRET）
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

> 运行期配置（站点主域名、TikTok/YouTube 应用密钥、R2 存储节点、OpenAI 兼容 API、SMTP 邮件服务、套餐及调度阈值）均存放在 PostgreSQL 中，由网站管理员在网站管理页维护，不写入 `.env`。

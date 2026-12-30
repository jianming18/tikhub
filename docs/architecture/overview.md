# 系统架构关键决策

本页只保留**从代码里不易一眼看出的架构决策与不变量**。具体字段、接口契约和表结构以代码为唯一真理：

- 共享契约、枚举与错误码：`packages/shared/src/`
- 数据库表结构与迁移：`packages/db/src/schema/`、`packages/db/drizzle/`
- API 路由与业务服务：`apps/api/src/`（批次 1–9 已承接全部 111 个 live 方法：AuthModule、AccountsModule、MediaModule、PublishModule、OverviewModule、AnalyticsModule、SettingsModule、AiModule、AdminModule 与 WebhooksModule；Web 不再承载 API route）
- 异步任务与维护调度：`apps/worker/src/`
- 平台适配器：`packages/platforms/src/`
- 共享运行时：`packages/{shared,db,redis,auth,accounts,storage,ai}/src/`

## 决策记录

已拍板的架构决策拆到 `docs/adr/`，本页保留架构不变量与批次记录：

- [0001 Web 只做页面与 SSR 适配，NestJS 承接全部业务接口](../adr/0001-web-pages-nestjs-api-split.md)
- [0002 task_outbox 是唯一账本，Temporal 负责投递与执行](../adr/0002-task-outbox-temporal-execution.md)
- [0003 发布结果未确认不重发](../adr/0003-manual-review-no-auto-resend.md)
- [0004 双 Redis 实例：Core 与 Cache 分离](../adr/0004-dual-redis-instances.md)
- [0005 Cloudflare R2 单账号单桶、多账号轮询与 90% 免费额度保护线](../adr/0005-r2-single-bucket-rotation-free-tier-guard.md)
- [0006 单管理员与 /setup 初装令牌](../adr/0006-single-admin-setup-token.md)
- [0007 平台适配器只做协议与参数映射](../adr/0007-platform-adapter-protocol-only.md)
- [0008 依赖方向与共享包边界](../adr/0008-dependency-direction-shared-packages.md)
- [0009 凭据加密与不回显](../adr/0009-credential-encryption.md)
- [0010 额度在 PostgreSQL 行锁内校验并原子预占](../adr/0010-quota-row-lock-reservation.md)
- [0011 部署最小变更路径](../adr/0011-minimal-deploy-path.md)
- [0012 文档唯一真理原则](../adr/0012-docs-single-source-of-truth.md)
- [0014 Caddy 将 /api 与 /api/* 直连 API 服务](../adr/0014-caddy-direct-api-proxy.md)

## 1. 服务与存储分工

| 组件                       | 唯一职责                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL**             | 业务事实、权限、有效会话、加密凭据、限额、排期、事务 Outbox（`task_outbox`）、执行历史、告警与审计                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Redis Core**             | Better Auth 辅助存储、限流、分布式锁、平台门控。启用 AOF、`noeviction`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Redis Cache**            | 可重建的查询缓存（关闭持久化、`allkeys-lfu`）。与 Core 分实例、独立凭据与内存上限                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Web (`apps/web`)**       | 页面/组件/i18n、页面级 SSR 适配、`proxy.ts`（CSP nonce、`/admin` 预检）与页面安全响应头；无 `app/api` route，生产由 Caddy 将 `/api` 与 `/api/*` 直连 API，Web 保留同源 rewrite 供本地开发                                                                                                                                                                                                                                                                                                                  |
| **API (`apps/api`)**       | NestJS 11.2.7 业务接口（全局前缀 `api`）；批次 1–9 已承接 111 个 live 方法（旧 Next route 方法口径；API 实际注册 118 个路由，AuthModule 的 9 个 auth 子路由在原应用计为 2 个 catch-all 方法）：AuthModule（8，mock-only 1 个 404）、AccountsModule（14，mock-only 1 个 404）、MediaModule（27，mock-only 1 个 404）、PublishModule（8）、OverviewModule（1）、AnalyticsModule（7）、SettingsModule（5）、AiModule（4）、AdminModule（34，mock-only 1 个 404）与 WebhooksModule（3）；4 个 mock-only 不注册 |
| **Worker (`apps/worker`)** | Outbox 投递、Temporal 执行、周期维护、平台发布/同步、小时播放量快照（`refresh_hourly_views`，保留 15 天）、R2 清理与用量采集、ffprobe/FFmpeg 探测与取帧                                                                                                                                                                                                                                                                                                                                                    |

- **入口代理**：Caddy 的初装 `:80` 与域名站点配置均将 `/api`、`/api/*` 直连 `api:3001`，其余代理至 `web:3000`；两路均移除 `Accept-Encoding` 并覆写 `X-Tikhub-Client-IP`（[ADR 0014](../adr/0014-caddy-direct-api-proxy.md)）。
- Temporal task queue 按任务池拆分（`tikhub-main`、`tikhub-publish`、`tikhub-sync`、`tikhub-cleanup`、`tikhub-media`、`tikhub-independent`、`tikhub-maintenance`），并发由 Worker 进程内限流器与运行期配置控制。
- 仅在事务提交后由 Temporal dispatcher 把 `{ id, deliveryId }` 启动为 workflow `job:<jobId>:<deliveryId>`；执行端在主库核对代次与状态，避免双层重试。
- 凭证不随任务载荷传递；Web、API 与 Worker 互不导入，客户端禁用 Redis 依赖。
- 共享逻辑下沉到 `packages/*`：`shared`（契约/错误/HTTP 辅助/报表/安全策略/环境校验）、`db`（Schema/事务/限额/任务/审计/设置/导览/账号清理与流量/素材分配与发布目标校验）、`redis`（运行时/限流/平台门控）、`auth`（Better Auth 运行时/会话/Setup/邮件）、`accounts`（账号域共享逻辑：平台 OAuth 客户端、creator-info、YouTube 撤权）、`storage`（R2 低层与分片）、`ai`（OpenAI 兼容运行时）。`packages/*` 不引用任何 `apps/*`，由 `biome.json` 的 `noRestrictedImports` 拦截越界引用。

### 服务拆分与请求流

- 浏览器继续请求同源相对路径 `/api/...`，不引入 `NEXT_PUBLIC_API_URL` 跨域直连，cookie 同源属性不变；生产页面 enforced CSP 仅含 `frame-ancestors`/`object-src`/`base-uri` 与 nonce `script-src`/`frame-src`/`worker-src`，`connect-src 'self' https://*.r2.cloudflarestorage.com` 仅在 Report-Only 观察策略中（`apps/web/src/server/security-headers.mjs`、`apps/web/src/proxy.ts`）。
- `apps/web/next.config.ts` 使用 `fallback` rewrite 将 `/api/:path*` 代理到 `API_INTERNAL_URL`：开发默认 `http://127.0.0.1:3001`，生产默认 `http://api:3001`；构建时固化，可用 `API_INTERNAL_URL` 覆盖。Web 已无 `app/api` route，所有 `/api/*` 落到 API；不使用 `afterFiles`（会在动态路由前匹配并遮蔽旧动态 route，spike 已复现）。生产流量由 Caddy 直连 API，该 rewrite 仅用于本地开发与直接访问 Web。
- `apps/api` 使用 NestJS 11.2.7、ESM、`tsc` 构建（`dist/main.js`），`bodyParser: false` + 全局 `express.raw({ type: "*/*", limit: API_BODY_LIMIT })` 保留原始字节；全局 `AccessGuard` 默认拒绝、`ApiExceptionFilter` 统一错误 envelope、`ApiResponseInterceptor` 统一成功 envelope、`WebResponseAdapter` 适配标准 `Request`/`Response`（流式、多 `Set-Cookie`、303、Range、CSV）。安全响应头由 API 中间件设置；Next `headers()` 仅作用于页面路径。
- **批次 1（AuthModule）**：API 新增 AuthModule（9 个显式 auth 子路由、setup/site/client-errors/tour），公共层补齐 `AccessGuard`、`RateLimitService`、`WebErrorsService`、`RequestSamplesService`、`R2Service`、`SecurityHeadersMiddleware`、`WebResponseAdapter`；`packages/storage` 新增 `deliverTourFile`/`tourRange`，`packages/db` 新增 `findTourAsset`。Web 删除对应旧 route；`auth.ts`/`auth-guard.ts` 保留为共享包适配器供 SSR 使用，`tour.ts` 保留 `publicTour`。
- **批次 2（AccountsModule）**：API 新增 AccountsModule（账号/分组/creator-info/同步/解绑与 OAuth start/callback 14 个 live 方法）及 `PlatformGateService`；`packages/accounts` 承载平台 OAuth/creator-info/YouTube 撤权共享逻辑，`packages/db` 新增账号同步/清理/流量/治理集合查询。OAuth 保持 HMAC state + HttpOnly cookie + 303/JSON 双模式 + 600 秒有效期；mock-only `POST /api/accounts/oauth/:platform/start` 不移植（404）。Web 删除账号/OAuth 旧 route 与专属 server 模块。
- **批次 3（MediaModule）**：API 新增 MediaModule（素材 25 + 封面 2 共 27 个 live 方法）及 `packages/db` 的 `media.ts` 共享分配/封面/归属查询、`packages/storage` 的 `createPresignedGetUrl`；mock-only `PUT /api/media/:id/thumbnail` 不移植（404）。Web 删除素材/封面旧 route 与专属 server 模块。
- **批次 4（PublishModule）**：API 新增 PublishModule（发布/日历/导出 8 个 live 方法）及 `packages/db` 的 `publish.ts` 共享目标/批次校验查询；`GET /api/publish/export` 保持管理员 `scope=all` 升级、CSV BOM/CRLF、5 次/60 秒限流与 `Retry-After`。Web 删除发布旧 route 与专属 server 模块。
- **批次 5（OverviewModule）**：API 新增 OverviewModule（AnalyticsModule 7 个方法；OverviewModule 仅保留总览涨跌大屏 1 个方法）及 `CacheService`；`packages/shared` 新增 `safePlatformUrl`。保持管理员专属/`scope=all` 升级、趋势与作品缓存键/TTL（180s/60s）/owner 失效、导出限流与 CSV 格式。Web 删除总览旧 route。
- **批次 6（SettingsModule）**：API 新增 SettingsModule（profile/password/account/policies 5 个 live 方法）；`packages/shared` 新增 `storageSummary`，`packages/auth` 再导出 `hashPassword`/`verifyPassword`。保持资料/限额/用量/管理员 storageSummary、改密限流、删账号清理/会话撤销/缓存清理/YouTube 撤权、政策同意幂等与管理员保护。Web 删除设置旧 route 与专属 server 模块。
- **批次 7（AiModule）**：API 新增 AiModule（availability/generate/candidates/drafts 4 个 live 方法；`AiService` 包装 `@tikhub/ai`，复用 `RateLimitService` 的 AI 限流）；保持协议/超时/重试/指标/日志与错误码。Web 删除 AI 旧 route 与 `ai-candidates.ts`。
- **批次 8（AdminModule）**：API 新增 AdminModule（7 个控制器、34 个 live 方法：health/overview/ops/settings/storage-nodes/users/quota-tiers/tour）及 `AdminMonitorService`、`R2PreflightService`、`CaddyService`、`GatewayService` 等；`packages/storage` 新增 `preflight.ts`，`packages/db` 新增 `youtubeWebhookMetrics`；`AdminMonitorService` 由 API 启动（禁用/测试跳过），Web `instrumentation.ts` 不再启动告警监控。保持 34 方法契约、鉴权/Origin、CSV 导出与限流、tour Range/CSP、存储同步 202、凭据加密不回显、设置版本冲突、审计与告警；mock-only `PUT /api/admin/tour/:id` 不移植（404）。Web 删除管理端旧 route 与专属 server 模块。
- **批次 9（WebhooksModule）**：API 新增 WebhooksModule（`WebhooksController` 3 个 live 方法：`POST /api/webhooks/tiktok`、`GET/POST /api/webhooks/youtube/:callbackId`）及 `TikTokWebhookService`、`YouTubeCallbackService`、`YouTubeSubscriptionService`、`WebhookMonitorService`、`YouTubeAtomService`；复用 `RequestSamplesService`。保持原始 body 验签（TikTok 64KiB/±300s、YouTube 128KiB/Atom/高水位/recheck）、200 空体/204/`Cache-Control: no-store`、错误 envelope 与 `TIKTOK_WEBHOOK_MODE`/`YOUTUBE_WEBHOOK_MODE`；`YouTubeSubscriptionService` 由 API 启动（禁用/测试或模式 `off` 跳过，2s 后 60s 循环，行锁 reserve、PubSubHubbub、platform gate、4 并发）。Web 删除 `app/api` 最后 2 个 route、`instrumentation.ts`、webhook/mailer/oauth/policy 等旧 server 模块及旧测试；`apps/web/src/server` 仅保留页面适配与 Web 集成测试辅助；`next.config.ts` 仅保留页面 headers 与 `/api` rewrite；`apps/web/package.json` 移除 `@tikhub/accounts`、`saxes`（`saxes` 移至 API）。
- 代理配置：`experimental.proxyTimeout` 设为 `90_000` 毫秒；`experimental.proxyClientMaxBodySize` 设为 `20mb`，使 API 的 16mb 上限成为权威校验并返回 JSON 错误 envelope。
- 工具链：Node 26.15.0、pnpm 12.29.0、TypeScript 6.0.3、NestJS 11.2.7、Express 5.2.1；Vitest 5.1.2 通过 `unplugin-swc` 仅对 `apps/api/**` 产出装饰器元数据。`biome.json` 对 `apps/api/**` 关闭 `useImportType`，避免构造注入元数据丢失。
- 部署接入（最小变更路径）：`deploy/Dockerfile` 新增 `api` 目标，`deploy/production-layers.sh` 按 Web/Worker/API 三方分层，`deploy/docker-compose.yml` 新增 `api` 服务（共享 `setup_data` 卷，Web `depends_on` API healthy，Caddy 同时等待 Web 与 API 健康并把 `/api` 与 `/api/*` 直连 `api:3001`、其余代理 `web:3000`），`deploy/install.sh` 拉取/校验三个镜像并记录 `apiImage`，`.cnb.yml` 发布 `web`/`worker`/`api` 镜像并在检查流水线构建 API；migrate/seed/令牌/状态检查仍使用 Web 容器。

### Temporal 执行层

Worker 仅通过 Temporal 执行任务与周期维护，不保留其他执行引擎或回滚开关。

- **唯一账本**：`task_outbox` 是任务状态机与唯一事实来源，API 写业务事务与 Outbox，不直接调用 Temporal；Web 仅页面 SSR 读取；Temporal 负责投递、执行、超时、心跳、并发与可观测。
- **复用业务逻辑**：9 种 job handler 与 `claim` / `withLease` / `settle` / `failJob` / `recoverLeases` / `maintain` 原样复用；业务重试、退避、耗尽与 `manual_review` 规则仍由 `failJob` 单点决定。其中 `send_notification` 只排空停用用户订阅邮件前已入队的任务，不再有新入队。
- **dispatcher-gated 排期发布**：Temporal dispatcher 只对 `status=queued AND dispatchAfter<=now() AND runAt<=now()` 的行启动 workflow（`workflowId = job:<jobId>:<deliveryId>`，`USE_EXISTING` + `ALLOW_DUPLICATE_FAILED_ONLY`）；改期/取消继续走现有数据库事务与 `deliveryId` 代次隔离，不引入 Web→Temporal 双写。
- **周期维护**：Temporal Schedule `tikhub-maintenance` 每 15 秒触发 `maintenanceWorkflow`（overlap `SKIP`），执行 `maintain` 与 `sweepTourAssets`。
- **结果未确认不重发**：发布 mutation activity `maximumAttempts: 1`；超时、心跳失败、worker 崩溃或取消由 workflow 的 `reconcileJobActivity` 在租约到期后调用 `failJob(LEASE_EXPIRED)`，结果未确认复用 `stopAmbiguousPublication` 转 `manual_review`。
- **构建与部署**：`apps/worker` 构建生成 `dist/workflows.bundle.js`；`deploy/docker-compose.yml` 内置 `temporal`（`temporalio/server`）与一次性 `temporal-admin-tools` 服务，复用现有 PostgreSQL 的 `temporal` / `temporal_visibility` 数据库，仅内网访问、不启用 Elasticsearch、默认不启动 UI；`deploy/install.sh` 在启动 Temporal 前初始化 schema、健康后创建 namespace。

## 2. 安全、限额与发布底线

- **单管理员**：仅 `admin` 可访问管理页与管理接口，唯一管理员仅经 `/setup` 配合 `SETUP_TOKEN` 创建；管理员固定不绑定个人套餐，不可降级、停用或删除，自身绑定账号、上传文件和发布免查个人套餐限额。
- **密钥加密**：平台令牌/密钥、R2 凭据、OpenAI API Key、SMTP 密码等经 AES-256-GCM（独立随机 IV、`v1:` 前缀）加密落库；管理页已保存密钥只可覆写，永不回显明文。
- **行锁与预占**：普通用户的连接账号数、每日发布数、存储容量和单文件大小均在 PostgreSQL 事务行锁内校验并原子预占；管理员代操作普通用户资源时仍按该用户所属套餐执行，全站 R2 实际容量与平台限额对所有角色生效。
- **运行设置原子保存**：管理员经 `PUT /api/admin/settings/runtime` 保存存储策略与调度设置，按组校验 `expectedUpdatedAt`；任一组版本冲突返回 `409`，本次全部变更和审计一并回滚。
- **发布结果未确认**：提交阶段持久化；外部调用结果未确认时必须进入只读的 `manual_review` 状态并提醒用户核对平台账号，禁止自动重发。
- **日志与告警**：管理端「日志中心」严格只读，由 Worker 维护任务自动清理：`web_errors`、`admin_alert_events`、`admin_audit_logs`、`platform_requests` 与已结束的 `jobs` 5 张表合计超过 50 MB 时按最旧记录清理至约 5%（2.5 MB），所有记录统一保留 3 天。

## 3. Cloudflare R2 存储与免费额度保护

- 仅使用 Cloudflare R2 Standard 私有桶，单账号单桶、多账号轮询（`lastSelectedAt`）。有文件、预占或清理任务时禁止切换账号或桶。计费周期通过 REST `/accounts/:id/subscriptions` 读取，账号令牌需具备 Billing Read；周期无法确认时按同步失败处理。
- 对象传/读/删走官方 S3 兼容接口（浏览器 ≥ 16 MiB 启用 Multipart 分片上传，默认 8 MiB，24 小时内可续传）；用量统计走 Cloudflare GraphQL Analytics API。
- Worker 从 R2 读取视频只允许 `Readable` 流或 HTTP `Range` 分片，禁止整文件读入内存。
- 默认以 **90%** 免费额度作为暂停新写入保护线（存储 9 GB、Class A 90 万次、Class B 900 万次）：暂停时保留读取、发布和清理；空间释放或计费周期恢复且其余额度充足时自动恢复轮询。用量统计失败时暂时跳过新分配。

## 4. 平台接入与运维

- 平台授权、发布参数、封面规则和联调边界见[平台接入与验收边界](platform-integration.md)。
- 本地环境变量分层见[环境变量与配置分层](../development/environment.md)，生产安装与排障见[生产部署指南](../deployment/install.md)和[日常运维指南](../deployment/operations.md)。

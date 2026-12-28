# 系统架构关键决策

本页只保留**从代码里不易一眼看出的架构决策与不变量**。具体字段、接口契约和表结构以代码为唯一真理：

- 共享契约、枚举与错误码：`packages/shared/src/`
- 数据库表结构与迁移：`packages/db/src/schema/`、`packages/db/drizzle/`
- API 路由与业务服务：`apps/api/src/`（批次 1–5 已承接 AuthModule、AccountsModule、MediaModule、PublishModule 与 OverviewModule；其余业务接口迁移完成前仍由 `apps/web/src/app/api/`、`apps/web/src/server/` 承载）
- 异步任务与维护调度：`apps/worker/src/`
- 平台适配器：`packages/platforms/src/`
- 共享运行时：`packages/{shared,db,redis,auth,accounts,storage,ai}/src/`

## 1. 服务与存储分工

| 组件                       | 唯一职责                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL**             | 业务事实、权限、有效会话、加密凭据、配额、排期、事务 Outbox（`task_outbox`）、执行历史、告警与审计                                                                                                                                                                                                                                                                                                   |
| **Redis Core**             | Better Auth 辅助存储、限流、分布式锁、平台门控。启用 AOF、`noeviction`                                                                                                                                                                                                                                                                                                                               |
| **Redis Cache**            | 可重建的查询缓存（关闭持久化、`allkeys-lfu`）。与 Core 分实例、独立凭据与内存上限                                                                                                                                                                                                                                                                                                                    |
| **Web (`apps/web`)**       | 页面/组件/i18n、页面级 SSR 适配、`proxy.ts`（CSP nonce、`/admin` 预检）与安全响应头；批次 1–5 已删除认证/初装/站点/导览/客户端错误、账号/OAuth、素材/封面、发布/日历与总览/分析/报表旧 route，其余业务 API 路由过渡期仍由 Web 承载                                                                                                                                                                   |
| **API (`apps/api`)**       | NestJS 11.2.7 业务接口（全局前缀 `api`）；批次 1–5 已承接 AuthModule（auth/setup/site/tour/client-errors 8 个 live 方法）、AccountsModule（账号与 OAuth 14 个 live 方法，mock-only 1 个返回 404）、MediaModule（素材与封面上传 27 个 live 方法，mock-only 1 个返回 404）、PublishModule（发布与日历 8 个 live 方法）与 OverviewModule（总览/分析/报表 8 个 live 方法），后续批次承接其余真实业务接口 |
| **Worker (`apps/worker`)** | Outbox 投递、Temporal 执行、周期维护、平台发布/同步、R2 清理与用量采集、ffprobe/FFmpeg 探测与取帧                                                                                                                                                                                                                                                                                                    |

- Temporal task queue 按任务池拆分（`tikhub-main`、`tikhub-publish`、`tikhub-sync`、`tikhub-cleanup`、`tikhub-media`、`tikhub-independent`、`tikhub-maintenance`），并发由 Worker 进程内限流器与运行期配置控制。
- 仅在事务提交后由 Temporal dispatcher 把 `{ id, deliveryId }` 启动为 workflow `job:<jobId>:<deliveryId>`；执行端在主库核对代次与状态，避免双层重试。
- 凭证不随任务载荷传递；Web、API 与 Worker 互不导入，客户端禁用 Redis 依赖。
- 共享逻辑下沉到 `packages/*`：`shared`（契约/错误/HTTP 辅助/报表/安全策略/环境校验）、`db`（Schema/事务/配额/任务/审计/设置/导览/账号清理与流量/素材分配与发布目标校验）、`redis`（运行时/限流/平台门控）、`auth`（Better Auth 运行时/会话/Setup/邮件）、`accounts`（账号域共享逻辑：平台 OAuth 客户端、creator-info、YouTube 撤权）、`storage`（R2 低层与分片）、`ai`（OpenAI 兼容运行时）。`packages/*` 不引用任何 `apps/*`，由 `biome.json` 的 `noRestrictedImports` 拦截越界引用。

### 服务拆分与请求流（批次 0–1）

- 浏览器继续请求同源相对路径 `/api/...`，不引入 `NEXT_PUBLIC_API_URL` 跨域直连，CSP `connect-src 'self'` 与 cookie 同源属性不变。
- `apps/web/next.config.ts` 使用 `fallback` rewrite 将未命中的 `/api/:path*` 代理到 `API_INTERNAL_URL`：开发默认 `http://127.0.0.1:3001`，生产默认 `http://api:3001`；构建时固化，可用 `API_INTERNAL_URL` 覆盖。现有 `app/api/**/route.ts`（含 `[...all]`、`[id]` 等动态路由）优先命中；每批删除旧 route 后自动落到 API。不使用 `afterFiles`：Next 的 `afterFiles` 在动态路由之前匹配，会遮蔽 `/api/auth/[...all]` 等现有动态 route（spike 已复现）。
- `apps/api` 使用 NestJS 11.2.7、ESM、`tsc` 构建（`dist/main.js`），`bodyParser: false` + 全局 `express.raw({ type: "*/*", limit: API_BODY_LIMIT })` 保留原始字节；全局 `AccessGuard` 默认拒绝、`ApiExceptionFilter` 统一错误 envelope、`ApiResponseInterceptor` 统一成功 envelope、`WebResponseAdapter` 适配标准 `Request`/`Response`（流式、多 `Set-Cookie`、303、Range、CSV）。安全响应头由 API 中间件复刻，过渡期 Next `headers()` 仍对 `/api/*` 生效。
- **批次 1（AuthModule）**：API 新增 `AuthModule`，包含 `AuthController`（`config`、`get-session`、`reset-password/:token`、`verify-email`、`sign-up/email`、`sign-in/email`、`request-password-reset`、`reset-password`、`sign-out` 9 个显式子路由）、`SetupController`（`status`/`preflight`/`admin`）、`SiteController`（`status`）、`ClientErrorsController`（`report`）、`TourController`（`get`），以及 `SessionService`、`SetupService`、`MailerService`、`TourService`、`ClientErrorsService`；公共层补齐 `AccessGuard`（`userRoute`/`adminRoute`/`insightRoute`/`reportRoute` 顺序与 `scope=all` 升级、待同意政策、Origin 校验）、`RateLimitService`、`WebErrorsService`、`RequestSamplesService`、`R2Service`（tour 读取与 R2 预算记账）、`SecurityHeadersMiddleware`、`WebResponseAdapter`。`packages/storage` 新增共享 `deliverTourFile`/`tourRange`，`packages/db` 新增 `findTourAsset`，Web 管理员导览预览与 API 共用同一实现。
- **Web 清理（批次 1）**：删除 Web 端认证（`[...all]`）、初装（`setup/*`）、站点状态、公开导览与客户端错误的旧 route，以及专属 server 模块（auth-routes、auth-response、setup、setup-token、site、tour-delivery）；`auth.ts`/`auth-guard.ts`/`mailer.ts`/`policy-record.ts`/`device-sessions.ts` 保留为共享包适配器供 SSR 使用；`rate-limit.ts`/`platform-gate.ts`/`redis.ts` 保留为共享包包装供其余旧 route 使用；`tour.ts` 保留 `publicTour` React cache 适配器；`security-headers.mjs` 继续从 `@tikhub/shared` 导入 `tourPolicy`。`/api/setup/status` 仍作为 Compose/安装器健康检查入口，由 Web 同源代理到 API。
- **批次 2（AccountsModule）**：API 新增 `AccountsModule`，包含 `AccountsController`（账号列表、详情、资料、暂停/恢复、同步、解绑、creator-info、分组 5 方法）与 `OAuthController`（`GET /api/accounts/oauth/:platform/start|callback`），以及 `AccountsService`、`AccountGovernanceService`、`AccountCleanupService`、`OAuthService`、`PlatformTrafficService`；公共层新增 `PlatformGateService`。`packages/accounts` 承载 `platformClientFor`/`checkSavedPlatform`/`creatorFor`/`requestRevocations`，`packages/db` 新增 `queueSync`/`queueDueSync`/`lockAccountOwner`/`removeAccountData`/`siteTraffic`/`accountTraffic`/`missingTraffic`/`queuedPublishJob`/`GovernanceCollectionsService`。OAuth 保持 HMAC state + HttpOnly cookie + 303/JSON 双模式 + 600 秒有效期；`POST /api/accounts/oauth/:platform/start` 不移植（404）。
- **Web 清理（批次 2）**：删除账号与 OAuth 旧 route（10 个 route 文件、14 个 live 方法）及专属 server 模块（accounts、account-governance、account-cleanup、oauth、platform-traffic、governance-collections）；`apps/web/src/server/platform-oauth.ts` 保留为共享 `@tikhub/accounts` 的薄适配器供 SSR 与旧 route 使用；`publish-creator.ts` 改为共享 `creatorFor` 包装；`governance-route.ts` 仅保留媒体集合用途；`serialization.ts` 移除账号序列化导出；Web 不再直接依赖 `@tikhub/platforms`。
- **批次 3（MediaModule）**：API 新增 `MediaModule`，包含 `MediaController`（25 方法）与 `PublishCoversController`（2 方法），承接素材列表/详情/检查、直传与 multipart 上传、重试/完成/取消/预览、缩略图批量签名、文件夹与标签 CRUD、组织/批量移动/批量标签/批量删除、封面预签名/完成共 27 个 live 方法；`packages/db` 新增 `media.ts` 共享 `allocationUsage`/`selectStorageNodeForUpload`/`lockCover`/`assertMediaOwner`，`packages/storage` 新增单数 `createPresignedGetUrl`，`R2Service` 扩展低层 R2 方法。mock-only 的 `PUT /api/media/:id/thumbnail` 不移植（404）。
- **Web 清理（批次 3）**：删除 `apps/web/src/app/api/media/**`（19 个 route 文件）与 `apps/web/src/app/api/publish/covers/**`（2 个 route 文件）及专属 server 模块（media、media-list、media-organization、media-filters、media-reference-cases、media-thumbnail、video-container、multipart、upload-lease、publish-cover、governance-route）与旧测试；`storage.ts` 精简为 tour/admin 适配器，`tour.ts`/`admin/storage.ts`/`publishing.ts`/`publish-target-data.ts` 改从共享包导入；`serialization.ts` 移除 `serializeMedia` 再导出。
- **批次 4（PublishModule）**：API 新增 `PublishModule`，包含 `PublishController`（`GET/POST /api/publish`、`GET/PATCH /api/publish/:id`、`POST /api/publish/:id/cancel|retry`、`GET /api/publish/calendar`、`GET /api/publish/export` 8 个 live 方法）及 `PublishingService`、`PublishSubmitService`、`PublishSchedulingService`、`PublishCalendarService`、`PublishBatchesService`、`PublishGroupsService`、`PublishCreatorService`、`ReportsService`；`packages/db` 新增 `publish.ts` 共享 `ownedTarget`/`toTarget`/`readTarget`/`missingTarget`/`targetConflict`/`expectTarget`/`requireOwnedBatch`，供 API 与尚未迁移的 Web AI 候选共用。`GET /api/publish/export` 保持管理员 `scope=all` 升级、CSV BOM/CRLF、5 次/60 秒限流与 `Retry-After`；`scope=all` 参数仍按旧 `publishExportQuerySchema` strict 校验返回 400（与旧 route 一致）。
- **Web 清理（批次 4）**：删除 `apps/web/src/app/api/publish/**`（6 个 route 文件）与专属 server 模块（publishing、publish-submit、publish-scheduling、publish-calendar、publish-batches、publish-groups、publish-history-response、publish-target-data、publish-target-validation、publish-creator、publish-target-route）及旧测试；AI 候选 route 内联 `userRoute` + `parseJsonBody` 包装；`reports/rows.ts` 仅保留 `videosCsv`/`weeklyCsv`，`serialization.ts` 仅保留 `paginate`；删除未使用的 `jobs.ts`/`resource-owner.ts`。
- **批次 5（OverviewModule）**：API 新增 `OverviewModule`，包含 `OverviewController`（`GET /api/overview`、`GET /api/overview/accounts`、`GET /api/overview/trends`、`GET /api/overview/videos`、`GET /api/overview/videos/export`、`GET /api/overview/weekly-report`、`GET /api/overview/weekly-report/export`、`GET /api/overview/videos/:socialAccountId/:platformVideoId` 8 个 live 方法）及 `OverviewService`、`InsightsService`、`ReportsService`、`CacheService`，以及 `activity`/`dashboard`/`metrics`/`scope`/`supplemental-trends`/`trends`/`videos`/`weekly` 模块；`packages/shared` 新增 `safePlatformUrl` 供 Web 与 API 共用。`GET /api/overview/accounts` 保持管理员专属，其余方法保持 `scope=all` 管理员升级；趋势与作品列表缓存键、TTL（180s/60s）与按 owner 失效语义不变；导出保持 5 次/60 秒限流、`Retry-After`、CSV BOM/CRLF 与 `Content-Disposition`。
- **Web 清理（批次 5）**：删除 `apps/web/src/app/api/overview/**`（8 个 route 文件）与专属 server 模块（overview、insights/activity、dashboard、metrics、overview-cases、scope、supplemental-trends、trends、videos、weekly、reports/csv、rows、limit、lib/overview-metrics）及旧测试；`insights/route.ts` 与 `reports/route.ts` 保留给管理端日志/存储路由（批次 8），`reports/route.ts` 改为直接使用 `@tikhub/shared/server` 的 `csvResponse` 与 `../rate-limit`；`lib/platform-url.ts` 改为再导出共享 `safePlatformUrl`；`reports/csv.test.ts` 迁至 `packages/shared/src/server/reports/csv.test.ts`。
- 代理配置：`experimental.proxyTimeout` 单位为毫秒，设为 `90_000`（Next 默认 30_000）；`experimental.proxyClientMaxBodySize` 设为 `20mb`（Next 默认 10MB），使 API 的 16mb 上限成为权威校验并返回 JSON 错误 envelope。
- 工具链：Node 26.15.0、pnpm 12.29.0、TypeScript 6.0.3、NestJS 11.2.7、Express 5.2.1；Vitest 5.1.2 通过 `unplugin-swc` 仅对 `apps/api/**` 产出装饰器元数据。`biome.json` 对 `apps/api/**` 关闭 `useImportType`，避免把构造注入类改成 `import type` 导致 Nest DI 元数据丢失。
- 批次 0–5 不修改 `deploy/`、`.cnb.yml`、`.cnb/`；API 镜像、compose 服务与 CNB 构建在后续批次按确认方案接入。接入前生产 Compose 尚无 `api` 服务，批次 1–5 迁移的 `/api/*` 路由需要 API 服务运行（本地开发/测试通过 `API_INTERNAL_URL` 指向 `127.0.0.1:3001`）。

### Temporal 执行层

Worker 仅通过 Temporal 执行任务与周期维护，不保留其他执行引擎或回滚开关。

- **唯一账本**：`task_outbox` 是任务状态机与唯一事实来源，Web 只写业务事务与 Outbox，不直接调用 Temporal；Temporal 负责投递、执行、超时、心跳、并发与可观测。
- **复用业务逻辑**：9 种 job handler 与 `claim` / `withLease` / `settle` / `failJob` / `recoverLeases` / `maintain` 原样复用；业务重试、退避、耗尽与 `manual_review` 规则仍由 `failJob` 单点决定。
- **dispatcher-gated 定时发布**：Temporal dispatcher 只对 `status=queued AND dispatchAfter<=now() AND runAt<=now()` 的行启动 workflow（`workflowId = job:<jobId>:<deliveryId>`，`USE_EXISTING` + `ALLOW_DUPLICATE_FAILED_ONLY`）；改期/取消继续走现有数据库事务与 `deliveryId` 代次隔离，不引入 Web→Temporal 双写。
- **周期维护**：Temporal Schedule `tikhub-maintenance` 每 15 秒触发 `maintenanceWorkflow`（overlap `SKIP`），执行 `maintain` 与 `sweepTourAssets`。
- **结果不明不重发**：发布 mutation activity `maximumAttempts: 1`；超时、心跳失败、worker 崩溃或取消由 workflow 的 `reconcileJobActivity` 在租约到期后调用 `failJob(LEASE_EXPIRED)`，结果不明复用 `stopAmbiguousPublication` 转 `manual_review`。
- **构建与部署**：`apps/worker` 构建生成 `dist/workflows.bundle.js`；`deploy/docker-compose.yml` 内置 `temporal`（`temporalio/server`）与一次性 `temporal-admin-tools` 服务，复用现有 PostgreSQL 的 `temporal` / `temporal_visibility` 数据库，仅内网访问、不启用 Elasticsearch、默认不启动 UI；`deploy/install.sh` 在启动 Temporal 前初始化 schema、健康后创建 namespace；`.cnb.yml` 不变。

## 2. 安全、限额与发布底线

- **单管理员**：仅 `admin` 可访问管理页与管理接口，唯一管理员仅经 `/setup` 配合 `SETUP_TOKEN` 创建；管理员固定不绑定个人套餐，不可降级、停用或删除，自身绑定账号、上传文件和发布免查个人套餐额度。
- **密钥加密**：平台令牌/密钥、R2 凭据、OpenAI API Key、SMTP 密码等经 AES-256-GCM（独立随机 IV、`v1:` 前缀）加密落库；管理页已保存密钥只可覆写，永不回显明文。
- **行锁与预占**：普通用户的连接账号数、每日发布数、存储容量和单文件大小均在 PostgreSQL 事务行锁内校验并原子预占；管理员代操作普通用户资源时仍按该用户所属套餐执行，全站 R2 实际容量与平台限额对所有角色生效。
- **运行设置原子保存**：管理员经 `PUT /api/admin/settings/runtime` 保存存储策略与调度设置，按组校验 `expectedUpdatedAt`；任一组版本冲突返回 `409`，本次全部变更和审计一并回滚。
- **发布结果不明**：提交阶段持久化；外部调用结果不明必须进入只读的 `manual_review`（发布结果未确认）状态并提醒用户核对平台账号，禁止自动重发。
- **日志与告警**：管理端「日志中心」严格只读，由 Worker 维护任务按保留期与容量阈值（已恢复告警 50 MB → 15 MB、审计 100 MB → 30 MB、未恢复告警固定 30 天兜底）自动清理。

## 3. Cloudflare R2 存储与免费额度保护

- 仅使用 Cloudflare R2 Standard 私有桶，单账号单桶、多账号轮询（`lastSelectedAt`）。有文件、预占或清理任务时禁止切换账号或桶。
- 对象传/读/删走官方 S3 兼容接口（浏览器 ≥ 16 MiB 启用 Multipart 分片上传，默认 8 MiB，24 小时内可续传）；用量统计走 Cloudflare GraphQL Analytics API。
- Worker 从 R2 读取视频只允许 `Readable` 流或 HTTP `Range` 分片，禁止整文件读入内存。
- 默认以 **90%** 免费额度作为暂停新写入保护线（存储 9 GB、Class A 90 万次、Class B 900 万次）：暂停时保留读取、发布和清理；空间释放或计费周期恢复且其余额度充足时自动恢复轮询。用量统计失败时暂时跳过新分配。

## 4. 平台接入与运维

- 平台授权、发布参数、封面规则和联调边界见[平台接入与验收边界](platform-integration.md)。
- 本地环境变量分层见[环境变量与配置分层](../development/environment.md)，生产安装与排障见[生产部署指南](../deployment/install.md)和[日常运维指南](../deployment/operations.md)。

# 本地开发指南

> 真实 Web、API 和 Worker 需两个独立的 Redis 实例，连接配置见[环境变量](environment.md)。迁移和种子命令只需要 PostgreSQL。

相关文档　[系统架构总览](../architecture/overview.md) · [AGENTS.md](../../AGENTS.md)

排查开发问题时，优先按[参考项目约定](../../AGENTS.md#范围与变更原则)区分页面流程与底层依赖问题。查阅上游源码时，对照本地复现条件、锁文件中的版本和运行配置，确认方案适用后，按[验收规范](../verification/overview.md)验证改动。

## 1. 环境准备与工具链版本锁定

Node.js 与 pnpm 版本以根 [package.json](../../package.json) 的 `engines` 与 `packageManager` 为准。用 Corepack 或 pnpm 安装程序准备清单指定的版本。

包管理使用 pnpm workspace，代码检查与格式化使用 Biome，测试使用 Vitest。依赖和 peer dependency 使用精确版本，启用严格 peer 检查，并提交 `pnpm-lock.yaml`。新增或升级技术栈依赖前，通过 `npm view <包名> peerDependencies` 核对兼容版本。

## 2. 工作区命令

内部包统一使用 `@tikhub/*` 命名空间。Web 现阶段仅维护简体中文（保留 `next-intl` 底座与稳定错误码，暂停英文及语言切换入口），配色遵循 `src/app/globals.css` 主题变量（已放开固定灰度限制）。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

根目录的 `pnpm dev` 只启动 Web，等价于 `pnpm --filter @tikhub/web dev`。该命令先构建内部依赖，再运行 `next dev`，默认监听 `http://localhost:3000`。以下命令构建 Web、API、Worker 和共享包，并运行三种生产入口。

```bash
pnpm build
pnpm --filter @tikhub/web start
# 在另一个终端运行编译后的 API
pnpm --filter @tikhub/api start
# 在另一个终端运行编译后的 Worker
pnpm --filter @tikhub/worker start
```

`pnpm --filter @tikhub/worker dev` 以 `tsx` 监听源码。Worker 从 PostgreSQL 投递 Outbox，经 Temporal 执行，所需配置见[环境变量](environment.md)。开发入口读取仓库根目录的 `.env` 并先构建内部依赖。生产入口直接运行 `node dist/index.js`，需通过进程环境提供配置。

### API 开发与本地代理（批次 0–9）

`apps/api` 是 NestJS 11 业务接口服务。批次 1–9 已承接 AuthModule（`/api/auth/*` 9 个显式子路由、`/api/setup/status|preflight|admin`、`/api/site/status`、`/api/tour/:id`、`/api/client-errors`）、AccountsModule（`/api/accounts`、`/api/accounts/groups*`、`/api/accounts/:id/{details,profile,creator-info,sync}`、`PATCH/DELETE /api/accounts/:id`、`GET /api/accounts/oauth/:platform/{start,callback}`）、MediaModule（`/api/media*` 与 `/api/publish/covers/*` 27 个 live 方法）、PublishModule（`/api/publish`、`/api/publish/:id`、`/api/publish/:id/{cancel,retry}`、`/api/publish/calendar`、`/api/publish/export` 8 个 live 方法）、OverviewModule（`/api/overview`、`/api/overview/accounts`、`/api/overview/trends`、`/api/overview/videos`、`/api/overview/videos/export`、`/api/overview/weekly-report`、`/api/overview/weekly-report/export`、`/api/overview/videos/:socialAccountId/:platformVideoId` 8 个 live 方法）、SettingsModule（`/api/settings/profile`、`/api/settings/password`、`/api/settings/account`、`/api/settings/policies` 5 个 live 方法）、AiModule（`/api/ai/availability`、`/api/ai/generate`、`/api/ai/candidates`、`/api/ai/drafts/candidates` 4 个 live 方法）、AdminModule（`/api/admin/health`、`/api/admin/overview`、`/api/admin/ops/*`、`/api/admin/settings*`、`/api/admin/storage-nodes*`、`/api/admin/users*`、`/api/admin/quota-tiers*`、`/api/admin/tour*` 34 个 live 方法）与 WebhooksModule（`/api/webhooks/tiktok`、`/api/webhooks/youtube/:callbackId` 3 个 live 方法）；Web 不再承载 API route。构建与启动：

```bash
pnpm --filter @tikhub/api build
pnpm --filter @tikhub/api start
# 或构建内部依赖后启动（根脚本）
pnpm dev:api
```

`pnpm dev:api` 先构建 `@tikhub/api` 的 workspace 依赖，再运行 `node --watch dist/main.js`；需要源码监听时，在两个终端分别运行 `pnpm --filter @tikhub/api dev`（`tsc --watch`）与 `pnpm --filter @tikhub/api dev:run`（`node --watch`）。API 读取与 Web 相同的必填环境变量，并额外支持 `API_PORT`（默认 `3001`）、`API_HOST`（默认 `0.0.0.0`，本地可设 `127.0.0.1`）、`API_BODY_LIMIT`（默认 `16mb`）与 `API_DISABLE_BACKGROUND_JOBS`（默认 `false`）；完整清单见[环境变量](environment.md)。

本地同时启动 API 与 Web 时，API 监听 `http://127.0.0.1:3001`，Web 监听 `http://localhost:3000`。`next dev` 的 `fallback` rewrite 默认把 `/api/:path*` 代理到 `http://127.0.0.1:3001`；Web 已无 `app/api` route，批次 1–9 迁移的认证/初装/站点/导览/客户端错误、账号/OAuth、素材/封面、发布/日历、总览/分析/报表、个人设置、AI、管理端/后台监控与 Webhook 全部落到 API。生产构建默认代理到 `http://api:3001`，本地验证生产构建时在构建阶段设置 `API_INTERNAL_URL=http://127.0.0.1:3001`（rewrite 在构建时固化）。代理超时为 `90_000` 毫秒，请求体上限为 `20mb`，API 自身按 `API_BODY_LIMIT` 校验并返回 JSON 错误 envelope。

集成测试启动顺序（批次 1 起）：先执行 `tikhub_it_start` 与 `tikhub_it_reset_dbs`，再启动 API（`API_PORT=3001`，`DATABASE_URL` 可指向任一已迁移测试库），最后执行 `tikhub_it_web_start_all`。Web 服务器就绪检查会请求 `/api/setup/status`，该路径已由 API 提供；API 未启动时 Web 健康检查会因代理连接失败而超时。`apps/api/src/modules/auth/auth.integration.test.ts` 在进程内启动 Nest 应用并使用 `TIKHUB_AUTH_TEST_DATABASE_URL`；`apps/api/src/modules/accounts/accounts.integration.test.ts` 使用 `TIKHUB_OAUTH_TEST_DATABASE_URL` 覆盖账号与 OAuth 14 个 live 方法、mock-only 404、本地平台端点替身与契约断言；`apps/api/src/modules/media/media.integration.test.ts` 使用 `TIKHUB_UPLOAD_TEST_DATABASE_URL`、`storage.integration.test.ts` 使用 `TIKHUB_STORAGE_TEST_DATABASE_URL` 覆盖素材与封面 27 个 live 方法及存储池/multipart 故障；`apps/api/src/modules/publish/publish.integration.test.ts` 使用 `TIKHUB_PUBLISH_TEST_DATABASE_URL` 覆盖发布与日历 8 个 live 方法、导出 CSV/限流、配额与状态机；`apps/api/src/modules/overview/overview.integration.test.ts` 使用 `TIKHUB_INSIGHTS_TEST_DATABASE_URL` 覆盖总览/分析/报表 8 个 live 方法、缓存键/TTL/失效、导出 CSV/限流与管理员边界；`apps/api/src/modules/settings/settings.integration.test.ts` 使用 `TIKHUB_PERSONAL_TEST_DATABASE_URL` 覆盖个人设置 5 个 live 方法、配额/用量/管理员 storageSummary、改密限流、政策同意与删账号清理/会话撤销/YouTube 撤权；`apps/api/src/modules/ai/ai.integration.test.ts` 使用同一 `TIKHUB_PERSONAL_TEST_DATABASE_URL`（与 settings 测试通过 advisory lock 串行）覆盖 AI 4 个 live 方法、本地 OpenAI 协议替身、指标、限流 429 与 Redis 不可用 503；`apps/api/src/modules/admin/admin.integration.test.ts` 使用 `TIKHUB_ADMIN_TEST_DATABASE_URL` 与 `TIKHUB_ADMIN_TEST_ORIGIN`（进程内启动 Nest 应用，覆盖管理端 34 个 live 方法、鉴权/Origin、设置/存储/用户/套餐/导览/告警/日志/监控与本地 S3/SMTP/fetch 替身），`admin-logs.integration.test.ts` 使用同一 admin DB 覆盖日志合并/导出；`apps/api/src/modules/webhooks/webhooks.integration.test.ts` 使用同一 admin DB（进程内启动 Nest 应用，覆盖 TikTok/YouTube 3 个 live 方法、原始 body 验签、事件过滤/去重/recheck、高水位与 request samples，与 API 管理端测试通过 advisory lock 串行），`subscriptions.integration.test.ts` 使用 `TIKHUB_GOVERNANCE_TEST_DATABASE_URL` 覆盖 YouTube 订阅循环（行锁 reserve、PubSubHubbub、platform gate、4 并发与通知投递）。全量集成时 API 3001 使用 `TIKHUB_BUSINESS_TEST_DATABASE_URL` 与 `BETTER_AUTH_URL=http://127.0.0.1:3001`，供 `apps/web/src/server/business.integration.test.ts` 经 Web 代理验证个人设置并清理 fixtures；其余 Web 集成测试通过 `apps/web/src/server/test-auth.ts` 直接调用共享 `@tikhub/auth` 运行时完成登录/会话操作，避免多套件共用单一 API 进程时串库。

### Temporal 开发服务器（可选）

本地启动 Worker 前先启动 Temporal CLI 开发服务器（SQLite 持久化，默认监听 `127.0.0.1:7233`）：

```bash
temporal server start-dev --ip 127.0.0.1 --port 7233 --db-filename /data/tmp/temporal-dev.db --headless
```

去掉 `--headless` 可在 `http://127.0.0.1:8233` 打开 Temporal UI。Temporal CLI 可从 [temporalio/cli releases](https://github.com/temporalio/cli/releases) 获取；`temporal operator cluster health --address 127.0.0.1:7233` 应返回 `SERVING`。

[环境变量样例](../../.env.example) 默认 `TEMPORAL_ADDRESS=127.0.0.1:7233`、`TEMPORAL_NAMESPACE=default`；启动 Worker 前确认 Temporal 开发服务器已运行。开发入口直接加载 `src/temporal/workflows/index.ts`；生产构建会通过 `@temporalio/worker` 的 `bundleWorkflowCode` 在 `apps/worker` 下生成 `dist/workflows.bundle.js`，`pnpm --filter @tikhub/worker build` 会同时完成 TypeScript 编译与 workflow 打包。Worker 启动时会确保周期维护 Schedule `tikhub-maintenance`（每 15 秒，overlap `SKIP`）存在，并保留已有的暂停状态；可用 `temporal schedule toggle --schedule-id tikhub-maintenance --pause` / `--unpause` 暂停或恢复。

Temporal 集成测试需要同时设置 `TIKHUB_WORKER_TEST_DATABASE_URL`、`TIKHUB_REDIS_TEST=1` 与 `TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233`，未设置时自动跳过。测试会基于 `TIKHUB_WORKER_TEST_DATABASE_URL` 创建临时数据库并在结束后删除，不会与共享测试库互相干扰：

```bash
TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233 pnpm exec vitest run apps/worker/src/temporal/temporal.integration.test.ts
```

`@tikhub/shared` 导出平台和核心状态 Schema、稳定错误码、统一响应和分页契约。 `@tikhub/shared/server` 导出加密、日志、进程采样、HTTP 辅助、报表与环境变量校验。`@tikhub/db` 提供 Schema、连接池、迁移与种子；`@tikhub/redis` 提供 Redis 运行时、限流与平台门控；`@tikhub/auth` 提供 Better Auth 运行时、会话、Setup 与邮件；`@tikhub/accounts` 提供账号域共享逻辑（平台 OAuth 客户端、creator-info、YouTube 撤权）；`@tikhub/storage` 提供 R2 低层与分片操作；`@tikhub/ai` 提供 OpenAI 兼容运行时。[`@tikhub/platforms`](../../packages/platforms/src/index.ts) 提供 TikTok 与 YouTube 的授权、发布、指标读取适配器和请求采样入口。工作区依赖边界见 [系统架构总览](../architecture/overview.md)。

### 构建与测试依赖

真实 Worker 通过 PATH 查找 `ffprobe` 和 `ffmpeg`，本地可用 `ffprobe -version` 与 `ffmpeg -version` 检查。Worker 的素材探测、缺失缩略图生成和 YouTube 选帧依赖本机工具。只运行 Web 或 API 无需安装这两个程序。缺少任一程序时相关媒体测试会跳过，不能据此确认媒体处理可用。真实平台联调按[部署配置](../deployment/install.md#4-初装向导与部署后后台配置)准备应用及授权。

安装依赖后，若尚未构建内部包、清理过 `dist` 或修改了平台适配器及其共享依赖，从仓库根目录执行以下命令。

```bash
pnpm --filter '@tikhub/worker^...' run build
pnpm test
```

第一条命令构建 Worker 依赖的内部包；只构建 API 时执行 `pnpm --filter '@tikhub/api...' run build`。[Vitest 配置](../../vitest.config.ts)对共享包、数据库包、认证、账号、存储与 AI 包使用源码别名，[平台](../../packages/platforms/package.json)和 [Redis](../../packages/redis/package.json) 包按各自的运行时入口加载 `dist/index.js`。`apps/api/**` 的测试由 `unplugin-swc` 转换以保留 NestJS 装饰器元数据；其余测试仍由 Vite 默认转换。[Worker 集成测试](../../apps/worker/src/worker.integration.test.ts)在判断跳过条件前会导入运行时模块。即便未设置测试库地址，缺少构建产物也会导致测试文件加载失败。

只构建 Web 时，执行 `pnpm --filter '@tikhub/web...' run build`，一并构建所需的内部包。单独执行 `pnpm --filter @tikhub/web build` 只运行 `next build`。启动生产入口前还需具备对应应用的构建产物。`pnpm test --maxWorkers=2` 同时覆盖 `apps/api` 骨架测试；API 类型检查可单独运行 `pnpm --filter @tikhub/api typecheck`。

## 3. 选择配置

按[环境变量与配置分层](environment.md)核对 Web、API 和 Worker 的共享配置。本地开发与生产入口使用同一套真实认证与服务配置，不提供内存 Mock 模式。

## 4. 本地真实服务联调

Web、API 与 Worker 连接真实 PostgreSQL、双 Redis 与对象存储，页面通过真实 API 读写数据。先按[环境变量样例](../../.env.example)准备 `.env`，再启动服务。

### 启动步骤

将仓库根目录的 [环境变量样例](../../.env.example) 复制为 `.env`，设置 PostgreSQL URL、与浏览器访问地址一致的 `BETTER_AUTH_URL`，以及独立的 `ENCRYPTION_MASTER_KEY`、`BETTER_AUTH_SECRET` 和 `SETUP_TOKEN`。启动两个 Redis 实例，执行[迁移和种子](#drizzle-迁移规范)，再运行 `pnpm dev`，并在另一终端运行 `pnpm dev:api`。浏览器打开 `/setup`，手动输入本机配置的 `SETUP_TOKEN` 进行自检和创建管理员。本地可留空 `CADDY_ADMIN_URL`。

平台回调与发布联调使用测试签名和模拟 Hub。API 的 `YouTubeSubscriptionService` 订阅循环只向 Hub 提交 HTTPS 回调地址，使用 HTTP 本地站点时不会申请订阅；API 同时启动 `AdminMonitorService` 告警扫描，Web 不再启动后台循环（`instrumentation.ts` 已删除）。

SMTP 配置从 `system_settings` 的 `smtp` 域读取。`value_json` 存放 `enabled`、`host`、`port`、`from`、`username`，密码以 `{ "password": "…" }` 加密后存入 `secrets_encrypted`。配置完整时允许邮箱验证与找回密码。可在管理端写入 SMTP 配置，测试可使用 [隔离数据库和本地 SMTP 收件器](../verification/overview.md)。

### 界面设计联调

先读[全局设计规范](../../DESIGN.md)，从[路由](../../apps/web/src/app/)定位页面与共用组件。

验证工作台时使用普通用户视图。总览与数据分析分别访问 `/overview` 和 `/overview?view=analytics`。数据来自真实账号快照、作品指标与发布记录；检查空状态时使用没有账号或没有快照的测试用户，平台筛选无匹配只覆盖一种局部空状态。素材库 `/media` 播放对象存储中的真实视频，封面加载失败时显示视频图标。

验证后台时使用管理员视图，从 `/admin` 进入各分区。按管理端清单检查独立保存、刷新、键盘操作和错误恢复。存储管理、AI、SMTP 与平台检查调用真实外部服务；本地无凭据时展示对应错误，不会回退到示例数据。

按跨页对照表检查计算样式。依次核对[主题变量与全局样式](../../apps/web/src/app/globals.css)、[共享组件](../../apps/web/src/components/shadcn/sections.tsx)、Tailwind 工具类和页面专属样式。浮层要检查实际挂载节点。

## 5. 数据库迁移与对象存储本地调试

### Drizzle 迁移规范

所有表结构变更均须修改 `@tikhub/db` 的 Drizzle Schema，通过 `drizzle-kit` 生成迁移 SQL 并审阅后提交。生成迁移无需数据库连接。

```bash
pnpm db:generate
```

为本地 PostgreSQL 设置 `DATABASE_URL` 后，依次执行迁移和初始种子。种子可以重复执行，已有配置会保留。

```bash
pnpm db:migrate
pnpm db:seed
```

`createDb` 接受 PostgreSQL URL 或 `pg.PoolConfig`，调用方通过 `db.$client.end()` 关闭独立连接池。`getDb` 复用进程内连接池，首次调用可传连接配置或使用 `DATABASE_URL`，并由 `closeDb()` 关闭。池连接统一使用 UTC 会话时区。

### 本地业务联调

R2 节点、OAuth 与 AI 服务由测试数据库配置。管理端可配置真实服务，Vitest 集成夹具也可准备独立测试库和本地 HTTP 替身，操作见 用户业务验收。

联调 Cloudflare R2 时，存储桶需允许站点来源发送 `PUT` 及 `Content-Type`、`If-None-Match` 请求头，分片上传需暴露 `ETag`。授权回调 URI 优先使用已生效站点域名的 HTTPS 来源，未配置域名时使用 `BETTER_AUTH_URL` 的来源，再加上 `/api/accounts/oauth/tiktok/callback` 或 `/api/accounts/oauth/youtube/callback`，须与平台应用登记的地址一致。

## 6. 根工作区质量脚本

按[改动范围选择质量命令](../verification/overview.md)。首次运行 Vitest 前先[构建测试依赖](#构建与测试依赖)。根脚本定义见 [package.json](../../package.json)。

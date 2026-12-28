# 测试与验收入口

本页集中列出质量门禁命令与验证边界；详细断言以测试代码和 `package.json` 脚本为准。

## 1. 常用质量命令

```bash
pnpm run typecheck      # 全库 TypeScript 类型检查
pnpm test               # 全库 Vitest 单元与默认测试（含 apps/api）
pnpm run lint           # Biome 代码检查
pnpm run knip           # 未使用导出与依赖检查
pnpm run docs:check     # 文档索引、体积、路径、脚本与锚点检查
pnpm --filter @tikhub/api build   # API tsc 构建（dist/main.js）
pnpm --filter @tikhub/api typecheck
```

- 纯文档改动：运行 `pnpm run docs:check` 与 `git diff --check`。
- 集成测试需要 PostgreSQL 与双 Redis（Core/Cache），Temporal 集成测试另需 Temporal 开发服务器（`TIKHUB_TEMPORAL_ADDRESS`）；本机可通过 Docker（`postgres:18.3`、`redis:8.2.3-alpine`）与 Temporal CLI 隔离运行。
- 本机测试、构建与缓存目录统一放在 `/data` 下。
- `apps/api` 测试由根 `vitest.config.ts` 的 `unplugin-swc` 插件转换，覆盖 NestJS DI/装饰器元数据、路由、全局过滤器/拦截器/守卫、raw body、流式/多 `Set-Cookie`/303/204、`WebResponseAdapter`、`parseBody`/`queryInput`/`readBoundedBody` 与 API env；`pnpm test --maxWorkers=2` 自动包含。

## 2. 浏览器回归脚本（真实模式）

在根目录 [package.json](../../package.json) 中已封装以下 Playwright 回归脚本：

- `pnpm run test:storage:browser`
- `pnpm run test:settings:browser`
- `pnpm run test:pagination:browser`
- `pnpm run test:publish-groups:browser`
- `pnpm run test:csp:browser`

脚本通过 [browser-harness.mjs](../../scripts/browser-harness.mjs) 使用真实账号登录，运行前需准备隔离测试库与真实 Web 服务（`NODE_ENV=production` 或真实认证配置），并设置以下环境变量：

- 普通用户：`TIKHUB_BROWSER_EMAIL`、`TIKHUB_BROWSER_PASSWORD`
- 管理员：`TIKHUB_BROWSER_ADMIN_EMAIL`、`TIKHUB_BROWSER_ADMIN_PASSWORD`
- 发布账号：`TIKHUB_BROWSER_ACCOUNT_USERNAME`（默认 `jamieframes`）
- 存储脚本：`TIKHUB_BROWSER_R2_ACCOUNT_ID`、`TIKHUB_BROWSER_R2_BUCKET`、`TIKHUB_BROWSER_R2_ACCESS_KEY_ID`、`TIKHUB_BROWSER_R2_SECRET_ACCESS_KEY`、`TIKHUB_BROWSER_R2_ANALYTICS_TOKEN`（真实隔离 R2 测试桶）

先通过真实 `/setup` 与注册流程创建管理员和普通用户，再运行 `pnpm run test:browser:fixtures`（[browser-fixtures.mjs](../../scripts/browser-fixtures.mjs)）向隔离测试库写入发布账号、存储节点与分页作品快照（脚本拒绝非测试库）。`check-storage-browser.mjs` 的权限、CORS 与计费周期失败场景通过 Playwright 路由拦截模拟；其余流程调用真实接口。无真实 R2 凭据时，以 `admin.integration.test.ts`、`r2-preflight.test.ts` 与 `storage.integration.test.ts` 作为替代验证。

脚本未覆盖的界面改动，按桌面端 **1920 × 1080**、主题配色、简体中文、键盘焦点与控制台无报错人工复核。

## 3. 批次 0 工具链与代理 spike 结论

- **NestJS 11.2.7 + TypeScript 6.0.3 + Node 26.15.0 ESM**：`tsc -p tsconfig.build.json` 构建 `dist/main.js`，`node dist/main.js` 可启动并响应；NestJS CJS 包通过 Node ESM 互操作加载正常，无需回退 CJS。
- **Vitest 装饰器元数据**：`unplugin-swc` 2.0.0 + `@swc/core` 1.16.32 仅对 `apps/api/**` 启用，`emitDecoratorMetadata` 生效，Nest 按构造参数类型注入成功；`biome.json` 对 `apps/api/**` 关闭 `useImportType`，避免 `tsc` 产物 `design:paramtypes` 退化为 `Function`/`Object`。
- **Knip**：`knip.json` 增加 `apps/api` entry `src/main.ts` 后无 NestJS 装饰器/依赖误报；`@public` 未使用。
- **fresh clone typecheck**：`next.config.ts` 顶层不能加载依赖未构建 workspace 包的模块；`securityHeaders` 改为在 `headers()` 内动态导入 `security-headers.mjs`，保持 `tourPolicy` 单一实现（`@tikhub/shared`），fresh clone 无 `dist` 时 `pnpm install --frozen-lockfile && pnpm run typecheck` 通过。
- **Next 代理**：临时 API spike 路由（不提交）验证 raw body、多 `Set-Cookie`、303、Range 200/206/416、HEAD、CSV BOM/CRLF、`X-Tikhub-Client-IP`/`Origin`/`Cookie`/`Accept` 透传、错误 envelope、安全头（tour CSP、auth/setup/oauth `no-referrer`）、30 并发 keep-alive、客户端断开取消流与 35 秒流式响应；现有 `app/api/**` route 优先命中。
- **rewrite 阶段修正**：Next `afterFiles` 在动态路由之前匹配，会遮蔽 `/api/auth/[...all]` 等现有动态 route（集成测试复现 `/api/auth/sign-in/email` 被转发到 API）；改用 `fallback` 后静态与动态 route 均优先命中，仅未匹配的 `/api/*` 落到 API。集成测试需同时启动 API（未匹配路径如 `/api/setup/mock-state` 由 API 返回 404 envelope）；由于 `tikhub_it_up` 使用 `next start` 读取构建产物，需先以 `API_INTERNAL_URL=http://127.0.0.1:3001 pnpm --filter @tikhub/web build` 构建 Web，再启动集成环境与 API。批次 1 起 Web 就绪检查 `/api/setup/status` 已由 API 提供，需先启动 API 3001 再执行 `tikhub_it_web_start_all`。
- **代理配置修正**：`experimental.proxyTimeout` 单位为毫秒，`90` 会在约 90ms 断开流式响应，实际设为 `90_000`；`experimental.proxyClientMaxBodySize` 默认 10MB，超过会截断/断连，设为 `20mb` 后 12MB/16MB 原样到达 API，17MB 由 API 返回 `VALIDATION_ERROR` 400 JSON envelope。
- **Host 行为**：Next 代理把 `x-forwarded-host` 设为原始 `Host`，并把上游 `Host` 改为目标地址；API `WebResponseAdapter` 优先用 `x-forwarded-host` 归一化 `host`，`authOrigin`/`client-errors` 逻辑不变。`x-forwarded-proto` 由上游（Caddy/客户端）透传；`x-tikhub-next` 不经过 `/api`（`proxy.ts` matcher 排除），API 不依赖该头。
- **方法不匹配**：Nest/Express 默认返回 404 `NOT_FOUND` envelope，Next 原 route 为 405 + `Allow`；批次 1 未新增路由方法表中间件，保留为已知差异（未知 auth 子路径与 `POST /api/setup/mock-state` 均返回 404 `NOT_FOUND`）。
- **回退结论**：Next `fallback` 代理满足当前硬要求，保持默认方案；Caddy `/api/*` 直连继续作为可选二期，不在批次 0–1 修改 `deploy/`。

## 4. 批次 1 验收记录（AuthModule：8 个 live 方法）

- **迁移范围**：`GET/POST /api/auth/[...all]`（展开为 `config`、`get-session`、`reset-password/:token`、`verify-email`、`sign-up/email`、`sign-in/email`、`request-password-reset`、`reset-password`、`sign-out` 9 个显式子路由）、`GET /api/setup/status`、`GET /api/setup/preflight`、`POST /api/setup/admin`、`GET /api/site/status`、`GET /api/tour/:id`、`POST /api/client-errors`；`POST /api/setup/mock-state` 不移植（404）。
- **API 集成测试**：`apps/api/src/modules/auth/auth.integration.test.ts` 在进程内启动 Nest 应用，覆盖初装令牌/事务/并发/清理、注册/登录/退出/验证/重置密码、SMTP 收件器、限流 429、站点公告 `no-store`、client-errors、tour 200/206/416/HEAD/CSP、cookie 属性、`Referrer-Policy`、`Cache-Control`，以及 `/`、`/privacy`、`/terms`、`/setup`、`/overview`、`/admin` 页面重定向与登录态。
- **单元测试**：`AccessGuard`（user/admin/scope=all/待同意/Origin 顺序）、`RateLimitService`、`ClientErrorsService`（含 503）、`WebResponseAdapter`/`ApiExceptionFilter`/`ApiResponseInterceptor`（`apps/api/src/app.test.ts`）、`packages/auth` 的 setup/setup-token、`packages/storage` 的 `tourRange`/`deliverTourFile`。
- **Web 集成测试**：`auth.integration.test.ts` 迁入 `apps/api`；`site-availability`、`business`、`insights`、`personal-settings`、`admin` 通过 `test-auth.ts` 直接调用共享 `@tikhub/auth` 运行时完成登录/会话操作，避免多套件共用单一 API 进程时串库。
- **Temporal 集成**：25 个用例通过；修正测试夹具 `publish_records.quota_utc_date` 与 `scheduled_at` 的 UTC 日期一致性（跨 UTC 午夜时未来排期会触发 `publish_records_quota_utc_date_check`）。
- **代理验证**：以 `API_INTERNAL_URL=http://127.0.0.1:3001` 构建 Web，API 3001 + Web 3101 验证 `/api/setup/status`、`/api/auth/config`、`/api/site/status`、`/api/client-errors`、`/api/tour/:id`（Range/HEAD/CSP）、`Set-Cookie`、`Referrer-Policy` 与 `Cache-Control` 经 Next `fallback` rewrite 原样透传。
- **浏览器实测**：1920×1080 简体中文真实模式，`/setup` 创建管理员 → 登录 → 退出 → 忘记密码页 → 公开页 `/`、`/privacy`、`/terms` → 六个业务页（`/overview`、`/accounts`、`/publish`、`/media`、`/calendar`、`/settings`）与 `/admin` 控制台；控制台无新增错误（仅保留基线已知的 `Overview.unlimited` 缺失 key）。
- **已知差异/未验边界**：方法不匹配仍为 404；`deploy/`、`.cnb.yml`、`.cnb/` 未修改，生产 Compose 无 `api` 服务；真实 R2/SMTP/TikTok/YouTube/OpenAI 未联调，tour 使用本地 S3 替身。

## 5. 批次 2 验收记录（AccountsModule：14 个 live 方法）

- **迁移范围**：`GET /api/accounts`、`GET /api/accounts/groups`、`POST /api/accounts/groups`、`GET/PATCH/DELETE /api/accounts/groups/:id`、`GET /api/accounts/:id/details`、`PATCH /api/accounts/:id/profile`、`PATCH/DELETE /api/accounts/:id`、`POST /api/accounts/:id/sync`、`GET /api/accounts/:id/creator-info`、`GET /api/accounts/oauth/:platform/start`、`GET /api/accounts/oauth/:platform/callback`；`POST /api/accounts/oauth/:platform/start` 不移植（404）。
- **API 集成测试**：`apps/api/src/modules/accounts/accounts.integration.test.ts` 在进程内启动 Nest 应用并使用 `TIKHUB_OAUTH_TEST_DATABASE_URL`，覆盖鉴权/管理员 `scope=all`/待同意政策/Origin、账号列表与流量/搜索/分组过滤、分组分页与重名、资料编辑与暂停/恢复及审计、详情与发布摘要、同步冷却与状态校验、解绑清理/YouTube 撤权、creator-info 刷新与错误映射、OAuth start 303/JSON/名额/配置缺失、YouTube 与 TikTok 回调成功/失败/撤权待处理/名额上限/重连；平台端点使用本地 fetch 替身，断言 schema、`Cache-Control`、`Referrer-Policy`、`Set-Cookie`、303 Location 与错误 envelope。
- **Web 集成测试**：`business`、`governance`、`insights`、`youtube-revocation` 与 `auth` 移除对旧 Web 账号/OAuth 路由的依赖，账号与 OAuth 断言迁入 API 集成测试。
- **代理验证**：以 `API_INTERNAL_URL=http://127.0.0.1:3001` 构建 Web，Web 3101 + API 3001 对比代理与直连的状态码、响应头、`Set-Cookie`、303 Location、错误 envelope 与同步冷却 429；Next 代理仅额外追加 `Vary: Accept-Encoding`，`Set-Cookie` 与安全头原样透传。
- **浏览器实测**：1920×1080 简体中文真实模式，`/setup` 创建管理员 → `/accounts` 卡片/列表视图、详情抽屉、资料编辑、暂停/恢复、同步、分组 CRUD、OAuth YouTube 跳转、OAuth TikTok 配置缺失 400、解绑临时账号；0 控制台错误、0 页面错误、0 失败请求、0 非预期 4xx/5xx（OAuth 配置缺失的预期 400 单独记录；Next 预取 RSC 的 `ERR_ABORTED` 单独计数）。
- **已知差异/未验边界**：mock-only `POST` 返回 404；方法不匹配仍为 404 而非 405；OAuth start 失败时账号页不显示可见错误文案（基线 `BusinessError` 对无 `title`/`retry` 的非 `UNAUTHORIZED` 错误返回空，本次未改前端交互，仅验证 400 响应与不跳转）；真实 R2 与真实 TikTok/YouTube OAuth 未联调（使用本地 fetch 替身）；`deploy/`、`.cnb.yml`、`.cnb/` 未修改。

## 6. 批次 3 验收记录（MediaModule：27 个 live 方法）

- **迁移范围**：`GET/POST /api/media*` 与 `/api/publish/covers/*` 共 27 个 live 方法（素材列表/详情/检查、直传与 multipart 上传、重试/完成/取消/预览、缩略图批量签名、文件夹与标签 CRUD、组织/批量移动/批量标签/批量删除、封面预签名/完成）；mock-only 的 `PUT /api/media/:id/thumbnail` 不移植（404）。
- **API 集成测试**：`apps/api/src/modules/media/media.integration.test.ts` 使用 `TIKHUB_UPLOAD_TEST_DATABASE_URL`（11 个场景，覆盖 27 方法、mock-only 404、契约/审计/配额/封面/清理）；`storage.integration.test.ts` 使用 `TIKHUB_STORAGE_TEST_DATABASE_URL`（19 个场景，覆盖存储池与 multipart 故障）；单元测试 `media-thumbnail.test.ts`、`video-container.test.ts`、`media-bulk-delete.test.ts`。
- **Web 集成测试**：`business`、`governance`、`publish-targets`、`site-availability`、`web-errors` 移除已迁移媒体 route 的断言/调用，媒体断言迁入 API 集成测试；`governance.integration.test.ts` 保留 publication history 的 `blocked` 媒体行与 owner 范围断言。
- **代理验证**：Web 3101 → API 3001 共 25 项通过（`proxy-verify.json`），覆盖错误 envelope、文件夹/标签 CRUD、presign/complete、缩略图签名、body 边界与登录限流。
- **浏览器实测**：1920×1080 简体中文真实模式，`/media` 空态、上传、搜索、网格/列表、详情、删除、批量删除与 `/publish` 上传/选择已有素材共 9 步通过；0 非预期控制台/页面错误、0 失败请求（Next 预取 `ERR_ABORTED` 单独计数）。
- **已知差异/未验边界**：mock-only `PUT /api/media/:id/thumbnail` 返回 404；方法不匹配仍为 404 而非 405；≥16MiB multipart 续传、重试上传、文件夹/标签/组织/批量移动/批量标签、自定义封面独立端点无前端入口或未在浏览器触发，由 API 集成与代理验证覆盖；真实 R2 未联调（使用本地 S3 fixture）；`deploy/`、`.cnb.yml`、`.cnb/` 未修改。

## 7. 批次 4 验收记录（PublishModule：8 个 live 方法）

- **迁移范围**：`GET/POST /api/publish`、`GET/PATCH /api/publish/:id`、`POST /api/publish/:id/cancel`、`POST /api/publish/:id/retry`、`GET /api/publish/calendar`、`GET /api/publish/export` 共 8 个 live 方法；`GET /api/publish/export` 保持管理员 `scope=all` 升级、CSV BOM/CRLF、5 次/60 秒限流与 `Retry-After`，`scope=all` 参数仍按旧 `publishExportQuerySchema` strict 校验返回 400（与旧 route 一致）。
- **API 集成测试**：`apps/api/src/modules/publish/publish.integration.test.ts` 使用 `TIKHUB_PUBLISH_TEST_DATABASE_URL`（24 个场景，含 `history-cases.ts`、`publish-creator-cases.ts`），覆盖鉴权/管理员 `scope=all`/待同意政策/Origin、列表/详情/提交/改期/编辑/取消/重试、日历筛选与分页、导出 CSV 与限流、配额/状态机/错误 envelope；单元测试 `publish-scheduling.test.ts`、`publish-target-validation.test.ts`。
- **Web 集成测试**：`business`、`governance`、`insights` 移除已迁移发布 route 的断言/调用，发布断言迁入 API 集成测试；`insights.integration.test.ts` 导出测试改为 `videos` + `weekly` 两报告（6 请求 5 成功 + 1 次 429，61 秒后重试 200）。
- **契约对照**：删除旧 route 前对比旧 Web route 与 API 的 8 个方法、错误 envelope 与导出限流（5×200 + 429），证据 `~/.capy/artifacts/captain-captain/logs/batch4-browser/contract-comparison.json`；JSON `Content-Type` 归一化，CSV 头/BOM/字节一致。
- **代理验证**：Web 3101 → API 3001 共 13 项通过（`proxy-verify.json`），覆盖 401/400/403/404 错误 envelope、list/get/calendar、导出 CSV（200，BOM/头/字节一致）、导出限流（代理/直连均 5×200 + 429，429 头/体一致）与 submit/reschedule/cancel/retry 写操作（独立资源或归一化 batchId/id/时间戳，全部 200 且直连 GET 校验）。
- **浏览器实测**：1920×1080 简体中文真实模式，7 步通过：登录 → `/publish` 提交排期 → `/media` 发布历史显示新记录与分页 3→1 → `/calendar` 分页与账号筛选 → 取消排期 → 改期（PATCH 200 version 2）。0 控制台/页面错误、0 真实失败请求、0 非预期 4xx/5xx；26 个 Next 预取/导航 `ERR_ABORTED` 单独记录。基线 UI 无重试入口，重试由 API 集成与代理验证覆盖。
- **已知差异/未验边界**：JSON `Content-Type` 字符集差异；方法不匹配仍为 404；真实 R2 与平台发布联调未做（本地 S3 fixture 与平台 fetch 替身）；`/publish` 编辑已有记录与重试 UI 基线无入口；`deploy/`、`.cnb.yml`、`.cnb/` 未修改。

## 8. 批次 5 验收记录（OverviewModule：8 个 live 方法）

- **迁移范围**：`/api/overview`、`/accounts`、`/trends`、`/videos`、`/videos/export`、`/weekly-report`、`/weekly-report/export`、`/videos/:socialAccountId/:platformVideoId`；`accounts` 管理员专属，其余保持 `scope=all` 管理员升级；缓存键/TTL（180s/60s）/owner 失效与导出 5 次/60 秒限流、`Retry-After`、CSV BOM/CRLF 不变。
- **测试与验证**：API `overview.integration.test.ts` 21 场景 + 单元 10；契约对照 37/37；代理验证 36 用例 + 限流；浏览器实测覆盖 `/overview` 与 `/overview?view=analytics`。已知差异：JSON `Content-Type` 字符集、方法不匹配 404、缓存键顺序；真实 R2/平台未联调。

## 9. 批次 6 验收记录（SettingsModule：5 个 live 方法）

- 迁移范围：`GET/PATCH /api/settings/profile`、`POST /api/settings/password`、`DELETE /api/settings/account`、`POST /api/settings/policies`；契约对照 20/20、代理验证 23/23 与浏览器实测见[批次 6 验收记录](batch6.md)。全量集成 129/688 通过。

## 10. 批次 7 验收记录（AiModule）

- 验收见[批次 7 验收记录](batch7.md)。

## 11. 批次 8 验收记录（AdminModule：34 个 live 方法）

- 迁移范围：`/api/admin/health`、`overview`、`ops/*`、`settings*`、`storage-nodes*`、`users*`、`quota-tiers*`、`tour*` 共 34 个 live 方法；mock-only `PUT /api/admin/tour/:id` 不移植（404）；旧 route 无 `GET /api/admin/ops/alerts/subscriptions/:alertType`。
- 测试：API 单测 13 文件/44 用例；API 集成 `admin.integration.test.ts` 37 + `admin-logs.integration.test.ts` 3；Web `governance`/`site-availability`/`webhook` 各 1；全量集成 133 文件/705 用例通过。
- 代理验证 42/42（34 方法、tour 200/206/416/HEAD/404、401/403/400、CSV、429 + `Retry-After`）；浏览器实测 10/10（1920×1080 简体中文，6 张截图）；证据 `~/.capy/artifacts/captain-captain/logs/batch8-browser/`。见[批次 8 验收记录](batch8.md)。

## 12. 批次 9 验收记录（WebhooksModule：3 个 live 方法）

- 迁移范围：`POST /api/webhooks/tiktok`、`GET/POST /api/webhooks/youtube/:callbackId`；原始 body 验签（TikTok 64KiB/±300s、YouTube 128KiB/Atom/高水位/recheck）、200 空体/204/`Cache-Control: no-store`、错误 envelope 与 `TIKTOK_WEBHOOK_MODE`/`YOUTUBE_WEBHOOK_MODE` 不变；`YouTubeSubscriptionService` 60s 循环迁入 API；修复批次 8 `AdminMonitorService` 守卫顺序。
- 测试与验证：API 单测 6 文件/11 用例；API 集成 `webhooks.integration.test.ts` 2 + `subscriptions.integration.test.ts` 1；全量集成 136 文件/709 用例通过；契约对照 15/15、代理验证 15/15、浏览器回归 7/7；清理证明见[批次 9 验收记录](batch9.md)。

## 13. 验收边界

- 单元测试与集成测试中的故障模拟不等价于生产验收。
- **真实外部服务必须单独验收**：TikTok / YouTube OAuth 与发布权限、公网 Webhook 回调、Cloudflare R2 真实配额与分片上传、OpenAI 兼容接口、SMTP 发信、ffprobe/FFmpeg 生产镜像与大视频峰值内存。
- 交付时明确列出改动文件、已验证项、未验证边界与跳过原因。

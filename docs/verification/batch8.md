# 批次 8 验收记录（AdminModule：34 个 live 方法）

本页记录架构拆分批次 8（管理端与后台监控）的迁移范围、测试、代理验证、浏览器实测与未验边界；质量门禁命令与验收边界见[测试与验收入口](overview.md)。

## 迁移范围

`apps/api` 新增 `AdminModule`，承接管理端与后台监控 34 个 live 方法；旧 `apps/web/src/app/api/admin/**`（26 个 route 文件）与 `apps/web/src/server/admin/**`、`insights/**`、`reports/**` 已删除。旧 route 中不存在 `GET /api/admin/ops/alerts/subscriptions/:alertType`，仅保留 `PUT`；mock-only 的 `PUT /api/admin/tour/:id` 不移植（404）。所有方法均要求管理员鉴权（`@RequireAdmin()`；未登录 401、非管理员 403、Origin 校验 403）。API 集成测试覆盖全部 34 个方法；浏览器实测覆盖 health/overview/users/quota-tiers/storage-nodes/logs/export/settings/alerts/tour 预览；代理验证覆盖全部方法（见下文）。

| 方法/路径                                            | API 控制器方法                              | 契约/状态/错误/headers/限流                                                                                            |
| ---------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/health`                              | `AdminHealthController.health`              | 200 `adminHealthSchema`；`private, no-store`；安全头                                                                   |
| `GET /api/admin/overview`                            | `AdminOverviewController.overview`          | 200 `adminOverviewSchema`；`private, no-store`                                                                         |
| `GET /api/admin/ops/alerts/subscriptions`            | `AdminOpsController.listAlertSubscriptions` | 200 `alertSubscriptionsSchema`；默认阈值/冷却                                                                          |
| `PUT /api/admin/ops/alerts/subscriptions/:alertType` | `AdminOpsController.saveAlertSubscription`  | 200 `alertSubscriptionSchema`；非法类型 400；审计                                                                      |
| `GET /api/admin/ops/jobs`                            | `AdminOpsController.jobs`                   | 200 分页任务；`jobsQuerySchema`                                                                                        |
| `GET /api/admin/ops/logs`                            | `AdminOpsController.logsList`               | 200 `adminLogsResultSchema`；合并 audit/alert/platform/job/web                                                         |
| `GET /api/admin/ops/logs/export`                     | `AdminOpsController.logsExport`             | 200 `text/csv; charset=utf-8`、`attachment; filename="admin-logs.csv"`、BOM/CRLF；5 次/60 秒，超限 429 + `Retry-After` |
| `GET /api/admin/ops/metrics/platforms`               | `AdminOpsController.platformMetrics`        | 200 `platformMetricsSchema`；缓存                                                                                      |
| `GET /api/admin/ops/metrics/storage`                 | `AdminOpsController.storageMetrics`         | 200 `storageMetricsResultSchema`；`storageMetricsQuerySchema`                                                          |
| `GET /api/admin/quota-tiers`                         | `AdminUsersController.listTiers`            | 200 套餐列表                                                                                                           |
| `POST /api/admin/quota-tiers`                        | `AdminUsersController.createTier`           | 200 `adminQuotaTierSchema`；校验/默认套餐保护；审计                                                                    |
| `PATCH /api/admin/quota-tiers/:id`                   | `AdminUsersController.updateTier`           | 200；404/409/400；审计                                                                                                 |
| `DELETE /api/admin/quota-tiers/:id`                  | `AdminUsersController.deleteTier`           | 200 `null`；默认/在用保护；审计                                                                                        |
| `GET /api/admin/users`                               | `AdminUsersController.list`                 | 200 分页用户；筛选/排序                                                                                                |
| `PATCH /api/admin/users/:id`                         | `AdminUsersController.update`               | 200 用户；不可改管理员；审计                                                                                           |
| `DELETE /api/admin/users/:id`                        | `AdminUsersController.remove`               | 200 `null`；清理/缓存失效/YouTube 撤权；不可删管理员                                                                   |
| `GET /api/admin/settings`                            | `AdminSettingsController.get`               | 200 `adminSettingsSchema`；凭据不回显；`invalidGroups`                                                                 |
| `PUT /api/admin/settings/:domain`                    | `AdminSettingsController.save`              | 200；版本冲突 409；校验 400；site 同步 Caddy；审计                                                                     |
| `POST /api/admin/settings/ai/models`                 | `AdminSettingsController.aiModels`          | 200 模型列表；未配置/上游错误映射                                                                                      |
| `POST /api/admin/settings/ai/test`                   | `AdminSettingsController.aiTest`            | 200 测试结果；错误脱敏                                                                                                 |
| `POST /api/admin/settings/platform/check`            | `AdminSettingsController.platformCheck`     | 200 检查结果；平台错误映射                                                                                             |
| `POST /api/admin/settings/smtp/test`                 | `AdminSettingsController.smtpTest`          | 200/错误映射；不泄露密码                                                                                               |
| `GET /api/admin/storage-nodes`                       | `AdminStorageController.list`               | 200 节点列表；凭据不回显                                                                                               |
| `POST /api/admin/storage-nodes`                      | `AdminStorageController.create`             | 200；预检失败/重复账号/校验错误；审计                                                                                  |
| `PATCH /api/admin/storage-nodes/:id`                 | `AdminStorageController.update`             | 200；凭据/桶变更需预检；审计                                                                                           |
| `DELETE /api/admin/storage-nodes/:id`                | `AdminStorageController.remove`             | 200 `null`；有文件/预占阻止；审计                                                                                      |
| `POST /api/admin/storage-nodes/:id/sync`             | `AdminStorageController.sync`               | 202 `{taskId}`；冷却 409；不可用 400；审计                                                                             |
| `POST /api/admin/storage-nodes/:id/test`             | `AdminStorageController.test`               | 200 预检结果；404/错误映射                                                                                             |
| `POST /api/admin/storage-nodes/preflight`            | `AdminStorageController.preflightCheck`     | 200 `storagePreflightResultSchema`；CORS/周期/预算                                                                     |
| `POST /api/admin/storage-nodes/recalibrate`          | `AdminStorageController.recalibrate`        | 200 `null`；审计                                                                                                       |
| `GET /api/admin/tour`                                | `AdminTourController.get`                   | 200 `tourSchema`                                                                                                       |
| `POST /api/admin/tour`                               | `AdminTourController.reserve`               | 200 `{id,url}` 预签名；校验 400；审计                                                                                  |
| `PUT /api/admin/tour`                                | `AdminTourController.save`                  | 200 `tourSchema`；版本冲突 409；对象校验；审计                                                                         |
| `GET /api/admin/tour/:id`                            | `AdminTourController.preview`               | 200/206/416/HEAD；`Content-Range`、`Accept-Ranges`、`tourPolicy` CSP、`private, no-store`；404                         |

## 测试

- API 单元测试 13 个文件 / 44 个用例：`apps/api/src/modules/admin/{gateway,alert-delivery,r2-preflight,ops,admin-tour,settings-credentials,admin-settings-ai,admin-logs-export,admin-settings-web-errors,admin-monitor}.test.ts`、`packages/storage/src/preflight.test.ts`、`packages/db/src/admin-audit.test.ts`、`packages/db/src/web-errors.test.ts`。
- API 集成测试：`apps/api/src/modules/admin/admin.integration.test.ts` 37 个用例（进程内启动 Nest 应用，覆盖 34 个方法、鉴权/Origin、设置全量/保存/runtime/site→Caddy/冲突/凭据加密不回显/AI/SMTP/平台检查、存储 CRUD/preflight/test/sync 202/recalibrate、用户/套餐 CRUD/管理员保护/删除清理与缓存失效、tour 预览 Range/CSP/审计、tour POST/PUT、告警订阅、request samples、monitor 逻辑、site_availability、YouTube 撤权、metrics/logs、public site/metadata 页面、governance 指标/日志）；`apps/api/src/modules/admin/admin-logs.integration.test.ts` 3 个用例。
- Web 测试：`apps/web/src/server/governance.integration.test.ts` 保留 `subscriptionCases` 1 个用例；`site-availability.integration.test.ts` 保留 session lifecycle 1 个用例；新增 `webhook.integration.test.ts` 1 个用例（admin DB + Web 3101 + advisory lock 串行）。旧 `admin`/`logs`/`insights`/`governance` 管理端/`site-availability` 管理端/`youtube-revocation` 断言迁入 API 集成测试。
- 全量集成：`source /data/tools/integration-env.sh && TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233 pnpm test --maxWorkers=2`，133 个文件 / 705 个用例全部通过（79.80s）。运行条件：API 3001 使用 `TIKHUB_BUSINESS_TEST_DATABASE_URL` + `BETTER_AUTH_URL=http://127.0.0.1:3001` + `API_DISABLE_BACKGROUND_JOBS=true`，Temporal dev server 7233，Web 3101–3106。
- 质量门禁：`pnpm run lint`、`pnpm run typecheck`、`pnpm run knip`、`pnpm run docs:check` 均通过；`pnpm --filter "./packages/*" run build`、`pnpm --filter @tikhub/api build`、`API_INTERNAL_URL=http://127.0.0.1:3001 pnpm --filter @tikhub/web build`、`pnpm --filter @tikhub/worker build` 均通过；Web 构建路由仅剩 `/api/webhooks/tiktok`、`/api/webhooks/youtube/[callbackId]`。

## 代理验证

Web 3101 → API 3001 对比 42 个用例全部通过（`~/.capy/artifacts/captain-captain/logs/batch8-browser/proxy-verify.json`）：34 个方法的状态码、headers、JSON 形状/错误 envelope、CSV 字节、tour 200/206/416/HEAD 与 404、未登录 401、错误 Origin 403、非法告警类型 400，以及导出 5×200 + 第 6 次 429（`Retry-After: 60`，代理/直连 body 一致）。Range 验证使用本地 HTTPS S3 替身（临时 hosts 映射 + `NODE_TLS_REJECT_UNAUTHORIZED=0`，仅测试进程；验证后已恢复 hosts 并停止替身）。AI/SMTP/平台检查/存储预检/存储测试的成功路径由 API 集成测试的本地替身覆盖；代理验证对这些方法使用校验错误或缺失 ID 对比错误 envelope。

## 浏览器实测

1920×1080 简体中文真实模式，Web 3101 + API 3001（admin DB，`BETTER_AUTH_URL=http://127.0.0.1:3101`，`API_DISABLE_BACKGROUND_JOBS=true`）：10/10 检查通过，6 张截图；证据 `~/.capy/artifacts/captain-captain/logs/batch8-browser/browser-test.json`。

- `/login` 登录 → `/admin`；用户管理显示 `browser-user@example.test`，套餐管理抽屉显示默认套餐；健康/总览/用户/套餐接口均 200。
- 存储管理显示 `Browser Node`；行操作「立即同步」返回 202 并显示「已受理，任务 …」；「校准已用容量」返回 200 并显示「已校准存储节点的用量。」。
- 日志中心加载 audit/alert/platform/job/web 五类日志；「导出 CSV」返回 200 `text/csv`、`attachment; filename="admin-logs.csv"`，CSV 有表头与数据行。
- 系统设置切换「允许公开注册」并保存，`PUT /api/admin/settings/auth` 200，显示「变更已保存。」；告警订阅切换「任务队列积压」并保存，`PUT /api/admin/ops/alerts/subscriptions/queue_backlog` 200，显示「订阅已保存。」。
- 导览预览渲染种子屏幕（`alt="首页"`）；因无真实 R2 凭据，图片请求 `/api/admin/tour/<id>` 由 Playwright 路由返回 1×1 PNG（`tourImageIntercepts=1`），`GET /api/admin/tour` 200；真实 R2 未联调。
- 0 控制台错误、0 页面错误、0 失败请求、0 非预期 4xx/5xx；Next 预取 RSC 的 `ERR_ABORTED` 单独计入 `ignoredPrefetchAborts`。健康条显示「服务异常」是因为测试环境未启动 Worker（`API_DISABLE_BACKGROUND_JOBS=true`），健康接口本身 200。

## 已知差异与未验边界

- JSON `Content-Type` 为 `application/json; charset=utf-8`（旧 Next route 为 `application/json`）；方法不匹配仍返回 404（旧 Next 405 + `Allow`），未新增 405 中间件。
- 真实 Cloudflare R2、Caddy、TikTok/YouTube 平台接口、SMTP、OpenAI 兼容接口未联调；分别使用本地 S3/SMTP/fetch 替身或测试 fixture 覆盖，不能用替身结果代替生产验收。
- 浏览器导览预览图片使用 Playwright 路由替身；真实 R2 对象读取与 Range 由 API 集成测试和代理验证的本地 S3 替身覆盖。
- 未单独运行旧 Web route 与新 API 的双进程契约对照（旧 route 已删除）；契约由迁移后的 API 集成测试、Web 集成测试与代理对照覆盖。
- `deploy/`、`.cnb.yml`、`.cnb/` 未修改；生产 Compose 尚无 `api` 服务，接入前管理端接口需 API 服务运行。

## Postiz 参考

参考版本 **Postiz v2.31.0**（commit `fac8de3eda2c79babfba1e962f0e4730479120e7`，`/data/workspace/postiz`）。实际阅读并对照：

- `/data/workspace/postiz/apps/backend/src/api/routes/admin.controller.ts`：`AdminController.assertSuperAdmin`、`listErrors`、`listPlatforms`、`getStats`（`GET /admin/errors`、`/admin/errors/platforms`、`/admin/stats`；非 superadmin 返回 400 `Unauthorized`）。差异：Postiz 管理端只有错误与统计，本站保留用户/套餐/存储/任务/日志中心/告警/审计/系统设置/导览等完整管理端；鉴权改为本站单管理员 `RequireAdmin`/`AccessGuard`，错误统一为 `{ ok:false, error:{ code, message, details? } }`。
- `/data/workspace/postiz/apps/backend/src/api/routes/monitor.controller.ts`：`MonitorController.getMessagesGroup` 返回静态队列健康文案；本站 `AdminHealthController`/`AdminMonitorService` 实际探测 PostgreSQL、Worker 心跳、Redis Core/Cache、Caddy、派发延迟与告警，并保留后台监控定时器。
- `/data/workspace/postiz/apps/backend/src/services/auth/super.admin.guard.ts`：`SuperAdminGuard.canActivate` 基于组织 superadmin API 权限；本站为单管理员模型，不引入多租户/组织。
- `/data/workspace/postiz/apps/backend/src/api/routes/settings.controller.ts`：团队、shortlink、auto-link-preview；本站 `AdminSettingsController` 保留站点/注册/调度/存储策略/平台/AI/SMTP/站点可用性/公开联系/导览等域，并增加版本冲突与凭据加密不回显。
- `/data/workspace/postiz/libraries/nestjs-libraries/src/database/prisma/admin-stats/admin-stats.service.ts` 与 `/data/workspace/postiz/libraries/nestjs-libraries/src/database/prisma/errors/errors.service.ts`：`AdminStatsService.getStats`/`getOrgActivity`、`ErrorsService.listErrors`/`listPlatforms` 仅做仓储转发；本站 `AdminMetricsService`/`AdminLogsService` 复用共享 `packages/db` 查询与 `youtubeWebhookMetrics`，并保留日志合并、CSV 导出与限流。

## 清理证明

- 集成容器 `tikhub-it-pg`、`tikhub-it-redis-core`、`tikhub-it-redis-cache` 已由 `tikhub_it_down` 移除（镜像保留）；API 3001、Web 3101–3106、Temporal dev server 与本地 S3 替身均已停止。
- 临时 hosts 映射已恢复为原始 `/etc/hosts`；`/data/tmp/batch8-browser`、`/data/tmp/api-batch8*.log`、`/data/tmp/temporal-batch8.*`、`/data/tmp/batch8-full-test.log` 已删除。
- 清理后复查：系统盘可用 5.0 GiB（预留 2 GiB）、数据盘可用 7.2 GiB（预留 3 GiB）、可用内存 6.2 GiB（预留 2 GiB）。

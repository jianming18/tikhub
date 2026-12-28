# 批次 9 验收记录（WebhooksModule：3 个 live 方法）

本页记录架构拆分批次 9（Webhook 与 YouTube 订阅循环）的迁移范围、测试、契约对照、代理验证、浏览器回归、清理证明与未验边界；质量门禁命令与验收边界见[测试与验收入口](overview.md)。

## 迁移范围

`apps/api` 新增 `WebhooksModule`，承接最后 3 个 live 方法：`POST /api/webhooks/tiktok`、`GET /api/webhooks/youtube/:callbackId`、`POST /api/webhooks/youtube/:callbackId`。控制器为 `WebhooksController`（`@Public()` + 服务验签），服务为 `TikTokWebhookService`、`YouTubeCallbackService`、`YouTubeSubscriptionService`、`WebhookMonitorService`、`YouTubeAtomService`，复用 `RequestSamplesService`。原始请求体由全局 `express.raw` 保留，控制器经 `WebResponseAdapter` 构造标准 `Request` 并调用共享 `readBoundedBody` 校验 64KiB/128KiB 上限。

| 方法/路径                                | 旧 route             | API 控制器方法                     | 鉴权                                                            | 契约/状态/错误/headers                                                                                                                                                                                           |
| ---------------------------------------- | -------------------- | ---------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/webhooks/tiktok`              | 旧 Web route（已删） | `WebhooksController.tiktokWebhook` | `@Public()` + TikTok-Signature HMAC-SHA256（±300s、client_key） | raw ≤64KiB；200 空体 `Cache-Control: no-store`；403 `FORBIDDEN`（验签/时间窗/client_key）、400 `VALIDATION_ERROR`（body/JSON/content）、500 `INTERNAL_ERROR`；事件过滤/去重/recheck 最多一次唤醒 queued poll job |
| `GET /api/webhooks/youtube/:callbackId`  | 旧 Web route（已删） | `WebhooksController.youtubeVerify` | `@Public()` + callbackId/待确认订阅/query 校验                  | 200 `text/plain; charset=utf-8` challenge 或 204；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；403 `FORBIDDEN`、400 `VALIDATION_ERROR`                                                          |
| `POST /api/webhooks/youtube/:callbackId` | 同上                 | `WebhooksController.youtubeNotify` | `@Public()` + `X-Hub-Signature` HMAC（sha1/256/384/512）        | raw ≤128KiB；Atom `latestUpdate` 解析；高水位/recheck `queueSync`；204 空体 + 同上 headers；403/400/500                                                                                                          |

`YouTubeSubscriptionService` 由 API 生命周期启动：`onApplicationBootstrap` 先检查 `NODE_ENV=test`/`API_DISABLE_BACKGROUND_JOBS=true`（不读取 env），再在 `getYouTubeWebhookMode() === "off"` 时跳过；否则 2 秒后启动 `maintainSubscriptions` 60 秒循环，`onApplicationShutdown` 清理定时器。循环复刻旧 Web 行为：行锁 reserve（`for update skip locked`）、PubSubHubbub subscribe、`PlatformGateService.forPlatform("youtube")("hub_subscribe")`、4 并发、失败仅记录告警日志。单实例假设（compose 默认 1 个 api 容器）。

同时修复批次 8 遗留缺陷：`AdminMonitorService.onApplicationBootstrap` 在调用 `getApiEnv()` 前先检查 `backgroundJobsDisabled()`（`NODE_ENV=test` 或 `API_DISABLE_BACKGROUND_JOBS=true`），保留 `getApiEnv()` 之后的原有判断；无集成 env 的单测不再因 `EnvironmentValidationError` 失败。

## 测试

- API 单元测试：`apps/api/src/modules/webhooks/{webhook-monitor,webhook-body,youtube-atom,youtube-subscription,youtube-subscription.guard,youtube-callback}.test.ts` 6 文件 / 11 用例；`apps/api/src/modules/admin/admin-monitor.guard.test.ts` 1 用例；`packages/auth/src/policy-record.test.ts` 3 用例与 `setup-token.test.ts` 新增 2 用例；`packages/shared/src/server/http.test.ts` 6 用例。
- API 集成测试：`apps/api/src/modules/webhooks/webhooks.integration.test.ts` 2 用例（admin DB + advisory lock，进程内 Nest 应用，覆盖 TikTok/YouTube 3 个 HTTP 方法、原始 body 验签、事件过滤/去重/recheck、高水位、headers/错误 envelope、request samples）；`subscriptions.integration.test.ts` 1 用例（governance DB，覆盖订阅 reserve/续订/验证/通知/高水位/queueSync/撤权）。
- 全量集成：`source /data/tools/integration-env.sh && TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233 pnpm test --maxWorkers=2`，待填（基线 133 文件 / 705 用例）。
- 质量门禁：`pnpm run lint`、`pnpm run typecheck`、`pnpm run knip`、`pnpm run docs:check`、`pnpm --filter "./packages/*" run build`、`pnpm --filter @tikhub/api build`、`API_INTERNAL_URL=http://127.0.0.1:3001 pnpm --filter @tikhub/web build`、`pnpm --filter @tikhub/worker build` 待填。

## 契约对照

删除旧 Web route 前，以旧 Web 3101 route 与新 API 3001 对同一请求逐项比较状态码、关键 headers 与 body（JSON 归一化 `Content-Type` 字符集）：15/15 一致（TikTok 有效/无效签名/错误 client_key/非法 content/超限/不支持事件；YouTube GET 非法 topic/非法 query/challenge/重放；POST 无效签名/非法 XML/超限/有效/重复）。证据：`~/.capy/artifacts/captain-captain/logs/batch9-browser/contract-comparison.json`。

## 代理验证

待填：Web 3101（`API_INTERNAL_URL=http://127.0.0.1:3001`，旧 route 已删）与直连 API 3001 对比 3 个方法的状态码、headers、错误 envelope 与原始 body 验签，证据 `proxy-verify.json`。

## 浏览器回归

webhook 无前端页面。1920×1080 简体中文真实模式，Web 3101 + API 3001：登录 → `/overview` → `/publish` 页面加载正常，0 新增控制台错误/失败请求；`instrumentation.ts` 删除后 Web 无后台循环残留（待填实测结果与证据）。

## 清理证明

- Web `app/api` 目录不存在；Web `instrumentation.ts` 不存在；`apps/web/src/server` 仅剩页面适配与 Web 集成测试辅助。
- 删除 Web `tiktok-webhook.ts`、`youtube/**`、`webhook-monitor.ts`、`webhook-cases.ts`、`platform-oauth.ts`、`platform-gate.ts`、`mailer.ts`、`policy-record.ts`、`http.ts`、`web-errors.ts` 及对应旧测试；`rg` 无残留引用；`knip` 通过。
- `apps/web/next.config.ts` 仅保留页面 headers 与 `/api` rewrite；`apps/web/package.json` 移除 `@tikhub/accounts`、`saxes`（`saxes` 移至 `apps/api`）；`pnpm-lock.yaml` 同步。
- 集成容器、API/Web/Temporal 进程与临时文件清理结果待填。

## 已知差异与未验边界

- JSON `Content-Type` 为 `application/json; charset=utf-8`（旧 Next route 为 `application/json`）；方法不匹配仍返回 404（旧 Next 405 + `Allow`）。
- 超过全局 `API_BODY_LIMIT`（默认 16mb）的 webhook body 由 body-parser 映射为 `VALIDATION_ERROR` 400 `"Invalid form submission"`（旧 route 为 `"Invalid webhook payload"`/`"Invalid YouTube notification"`）；64KiB/128KiB 边界内行为一致。
- 真实 TikTok/YouTube PubSubHubbub 回调与平台接口未联调；使用本地签名与 fetch 替身覆盖，不能用替身结果代替生产验收。
- `deploy/`、`.cnb.yml`、`.cnb/` 未修改；生产 Compose 尚无 `api` 服务。

## Postiz 参考

参考版本 **Postiz v2.31.0**（commit `fac8de3eda2c79babfba1e962f0e4730479120e7`，`/data/workspace/postiz`）。实际阅读并对照：

- `/data/workspace/postiz/apps/backend/src/api/routes/public.controller.ts`：`PublicController` 的 `verifyAutomationWebhook`/`automationWebhook` 使用 `req.rawBody` 验签、解析失败 400、处理失败 500 让平台重投；本站保留既有 TikTok/YouTube 签名协议、64/128KiB 上限、事件过滤/去重/recheck 与高水位语义，不照搬 automation 逻辑。
- `/data/workspace/postiz/apps/backend/src/main.ts`：`start` 使用 `rawBody: true` 与路由级 `raw({ type: "*/*", limit: "5mb" })`；本站采用全局 `bodyParser: false` + `express.raw({ type: "*/*", limit: API_BODY_LIMIT })`，在控制器内用共享 `readBoundedBody` 保留精确上限与错误码。
- `/data/workspace/postiz/libraries/nestjs-libraries/src/dtos/webhooks/webhook.url.validator.ts` 与 `ssrf.safe.dispatcher.ts`：出站 webhook URL 校验与固定 DNS 的 SSRF 防护；本站无用户配置出站 webhook 功能，入站回调不涉及出站 SSRF，未引入该模块。
- `/data/workspace/postiz/apps/backend/src/api/routes/webhooks.controller.ts`：用户出站 webhook CRUD；本站无对应功能，不扩范围。
- 差异原因：Postiz 无 TikTok/YouTube 入站回调与 YouTube PubSubHubbub 订阅循环；本站按既有 Web 实现逐项迁移并保持契约，不新增功能。

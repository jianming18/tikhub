# 后端参考项目

按故障环节查上游测试，对照本地调用链，用原场景复测。本站依赖与职责见[系统架构](../architecture/overview.md)。

## 页面查询与运营监控

按[全局设计规范](../../DESIGN.md)选择参考，再核对输入、失败范围和恢复动作。下列源码用于比较实现与测试。采用前须核对本站语言、数据模型与部署条件。

| 场景           | 上游源码或说明                                                                                                                                                                                                                                                                                        | 可借鉴的部分与适用条件                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 官网与工作台   | [Next.js](https://github.com/vercel/next.js)、[本站公开服务](../../apps/web/src/server/public-site.ts)、[会话入口](../../apps/web/src/server/page-session.ts)                                                                                                                                         | 区分公开内容、登录态和角色。私有响应不能作为公开站点内容复用                                   |
| 总览和分析     | [Dub 查询分组](https://github.com/dubinc/dub/blob/d491d094ff6d0285916338ce9df27a21690df4e8/apps/web/lib/analytics/get-analytics.ts)、[Umami 查询校验](https://github.com/umami-software/umami/blob/71b7be542490e6b7b342e4cf6873af592fbc1833/src/app/api/websites/%5BwebsiteId%5D/analytics-schema.ts) | 复用筛选条件，区分总数、趋势与排行。本站按账号归属、快照覆盖和平台能力计算                     |
| 同期和导出     | [Umami 统计路由](https://github.com/umami-software/umami/blob/71b7be542490e6b7b342e4cf6873af592fbc1833/src/app/api/websites/%5BwebsiteId%5D/stats/route.ts)、[PostHog 查询](https://posthog.com/docs/api/queries)                                                                                     | 研究权限、比较区间与查询参数组织。沿用共享 Zod 契约和固定查询范围                              |
| 模块局部失败   | [Grafana 查询响应](https://github.com/grafana/grafana-plugin-sdk-go/blob/main/backend/data.go)                                                                                                                                                                                                        | 参考每项查询分别携带结果与错误的做法。本站继续使用稳定业务错误码，权限失败不能降级为空数据     |
| 日历与改期     | [Cal.diy 时区测试](https://github.com/calcom/cal.diy/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/apps/web/test/lib/getSchedule/futureLimit.timezone.test.ts)                                                                                                                                        | 复用跨日与非整点时区的测试思路，排期资格与 UTC 发布限额由本站校验                              |
| 素材检索       | [Immich 素材查询](https://github.com/immich-app/immich/blob/531fc4a9eaafc193670130e91f83e325e6382114/server/src/repositories/asset.repository.ts)                                                                                                                                                     | 研究过滤和时间分组。按本人素材范围核对总数、分页和详情                                         |
| 登录会话       | [Midday](https://github.com/midday-ai/midday)、[Better Auth]                                                                                                                                                                                                                                          | 研究登录会话管理。撤销后核对 PostgreSQL 和 Redis                                               |
| 管理配置与审计 | [Supabase](https://github.com/supabase/supabase)、[Infisical 审计服务](https://github.com/Infisical/infisical/blob/70868f0ba8687d2ffeb0dcca657a7f6b9b787a98/backend/src/ee/services/audit-log/audit-log-service.ts)                                                                                   | 对照服务状态、查询前鉴权和事件过滤。沿用单管理员模型，日志与导出均脱敏                         |
| 告警           | [Alertmanager 分组与抑制](https://prometheus.io/docs/alerting/latest/alertmanager/)、[事件分发源码](https://github.com/prometheus/alertmanager/blob/a7725e6b846fbc4be201091264c3e3114ce8c98c/dispatch/dispatch.go)                                                                                    | 可评估关联通知的合并，保留每条原始故障、恢复与投递结果                                         |
| 日志流与排查   | [Grafana Loki]、[SigNoz]                                                                                                                                                                                                                                                                              | 借鉴按来源标签统一混排日志流、只读时间窗筛选与结构化详情。本站不引入 ClickHouse 或全套 OTel 栈 |
| 批量提交与任务 | [Trigger.dev 幂等测试](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/test/engine/triggerTask.idempotency.test.ts)、[Temporal Workflow ID 复用](https://docs.temporal.io/workflow-execution/workflowid-runid)                                 | 用并发提交、重复投递和回写失败验证幂等。任务去重不能证明外部平台没有接收作品                   |

## 认证与平台接入

| 排查场景               | 优先参考                                              | 重点查看                                                       |
| ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| 本站邮箱认证与用户管理 | [Better Auth]                                         | 注册、密码重置、封禁与会话撤销，核对旧会话缓存失效             |
| 平台账号授权           | [Nango]、[postiz-app]                                 | 发布与同步同时刷新令牌、刷新后持久化失败、撤权与临时异常的区分 |
| TikTok 发布            | [TikTok Content Posting API]、[postiz-app]、[mixpost] | 创作者权限复查、上传初始化、发布状态查询                       |
| YouTube 发布           | [YouTube API Samples]、[可续传上传协议]               | 上传会话中断后查询已接收范围，核对退避条件和作品 ID            |
| 平台数据同步           | [postiz-app]、[Google API Node.js Client]             | 对照指标口径核对账号和作品数据，Google SDK 仅用于 YouTube      |
| 平台回调               | [Standard Webhooks]                                   | 对照本站回调处理检查原始请求体验签、重放和重复事件处理         |

平台账号授权与本站登录分开排查。上传示例和通用 Webhook 规范只提供流程参考，字段、签名和权限以[各平台官方协议](../architecture/platform-integration.md)为准。

## 任务与存储

管理端套餐可对照 [Zod 跨字段校验](https://zod.dev/api?id=refinements)与 [Drizzle 数据库约束](https://orm.drizzle.team/docs/indexes-constraints)。部分更新的并发校验见套餐接口。

| 排查场景         | 优先参考                                                                                                          | 重点查看                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 排期与发布       | [postiz-app]、[mixpost]、[Temporal]、[Social Media Poster]                                                        | 延迟任务、Worker 并发、发布与令牌刷新任务的协调                                                                      |
| 事务 Outbox      | [Transaction Outbox]、[Temporal]                                                                                  | 对照 [Tikhub 投递逻辑](../../apps/worker/src/temporal/dispatcher.ts)检查部分入队、租约到期、入队后回写失败与重复消费 |
| 失败任务诊断     | [Temporal UI]、[Temporal]                                                                                         | 任务状态、失败原因与重试记录                                                                                         |
| 素材探测与封面   | [Immich] 的[媒体处理服务](https://github.com/immich-app/immich/blob/main/server/src/services/media.service.ts)    | 素材流选择、缩略图提取、异常输入与资源清理                                                                           |
| S3 分片直传      | [uppy]、[Supabase Storage]                                                                                        | 浏览器重试、已上传分片核对、取消上传和过期预占回收                                                                   |
| 存储池与对象清理 | [Supabase Storage] 的[存储适配器](https://github.com/supabase/storage/blob/master/src/storage/backend/adapter.ts) | Range 读取、对象元数据、终止分片上传与删除失败处理                                                                   |

- [Transaction Outbox] 的 Java 实现可用于研究事务提交后的恢复。Tikhub 按事务与 Temporal 投递边界处理重复投递。平台可能已接受作品时，按发布状态机进入发布结果未确认的只读状态，禁止自动重发。
- Tikhub 使用预签名 URL 直传，未接入 tus 服务端。[tus-node-server] 仅供研究续传偏移量校验。Worker 处理素材时保留流式或分片读取方式。

## 响应性能与缓存

| 场景 / 规范         | 上游参考                                                          | 可借鉴的部分与适用条件                                                                                                                 |
| ------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 性能规范 | [supabase/agent-skills](https://github.com/supabase/agent-skills) | `supabase-postgres-best-practices` 覆盖慢查询与索引、连接池管理、表结构与分区、锁竞争、分页/批处理减少往返及 `pg_stat_statements` 诊断 |
| 多级缓存与按需失效  | [dubinc/dub](https://github.com/dubinc/dub)                       | 进程内 LRU → Redis → 数据库的多级缓存链路，以及高频聚合结果的短周期缓存与失效策略                                                      |
| 客户端重试收敛      | [supabase/supabase](https://github.com/supabase/supabase)         | 配合前端 QueryClient（`apps/web/src/components/layout/query-provider.tsx`）对 4xx（非 429）错误不重试，避免后端异常被重试放大          |

[Better Auth]: https://github.com/better-auth/better-auth
[Nango]: https://github.com/NangoHQ/nango
[postiz-app]: https://github.com/gitroomhq/postiz-app
[mixpost]: https://github.com/inovector/mixpost
[TikTok Content Posting API]: https://developers.tiktok.com/docs/en/content-posting-api-get-started
[YouTube API Samples]: https://github.com/youtube/api-samples/blob/master/python/upload_video.py
[可续传上传协议]: https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
[Google API Node.js Client]: https://github.com/googleapis/google-api-nodejs-client
[Standard Webhooks]: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
[Temporal]: https://docs.temporal.io/develop/typescript/
[Temporal UI]: https://docs.temporal.io/web-ui
[Social Media Poster]: https://github.com/EbaAdisu/social-media-poster
[Transaction Outbox]: https://github.com/gruelbox/transaction-outbox
[Immich]: https://github.com/immich-app/immich
[uppy]: https://github.com/transloadit/uppy
[Supabase Storage]: https://github.com/supabase/storage
[tus-node-server]: https://github.com/tus/tus-node-server
[Grafana Loki]: https://github.com/grafana/loki
[SigNoz]: https://github.com/SigNoz/signoz

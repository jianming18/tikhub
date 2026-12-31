# 前端参考项目

按页面查交互，依据 [DESIGN.md](../../DESIGN.md) 和[前端规范](../../apps/web/AGENTS.md)判断适用性。已装依赖见 [Web 依赖声明](../../apps/web/package.json)。

## 全站视觉参考

按[全局设计规范](../../DESIGN.md)确定参考项目，确认显示范围与操作结果。参考项目中的颜色、字体、登录方式和外部服务不随样例引入。

## 页面与交互

| 页面与本站示例 | 借鉴的交互                                                                                                                 | 在本站核对                                                                                                                                                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 首页           | [Linear] 的标题层次、[Dub] 的预览与主入口                                                                                  | 无演示时收回空间，注册状态未知时保留重试                                                                                                                                                                                                                                       |
| 政策与异常页   | 沿用公开页壳，参考 [Outline] 的长文阅读宽度                                                                                | 章节定位、撤权入口、长网址与错误返回                                                                                                                                                                                                                                           |
| 认证与初装     | [Midday] 的单列布局与表单错误提示模式                                                                                      | 只保留邮箱路径，区分字段错误、整体失败与初装检查                                                                                                                                                                                                                               |
| 工作台         | [Linear] 的导航层级与 [Midday] 的留白                                                                                      | 折叠、抽屉与键盘焦点，借鉴 [Supabase] 的表格边界                                                                                                                                                                                                                               |
| 总览           | 股票行情式当日逐分钟涨跌大屏（TradingView Lightweight Charts 5.4.0）；[Dub Analytics] 的范围与指标对齐，[Umami] 的简洁趋势 | 首次加载与无数据按空数据正常渲染（「—」与空图表），不使用骨架屏；分时涨跌幅 + 成交量柱 + 悬停指标浮层（仅总播放量、较上一分钟新增、涨跌百分比）；分钟值为展示层估算并标注，整点边界与平台小计为真实值，横轴 00:00–24:00 每小时刻度；虚拟跳动不改真实值，尊重减弱动效；整点刷新 |
| 分析           | [Dub Analytics] 的排行与 [Umami 筛选](https://docs.umami.is/docs/filters)                                                  | 切换范围后检查单位、指标不可用、同期与导出条件                                                                                                                                                                                                                                 |
| 发布           | [Postiz] 的账号与预览联动，[Mixpost] 的文案分区                                                                            | 独立覆写、目标切换、批量范围和部分成功                                                                                                                                                                                                                                         |
| 日历           | [Mixpost] 的事件摘要、[Cal.com] 的时区与选时                                                                               | 锁定视口高度的月历网格内铺开排期卡片，改期通过弹窗和键盘操作                                                                                                                                                                                                                   |
| 素材           | [Immich] 的网格多选与 [Postiz] 的选材入口                                                                                  | 区分查看、勾选、发布，保留上传控制和失败恢复                                                                                                                                                                                                                                   |
| 账号           | [Postiz] 的平台身份、[Plane] 的列表工具栏                                                                                  | 状态筛选与全量摘要分开，授权和同步能同时辨认                                                                                                                                                                                                                                   |
| 设置           | [Linear] 的字段分区、[Midday] 的保存反馈                                                                                   | 单页独立卡片、昵称保存反馈、使用限额与修改密码                                                                                                                                                                                                                                 |
| 网站管理       | [Supabase] 的服务状态与 [Plane] 的对象详情                                                                                 | 核对用户、运营、存储、配置区的横滚与独立反馈                                                                                                                                                                                                                                   |
| 用户管理       | 分页选择交互参考与 [Better Auth] 的用户操作                                                                                | 明确选中用户和影响范围，封禁与删除分别确认，管理员受保护；套餐限额可对照 [Dub] / [Supabase]，计费周期仅在未来引入商业化时再看 Lago / Polar                                                                                                                                     |
| 任务管理       | [Trigger.dev] 的[任务筛选](https://trigger.dev/changelog/v3-run-filters)                                                   | 区分队列重试、清理重试与结果未确认只读提示                                                                                                                                                                                                                                     |
| 告警与审计     | [Grafana] 的事件状态、[Plane] 的筛选与详情                                                                                 | 告警恢复和通知投递单独显示。审计按操作人与对象核对                                                                                                                                                                                                                             |
| 日志中心       | [Grafana Loki] 的标签筛选时间流、[SigNoz] 的日志详情与统一观测                                                             | 统一混排事件与来源标签，点行看结构化详情。实时队列状态与耗时单独展示，不混入日志计数                                                                                                                                                                                           |

### 管理页交互参考

以下公开示例和固定提交用于核对交互，未在外部控制台做登录后的可用性测试。

- [Linear 导航与页头设计](https://linear.app/now/how-we-redesigned-the-linear-ui)将筛选项放在当前视图的页头。本站总览和设置共用一级导航，局部操作跟随对象。
- [Plane 快速查看](https://docs.plane.so/introduction/tutorials/create-work-items)及[对象定位源码](https://github.com/makeplane/plane/blob/e843d2bbccd9ae80f81623a2f3fe6106912b0ac2/apps/web/components/issues/peek-overview/root.tsx)将详情对象与列表选择分开管理。本站用户和日志沿用抽屉，分别绑定勾选项、当前详情和危险操作的确认目标。
- [Umami 筛选](https://docs.umami.is/docs/filters)、[指标栏源码](https://github.com/umami-software/umami/blob/71b7be542490e6b7b342e4cf6873af592fbc1833/src/app/%28main%29/websites/%5BwebsiteId%5D/WebsiteMetricsBar.tsx)及[Dub 分析界面](https://dub.co/blog/introducing-new-analytics)将生效条件与指标集中展示。本站区分全站与平台口径，平台筛选只影响对应指标。
- [Supabase Storage 浏览器](https://supabase.com/blog/supabase-storage)及[行菜单源码](https://github.com/supabase/supabase/blob/880b3075cb6ae6239bb448753b9c34e0dbff7d9e/apps/studio/components/interfaces/Storage/StorageExplorer/FileExplorerRowContextMenu.tsx)按文件对象组织操作。本站用表格横向比较存储节点预算，通过可见的“更多”按钮支持鼠标和键盘操作。
- [Trigger.dev 运行筛选示例](https://trigger.dev/changelog/v3-run-filters)及[已用条件源码](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/components/runs/v3/RunFilters.tsx#L479-L571)将筛选入口、已用条件和全部清除分开。本站用户与任务列表沿用已有条件，任务复核与队列处置各自独立。
- [Grafana 告警历史](https://grafana.com/docs/grafana/latest/alerting/monitor-status/view-alert-state-history/)按对象、状态和时间追踪事件。本站管理端保留未恢复告警入口，日志分别显示恢复与投递结果。
- [Infisical 服务分组示例](https://infisical.com/videos/secrets-management-infisical)按服务组织配置。本站只显示凭据是否已保存，测试、重置和覆写确认均限定在当前服务。
- [Supabase SMTP 表单](https://github.com/supabase/supabase/blob/880b3075cb6ae6239bb448753b9c34e0dbff7d9e/apps/studio/components/interfaces/Auth/SmtpForm/SmtpForm.tsx)按发件信息与服务商分组，隐藏已存密码。[Plane 邮件表单](https://github.com/makeplane/plane/blob/e843d2bbccd9ae80f81623a2f3fe6106912b0ac2/apps/admin/app/%28all%29/%28dashboard%29/email/email-config-form.tsx)分开保存和测试，[AI 表单](https://github.com/makeplane/plane/blob/e843d2bbccd9ae80f81623a2f3fe6106912b0ac2/apps/admin/app/%28all%29/%28dashboard%29/ai/form.tsx)集中编辑模型与密钥。本站外部服务允许停用时提前配置，保留兼容接口与协议选择，SMTP 传输方式由端口与用户名决定。

### 专项排查

公开页可用 [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) 比较品牌层级。设计层级确定后，可对照 [shadcn/ui] 的组件组合，[Plausible] 的统计说明，[Strapi] 的媒体详情和 [Directus] 的配置表单。素材库空态可参考 [Strapi 示例](https://docs.strapi.io/cms/features/media-library)。上传看 [Uppy]，日历交互看 [FullCalendar]，账号撤销看 [Better Auth]，任务与队列状态看 [Temporal UI]。这些示例的安装与版本以本站依赖声明为准。

## 网站响应与性能

| 场景 / 规范        | 上游参考                                                                                                                                                                 | 可借鉴的部分与适用条件                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React 全站性能规范 | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills)                                                                                                  | `vercel-react-best-practices` 按优先级覆盖消除请求瀑布（`Promise.all` / Suspense）、打包瘦身与按需加载、服务端组件边界与减少无效重渲染                                                   |
| 路由与分层缓存     | [Next.js Optimizing](https://nextjs.org/docs/app/building-your-application/optimizing)、[Next.js Caching](https://nextjs.org/docs/app/building-your-application/caching) | 官方路由预取、代码分片、字体/脚本/图片加载策略，以及服务端与客户端多层缓存机制                                                                                                           |
| 极速导航样板       | [ethanniser/NextFaster](https://github.com/ethanniser/NextFaster)                                                                                                        | 自定义预取时机、静态壳与动态内容流式加载，用于优化页面切换体感                                                                                                                           |
| 请求瀑布与页签预取 | [TanStack Query 瀑布流指南](https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls)                                                            | 悬停/聚焦并行 `prefetchQuery` 与顶层并发 `useQuery`，避免父组件等首个请求返回才挂载子请求；结合 [Supabase] Studio `query-client.ts` 的全局 1 分钟 `staleTime` 与 4xx（非 429）不重试策略 |
| 重渲染排查         | [aidenybai/react-scan](https://github.com/aidenybai/react-scan)                                                                                                          | 开发期高亮多余或级联重渲染，快速定位交互卡顿组件                                                                                                                                         |

## 组件与业务边界

- **网站管理**　配置提交时保持整体禁用（`fieldset disabled`）与首个错误字段聚焦。抽屉由直达链接打开时，检查关闭后的焦点落点。比例图对照纵轴范围和接口的数值单位。

- **通用组件**　基础组件统一放在 `apps/web/src/components/shadcn/`（基于 Tailwind v4 与 Radix UI），复用 `src/app/globals.css` 主题变量与简体中文文案。分析图表保留指标不可用断线与真实零值。
- **总览涨跌大屏图表**　唯一新增图表库 `lightweight-charts@5.4.0`（Apache-2.0，精确版本），仅用于 `apps/web/src/components/overview/` 的分时涨跌幅（BaselineSeries）与逐分钟新增（HistogramSeries）；分钟值为显示层估算并标注，整点边界为真实值，横轴 00:00–24:00 每小时刻度（ADR 0018）；关闭库默认的外链署名（`layout.attributionLogo: false`），其余交互默认行为不变；其余分析与管理图表继续使用 `recharts`。
- **复杂表格**　当前表格直接使用本站封装的 Tailwind 表格与分页组件；引入外部表格库前须确认依赖边界，并区分服务端总数和当前页记录。
- **发布日历（外部参考，当前未安装）**　当前仅保留锁定视口高度的月历网格视图（未安装 `@fullcalendar/react` 或 `@dnd-kit/core`）。对照 [Mixpost]、[Postiz] 的月历卡片与可折叠账号栏作交互参考；格内直接铺开全部发布目标并支持内部滚动，改期通过弹窗和键盘完成。
- **浏览器上传（外部参考，当前未安装）**　当前未安装 `@uppy/core` / `@uppy/aws-s3`。参考 [Uppy S3 插件](https://uppy.io/docs/aws-s3/)的分片与重试接口仅作思路参考；实际沿用本站 R2 预签名直传流程，由后端负责容量预占、签名和完成确认。

[shadcn/ui]: https://ui.shadcn.com/
[Better Auth]: https://github.com/better-auth/better-auth
[Temporal UI]: https://docs.temporal.io/web-ui
[Linear]: https://linear.app/now/how-we-redesigned-the-linear-ui
[Dub]: https://dub.co/
[Dub Analytics]: https://dub.co/analytics
[Supabase]: https://supabase.com/
[Grafana]: https://github.com/grafana/grafana
[Postiz]: https://github.com/gitroomhq/postiz-app
[midday]: https://github.com/midday-ai/midday
[mixpost]: https://github.com/inovector/mixpost
[uppy]: https://github.com/transloadit/uppy
[Umami]: https://github.com/umami-software/umami
[Plausible]: https://github.com/plausible/analytics
[FullCalendar]: https://github.com/fullcalendar/fullcalendar
[Cal.com]: https://cal.com/
[Immich]: https://github.com/immich-app/immich
[Strapi]: https://github.com/strapi/strapi
[Directus]: https://github.com/directus/directus
[Trigger.dev]: https://github.com/triggerdotdev/trigger.dev
[Plane]: https://github.com/makeplane/plane
[Outline]: https://github.com/outline/outline
[Grafana Loki]: https://github.com/grafana/loki
[SigNoz]: https://github.com/SigNoz/signoz

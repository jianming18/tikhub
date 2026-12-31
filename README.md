# Tikhub

Tikhub 为 TikTok 和 YouTube 创作者提供视频发布与数据分析。连接与发布需配置平台应用、取得权限并完成用户授权。

[快速开始](#快速开始) · [文档地图](#文档地图) · [生产安装](docs/deployment/install.md) · [协作约定](AGENTS.md)

## 产品概览

用户依次连接账号、上传素材、提交发布，再到总览查看表现。

| 页面     | 路径         | 主要操作                                                             |
| -------- | ------------ | -------------------------------------------------------------------- |
| 总览     | `/overview`  | 查看当日逐分钟总播放量涨跌大屏                                       |
| 数据分析 | `/analytics` | 按平台、账号与日期分析账号趋势、作品表现、排行与运营周报，导出 CSV   |
| 视频发布 | `/publish`   | 编辑单条素材的跨平台发布目标，预检后确认提交，管理排期并核对公开结果 |
| 发布日历 | `/calendar`  | 查看月历排期，按平台账号筛选，创建与改期发布                         |
| 素材管理 | `/media`     | 上传、预览和整理素材，对照各平台账号的发布目标                       |
| 账号管理 | `/accounts`  | 连接和分组账号，核对授权、同步状态与 API 请求统计                    |
| 个人设置 | `/settings`  | 修改昵称与密码，查看使用限额                                         |
| 网站管理 | `/admin`     | 仅管理员可用，管理用户、存储、任务与系统配置，查看运营数据和日志     |

### 核心范围边界

- 全站仅适配桌面电脑端（1920 × 1080），见[桌面布局与可访问性](DESIGN.md#4-桌面布局与可访问性)。
- 只支持 TikTok 与 YouTube，不接入其他平台。
- 免费使用；网站管理员可设定多档使用限制（维度与执行底线见 [AGENTS.md](AGENTS.md#安全与业务底线)）。
- 仅支持邮箱注册登录，不提供第三方登录；角色只有注册用户与网站管理员。
- 除八个业务页面（含发布日历 `/calendar` 与数据分析 `/analytics`）外，仅包含网站首页（`/`）、兼容重定向 `/dashboard`（保留查询参数跳转到 `/overview`）、邮箱认证页（`/login`、`/register`、`/forgot-password`）、合规页（`/privacy`、`/terms`）和一次性管理员初装页（`/setup`）。

## 快速开始

按根 [package.json](package.json) 的 `engines` 和 `packageManager` 准备 Node.js 和 pnpm。在仓库根目录执行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本地站点](http://localhost:3000)。`pnpm dev` 只启动 Web；API 用 `pnpm dev:api` 启动（默认 3001），Web 的 `/api` 代理到 API。

- **本地真实服务**　按[本地真实服务联调](docs/development/local.md#4-本地真实服务联调)配置 PostgreSQL、两个 Redis 实例和密钥，完成迁移与种子后启动 API 与 Web，访问 `/setup` 创建管理员。另开终端运行 `pnpm --filter @tikhub/worker dev` 处理异步任务。
- **运行测试**　首次运行或清理构建产物后先[构建测试依赖](docs/development/local.md#构建与测试依赖)。媒体探测需要 ffprobe 和 FFmpeg。真实授权、发布、公网回调、对象存储和生产部署按[测试与验收入口](docs/verification/overview.md)单独验证。

## 技术栈与项目结构

- **网站与 API**　Web 使用 Next.js（App Router）+ React；API 使用 NestJS 11（`apps/api`；生产由 Caddy 直连 API，Web 保留同源 `/api` rewrite 供本地开发）；通用 UI 使用 Tailwind v4 + `apps/web/src/components/shadcn/`，分析与后台图表使用 `recharts`，总览涨跌大屏使用 `lightweight-charts@5.4.0`，图标库使用 `@tabler/icons-react`，规范见[前端规范](apps/web/AGENTS.md)。
- **认证**　Better Auth（接入 PostgreSQL + Drizzle，仅启用邮箱密码注册登录）。
- **数据库与异步任务**　PostgreSQL + Drizzle 保存业务事实与事务 Outbox，Worker 经 Temporal 执行任务与周期维护。双 Redis 实例（Core 与 Cache）分工见[系统架构关键决策](docs/architecture/overview.md)。
- **素材存储**　仅使用 **Cloudflare R2**（单账号单桶、多账号轮询），通过 Cloudflare 官方 API（R2 官方 S3 兼容接口直传/读写删 + GraphQL API 用量统计）对接。真实模式下，浏览器对 16 MiB 及以上的素材采用分片上传，中断后 24 小时内可续传。
- **部署**　Docker Compose（Caddy、Web、API、Worker、PostgreSQL、双 Redis、Temporal；CNB 发布 Web/Worker/API 三个镜像）。
- **平台与媒体**　TikTok 使用普通 OAuth 和官方 REST API。YouTube 频道与作品查询使用 Google 官方 SDK 的 Data API v3，频道日报使用 Analytics API v2。Worker 使用 ffprobe 和 FFmpeg 探测素材、生成缩略图和提取 YouTube 发布封面。
- **外部平台边界**　TikTok、YouTube 的授权、发布与数据读取受平台应用审核、API 配额与政策限制；AI 文案辅助依赖管理员配置的第三方 OpenAI 兼容服务。

`apps/` 和 `packages/` 下共有十一个工作区。[部署目录](deploy/)包含安装脚本、生产依赖分层脚本、Dockerfile、Compose 和 Caddy 配置。

```text
apps/
  web/       Next.js 网站（公开页、认证与初装、七个业务页面与页面级 SSR 适配）
  api/       NestJS 业务接口（/api/*）
  worker/    发布与数据同步等异步任务
packages/
  redis/     Redis 连接、锁、限流、会话辅助存储和缓存
  db/        Drizzle 数据模型与访问
  platforms/ TikTok、YouTube 适配器
  shared/    共享 Zod Schema、核心状态枚举与业务错误码
  auth/      Better Auth 运行时、会话、Setup 与邮件
  accounts/  账号域共享逻辑（OAuth、creator-info、YouTube 撤权）
  storage/   R2 低层与分片操作
  ai/        OpenAI 兼容运行时
deploy/      Docker Compose 与运维配置
docs/        只留代码推不出来的关键文档
```

## 文档地图

**唯一真理原则**：接口契约、枚举和错误码以 `packages/shared/src/` 为准，表结构与迁移以 `packages/db/src/schema/` 为准，页面交互与组件以 `apps/web/src/` 为准。`docs/` 只维护代码里看不出来的约束、部署运维与外部平台边界。

提交前执行 `pnpm run docs:check`。

| 目录                               | 保留文档                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 适用场景                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 根目录                             | [AGENTS](AGENTS.md) · [DESIGN](DESIGN.md) · [GLOSSARY](GLOSSARY.md) · [Web AGENTS](apps/web/AGENTS.md) · [Worker AGENTS](apps/worker/AGENTS.md) · [DB AGENTS](packages/db/AGENTS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 协作约定、安全底线、全站设计规范与领域术语               |
| [product](docs/product/)           | [产品功能范围](docs/product/features.md) · [平台权限与数据处理](docs/product/platform-data.md) · [Postiz 差异台账](docs/product/postiz-differences.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 产品边界与平台合规约束                                   |
| [architecture](docs/architecture/) | [系统架构关键决策](docs/architecture/overview.md) · [平台接入与验收边界](docs/architecture/platform-integration.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 关键架构不变量与外部平台接入规则                         |
| [adr](docs/adr/)                   | [0001 Web/API 拆分](docs/adr/0001-web-pages-nestjs-api-split.md) · [0002 Outbox 与 Temporal](docs/adr/0002-task-outbox-temporal-execution.md) · [0003 结果未确认不重发](docs/adr/0003-manual-review-no-auto-resend.md) · [0004 双 Redis](docs/adr/0004-dual-redis-instances.md) · [0005 R2 单桶轮询](docs/adr/0005-r2-single-bucket-rotation-free-tier-guard.md) · [0006 单管理员与初装](docs/adr/0006-single-admin-setup-token.md) · [0007 适配器边界](docs/adr/0007-platform-adapter-protocol-only.md) · [0008 依赖方向](docs/adr/0008-dependency-direction-shared-packages.md) · [0009 凭据加密](docs/adr/0009-credential-encryption.md) · [0010 额度预占](docs/adr/0010-quota-row-lock-reservation.md) · [0011 最小变更路径](docs/adr/0011-minimal-deploy-path.md) · [0012 文档唯一真理](docs/adr/0012-docs-single-source-of-truth.md) · [0013 验收门禁](docs/adr/0013-acceptance-gates.md) · [0014 Caddy 直连 API](docs/adr/0014-caddy-direct-api-proxy.md) · [0015 总览大屏](docs/adr/0015-overview-ticker-dashboard.md) · [0016 去骨架屏与文案](docs/adr/0016-remove-skeletons-copy-and-chart-attribution.md) · [0018 分钟估算](docs/adr/0018-overview-minute-estimate.md) | 架构决策记录（ADR） |
| [development](docs/development/)   | [本地开发指南](docs/development/local.md) · [环境变量与配置分层](docs/development/environment.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 本地启动、真实服务与环境配置                             |
| [verification](docs/verification/) | [测试与验收入口](docs/verification/overview.md) · [验收口径](docs/verification/acceptance.md) · [批次 6 验收记录](docs/verification/batch6.md) · [批次 7 验收记录](docs/verification/batch7.md) · [批次 8 验收记录](docs/verification/batch8.md) · [批次 9 验收记录](docs/verification/batch9.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 质量门禁命令、浏览器脚本与验收边界                       |
| [deployment](docs/deployment/)     | [生产部署与安装指南](docs/deployment/install.md) · [镜像分层与本地验收](docs/deployment/images.md) · [初装令牌与管理员创建](docs/deployment/setup.md) · [日常运维与故障排查指南](docs/deployment/operations.md) · [Temporal 服务运维](docs/deployment/temporal.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 安装、初始化、升级与故障恢复                             |
| [references](docs/references/)     | [前端参考项目](docs/references/frontend.md) · [后端参考项目](docs/references/backend.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 外部参考项目索引                                         |
| [agents](docs/agents/)             | [Issue tracker](docs/agents/issue-tracker.md) · [Triage 标签](docs/agents/triage-labels.md) · [领域文档](docs/agents/domain.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 工程技能配置（issue tracker、triage 标签、领域文档布局） |

换肤决策见 [ADR 0017 暮光雾蓝主题](docs/adr/0017-twilight-mist-blue-theme.md)。

## 许可证

本项目采用专有许可证，未经授权不得用于商业用途。

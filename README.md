# Tikhub

Tikhub 为 TikTok 和 YouTube 创作者提供视频发布与数据分析。站点开放注册后可用邮箱注册。连接与发布需配置平台应用、取得权限并完成用户授权。

[快速开始](#快速开始) · [文档地图](#文档地图) · [生产安装](docs/deployment/install.md) · [协作约定](AGENTS.md)

## 产品概览

用户依次连接账号、上传素材、提交发布，再到总览查看表现。

| 页面           | 路径        | 主要操作                                                                         |
| -------------- | ----------- | -------------------------------------------------------------------------------- |
| 总览与数据分析 | `/overview` | 查看指标覆盖范围、待办与发布日历，进入 `/overview?view=analytics` 分析作品和周报 |
| 视频发布       | `/publish`  | 编辑单条或批量草稿，预检后确认提交，管理排期并核对公开结果                       |
| 素材管理       | `/media`    | 上传、预览和整理视频，对照各账号的发布记录                                       |
| 账号管理       | `/accounts` | 连接和分组账号，核对授权、同步状态与 API 请求统计                                |
| 个人设置       | `/settings` | 管理资料、显示时区、模板、通知和登录设备，查看额度                               |
| 网站管理       | `/admin`    | 仅管理员可用，管理用户、存储、任务与系统配置，查看运营数据和日志                 |

### 核心范围边界

- 全站仅适配桌面电脑端（1920 × 1080），见[桌面布局与可访问性](DESIGN.md#4-桌面布局与可访问性)。
- 只支持 TikTok 与 YouTube，不接入其他平台。
- 免费使用；网站管理员可设定多档使用限制（维度与执行底线见 [AGENTS.md](AGENTS.md#安全与业务底线)）。
- 仅支持邮箱注册登录，不提供第三方登录；角色只有注册用户与网站管理员。
- 除六个业务页面外，仅包含网站首页（`/`）、邮箱认证页（`/login`、`/register`、`/forgot-password`）、合规页（`/privacy`、`/terms`）和一次性管理员初装页（`/setup`）。

## 快速开始

按根 [package.json](package.json) 的 `engines` 和 `packageManager` 准备 Node.js 和 pnpm。在仓库根目录执行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

打开 [本地站点](http://localhost:3000)。`pnpm dev` 只启动 Web。根据目标选择运行方式。

- **预览界面**　开发环境未设置 `ENABLE_MOCK_AUTH_SWITCHER` 时默认启用 Mock。使用[预览账号](docs/development/local.md#认证与初装预览)登录，检查角色、空状态和交互。[示例封面](docs/development/local.md#本地预览封面)仅在本机提供。
- **联调真实服务**　根目录的 [.env.example](.env.example) 将该开关设为 `false`。按[真实认证联调](docs/development/local.md#真实认证联调)配置 PostgreSQL、两个 Redis 实例和密钥，完成迁移与种子后重启 Web，访问 `/setup` 创建管理员。另开终端运行 `pnpm --filter @tikhub/worker dev` 处理异步任务。
- **运行测试**　首次运行或清理构建产物后先[构建测试依赖](docs/development/local.md#构建与测试依赖)。媒体探测需要 ffprobe 和 FFmpeg。真实授权、发布、公网回调、对象存储和生产部署按[测试与验收入口](docs/verification/overview.md)单独验证。

## 技术栈与项目结构

- **网站与 API**　Next.js（App Router）+ React；通用 UI 使用 Tailwind v4 + `apps/web/src/components/shadcn/`（固定灰度），图表使用 `recharts`，图标库使用 `@tabler/icons-react`，规范见[前端规范](apps/web/AGENTS.md)。
- **认证**　Better Auth（接入 PostgreSQL + Drizzle，仅启用邮箱密码注册登录）。
- **数据库与异步任务**　PostgreSQL + Drizzle 保存业务事实与事务 Outbox，Worker 默认经 Temporal 执行（`WORKER_ENGINE=temporal`），保留 BullMQ 作为回滚开关。双 Redis 实例（Core 与 Cache）分工见[系统架构关键决策](docs/architecture/overview.md)。
- **视频存储**　仅使用 **Cloudflare R2**（单账号单桶、多账号轮询），通过 Cloudflare 官方 API（R2 官方 S3 兼容接口直传/读写删 + GraphQL API 用量统计）对接。真实模式下，浏览器对 16 MiB 及以上的视频采用分片上传，中断后 24 小时内可续传。
- **部署**　Docker Compose。
- **平台与媒体**　TikTok 使用普通 OAuth 和官方 REST API。YouTube 频道与作品查询使用 Google 官方 SDK 的 Data API v3，频道日报使用 Analytics API v2。Worker 使用 ffprobe 和 FFmpeg 探测视频、生成缩略图和提取 YouTube 发布封面。
- **外部平台边界**　TikTok、YouTube 的授权、发布与数据读取受平台应用审核、API 配额与政策限制；AI 文案辅助依赖管理员配置的第三方 OpenAI 兼容服务。

`apps/` 和 `packages/` 下共有七个工作区。[部署目录](deploy/)包含安装脚本、生产依赖分层脚本、Dockerfile、Compose 和 Caddy 配置。

```text
apps/
  web/       Next.js 网站（公开页、认证与初装、六个业务页面及 API）
  worker/    发布与数据同步等异步任务
packages/
  redis/     Redis 连接、锁、限流、会话辅助存储和缓存
  queue/     BullMQ 投递、消费、维护调度与队列控制
  db/        Drizzle 数据模型与访问
  platforms/ TikTok、YouTube 适配器
  shared/    共享 Zod Schema、核心状态枚举与业务错误码
deploy/      Docker Compose 与运维配置
docs/        只留代码推不出来的关键文档
```

## 文档地图

**唯一真理原则**：接口契约、枚举和错误码以 `packages/shared/src/` 为准，表结构与迁移以 `packages/db/src/schema/` 为准，页面交互与组件以 `apps/web/src/` 为准。`docs/` 只维护代码里看不出来的约束、部署运维与外部平台边界。

提交前执行 `pnpm run docs:check`。

| 目录                               | 保留文档                                                                                                                                                                                                                                                                     | 适用场景                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 根目录                             | [AGENTS](AGENTS.md) · [DESIGN](DESIGN.md)                                                                                                                                                                                                                                    | 协作约定、安全底线与全站设计规范   |
| [product](docs/product/)           | [产品功能范围](docs/product/features.md) · [平台权限与数据处理](docs/product/platform-data.md)                                                                                                                                                                               | 产品边界与平台合规约束             |
| [architecture](docs/architecture/) | [系统架构关键决策](docs/architecture/overview.md) · [平台接入与验收边界](docs/architecture/platform-integration.md)                                                                                                                                                          | 关键架构不变量与外部平台接入规则   |
| [development](docs/development/)   | [本地开发指南](docs/development/local.md) · [环境变量与配置分层](docs/development/environment.md)                                                                                                                                                                            | 本地启动、Mock 与环境配置          |
| [verification](docs/verification/) | [测试与验收入口](docs/verification/overview.md)                                                                                                                                                                                                                              | 质量门禁命令、浏览器脚本与验收边界 |
| [deployment](docs/deployment/)     | [生产部署与安装指南](docs/deployment/install.md) · [镜像分层与本地验收](docs/deployment/images.md) · [初装令牌与管理员创建](docs/deployment/setup.md) · [日常运维与故障排查指南](docs/deployment/operations.md) · [Temporal 服务运维与引擎切换](docs/deployment/temporal.md) | 安装、初始化、升级与故障恢复       |
| [references](docs/references/)     | [前端参考项目](docs/references/frontend.md) · [后端参考项目](docs/references/backend.md)                                                                                                                                                                                     | 外部参考项目索引                   |

## 许可证

本项目采用专有许可证，未经授权不得用于商业用途。

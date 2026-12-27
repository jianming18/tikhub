# 本地开发指南

> 真实 Web 和 Worker 需两个独立的 Redis 实例，连接配置见[环境变量](environment.md)。开发 Mock 和迁移命令不需要 Redis。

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

根目录的 `pnpm dev` 只启动 Web，等价于 `pnpm --filter @tikhub/web dev`。该命令先构建内部依赖，再运行 `next dev`，默认监听 `http://localhost:3000`。以下命令构建 Web、Worker 和共享包，并运行两种生产入口。

```bash
pnpm build
pnpm --filter @tikhub/web start
# 在另一个终端运行编译后的 Worker
pnpm --filter @tikhub/worker start
```

`pnpm --filter @tikhub/worker dev` 以 `tsx` 监听源码。Worker 从 PostgreSQL 投递 Outbox，默认经 Temporal 执行（`WORKER_ENGINE=temporal`），可设 `WORKER_ENGINE=bullmq` 回滚到 BullMQ 消费，所需配置见[环境变量](environment.md)。开发入口读取仓库根目录的 `.env` 并先构建内部依赖。生产入口直接运行 `node dist/index.js`，需通过进程环境提供配置。

### Temporal 开发服务器

阶段二默认 `WORKER_ENGINE=temporal`；BullMQ 代码与依赖保留作为回滚开关（`WORKER_ENGINE=bullmq`）。本地启动 Worker 前先启动 Temporal CLI 开发服务器（SQLite 持久化，默认监听 `127.0.0.1:7233`）：

```bash
temporal server start-dev --ip 127.0.0.1 --port 7233 --db-filename /data/tmp/temporal-dev.db --headless
```

去掉 `--headless` 可在 `http://127.0.0.1:8233` 打开 Temporal UI。Temporal CLI 可从 [temporalio/cli releases](https://github.com/temporalio/cli/releases) 获取；`temporal operator cluster health --address 127.0.0.1:7233` 应返回 `SERVING`。

[环境变量样例](../../.env.example) 默认 `WORKER_ENGINE=temporal`、`TEMPORAL_ADDRESS=127.0.0.1:7233`、`TEMPORAL_NAMESPACE=default`；启动 Worker 前确认 Temporal 开发服务器已运行。回滚到 BullMQ 时设置 `WORKER_ENGINE=bullmq` 并确保两个 Redis 实例可用。开发入口直接加载 `src/temporal/workflows/index.ts`；生产构建会通过 `@temporalio/worker` 的 `bundleWorkflowCode` 生成 `apps/worker/dist/workflows.bundle.js`，`pnpm --filter @tikhub/worker build` 会同时完成 TypeScript 编译与 workflow 打包。Worker 启动时会确保周期维护 Schedule `tikhub-maintenance`（每 15 秒，overlap `SKIP`）存在，并保留已有的暂停状态；可用 `temporal schedule toggle --schedule-id tikhub-maintenance --pause` / `--unpause` 暂停或恢复。

Temporal 集成测试需要同时设置 `TIKHUB_WORKER_TEST_DATABASE_URL`、`TIKHUB_REDIS_TEST=1` 与 `TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233`，未设置时自动跳过。测试会基于 `TIKHUB_WORKER_TEST_DATABASE_URL` 创建临时数据库并在结束后删除，不会与共享测试库中的 BullMQ 测试互相干扰：

```bash
TIKHUB_TEMPORAL_ADDRESS=127.0.0.1:7233 pnpm exec vitest run apps/worker/src/temporal/temporal.integration.test.ts
```

`@tikhub/shared` 导出平台和核心状态 Schema、稳定错误码、统一响应和分页契约。 `@tikhub/shared/server` 导出加密、日志、进程采样和环境变量校验。`@tikhub/db` 提供 Schema、连接池、迁移与种子。[`@tikhub/platforms`](../../packages/platforms/src/index.ts) 提供 TikTok 与 YouTube 的授权、发布、指标读取适配器和请求采样入口。工作区依赖边界见 [系统架构总览](../architecture/overview.md)。

### 构建与测试依赖

真实 Worker 通过 PATH 查找 `ffprobe` 和 `ffmpeg`，本地可用 `ffprobe -version` 与 `ffmpeg -version` 检查。Worker 的素材探测、缺失缩略图生成和 YouTube 选帧依赖本机工具。只运行 Web 开发预览无需安装这两个程序。缺少任一程序时相关媒体测试会跳过，不能据此确认媒体处理可用。真实平台联调按[部署配置](../deployment/install.md#4-初装向导与部署后后台配置)准备应用及授权。

安装依赖后，若尚未构建内部包、清理过 `dist` 或修改了平台适配器及其共享依赖，从仓库根目录执行以下命令。

```bash
pnpm --filter '@tikhub/worker^...' run build
pnpm test
```

第一条命令构建 Worker 依赖的五个内部包。[Vitest 配置](../../vitest.config.ts)对共享包和数据库包使用源码别名，[平台](../../packages/platforms/package.json)、[Redis](../../packages/redis/package.json) 和[队列](../../packages/queue/package.json)包按各自的运行时入口加载 `dist/index.js`。[Worker 集成测试](../../apps/worker/src/worker.integration.test.ts)在判断跳过条件前会导入运行时模块。即便未设置测试库地址，缺少构建产物也会导致测试文件加载失败。

只构建 Web 时，执行 `pnpm --filter '@tikhub/web...' run build`，一并构建所需的内部包。单独执行 `pnpm --filter @tikhub/web build` 只运行 `next build`。启动生产入口前还需具备对应应用的构建产物。

## 3. 选择配置

按[环境变量与配置分层](environment.md)核对 Web 和 Worker 的共享配置。启用真实认证前确认开发角色切换已关闭。

## 4. 开发预览与真实服务联调

- **开发 Mock 模式**。`pnpm dev` 默认使用隔离的内存数据，切换角色时浏览器保存偏好，服务端 Mock Cookie 用于权限检查。该模式提供用户侧与管理端预览。
- **真实认证模式**。开发环境设置 `ENABLE_MOCK_AUTH_SWITCHER=false` 后启动，生产入口始终使用此模式。

### 界面设计联调

先读[全局设计规范](../../DESIGN.md)，从[路由](../../apps/web/src/app/)定位页面与共用组件。

验证工作台时使用普通用户视图。总览与数据分析分别访问 `/overview` 和 `/overview?view=analytics`。预览数据由[趋势与作品模拟接口](../../apps/web/src/mocks/overview-insights.ts)和[提交时段样本](../../apps/web/src/mocks/analytics.ts)提供。单选[Jamie Frames](../../apps/web/src/mocks/data.ts) 可检查关注数为 0、平台未认证和简介展示。打开可用作品可检查时长与 AI 标记。检查未绑定时应让账号列表和对应数据都为空，平台筛选无匹配只覆盖一种局部空状态。素材库 `/media` 的开发预览播放[内置片段](../../apps/web/src/mocks/preview-clip.ts)，不能据此判断对象存储中的原视频可播放。

验证后台时使用管理员视图，从 `/admin` 进入各分区。按管理端清单检查独立保存、刷新、键盘操作和错误恢复。

在存储管理点「同步全部」，初始样例 Primary 和 East 可受理，West 和 Archive 前五分钟处于冷却期。[预览调度](../../apps/web/src/mocks/r2-sync.ts)在读取时按时间推进，约一秒后进入执行中，四秒后刷新任务查看结果。Primary 成功并更新样本，East 模拟上游失败并保留旧样本。编辑或删除节点会取消未完成的模拟采集。预览不调用 Cloudflare，不模拟真实 Worker 的租约和完整退避。

按跨页对照表检查计算样式。依次核对[主题变量与全局样式](../../apps/web/src/app/globals.css)、[共享组件](../../apps/web/src/components/shadcn/sections.tsx)、Tailwind 工具类和页面专属样式。浮层要检查实际挂载节点。

### 本地预览封面

[Mock 素材](../../apps/web/src/mocks/data.ts)使用 `/preview/cover-0.webp` 至 `/preview/cover-3.webp`。本地可在 [Web 应用](../../apps/web/) 下创建 `public/preview/` 目录。封面由 [.gitignore](../../.gitignore) 排除，新克隆的仓库不含这四张图。需要检查横竖构图时，可在该目录按上述名称放置本地 WebP 样例。

[模拟发布封面](../../apps/web/src/mocks/publish-covers.ts)只记录封面 ID 与用户归属，返回空上传地址。[上传组件](../../apps/web/src/components/publish/cover-upload.ts)跳过对象写入。预览可用于检查交互，实际图片校验与平台封面设置须单独验证。

封面加载失败时，素材库与总览显示视频图标。开发预览模拟进度，不执行真实分片与探测。按[真实认证联调](#真实认证联调)启动 Web 和 Worker，配置测试桶并使用 HTTPS 或 localhost，按浏览器清单验证续传。

### 真实认证联调

平台回调需要关闭 Mock。本地验收使用测试签名和模拟 Hub。YouTube 订阅循环只向 Hub 提交 HTTPS 回调地址，使用 HTTP 本地站点时不会申请订阅。

联调平台请求统计时，先确认已应用请求样本迁移。开发预览的后台请求数是示例数据，账号页的请求指标留空。

将仓库根目录的 [环境变量样例](../../.env.example) 复制为 `.env`，保留样例中的 `ENABLE_MOCK_AUTH_SWITCHER=false`，设置 PostgreSQL URL、与浏览器访问地址一致的 `BETTER_AUTH_URL`，以及独立的 `ENCRYPTION_MASTER_KEY`、`BETTER_AUTH_SECRET` 和 `SETUP_TOKEN`。启动两个 Redis 实例，执行[迁移和种子](#drizzle-迁移规范)，再运行 `pnpm dev`。浏览器打开 `/setup`，手动输入本机配置的 `SETUP_TOKEN` 进行自检和创建管理员。本地可留空 `CADDY_ADMIN_URL`。

SMTP 配置从 `system_settings` 的 `smtp` 域读取。`value_json` 存放 `enabled`、`host`、`port`、`from`、`username`，密码以 `{ "password": "…" }` 加密后存入 `secrets_encrypted`。配置完整时允许邮箱验证与找回密码。真实模式可在管理端写入 SMTP 配置，测试可使用 [隔离数据库和本地 SMTP 收件器](../verification/overview.md)。

### 认证与初装预览

- 在 `/login` 登录。首页和合规页根据[登录会话](../../apps/web/src/server/public-site.ts)显示「登录」或「进入工作台」。直接访问 `/overview` 时，已初始化、未显式退出且没有会话或角色偏好的新浏览器默认使用管理员样例。头像菜单中的[角色切换](../../apps/web/src/lib/change-dev-role.ts)会清除 Mock 登录会话，单独保存预览角色。
- 模拟账号使用统一开发密码 `TikhubDemo!2026`。可用账号包括 `alex@example.test`（管理员）、`jamie@example.test`（普通用户）、`riley@example.test`（只有 TikTok 账号，播放指标缺失）及 `sam@example.test`（已禁用）。
- Mock 默认已初始化。使用认证页顶部的「Mock 环境设置」关闭「系统已初始化」，然后从地址栏打开 `/setup`，手动输入预览令牌 `tikhub-dev-setup`。同一面板可切换注册和 SMTP 状态。
- Mock 账号、会话和状态随开发进程重启还原。邮件发送与环境自检为模拟结果。

### 用户工作台预览

- 在普通用户的总览对比播放和粉丝卡。播放趋势来自[账号快照](../../apps/web/src/mocks/overview-metrics.ts)，TikTok 账号播放缺测。数据分析使用独立模拟序列，跨视图的数值一致性需用真实数据验证。
- 在账号管理切到普通用户，点击「需重新授权」定位 Jamie Cuts，切换到「列表」标签，检查筛选结果和历史获赞缺测。清除筛选后用正常账号连续同步，检查冷却提示。Mock 直接更新样例，真实模式同步请求成功仅表示任务已入队。Mock 的有效连接模拟完整授权，部分授权和清单未知见账号授权结果验收。默认套餐可绑定 5 个账号。
- 在 `/publish` 可选择或拖入 MP4、MOV、WebM，或复用已有媒体。上传区可模拟下一次传输失败。本地播放器读取所选文件，复用播放器读取内置示例视频。标题与描述的翻译、扩写返回模拟结果，可通过网站管理的 AI 开关检查禁用态。管理员总览的 Studio Tour 提供详情与复核深链。
- 在个人设置单页的独立卡片中修改昵称、查看使用限额及修改 Mock 密码。不提供用户邮件订阅或登录设备管理。

### 网站管理预览

- 以管理员打开 `/admin`。点击顶栏健康摘要打开服务状态抽屉。在日志中心筛选 `ERROR` 检查失败任务和未恢复告警。
- 管理标签页使用同一份进程内状态。封禁、删除、配置与运维操作可在刷新后查看，重启开发进程恢复样例。以普通用户访问 `/admin` 会显示权限拦截。
- S3、Caddy、AI 和 SMTP 的测试反馈为模拟结果。平台回调路由在 Mock 模式下返回 403，管理页的回调数据来自[预览数据层](../../apps/web/src/mocks/client.ts)。链接、凭据和任务状态的具体行为见 网站管理 API。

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

以真实模式启动 Web 后，R2 节点、OAuth 与 AI 服务由测试数据库配置。管理端可配置真实服务，Vitest 集成夹具也可准备独立测试库和本地 HTTP 替身，操作见 用户业务验收。

联调 Cloudflare R2 时，存储桶需允许站点来源发送 `PUT` 及 `Content-Type`、`If-None-Match` 请求头，分片上传需暴露 `ETag`。授权回调 URI 优先使用已生效站点域名的 HTTPS 来源，未配置域名时使用 `BETTER_AUTH_URL` 的来源，再加上 `/api/accounts/oauth/tiktok/callback` 或 `/api/accounts/oauth/youtube/callback`，须与平台应用登记的地址一致。

## 6. 根工作区质量脚本

按[改动范围选择质量命令](../verification/overview.md)。首次运行 Vitest 前先[构建测试依赖](#构建与测试依赖)。根脚本定义见 [package.json](../../package.json)。

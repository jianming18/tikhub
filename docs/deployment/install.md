# 生产部署与安装指南

> 首次安装生成独立 Redis 凭据。生产切换前阅读七服务部署与恢复。

相关文档　[系统架构总览](../architecture/overview.md) · 权限、认证与使用限额架构 · [本地开发指南](../development/local.md) · [日常运维与故障排查指南](operations.md)

**现状**　[CNB 流水线](../../.cnb.yml)含推送 `main` 时自动运行的「代码检查」（lint、typecheck、内部包构建、test、knip、docs:check）和手动发布镜像两条。手动发布流水线与[安装器](../../deploy/install.sh)已配置，CNB 网页触发、两个公开镜像的完整拉取和线上部署仍需独立验收。

## 1. 部署前说明与服务器建议

- **零前置业务配置**：部署阶段**不需要**提前准备域名、外部 Cloudflare R2 存储、TikTok/YouTube 平台密钥、SMTP 邮件服务或 AI 接口密钥。上述所有运行期配置均在容器启动后，通过网站管理员后台页面完成。
- **基础资源建议**　可从 2 vCPU、4 GB 内存与 40 GB SSD 起步。为 PostgreSQL 数据与 WAL、Core 的 AOF、镜像和构建缓存预留磁盘空间。按实际上传带宽与任务积压调整配置。隔离压测需另行补充真实平台负载。
- **操作系统**：主流 Linux 发行版（如 Debian / Ubuntu）。
- **响应压缩** 初装 Caddyfile 与管理页下发的域名配置均由 Caddy 协商 zstd 或 gzip，转发到 Web 时移除压缩协商头。带哈希的 Next.js 静态资源沿用框架的长期缓存响应头，登录与业务响应不统一设置公共缓存。
- [HTTPS 与 HSTS](../architecture/overview.md)
- **网络端口**：服务器防火墙与云安全组对外仅需放行 `80/TCP` 与 `443/TCP`，**严禁对外暴露 PostgreSQL（5432）、`web`（3000）或 Caddy Admin API（2019）端口**。

## 2. 镜像发布与一键在线安装

### 镜像构建与发布（CNB 流水线）

1. 在 CNB 打开 `mrzhang193/tikhub` 仓库的「代码」页面，进入 `main` 分支详情，点击 **构建并发布生产镜像**，打开[手动触发配置](../../.cnb/web_trigger.yml)定义的表单。[CNB 手动触发流水线文档](https://docs.cnb.cool/zh/build/web-trigger.html)
2. 将 `RELEASE_TAG` 保持为默认的 `latest`，或填写版本标签，例如 `v1.0.0`。填写其他标签时，`PUSH_LATEST` 默认为 `true`，会同时更新 `latest`。选择「保持原标签」会保留已有的 `latest`。当发布标签本身是 `latest` 时，流水线始终发布该标签。
3. 确认触发后，查看 `web_trigger_release` 流水线结果。流水线仅响应这个手动事件，多次触发时按流水线锁依次执行。

流水线从仓库根目录构建 [Dockerfile](../../deploy/Dockerfile) 的 `web` 和 `worker` 目标，将镜像分别推送到 `docker.cnb.cool/mrzhang193/tikhub/web` 与 `docker.cnb.cool/mrzhang193/tikhub/worker`。两个镜像均带有发布标签、8 位短提交 SHA 和 40 位完整提交 SHA 标签。流水线将完整 SHA 作为构建参数 `REVISION` 写入 OCI 修订标签，安装器使用它校验镜像对，完整 SHA 标签也用于回滚。

Worker 镜像包含 FFmpeg 和 ffprobe。素材探测任务 `inspect_media` 的并发由 `WORKER_MEDIA_CONCURRENCY` 控制，调整后重新创建 Worker 容器。YouTube 封面设置与视频发布、状态轮询共用发布并发。

### 一键在线安装与校验流程

无需在服务器上克隆源码仓库。推荐先下载安装器，再用 Bash 执行。安装器默认拉取 `latest`，也可通过 `--version` 指定发布标签、短 SHA 或完整 SHA。使用配套的安装器与镜像。若镜像内的编排缺少 `SETUP_TOKEN_FILE:`，安装器在写入部署配置前退出。

```bash
# 下载成功后安装最新版本（latest）
curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh -o install.sh && bash install.sh

# 下载成功后安装已发布的 v1.0.0
curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh -o install.sh && bash install.sh --version v1.0.0
```

使用默认目录时，在初装时的同一工作目录运行原命令即可升级。升级前请按[标准升级流程](operations.md#标准升级流程)备份数据库和配置。

`curl -fsSL` 静默下载脚本。看到 `[Tikhub] 正在检查主机依赖和 Docker 服务` 表示安装器已启动。后续步骤和 Docker 拉取日志会写入标准错误。

也支持将脚本通过管道传给 Bash。交互提示从终端读取，数据库迁移和种子容器以空标准输入运行。

```bash
curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh | bash
```

### 镜像拉取进度

在线安装和升级会尝试将本机 Docker 的 `max-concurrent-downloads` 持久设为 `3`，影响该主机所有项目后续的镜像拉取。适用条件、备份与恢复见[镜像下载并发](images.md#镜像下载并发)。

安装器依次显示 Web（1/2）和 Worker（2/2）的拉取进度及各自耗时。交互终端装有 util-linux 的 `script` 时显示 Docker 原生进度。缺少该工具、指定 `--non-interactive` 或重定向标准错误时，按镜像层输出状态，大分层下载期间可能暂时没有新日志。

若 Docker 已显示 `Digest`，安装器仍报 `Image digest could not be resolved`，请按[摘要错误排查步骤](operations.md#镜像摘要解析失败)处理。

### 安装步骤

1. **软件环境自动检测与安装**：
   - 自动检测 `docker`（Docker Engine）、`docker compose`（Compose v2 插件）、`curl`、`openssl` 等基础依赖是否已安装且可用。
   - 在 Debian 或 Ubuntu 上，以 root 身份执行可安装缺失依赖并启动 Docker。自动安装 Docker 时，下载软件源签名密钥会显示进度条，连接超时为 15 秒，下载总时限为 60 秒。这些时限只适用于密钥下载。可用 `--non-interactive --address <主机名或IPv4>` 运行无人值守安装。
2. **镜像来源校验与 Digest 固定**：
   - 按同一标签拉取 Web 和 Worker 镜像，解析时按回车分隔进度并清除 ANSI 光标、擦除与样式控制序列，从本次拉取输出中读取并固定唯一的 SHA-256 摘要。拉取失败、摘要缺失、格式错误或出现多条摘要时停止安装。随后校验 OCI 来源和完整修订号一致。按 SHA 安装时也会校验修订号与请求的 SHA 匹配。
3. **提取并校验配套部署包**：
   - 从 Web 镜像内 `/opt/tikhub-release` 提取并校验配套部署包，包括 [Compose 编排文件](../../deploy/docker-compose.yml)、`Caddyfile` 和 `.env.example`。安装成功后，`deployment.json` 记录 `revision`、`webImage`、`workerImage` 和 `source`。
   - **切勿混用其他源码 checkout 中的 Compose 文件**，确保镜像与编排配置版本严格一致。
4. **生成生产 `.env`**：
   - 若部署目录尚无 `.env`，安装器写入 Web 与 Worker 镜像引用，调用 `openssl rand -hex 32` 生成数据库密码、两个 Redis 密码、`ENCRYPTION_MASTER_KEY` 和 `BETTER_AUTH_SECRET`，并将指定或探测到的主机地址用于初始 `BETTER_AUTH_URL`。安装器将 `.env` 文件权限设为 `600`。
   - 已存在 `.env` 时，[安装器](../../deploy/install.sh)替换两个镜像引用并移除 `SETUP_TOKEN=` 行。升级前若缺少 `REDIS_CORE_PASSWORD` 或 `REDIS_CACHE_PASSWORD`，分别用 `openssl rand -hex 32` 生成缺少的值，写入受保护的部署配置并保留已有密钥。缺少任一密码时 Compose 配置解析失败。
5. **数据库迁移、Temporal 初始化、启动服务并打印初装向导链接**：
   - 先启动 `postgres`、`redis-core` 和 `redis-cache` 并等待健康检查通过。停止已有的 Web 和 Worker，再通过一次性 Web 容器运行 `node /app/packages/db/dist/migrate.js` 和 `node /app/packages/db/dist/seed.js`。
   - 通过一次性 `temporal-admin-tools` 容器初始化 Temporal 的 `temporal` 与 `temporal_visibility` 数据库结构（schema 在 Temporal Server 启动前完成），启动 `temporal` 并等待健康检查通过，再创建 `TEMPORAL_NAMESPACE`（默认 `default`）。
   - 启动全部服务并等待健康检查通过。若尚无管理员，显示初装地址并[准备初装令牌](setup.md)。最后打印部署完成和版本。

## 3. Docker Compose 生产拓扑与环境变量

生产编排文件由安装器从镜像 `/opt/tikhub-release` 提取，包含七个核心服务并运行在同一私有桥接网络中（另有按需运行的一次性 `temporal-admin-tools` 服务）：

| 服务名                 | 职责                                                                                                                                                                     | 对外端口                   | 持久化卷                                                 |
| :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------- | :------------------------------------------------------- |
| `caddy`                | 初始阶段监听 `:80` 反向代理至 `web:3000`；在管理页绑定域名后自动签发与续期 ACME HTTPS 证书并开启 HTTP 跳转 HTTPS；提供仅限内网访问的 Admin API（`http://caddy:2019`）    | `80:80`、`443:443`         | `caddy_data`（证书与密钥）、`caddy_config`（运行期配置） |
| `web`                  | 运行 Next.js 生产服务（页面与 `/api/*`）                                                                                                                                 | 无（仅内网暴露给 `caddy`） | `setup_data`（初装令牌）                                 |
| `worker`               | 投递事务 Outbox、默认经 Temporal 执行（`WORKER_ENGINE=temporal`）或回滚到 BullMQ 消费业务任务与调度维护                                                                  | 无                         | 无                                                       |
| `temporal`             | Temporal Server（`temporalio/server:1.33.0`），复用 `postgres` 的 `temporal` / `temporal_visibility` 数据库；无 Elasticsearch，默认不启动 UI                             | 无（仅内网 7233）          | 无（数据在 `postgres_data`）                             |
| `temporal-admin-tools` | `temporalio/admin-tools:1.33.0`，仅安装/运维时通过 `docker compose run --rm -T --no-deps` 执行 schema 初始化、namespace 创建与排查；`profiles: ["tools"]` 不随 `up` 启动 | 无                         | 无                                                       |
| `redis-core`           | 会话辅助、限流、锁；回滚引擎 BullMQ 队列，512 MB，AOF                                                                                                                    | 仅内网                     | `redis_core_data`                                        |
| `redis-cache`          | 查询缓存，256 MB，allkeys-lfu                                                                                                                                            | 仅内网                     | tmpfs                                                    |
| `postgres`             | 持久化业务数据库（业务数据、会话、加密配置与 `task_outbox` 表）                                                                                                          | 无（仅内网访问）           | `postgres_data`                                          |

> 镜像版本约束：配套编排中的 Redis、`postgres`、`caddy`、`temporalio/server` 与 `temporalio/admin-tools` 均须钉死至明确稳定正式版版本号，禁止使用 `latest`；在线安装固定应用镜像摘要，本地安装使用镜像 ID。安装器将实际引用记录于 `deployment.json`。Temporal 镜像使用上游发布，不由 CNB 构建。

Compose 为 Web 启用 `TRUST_CADDY_CLIENT_IP`。[初始代理](../../deploy/Caddyfile)和[域名下发](../../apps/web/src/server/admin/settings.ts)均以直接连接地址覆写 `X-Tikhub-Client-IP`。禁止对公网开放 Web 端口。Caddy 前再接代理时，同一上游的请求可能共用 IP 预算。若存在 `/config/caddy/autosave.json`，容器会用 `--resume` 恢复已保存配置。开放流量前核对实际生效的所有代理路由均覆写该头，仅替换 Caddyfile 无法更新已恢复的路由。

[Compose](../../deploy/docker-compose.yml) 用两个密码构造 Web 与 Worker 的 `REDIS_CORE_URL` 和 `REDIS_CACHE_URL`。当前编排使用[默认前缀与超时](../development/environment.md)，没有透传同名可选参数。两个 Redis 端口均不映射到宿主机。

### `.env` 关键变量说明（由安装器自动生成）

```bash
TIKHUB_WEB_IMAGE=docker.cnb.cool/mrzhang193/tikhub/web@sha256:<Web镜像摘要>
TIKHUB_WORKER_IMAGE=docker.cnb.cool/mrzhang193/tikhub/worker@sha256:<Worker镜像摘要>
REDIS_CORE_PASSWORD=<独立强随机密码>
REDIS_CACHE_PASSWORD=<独立强随机密码>
POSTGRES_USER=tikhub
POSTGRES_PASSWORD=<自动生成的强随机密码>
POSTGRES_DB=tikhub
DATABASE_URL=postgresql://tikhub:<自动生成的强随机密码>@postgres:5432/tikhub

# 32 字节（64 位十六进制）AES-256-GCM 主密钥
ENCRYPTION_MASTER_KEY=<自动生成的64位十六进制随机串>

# Better Auth 会话签名密钥与初始访问地址
BETTER_AUTH_SECRET=<自动生成的64位十六进制随机串>
BETTER_AUTH_URL=http://<服务器公网IP>

# Caddy 内网 Admin API 地址
CADDY_ADMIN_URL=http://caddy:2019
TIKTOK_WEBHOOK_MODE=observe
YOUTUBE_WEBHOOK_MODE=off

# 发布、同步和清理优先读取管理员配置，以下三项为兜底值
WORKER_PUBLISH_CONCURRENCY=3
WORKER_SYNC_CONCURRENCY=5
WORKER_CLEANUP_CONCURRENCY=3
# 媒体探测独立使用启动配置
WORKER_MEDIA_CONCURRENCY=1
```

Worker 默认使用内置 Temporal 服务（`WORKER_ENGINE=temporal`、`TEMPORAL_ADDRESS=temporal:7233`、`TEMPORAL_NAMESPACE=default`），无需在 `.env` 中重复配置。回滚到 BullMQ 时在 `.env` 增加 `WORKER_ENGINE=bullmq` 并执行 `docker compose up -d worker`；恢复 Temporal 时删除该行或改为 `temporal` 后重启 Worker。

> **主密钥保管红线**：`ENCRYPTION_MASTER_KEY` 用于加密数据库中的平台 OAuth 令牌、TikTok/YouTube 应用密钥、R2 凭据、OpenAI API Key 与 SMTP 密码。**部署完成后务必第一时间独立离线备份该密钥**——一旦丢失，数据库内已加密的凭据将无法解密。

## 4. 初装向导与部署后后台配置

容器启动后，先保护初装连接，再完成以下配置。

1. **通过初装向导完成环境自检与首个站点管理员创建**：
   - 按[初装令牌与管理员创建](setup.md)通过 HTTPS 或安全隧道完成自检和创建。管理员创建成功后，Web 自动删除令牌文件。初始化前普通注册返回 `SYSTEM_NOT_INITIALIZED`。
2. **绑定站点域名与自动 HTTPS**：
   - 将站点主域名的 DNS `A` / `AAAA` 记录解析至本服务器公网 IP。
   - 在系统设置的基础设置填入站点主域名并保存；`web` 后端校验后落库，并通过内网 `CADDY_ADMIN_URL` 更新 Caddy 配置（此阶段保留初始 IP `:80` 入口），由 Caddy 自动完成 ACME 证书签发与续期。
   - 后台定时探测 `https://<你的站点域名>/api/setup/status`，仅在 TLS 证书有效且返回已初始化状态时，自动下发更新关闭初始 IP `:80` 入口并在卡片显示关闭时间。
   - 证书生效后，将 `.env` 中的 `BETTER_AUTH_URL` 更新为 `https://<你的站点域名>`，并执行 `docker compose up -d web worker` 重启生效；改用 `https://<你的站点域名>` 访问，系统自动切换为 `Secure` Cookie 并以站点主域名作为回调基准。
3. **配置 Cloudflare R2 存储池**：
   - 在存储管理中添加至少一个 `active` 状态的 [R2 节点](#r2-接入准备)（桶权限保持私有并配置站点域名的 `PUT` / `GET` / `HEAD` CORS），保存并测试连通性，另按分片上传要求验证桶权限、条件合并和中止操作。在调度策略中按需调整源文件保留天数。
4. **配置 TikTok / YouTube 平台应用密钥**：
   - 在「平台接入」复制基于站点主域名生成的 OAuth 回调地址，填入 TikTok Developer Portal 与 Google Cloud Console。
   - 在网站管理页保存 Client ID 与 Client Secret。后端加密保存密钥，管理页只显示是否已配置。
   - 如启用 YouTube 推送，确保正式 HTTPS 域名可访问，反向代理允许回调 GET 与 POST，Web 能访问 Google Hub。将 `YOUTUBE_WEBHOOK_MODE` 设为 `observe`，生效后在平台接入核对订阅状态。验证真实推送后再选择 `recheck`。
   - 如启用 TikTok 发布回调，在开发者后台登记正式 HTTPS 域名下的 `/api/webhooks/tiktok`，核对应用 ID、密钥和服务器时钟。先用 `observe` 对照实际轮询结果，确认后可将 `TIKTOK_WEBHOOK_MODE` 改为 `recheck`。
   - TikTok 使用普通授权，核对账号资料、作品读取及发布权限。Google 项目同时启用 YouTube Data API v3 与 YouTube Analytics API v2。已有频道若未授予 `yt-analytics.readonly`，须重新授权并同意该权限后才能同步日报。连接后按账号授权结果核对实际权限。
   - 修改回调模式后，在部署目录执行 `docker compose up -d web` 应用配置。按公网联调清单检查回调、续订和轮询。
   - 分别验收基本资料、公开作品、日报和发布。保存应用密钥不代表平台审核通过，详见平台验证样本。
5. **按需配置附加能力**：
   - **用户管理**　检查并调整默认新用户套餐（账号数、每日发布数、存储容量、单文件大小）。
   - **SMTP 邮件服务**　如需邮箱验证和密码找回，在「系统设置 → 邮件服务」填写 SMTP 配置，发送测试邮件，确认收件后启用并保存。
   - **OpenAI 兼容 AI 服务**　如需发布页文案辅助，在「系统设置 → AI 服务」填写 Base URL、API Key 与模型名称，选择协议，启用并保存。
   - **调度策略**　在基础设置确认注册开关，在调度策略确认活跃用户窗口、同步周期、冷却期、任务保留期和 Worker 并发数。定时发布的最小提前量由排期规则固定。

## 5. 上线前安全核查清单

- [ ] 服务器仅暴露 `80` / `443` 端口，`postgres`、`web`、`caddy:2019` 均不可从公网直连。
- [ ] `ENCRYPTION_MASTER_KEY` 与 `BETTER_AUTH_SECRET` 已独立安全备份，`.env` 权限为 `600` 且未提交至 Git。
- [ ] `deployment.json` 已记录 Web、Worker 镜像摘要和共同的修订号，Compose 文件来自该版本的 Web 镜像。
- [ ] 初装向导已完成且永久关闭，`docker compose exec web test ! -e /var/lib/tikhub-setup/setup-token` 成功，普通注册接口无法提升角色。
- [ ] 在管理页绑定域名后 HTTPS 证书已正常签发，`.env` 中 `BETTER_AUTH_URL` 已更新为 `https://<你的站点域名>` 并重启 `web` / `worker`，HTTP 请求自动跳转至 HTTPS。
- [ ] 所有 Cloudflare R2 存储桶均为私有权限，且仅对站点主域名开放必要的 CORS 方法。
- [ ] 站点公开信息已核实，邮箱能收信，按正式站点检查核对主域名和分享预览。
- [ ] 按[运行状态巡检](operations.md#1-日常巡检与后台健康监控)核对 Web、Worker、Temporal 与已配置的服务。

本地构建、依赖分层和升级测试见[镜像分层与本地验收](images.md)。

## R2 接入准备

> 存储仅使用 Cloudflare R2。接入前核对迁移前提，真实云端验收范围见专项记录。

1. 按R2 存储为每个 Cloudflare 账号预建一个私有 R2 Standard 桶，核对计费周期并配置站点域名 CORS（分片上传向浏览器暴露 ETag）。
2. [R2 S3 兼容凭据](https://developers.cloudflare.com/r2/api/tokens/)限定目标桶 Object Read & Write。[账号令牌](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/)仅授目标账号 Account Analytics Read，自动周期再授 Billing Read。按管理页流程接入，禁止记录密钥和签名 URL。
3. 上线前完成真实单桶验证，确认监控和预算保护边界。

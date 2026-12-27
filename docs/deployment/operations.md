# 日常运维与故障排查指南

> Redis 故障按投递恢复与缓存隔离处理。不要从 AOF 重放结果不明的发布。

相关文档　[生产部署与安装指南](install.md) · 发布任务、状态机与数据同步架构 · 媒体与 Cloudflare R2 存储架构

**现状**　管理健康状态由应用探测，生产拓扑见 [Compose 文件](../../deploy/docker-compose.yml)。

## 1. 日常巡检与后台健康监控

日常巡检从管理后台顶栏打开「服务状态」，核对服务连通，检查任务积压，再到存储管理核对容量。排障时先在日志中心按级别和记录 ID 筛选，需要容器日志时再登录宿主机。

### 网站管理页内置监控指标（应用层实现）

为避免安全风险，**严禁向 `web` 容器挂载 `/var/run/docker.sock`**，所有后台监控均通过应用层探测与 PostgreSQL 查询实现：

- **组件存活状态（健康接口）**：
  - `web`：当前管理接口正常响应即在线。
  - `postgres`：执行当前数据库体积查询，返回连通状态与查询延迟（ms）。
  - `redis-core` 和 `redis-cache` 分别核对在线状态、延迟和内存。Compose 健康检查只验证 PING。Core 接近内存上限时还需检查写入错误、AOF 状态和投递积压。
  - `worker` 的[容器健康检查](../../apps/worker/src/healthcheck.ts)只查本进程 ID，要求状态为 `running` 且心跳距数据库当前时间不足 90 秒。管理端在线状态汇总所有实例，单个副本停机时仍可能在线。用 `docker compose ps` 逐个核对副本。
  - `caddy`：当配置了 `CADDY_ADMIN_URL` 时，后端通过内网探测连通状态并采集网关响应码。保持 2019 端口仅内网可用。自定义管理地址时，确保 [Caddyfile](../../deploy/Caddyfile) 中的 `admin.origins` 与 `CADDY_ADMIN_URL` 的协议、主机和端口一致。切换域名后等两次采样，核对实际响应码与区间增量。
- **平台请求采集**　平台接入出现缺样时，检查 Web 和 Worker 日志中的 `Platform HTTP metrics write failed`，核对迁移与保留窗口。无需为补齐样本重发视频。
- **进程资源与近期活跃**　查看健康接口中的进程平均 CPU 核数、常驻内存和近 15 分钟活跃人数。排查 Worker 时同时核对心跳时间。
- **磁盘与存储空间**：
  - **PostgreSQL 数据库体积**：通过 `pg_database_size(current_database())` 读取当前库占用。
  - **Cloudflare R2 用量**　[健康接口](../../apps/web/src/server/admin/ops.ts)读取各节点的 `used_bytes` 账面用量，页面汇总全站用量。账目偏差按节点账目校准排查。
  - **Web 容器根分区参考余量**：由 `web` 进程调用 `fs.statfs('/')` 读取所在分区的可用字节数（若 `postgres_data` 挂载在独立数据盘，完整磁盘占用仍以宿主机 `df -h` 为准）。
- **队列与异常积压**：
  - 健康接口返回排队、运行和失败任务数，以及结果未确认和 S3 清理失败数。在日志中心筛选 `ERROR` 查看失败任务和未恢复告警。
  - `pendingDispatch` 含未来排期。排查投递延迟时看 `dispatchDelaySeconds` 和已启用的告警阈值。若已确认但迟迟没有执行记录，先在队列控制确认相应队列是否暂停，再检查消费者连接和并发。Worker 心跳正常时也可能无法消费。

### 平台回调与告警排查

先在平台接入核对处理模式、统计窗口与最近接收时间。维护模式下平台回调仍会运行。

- **处理结果或认证限流缺样**　检查 Web 启动时间、数据库迁移和日志中的 `Administrator alert scan could not complete`。启动时的非完整分钟不计入，另预留一分钟落库。缺测期间保留已有告警。
- **验签失败增加**　在日志中心核对平台与时间。检查代理是否保留签名头和原始正文。TikTok 另核对服务器时钟和应用密钥。按分类规则区分签名错误和其他拒绝。
- **TikTok 返回成功但未匹配**　对照应用、授权账号、发布标识与发布状态。重复或忽略的事件也可返回 200。保留原轮询，避免重复发布。
- **YouTube 无订阅或租约过期**　检查模式、账号授权、用户活跃窗口、站点 HTTPS 地址、Hub 出站访问和入站 GET 验证。查 Web 日志中的 `YouTube subscription scan failed` 和 `YouTube subscription request failed`，切换域名后核对新租约。
- **已触发但没有邮件**　核对管理员邮箱验证、SMTP 配置及投递状态。告警恢复与投递结果分别显示。SMTP 接受邮件后还需核对收件箱。

需要暂停回调触发的复查时，将对应模式改为 `observe` 并按[安装说明](install.md)更新 Web。仅 YouTube 支持 `off`，关闭后不再续订或接收，Hub 端租约自然到期。两平台的常规轮询与同步继续运行。

### 宿主机命令行深度巡检

进入生产部署目录（含 `deployment.json` 与配套 `docker-compose.yml`）执行以下命令：

```bash
# 查看容器运行状态与健康检查
docker compose ps

# 查看实时日志（按需指定服务：caddy / web / worker / temporal / postgres / redis-core / redis-cache）
docker compose logs -f --tail=200 web worker

# 查看宿主机完整磁盘余量与容器资源占用
df -h
docker stats --no-stream

# 检查 Temporal 服务与 namespace（一次性 admin-tools 容器）
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator cluster health
docker compose run --rm -T --no-deps temporal-admin-tools temporal operator namespace describe --namespace default
```

Temporal 仅在内网 `tikhub` 网络提供 7233 端口，不映射宿主机端口，也不启用 Elasticsearch 或默认 UI。管理端健康接口暂不汇总 Temporal 状态；Temporal 不可用会通过 Worker 日志、`outbox_backlog` / `queue_backlog` 告警和 `docker compose ps` 暴露。

## 2. 版本升级与回滚

```mermaid
flowchart TD
    A[核对版本与备份恢复点] --> B[停止旧写入和消费]
    B --> C[按安装流程迁移并启动服务]
    C --> D{检查健康状态与业务结果}
    D -->|正常| E[继续巡检]
    D -->|异常| F[冻结写入与消费]
    F --> G{出现新写入或外部副作用}
    G -->|是或不确定| H[逐项核实平台和邮件结果 再决定修复方式]
    G -->|确认没有| I[按同一恢复点还原数据配置和镜像]
    I --> J[隔离旧队列并核对待处理任务]
    J --> K[核对通过后恢复服务]
```

生产环境统一通过在线安装器执行升级，严禁手动替换其他源码目录中的 `docker-compose.yml`。

### 标准升级流程

升级前核对[安装器的凭据处理](install.md)并备份部署配置。跨越[迁移 0022](../../packages/db/drizzle/0022_fine_starfox.sql)时任务表改名，旧应用无法直接访问新结构。切换与回滚按同一恢复点核对数据库、密钥、队列及平台结果。

1. **升级前强制备份数据库**（见第 3 节），并记录当前 `deployment.json` 中的 `revision`（40 位完整提交 SHA）以及 `webImage`、`workerImage` 的镜像摘要，作为回滚依据。
2. **执行在线安装器拉取新版本**。在原部署目录的上一级运行，默认目标为 `$PWD/tikhub`。自定义目录请用 `--directory` 指定原路径。可直接复用[初装命令](install.md#一键在线安装与校验流程)，也可使用下方管道命令。

   ```bash
   # 升级至最新正式发布镜像（latest）
   curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh | bash

   # 或升级至指定 40 位完整提交 SHA
   curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh | bash -s -- --version <目标40位SHA>
   ```
3. 按[进度说明](install.md#镜像拉取进度)核对当前镜像。[下载并发](images.md#镜像下载并发)不能按终端列出的层数判断。若长时间无输出，另开终端运行 `ps -ef | grep '[d]ocker pull'`，使用 systemd 时可查 `journalctl -u docker --since "10 minutes ago" --no-pager`。
4. 安装器按[安装指南](install.md#一键在线安装与校验流程)校验并固定镜像，提取配套部署包，执行数据库迁移与种子、初始化 Temporal schema、启动 Temporal 并创建 namespace，最后启动全部服务。
5. **升级后验证**。看到 `[Tikhub] 部署完成` 后，核对输出的提交 SHA 与 `deployment.json` 中的 `revision`，再检查 `docker compose ps`、日志及管理页「服务状态」，确认站点页面、登录态与后台任务消费正常。

### 镜像摘要解析失败

若报 `Image digest could not be resolved`，安装器未读到唯一有效的摘要，尚未提取文件或迁移数据库。按[安装指南](install.md#一键在线安装与校验流程)重新下载脚本，在原目录用原参数重试。仍失败时，在 Bash 命令末尾追加 `2> >(cat >&2)` 切换到普通输出，核对对应镜像的 `Digest` 行。

### 版本回滚

- **已确认数据库与消息结构兼容且无待核对副作用时**：确认目标编排支持 `SETUP_TOKEN_FILE`，再用升级前记录的 `revision` 切回对应镜像：

  ```bash
  curl -fsSL https://cnb.cool/mrzhang193/tikhub/-/git/raw/main/deploy/install.sh | bash -s -- --version <旧版40位SHA>
  ```
- **已执行不可逆数据库迁移时**：先停止 `web` 与 `worker`，核对升级后的写入和外部结果，确认可恢复后按第 3 节还原升级前的 PostgreSQL 逻辑备份，再执行上述命令切回旧版镜像。
- **仅回滚 Worker 引擎（阶段二，不换镜像）**：在部署目录 `.env` 增加 `WORKER_ENGINE=bullmq`，执行 `docker compose up -d worker`；旧 BullMQ 路径会重新投递 `task_outbox` 中 `queued` 行，旧 Redis 延迟消息由 `claim` 按 `deliveryId`/状态忽略。Temporal 服务可保留运行（不消费），观察窗口结束后再清理。恢复 Temporal 时删除该行或改为 `temporal` 后执行 `docker compose up -d worker`。

### Temporal 切换、回滚与对账

阶段二默认 `WORKER_ENGINE=temporal`，保留 BullMQ 代码与依赖作为回滚开关。切换采用受控停旧启新（短暂 Worker 暂停，Web 不停）：

1. 备份 PostgreSQL（含 `temporal` / `temporal_visibility` 库）与部署配置，记录 `deployment.json` 的 `revision`、`webImage`、`workerImage`。
2. 执行[对账 SQL](../../deploy/reconcile.sql)并保存输出。
3. `docker compose stop worker`，等待日志 `Worker stopped` 或最多 50 秒；核对 `worker_heartbeats` 为 `stopped`。Web 保持运行，期间新任务继续写入 `task_outbox`。
4. 再次对账；若有 `running` 且租约未到期的行，等待其完成或租约到期（最长 120 秒）。不要手工把发布记录改为 `published`。
5. 按安装流程升级到包含 Temporal 的版本（安装器会初始化 schema、启动 Temporal 并创建 namespace），或对已有部署执行 `docker compose up -d --wait temporal` 后创建 namespace，再 `docker compose up -d --wait worker`。
6. 核对 Worker 心跳 `running`、Temporal Worker 已轮询、`tikhub-maintenance` Schedule 已创建、dispatcher 开始处理到期行；再次执行对账 SQL，确认未来排期数量/时间一致、无活跃 dedupe 重复、各业务表均有活跃任务。

回滚步骤：

1. `docker compose stop worker`，等待在途 activity 结束或租约到期；Temporal 服务可保留运行。
2. 在 `.env` 设置 `WORKER_ENGINE=bullmq` 后 `docker compose up -d worker`（或切回旧镜像/旧 compose）。
3. 等待租约过期（≤120 秒）或旧 Worker 维护 `recoverLeases` 处理遗留 `running` 行：发布结果不明转 `manual_review`，其他按现有 `failJob` 规则重试/失败。
4. 再次执行对账 SQL，核对平台结果；无需恢复数据库（无 schema 变更）。

对账 SQL 位于 [deploy/reconcile.sql](../../deploy/reconcile.sql)，只读，可在切换前后与灰度期重复执行：

```bash
docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' < deploy/reconcile.sql
```

## 3. PostgreSQL 备份与恢复

PostgreSQL 是全站持久化业务数据库，包含用户数据、发布记录、加密后的平台/存储/AI/SMTP 凭据及系统配置。

### 手动与定时逻辑备份

```bash
umask 077
mkdir -p /var/backups/tikhub
backup="/var/backups/tikhub/tikhub_$(date +%Y%m%d_%H%M%S).dump"
docker compose exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$backup" &&
  docker compose exec -T postgres pg_restore --list < "$backup" > /dev/null
```

Temporal 的 `temporal` 与 `temporal_visibility` 数据库与业务库位于同一 PostgreSQL 实例，建议一并备份（Temporal 历史可按需从 `task_outbox` 重建，但备份可保留 workflow 历史与 Schedule 状态）：

```bash
for db in temporal temporal_visibility; do
  docker compose exec -T postgres sh -ec "pg_dump -U \"\$POSTGRES_USER\" -d $db --format=custom" > "/var/backups/tikhub/${db}_$(date +%Y%m%d_%H%M%S).dump"
done
```

- 建议通过系统 `cron` 每日凌晨执行一次自动备份，并保留最近 7~30 天副本，定期同步至异地存储（如独立 S3 备份桶）。
- **备份有效性校验**：定期在隔离环境恢复到独立库。参考隔离演练步骤，比较记录数与内容摘要，并验证新增任务仅写入目标库。

### 数据库恢复步骤

1. 先在独立新库恢复，保留原库。以下命令使用上文生成的备份路径，执行前确认 `tikhub_restore` 尚不存在。数据库用户和源库名由容器内的环境变量提供。

   ```bash
   set -e
   docker compose exec -T postgres sh -ec 'createdb -U "$POSTGRES_USER" tikhub_restore'
   docker compose exec -T postgres sh -ec 'pg_restore -U "$POSTGRES_USER" -d tikhub_restore --exit-on-error --single-transaction' < "$backup"
   docker compose exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d tikhub_restore -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM drizzle.__drizzle_migrations; SELECT status, count(*) FROM task_outbox GROUP BY status; SELECT result, count(*) FROM task_executions GROUP BY result;"'
   ```

2. 核对备份时的用户、发布、审计和任务记录。停写并执行 `docker compose stop web worker`。确认恢复点之后的外部副作用，保留原有配置和卷，隔离旧 Redis 数据。使用匹配的加密密钥。更新部署配置中的 `DATABASE_URL` 和 `POSTGRES_DB`，让应用、备份与健康检查指向同一目标库。

3. 在隔离环境运行 `docker compose up -d --wait`，检查登录、存储凭据读取、Worker 心跳、维护调度和测试任务执行记录。恢复期间保持用户入口关闭，核实差异后再切换流量。

> `caddy_data` 卷保存 ACME 证书与私钥；即使丢失也可在重新启动后由 Caddy 自动重新签发，但常规维护时应保留该卷以免触发 Let's Encrypt 签发频率限制。

## 4. 密钥保管与安全运维

- **`ENCRYPTION_MASTER_KEY`**：必须独立离线备份（如密码管理器或离线加密介质），严禁与数据库备份存放在同一公开位置，且严禁在无迁移脚本的情况下直接更换——更换将导致库内所有已加密凭据（OAuth Token、S3 密钥、平台密钥、YouTube 订阅密钥、AI/SMTP 密钥）无法解密。
- **Redis 凭据**　分别保管 `REDIS_CORE_PASSWORD` 和 `REDIS_CACHE_PASSWORD`。避免把包含连接串的 Compose 展开配置、容器环境或命令输出附在排障记录中。
- **`BETTER_AUTH_SECRET`**：轮换该值会使当前所有已登录用户的会话立即失效（需重新登录），仅在怀疑泄露时执行。
- **`SETUP_TOKEN`**：仅供初装使用。令牌未显示、创建中断或文件未清理时，见[初装排查](setup.md#验证与排查)。
- **日志脱敏核查**：排查问题导出日志时，确认不包含任何明文密钥、Token 或上传或下载的预签名 URL。

## 5. 常见故障排查

**发布已完成但未计入提交时段统计。** 本站提交时段分布按每条发布记录在 `task_outbox` 中最早一条 `publish_video` 任务的 `created_at` 统计（定时发布按提交时间计入，不依赖平台公开状态或 `publishedAt`）。核对对应任务记录是否仍在保留期内、以及筛选的账号和日期范围。已有完成回执时不要重发。YouTube 封面失败单独检查 `coverStatus`。

**账号有数据但作品不全。** 核对账号授权和最近的 `sync_account` 任务。新绑定先保存资料再排队，历史作品按分页规则分轮获取。TikTok 需要 `video.list`，YouTube 需要对应频道的上传列表。站外作品没有本地媒体记录。账号详情提示历史作品尚未同步完时，检查 `sync.historyPending` 和下一轮任务。核对是否有作品已转私密、账号权限缩减或断点失效。仅授权复查的任务不会推进历史分页。

**账号资料与历史指标对不上。** 最新平台资料不按日期回溯。核对所选账号、最近同步时间和 `GET /api/accounts` 的 `platformProfile`。TikTok 的资料权限与统计权限可分别授权。YouTube 简介来自频道查询，排查时先核对绑定频道。

**分析卡片显示破折号或排行缺项。** 先确认账号和日期筛选，再核对平台指标范围。期末日缺测、缺少可比基期和最近一次同步失败分别检查。作品播放变化排行要求有区间前和区间内两次有效采样。新绑定后已有累计播放量的作品也可能暂时无法参与变化排行。

**YouTube 视频已接受但封面未生效。** 先确认该目标指定了选帧或图片，再看发布记录的 `coverStatus` ，若任务失败，在日志中心搜索 `set_youtube_cover`。排队时检查发布并发与积压。失败时核对频道资格、授权及源对象可读性，选帧还需检查 FFmpeg。按封面处理规则单独判断结果，勿重新提交视频。

**素材已就绪但缺少编码或缩略图。** 在日志中心搜索失败任务 `inspect_media`，检查 Worker 是否在线、工具是否可执行、节点能否按 Range 读取，以及节点写入状态与剩余容量。写入待确认时按封面预留规则核对账目，勿手动清空键或扣减用量。

| 故障现象                                        | 常见原因                                                                  | 排查与处理步骤                                                                                                                                                                                                                                      |
| :---------------------------------------------- | :------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **绑定域名后 HTTPS 证书未签发或 IP 入口未关闭** | DNS、端口、ACME 限流或健康探测失败                                        | 从外网用 `dig +short <域名>` 核对 IP，确认 80、443 端口可达且 `https://<域名>/api/setup/status` 返回 `initialized: true`，检查 `docker compose logs caddy` 的 ACME 错误。修复后等待定时重试或重新保存域名；如需临时恢复 IP 入口，重新保存域名即可。 |
| **发布记录停留在 `manual_review`**              | 提交结果未知或状态查询耗尽                                                | 登录对应平台核实结果，对照发布记录排查，确认前不要重复提交。                                                                                                                                                                                        |
| **媒体文件状态为 `delete_failed`**              | 节点不可用或清理权限不足                                                  | 检查原节点凭据、删除对象和中止分片权限，修复后等待后台清理任务自动重试。                                                                                                                                                                            |
| **账号数据停止同步，状态为 `reauth_required`**  | 平台 OAuth `refresh_token` 过期或用户已在平台端撤销授权，系统自动熔断同步 | 通知对应用户在「账号管理页」重新完成 TikTok / YouTube 授权，授权成功后自动恢复调度。                                                                                                                                                                |
| **视频上传失败或无法续传**                      | CORS、节点权限、容量或续传条件不符                                        | 检查 PUT 跨域请求、套餐限额和节点余量。仅大文件失败时按分片要求核对桶权限、文件内容和预占时限。                                                                                                                                                     |
| **管理页显示 Worker 离线或任务长时间未消费**    | 容器异常、连接耗尽或任务租约未到期                                        | 检查 `docker compose ps`、`docker compose logs worker`、PostgreSQL 连接与锁。重启 Worker 后确认心跳恢复、过期幂等任务被接管。                                                                                                                       |

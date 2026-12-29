# apps/worker 协作规则

改动 `apps/worker` 前阅读本文与根目录 [AGENTS.md](../../AGENTS.md)。

- **素材读取底线**：从 Cloudflare R2 拉取素材发往 TikTok / YouTube 时，只用流式读取（`Readable`）或 HTTP `Range` 分片，禁止将完整素材一次性读入内存，或落盘到无清理策略的临时目录。唯一例外是 YouTube 自定义封面（`coverFileId`）：文件不超过 `publishCoverBytes`（2 MiB，见[平台接入与验收边界](../../docs/architecture/platform-integration.md)）时，允许在 [youtube-cover.ts](src/youtube-cover.ts) 整文件读入内存做校验与上传；超过 2 MiB 直接失败，其他视频与素材仍须流式处理。
- **任务幂等与投递**：执行 Temporal activity 前核对 PostgreSQL `task_outbox` 的任务 ID、投递代次、状态和到期时间，禁止双消费。Temporal workflow 去重不能证明平台发布成功。
- **发布结果未确认**：上传或提交阶段结果无法确认时进入 `manual_review` 只读状态，禁止自动重发。
- **并发与心跳**：发布、同步和清理分别限制并发，运行期配置优先，环境变量作兜底。保持定期心跳与优雅退出（`SIGTERM` / `SIGINT`）。
- **R2 同步与清理**：对象清理先中止未完成分片再删除对象，失败保留占用并退避重试。R2 用量同步按官方 API 读取并更新存储节点的用量与同步状态（同步错误、最近成功时间、下次同步时间）；可用性与暂停新写入由额度计算决定，接近免费额度暂停分配新写入，空间释放或周期恢复且其余额度充足时恢复轮询。
- **边界**：`apps/worker` 不与 `apps/web` 直接互导代码，通过 `packages/*` 共享逻辑、PostgreSQL 共享状态、Temporal 传递任务标识。

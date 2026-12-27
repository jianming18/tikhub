# apps/worker 协作规则

改动 `apps/worker` 前阅读本文与根目录 [AGENTS.md](../../AGENTS.md)。

- **视频读取底线**：从 Cloudflare R2 拉取视频发往 TikTok / YouTube 时，只用流式读取（`Readable`）或 HTTP `Range` 分片，禁止将完整视频一次性读入内存，或落盘到无清理策略的临时目录。
- **任务幂等与投递**：执行 Temporal activity 或消费 BullMQ 消息前核对 PostgreSQL `task_outbox` 的任务 ID、投递代次、状态和到期时间，禁止双消费。队列去重不能证明平台发布成功。
- **发布结果不明**：上传或提交阶段结果无法确认时转 `manual_review`，禁止自动重发。
- **并发与心跳**：发布、同步和清理分别限制并发，运行期配置优先，环境变量作兜底。保持定期心跳与优雅退出（`SIGTERM` / `SIGINT`）。
- **R2 同步与清理**：对象清理先中止未完成分片再删除对象，失败保留占用并退避重试。R2 用量同步按官方 API 读取并更新节点可用状态，接近免费额度暂停分配新写入，空间释放或周期恢复且其余额度充足时恢复轮询。
- **边界**：`apps/worker` 不与 `apps/web` 直接互导代码，通过 `packages/*` 共享逻辑、PostgreSQL 共享状态、Temporal（默认）/ BullMQ（回滚）传递任务标识。

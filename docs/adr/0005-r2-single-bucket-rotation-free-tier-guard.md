# Cloudflare R2 单账号单桶、多账号轮询与 90% 免费额度保护线

存储只使用 Cloudflare R2 Standard 私有桶，每个账号一个桶，新对象按最近选择时间在多个账号间轮询；有文件、预占或清理任务时禁止切换账号或桶。默认以免费额度的 90% 作为暂停新写入的保护线，暂停时保留读取、发布与清理，空间释放或计费周期恢复后自动恢复轮询。

## Considered Options

- 单账号单桶：免费额度容量不足，且无法隔离故障。
- 达到 100% 再停写：没有缓冲，容易触发平台侧限流或计费。

## Consequences

- 对象传/读/删走 S3 兼容接口，用量统计走 Cloudflare GraphQL Analytics；统计失败时暂时跳过新分配。
- 计费周期通过 Cloudflare REST `/accounts/:id/subscriptions` 读取，账号令牌需具备 Billing Read；周期无法确认或权限不足时按同步失败处理，不由 GraphQL 用量推断。
- 存储节点分为可用、只读与停用；Worker 从 R2 读取视频只允许流式或 Range 分片。

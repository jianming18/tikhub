# 双 Redis 实例：Core 与 Cache 分离

Core 保存 Better Auth 辅助存储、限流、分布式锁与平台门控，启用 AOF 与 `noeviction`；Cache 只保存可重建的查询缓存，关闭持久化并使用 `allkeys-lfu`。两者使用独立实例、凭据与内存上限，避免缓存淘汰挤掉登录与限流状态。

## Considered Options

- 单实例：缓存淘汰策略与持久化要求冲突，内存压力会同时影响认证与缓存。
- 只用 PostgreSQL：限流、锁与平台门控需要高频原子操作，不适合放进业务库。

## Consequences

- 部署需要两个 Redis 连接配置；Cache 可随时清空而不影响登录态。

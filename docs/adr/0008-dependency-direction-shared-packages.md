# 依赖方向与共享包边界

`apps/web`、`apps/api` 与 `apps/worker` 只依赖 `packages/*`，互不引用；`packages/*` 不引用任何 `apps/*`。跨应用共用的逻辑必须放进 `packages/*`，由 `biome.json` 的 `noRestrictedImports` 拦截越界引用。

## Considered Options

- 从一个应用导入到另一个应用：会把页面、接口与 Worker 的构建与运行时耦合在一起。
- 各应用各写一份：共享规则会漂移，测试与修复需要重复。

## Consequences

- 共享契约、数据访问、运行时与平台适配分别落在 `shared`、`db`、`redis`、`auth`、`accounts`、`storage`、`ai` 与 `platforms`。

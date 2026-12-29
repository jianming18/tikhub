# 文档唯一真理原则

接口契约、枚举与错误码以 `packages/shared/src/` 为准，表结构与迁移以 `packages/db/src/schema/` 为准，页面交互与组件以 `apps/web/src/` 为准；`docs/` 只保留代码推不出来的约束、部署运维与外部平台边界，不手抄字段级接口、表结构或界面文档。提交前执行 `pnpm run docs:check` 校验索引、大小、路径、脚本与链接。

## Considered Options

- 在文档里维护字段级接口与表结构：会随代码漂移，且与“代码即唯一真理”冲突。
- 不设文档索引：新增文档容易脱离文档地图，链接失效无人发现。

## Consequences

- 每个 Markdown 文档都必须在 README 文档地图中有链接；除根目录的 README、AGENTS、DESIGN、GLOSSARY 外，其余文档位于已登记的分类目录下。
- 单文档不超过 300 行与 20000 字节。

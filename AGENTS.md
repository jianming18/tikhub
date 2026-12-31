# Tikhub 协作约定

先读本文与 [README.md](README.md)，再按改动目录就近读取子规则：

- `apps/web/AGENTS.md`：前端 UI、Tailwind v4 + shadcn 主题与语义色、1920×1080、简体中文与浏览器验收。
- `apps/worker/AGENTS.md`：任务消费、流式/Range 读取、幂等、并发与心跳。
- `packages/db/AGENTS.md`：Drizzle 迁移、行锁事务、加密字段与单管理员。

## 范围与变更原则

- 遵守[核心范围](README.md#核心范围边界)。只支持 TikTok 和 YouTube，只提供邮箱密码登录，全站唯一管理员（`admin`）。
- 存储仅使用 **Cloudflare R2**，单账号单桶、多账号轮询，使用 Cloudflare 官方 API（对象传/读/删走 R2 官方 S3 兼容接口，用量统计走 GraphQL API）。接近免费额度暂停分配新写入，空间释放或周期恢复且其余额度充足时自动恢复。
- 保留**双 Redis 实例**（Core 与 Cache 分开，可同机部署）。
- 项目尚未正式部署，不保留旧版本、数据库或路由的兼容逻辑。删除功能时同步清理专属模型、接口、测试、词库与文档。
- 收到需求优先搜索仓库与 [docs/references/](docs/references/) 中的现成实现，先复用或按本站约定适配，不重复造轮子。
- 对照 Postiz v2.31.0 的实现差异统一登记在[Postiz 差异台账](docs/product/postiz-differences.md)；照搬与偏差原因一并记录，未入账按缺陷处理。
- **代码即唯一真理**：接口契约、枚举、错误码以 `packages/shared/src/` 为准，表结构与迁移以 `packages/db/src/schema/` 为准，页面与交互以 `apps/web/src/` 为准。`docs/` 只保留代码推不出来的关键决策、部署运维与外部平台边界，不再手抄字段级 API/DB/UI 文档。

## 工程与模块化约束

- 使用 pnpm workspace、Biome 和 Vitest。根 `.npmrc` 保持 `save-exact=true`，依赖写精确版本，禁用 `^`、`~`、`latest`。
- 环境变量经配置模块统一读取和校验，禁止散读 `process.env`。
- 代码按职责模块化拆分（校验 Schema / 查询 / 业务 / UI 各司其职）。**单文件超过 400–600 行时再评估拆分**，不为卡行数硬拆连贯流程；平台协议、数据访问集合等天然内聚的长文件可保留。`pnpm run size:report` 只列出超过 600 行的文件供评估，不作为失败条件。
- **避免过度拆分**：仅供单一模块使用的简单辅助函数优先就近定义，不做无意义的中间包装或 1 行转出。改到某模块时可顺手将历史上因行数限制产生的过度拆分合并回去，并清理无用导出；公共契约、安全边界与多处复用逻辑保持独立。
- 表单与 API 入参/出参 Zod Schema、核心枚举与稳定错误 `code` 统一定义在 `packages/shared`，前端、路由和 Worker 直接复用，按 `code` 处理错误。
- **依赖方向**：`apps/web`、`apps/api` 与 `apps/worker` 只依赖 `packages/*`，互不引用；`packages/*` 不引用任何 `apps/*`。**跨应用共用的逻辑必须放进 `packages/*`（按运行时放 `shared`/`db`/`redis`/`auth`/`storage`/`ai`），不得各写一份。** `biome.json` 的 `noRestrictedImports` 会拦截越界引用。
- **NestJS 装饰器元数据**：`apps/api` 的构造注入依赖 TypeScript 装饰器元数据，`biome.json` 对 `apps/api/**` 关闭 `useImportType`；不要将注入类改成 `import type`，否则 `tsc` 产物的 `design:paramtypes` 会丢失。

## 复用清单

新写工具函数、外壳组件或请求代码前，先按下表和这 4 处搜索：`packages/shared/src`（前后端通用）、`packages/shared/src/server`（仅服务端）、`apps/web/src/lib`（仅 Web）、`apps/web/src/components/shadcn`（UI 组件）。

| 场景                    | 必用                                                                                                                         | 禁止                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| UTC 日期 / 按天区间     | `@tikhub/shared` 的 `utcDay`、`utcDays`                                                                                      | `toISOString().slice(0, 10)`                                        |
| 百分比显示              | `useFormatter().number(x, "percent")`，格式在 `apps/web/src/i18n/request.ts`                                                 | 组件内 `Intl.NumberFormat` / `toLocaleString` 写 `style: "percent"` |
| 等待视频事件、读时长    | `apps/web/src/lib/video-metadata.ts` 的 `videoEvent`                                                                         | 手写 Promise + 定时器                                               |
| 预签名直传              | `apps/web/src/lib/presigned-upload.ts` 的 `putPresigned`；需要进度条时用 `apps/web/src/lib/video-upload.ts` 的 `uploadVideo` | 组件内直接 `fetch(url, { method: "PUT" })`                          |
| 读 Webhook / 回调请求体 | `@tikhub/shared/server` 的 `readBoundedBody`（API 经 `WebResponseAdapter` 传入标准 `Request`）                               | 手写 `arrayBuffer()` 加长度判断                                     |
| YouTube Data API        | `packages/platforms` 的 `dataApi`（`googleapis`）；仅可续传上传保留手写                                                      | 手写 `fetch` 调 Data API                                            |
| 调度配置合并            | `@tikhub/shared` 的 `resolveScheduler`                                                                                       | Web、Worker 各自合并环境变量与库中配置                              |
| 图表（分析/管理页）     | `apps/web/src/components/shadcn/chart.tsx`（基于 `recharts`）；总览涨跌大屏用 `lightweight-charts@5.4.0`（ADR 0015）         | 再包一层只改属性名的外壳；大屏外再引入其他图表库                    |
| 浏览器验收脚本          | `scripts/browser-harness.mjs` 的 `browserTarget`、`browserAccount`、`signIn`                                                 | 复制脚本开头样板                                                    |
| 环境变量                | 各包 `env.ts` / `apps/web/src/lib/config.ts` / `apps/api/src/config/env.ts`                                                  | 散读 `process.env`（`noProcessEnv` 会报错）                         |
| 顶栏插槽响应式判断      | `apps/web/src/lib/workspace-hooks.ts` 的 `DESKTOP_TOOLBAR_QUERY`、`useMediaQueryState`                                       | 在 `ToolbarSlot` 页面使用默认 `false` 的 `useMediaQuery`            |

表中「禁止」列能静态识别的写法由 `biome-plugins/` 拦截。新增共享函数后同步补一行；同一种写法在审查中第二次出现时，再为它加一条插件。

- **提交前审查**：新增共享导出、新包装层或引入新库时，提交前先对照本表、锁定依赖与 `docs/references/` 做一次反手搓审查，只看新增部分。
- **拆分任务**：按文件边界拆分任务时，在任务说明里列出本任务可能复用的现有函数。

## 安全与业务底线

- **权限与隔离**：后端校验所有权限，普通用户的平台账号、素材、作品与发布目标读写必须限定当前用户 ID；全站唯一管理员（`admin`）经后端显式角色校验后可查看并代操作全站资源（首版单次发布保持同一用户归属），高危跨用户操作须记录审计日志。管理页和接口仅 `admin` 可访问；唯一管理员仅经 `/setup` 配合 `SETUP_TOKEN` 创建。
- **密钥安全**：平台令牌/密钥、R2 凭据、OpenAI API Key、SMTP 密码等经 AES-256-GCM（独立随机 IV、`v1:` 前缀）加密落库，主密钥只经环境变量注入。管理页已保存密钥只可覆写，永不回显明文。
- **事务、限额与幂等**：限额（连接账号数、每日发布数、存储容量、单文件大小）在事务行锁内校验并原子预占；任务投递经事务 Outbox 与 Temporal 保证幂等。
- **发布安全**：发布结果未确认必须进入 `manual_review` 只读状态，禁止自动重发。
- **禁止 Mock 进入运行路径**：应用运行路径不得包含 Mock 开关、假数据、模拟登录或模拟接口；仅保留自动化测试专用的隔离数据与故障模拟，且不得被非测试运行代码导入。唯一例外是**涨跌大屏**的**逐分钟估算**：只由显示层按**小时播放量快照**确定性生成（种子固定可复现，不落库，不进入统计与**导出**），整点边界保持真实快照值，页面标注分钟数值为估算；不得扩展为其他页面、接口或替代真实数据的来源（[ADR 0018](docs/adr/0018-overview-minute-estimate.md)）。

## 质量验收与交付

验收口径见[验收口径](docs/verification/acceptance.md)与 [ADR 0013](docs/adr/0013-acceptance-gates.md)：只做开发验收，上线前硬门槛单列。

- **纯文档**：核对事实、路径、链接和锚点，运行 `pnpm run docs:check` 与 `git diff --check`。改文档前先读 [GLOSSARY.md](GLOSSARY.md)，使用词条名并避开 `_Avoid_` 词；`docs:check` 会拦截无歧义禁用词与不存在的仓库路径。
- **每笔代码交付**：运行 `pnpm run typecheck`、`pnpm test --maxWorkers=2`（含全量集成）、`pnpm run lint`、`pnpm run knip`、`pnpm run docs:check` 与对应构建；界面改动追加桌面端 1920 × 1080 浏览器实测。测试不设覆盖率指标，新增或修改的行为须有测试或说明。
- **清理/重构**：删除导出、模块、依赖或路由时运行 `pnpm run knip`、`pnpm test`、`pnpm run docs:check`。
- **替换库或大迁移**：按「接入新实现 → 切换调用方 → 清壳」至少拆成 3 次提交。清壳提交须全仓搜索旧库的属性名和接口名，删除兼容外壳与无用属性，再运行 `pnpm run knip`。
- **Postiz 差异台账**：对照 Postiz v2.31.0 的实现差异统一登记在[Postiz 差异台账](docs/product/postiz-differences.md)；新增或修改对照实现时同步入账，未入账的差异按缺陷处理。
- **前端页面**：保持现有布局、样式、文案与交互；新增可见差异须先经用户确认并登记；用户可见的视觉或交互改动先给截图或原型确认。
- **自动检查**：推送 `main` 后 CNB「代码检查」流水线依次运行 lint、typecheck、内部包构建、构建 Web 应用、构建 API 应用、test、knip 与 docs:check。失败须先修复，再发布镜像。
- **上线前硬门槛**：完整清单以[验收口径 §5](docs/verification/acceptance.md#5-上线前硬门槛)为准，包括真实 Cloudflare R2（单桶轮询、真实配额与分片上传）、真实 TikTok/YouTube OAuth 与发布/数据读取及公网 Webhook、真实 SMTP 与 OpenAI 兼容接口、ffprobe/FFmpeg 生产镜像与大视频峰值内存、从拆分前旧部署直接升级、公网 DNS 与 ACME 证书签发及生产 Caddy 配置重载；真实 CNB 流水线执行与完整真实服务器部署演练不算硬门槛。
- 本机测试、构建与缓存目录放在仓库外（当前开发机约定为 `/data` 下）。交付时说明改动文件、已验证项、未验证边界与跳过原因，并附证据路径。
- 推送 CNB 使用用户名 `cnb` 和 Token 组成的显式 HTTP Basic Authorization header。

## Agent skills

### Issue tracker

Issue 和 spec 以本地 markdown 文件放在 `.scratch/<feature>/`。见 `docs/agents/issue-tracker.md`。

### Triage labels

默认五个 triage 角色：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文：仓库根目录的 `GLOSSARY.md` 与 `docs/adr/`。见 `docs/agents/domain.md`。

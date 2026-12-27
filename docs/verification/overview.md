# 测试与验收入口

本页集中列出质量门禁命令与验证边界；详细断言以测试代码和 `package.json` 脚本为准。

## 1. 常用质量命令

```bash
pnpm run typecheck      # 全库 TypeScript 类型检查
pnpm test               # 全库 Vitest 单元与默认测试
pnpm run lint           # Biome 代码检查
pnpm run knip           # 未使用导出与依赖检查
pnpm run docs:check     # 文档索引、体积、路径、脚本与锚点检查
```

- 纯文档改动：运行 `pnpm run docs:check` 与 `git diff --check`。
- 集成测试需要 PostgreSQL 与双 Redis（Core/Cache），Temporal 集成测试另需 Temporal 开发服务器（`TIKHUB_TEMPORAL_ADDRESS`）；本机可通过 Docker（`postgres:18.3`、`redis:8.2.3-alpine`）与 Temporal CLI 隔离运行。
- 本机测试、构建与缓存目录统一放在 `/data` 下。

## 2. 浏览器回归脚本（真实模式）

在根目录 [package.json](../../package.json) 中已封装以下 Playwright 回归脚本：

- `pnpm run test:storage:browser`
- `pnpm run test:settings:browser`
- `pnpm run test:pagination:browser`
- `pnpm run test:publish-groups:browser`
- `pnpm run test:csp:browser`

脚本通过 [browser-harness.mjs](../../scripts/browser-harness.mjs) 使用真实账号登录，运行前需准备隔离测试库与真实 Web 服务（`NODE_ENV=production` 或真实认证配置），并设置以下环境变量：

- 普通用户：`TIKHUB_BROWSER_EMAIL`、`TIKHUB_BROWSER_PASSWORD`
- 管理员：`TIKHUB_BROWSER_ADMIN_EMAIL`、`TIKHUB_BROWSER_ADMIN_PASSWORD`
- 发布账号：`TIKHUB_BROWSER_ACCOUNT_USERNAME`（默认 `jamieframes`）
- 存储脚本：`TIKHUB_BROWSER_R2_ACCOUNT_ID`、`TIKHUB_BROWSER_R2_BUCKET`、`TIKHUB_BROWSER_R2_ACCESS_KEY_ID`、`TIKHUB_BROWSER_R2_SECRET_ACCESS_KEY`、`TIKHUB_BROWSER_R2_ANALYTICS_TOKEN`（真实隔离 R2 测试桶）

先通过真实 `/setup` 与注册流程创建管理员和普通用户，再运行 `pnpm run test:browser:fixtures`（[browser-fixtures.mjs](../../scripts/browser-fixtures.mjs)）向隔离测试库写入发布账号、存储节点与分页作品快照（脚本拒绝非测试库）。`check-storage-browser.mjs` 的权限、CORS 与计费周期失败场景通过 Playwright 路由拦截模拟；其余流程调用真实接口。无真实 R2 凭据时，以 `admin.integration.test.ts`、`r2-preflight.test.ts` 与 `storage.integration.test.ts` 作为替代验证。

脚本未覆盖的界面改动，按桌面端 **1920 × 1080**、主题配色、简体中文、键盘焦点与控制台无报错人工复核。

## 3. 验收边界

- 单元测试与集成测试中的故障模拟不等价于生产验收。
- **真实外部服务必须单独验收**：TikTok / YouTube OAuth 与发布权限、公网 Webhook 回调、Cloudflare R2 真实配额与分片上传、OpenAI 兼容接口、SMTP 发信、ffprobe/FFmpeg 生产镜像与大视频峰值内存。
- 交付时明确列出改动文件、已验证项、未验证边界与跳过原因。

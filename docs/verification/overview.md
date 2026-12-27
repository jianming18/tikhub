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
- 集成测试需要 PostgreSQL 与双 Redis（Core/Cache），本机可通过 Docker（`postgres:18.3`、`redis:8.2.3-alpine`）隔离运行。
- 本机测试、构建与缓存目录统一放在 `/data` 下。

## 2. 浏览器回归脚本（Mock 模式）

在根目录 [package.json](../../package.json) 中已封装以下 Playwright 回归脚本：

- `pnpm run test:storage:browser`
- `pnpm run test:settings:browser`
- `pnpm run test:pagination:browser`
- `pnpm run test:publish-groups:browser`
- `pnpm run test:csp:browser`

脚本未覆盖的界面改动，按桌面端 **1920 × 1080**、主题配色、简体中文、键盘焦点与控制台无报错人工复核。

## 3. 验收边界

- 模拟测试与本地 Mock 不等价于生产验收。
- **真实外部服务必须单独验收**：TikTok / YouTube OAuth 与发布权限、公网 Webhook 回调、Cloudflare R2 真实配额与分片上传、OpenAI 兼容接口、SMTP 发信、ffprobe/FFmpeg 生产镜像与大视频峰值内存。
- 交付时明确列出改动文件、已验证项、未验证边界与跳过原因。

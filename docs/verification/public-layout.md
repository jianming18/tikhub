# 公开页流式布局验收记录

- **范围**：2027-01-01 用户确认的选项 A（流式满宽，字体与控件不变）：公开页（首页、认证与初装、合规页）移除固定 `max-w`，顶栏、页脚、通知条与主体容器流式满宽，水平内边距使用 `apps/web/src/app/globals.css` 的 `page-gutter`（`padding-inline: clamp(2rem, 4vw, 6rem)`）；合规页长文正文限制约 70ch；认证页保持 Midday 式单列居中卡片，卡片外宽 34rem（内表单内容 28rem / 448px）。
- **改动**：`apps/web/src/components/public/public-shell.tsx`、`apps/web/src/components/public/landing.tsx`、`apps/web/src/components/public/legal-page.tsx`、`apps/web/src/components/layout/auth-shell.tsx`、`apps/web/src/app/globals.css`、`DESIGN.md`、`docs/references/frontend.md`、`docs/product/postiz-differences.md`。
- **验证**：`pnpm run lint`、`pnpm run typecheck`、`pnpm run docs:check`、Web 构建（`API_INTERNAL_URL=http://127.0.0.1:3001`）与 Web 单元测试（46 文件 229 用例通过，3 文件 4 用例跳过）通过；1920×1080 与 2560×1440 浏览器实测 `/`、`/login`、`/privacy`：0 控制台/页面错误、页面无横滚、键盘焦点可达且可输入，`/register`、`/forgot-password`、`/setup`、`/terms` 在 1920×1080 同为 200 且无报错；视口 1920/2560 时容器内边距 76.8/96px，认证主列 544px（卡片 512px，表单内容 446px，即 28rem 减卡片 1px 边框），合规页正文不超过 70ch；前后截图证据 `~/.capy/artifacts/captain-captain-zewetq/renders/TIKH-23/`。
- **未验/跳过**：`pnpm run knip` 在本机以 `Illegal instruction`（退出码 132）崩溃而跳过；未改动工作台页面、文案、配色与字号。

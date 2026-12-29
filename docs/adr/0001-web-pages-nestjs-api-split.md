# Web 只做页面与 SSR 适配，NestJS 承接全部业务接口

浏览器继续请求同源 `/api/...`，由 Next.js 的 `fallback` rewrite 代理到 NestJS API；Web 不再保留 `app/api` route，也不引入跨域直连。生产入口随后改由 Caddy 将 `/api` 与 `/api/*` 直连 API，见 [ADR 0014](0014-caddy-direct-api-proxy.md)；Web 的 rewrite 保留用于本地开发。这样保持同源 cookie、CSP `connect-src 'self'` 与一键部署入口不变，同时让业务接口集中在 NestJS 中。

## 更新（2026-12-29）

正文保留决策时的历史表述。当前实现中，生产页面 enforced CSP（`Content-Security-Policy`）仅包含 `frame-ancestors 'none'`、`object-src 'none'`、`base-uri 'self'` 与 nonce `script-src`、`frame-src 'none'`、`worker-src 'self' blob:`；`connect-src 'self' https://*.r2.cloudflarestorage.com` 等完整指令仅出现在 Report-Only 观察策略（`Content-Security-Policy-Report-Only`）中，见 `apps/web/src/server/security-headers.mjs` 与 `apps/web/src/proxy.ts`。

## Considered Options

- 保留 Next.js API route：与拆分目标冲突，业务逻辑继续散在页面应用里。
- 跨域直连 API（`NEXT_PUBLIC_API_URL`）：需要改 CSP、cookie 与部署配置，违反“前端与部署保持不变”。
- `afterFiles` rewrite：会在动态路由前匹配并遮蔽旧动态 route，已复现，因此用 `fallback`。

## Consequences

- API 使用全局前缀 `api`、原始 body 解析、默认拒绝的访问守卫、统一成功/错误 envelope 与标准 `Request`/`Response` 适配。
- Web 的 SSR 直接读取共享包；页面安全响应头由 Next 设置，接口安全响应头由 API 设置。

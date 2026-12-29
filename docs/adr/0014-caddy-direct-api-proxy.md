# Caddy 将 /api 与 /api/* 直连 API 服务

生产入口（初始 Caddyfile 与管理页下发的域名配置）由 Caddy 直接把 `/api` 与 `/api/*` 反向代理到 `api:3001`，其余路径代理到 `web:3000`；Web 的 Next `fallback` rewrite 仅保留给本地开发与直接访问 Web 的场景。两路代理都移除 `Accept-Encoding`、覆写 `X-Tikhub-Client-IP`，并关闭上游传输压缩。

## Considered Options

- 保持 Web 转发 `/api/*`（ADR 0011 的最小变更路径）：多一跳应用代理，Web 承担与页面无关的接口流量；用户已确认现在实施直连。
- 让浏览器跨域直连 API：需要改 CSP、cookie 与部署配置，违反前端与一键部署入口保持不变。

## Consequences

- [deploy/Caddyfile](../../deploy/Caddyfile) 与 [packages/shared/src/server/caddy.ts](../../packages/shared/src/server/caddy.ts) 的 `domainConfig` 生成同一套路由：`/api`、`/api/*` → `api:3001`，其余 → `web:3000`；域名站点仍只在其路由最前追加 HSTS 响应头，初装 IP 入口不下发 HSTS。
- [deploy/docker-compose.yml](../../deploy/docker-compose.yml) 的 `caddy` 同时等待 `web` 与 `api` 健康。
- API 直接收到客户端请求：Caddy 保留原始 `Host` 并追加转发头，API 的 `authOrigin` 与 `WebResponseAdapter` 继续按 `Host` / `X-Forwarded-Host` 归一化来源；`X-Tikhub-Client-IP` 仍是限流与审计的唯一客户端 IP 来源。
- 一键部署入口、命令、脚本与操作流程不变；Web 的 `/api` rewrite 与 `API_INTERNAL_URL` 继续服务本地开发与 Web 内部直连。
- ADR 0011 的部署最小变更路径继续有效，Caddy 直连部分由本文替代。

## Verification

- `packages/shared/src/server/caddy.test.ts` 断言 `domainConfig` 生成的 bootstrap/site 路由与 [deploy/Caddyfile](../../deploy/Caddyfile) 同步：`/api`、`/api/*` → `api:3001`，其余 → `web:3000`；HSTS 仅追加在域名站点路由最前。`apps/api/src/modules/admin/admin.integration.test.ts` 的 `domainConfig` 断言同步改为 subroute 路径路由结构。
- 真实 `caddy:2.11.2-alpine` 容器（mock 上游 web `:13000` / api `:13001`）：Caddyfile 版与 `domainConfig` JSON 版（域名站点 `:18443`、初装入口 `:18081`，测试时关闭 `automatic_https`）均验证 `/api`、`/api/foo` 到 api，`/foo`、`/apix` 到 web；`X-Tikhub-Client-IP` 为 `127.0.0.1`；上游收到的 `Accept-Encoding` 为空；`Strict-Transport-Security` 仅出现在域名站点响应。
- 未验边界：真实公网 DNS/TLS/ACME 证书签发与生产 Caddy 配置重载；真实服务器部署。

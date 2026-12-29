# 部署最小变更路径

一键部署的入口、命令、脚本与操作流程保持不变：Caddy 仍代理 Web，Web 把 `/api/*` 代理到新增的 API 服务（后续更新：Caddy 现将 `/api` 与 `/api/*` 直连 API，见 [ADR 0014](0014-caddy-direct-api-proxy.md)）；镜像发布扩展为 Web、Worker 与 API 三个镜像，安装脚本拉取并校验三个镜像并记录 API 镜像。迁移、种子、初装令牌与状态检查仍使用 Web 容器。

## Considered Options

- 让 Caddy 直接代理 API：会改动一键部署入口与配置，超出最小变更范围。
- 新增独立部署脚本或编排：会改变用户已有的安装与升级流程。

## Consequences

- Compose 新增 API 服务并共享安装数据卷，Web 等待 API 健康后启动。
- 检查流水线构建 API 镜像，发布流水线发布三个镜像。

# 验收门禁与上线前硬门槛

代码交付按开发验收门禁执行；真实外部服务联调、生产媒体探测与旧部署升级单列为上线前硬门槛，不作为每笔代码交付的开发验收。完整验收口径见 [docs/verification/acceptance.md](../verification/acceptance.md)。

## Considered Options

- 每笔代码交付都跑真实外部联调与真实部署：缺少凭据与公网环境，成本高且不稳定，阻塞日常交付。
- 只跑单元测试：无法覆盖拆分后的真实服务链路与界面回归，遗漏集成缺陷。

## Consequences

- 每笔代码交付运行 typecheck、单元与全量集成测试、lint、knip、docs:check 与对应构建；界面改动追加浏览器实测。
- 测试不设覆盖率指标；新增或修改的行为须有测试或说明。
- 只保持桌面端 1920 × 1080 与简体中文；现有页面布局、样式、文案与交互保持不变，新增可见差异须经用户确认；用户可见的视觉或交互改动先给截图或原型确认。
- 设计红线唯一来源为 [DESIGN.md](../../DESIGN.md)，[apps/web/AGENTS.md](../../apps/web/AGENTS.md) 只保留 Web 实现约定并指向 DESIGN.md，根 [AGENTS.md](../../AGENTS.md) 管跨应用规则与验收。
- 对照 Postiz v2.31.0 的实现差异统一登记在 [Postiz 差异台账](../product/postiz-differences.md)；每条记录 Postiz 文件/函数、本站做法、差异原因与用户确认状态，未入账按缺陷处理。
- 上线前硬门槛：真实 R2、TikTok/YouTube OAuth 与发布、公网 Webhook、SMTP、OpenAI、ffprobe/FFmpeg 生产镜像与大视频峰值内存、旧部署直接升级、公网 DNS/TLS/ACME 与生产 Caddy 重载；真实 CNB 流水线与真实服务器部署不算硬门槛。
- 交付说明包含改动文件、已验证项、未验证边界、跳过原因与证据路径；用户可见改动须经用户确认。

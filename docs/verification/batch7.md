# 批次 7 验收记录（AiModule：4 个 live 方法）

本页记录架构拆分批次 7（AI）的迁移范围、测试、契约对照、代理验证与浏览器实测；质量门禁命令与验收边界见[测试与验收入口](overview.md)。

## 迁移范围

`GET /api/ai/availability`、`POST /api/ai/generate`、`POST /api/ai/candidates`、`POST /api/ai/drafts/candidates` 共 4 个 live 方法由 `apps/api` 的 `AiModule` 承接；`AiService` 包装 `@tikhub/ai`，`AiCandidatesService` 承接候选与草稿候选逻辑，复用 `RateLimitService` 的 AI 全局 300/60 秒 + owner 6/60 秒 tokenBucket 限流。保持 OpenAI `chat_completions`/`responses` 协议、OpenCode 请求头、超时/重试、指标（`ai_succeeded`/`ai_failed`/`ai_input_tokens`/`ai_output_tokens`）、日志脱敏、`AI_SERVICE_DISABLED` 503、`AI_UPSTREAM_FAILED` 502、`VALIDATION_ERROR` 400、`RATE_LIMITED` 429、`RATE_LIMIT_UNAVAILABLE` 503 与结果未知语义；`/publish` 页面布局/样式/文案/交互未改。

## 测试

- API 单元测试 `apps/api/src/modules/ai/ai.test.ts` 29 个用例：迁移旧 `server/ai.test.ts` 的 AI 路由/运行时用例（generate 双协议 12 场景、Responses 输出优先级、上游错误脱敏、网络/超时重试、校验/超长/空白响应、503 不可用、candidates 校验与字段约束、drafts 失败隔离与顺序、未登录/外部批次边界），并新增 availability 用例；OpenAI 上游使用本地 fetch 替身，不访问真实 OpenAI。
- API 集成测试 `apps/api/src/modules/ai/ai.integration.test.ts` 7 个场景：鉴权/Origin/待同意边界；availability 读取；双协议 generate 与指标落库；校验/禁用/上游失败脱敏；AI 限流 6×200 + 第 7 次 429 与 Redis 不可用 503；candidates 校验与非法 copy；真实草稿记录（成功/空 copy/版本冲突/跨批次/外部批次）与失败隔离。
- Web 管理端测试 `apps/api/src/modules/admin/admin-settings-ai.test.ts` 12 个用例：保留旧 `server/ai.test.ts` 中 admin settings AI 测试/模型列表用例（双协议连通性、上游错误脱敏、模型列表排序/新端点密钥/7 种上游失败）。
- 限流单元测试 `apps/api/src/common/rate-limit.service.test.ts` 新增 AI 全局+owner tokenBucket 与不记录 auth limit 用例；Web `rate-limit.test.ts` 移除仅 AI 使用的 `limitAiRequest` 用例。
- 全量集成：见下方“检查命令输出”。

## 契约对照

删除旧 route 前对比旧 Web route（3105）与 API（3001，同一 personal DB、同一 `BETTER_AUTH_URL` 与 Redis 前缀）23 个用例全部一致：availability 未登录/启用/禁用；generate 未登录/错误 Origin/非法 body/双协议成功/上游 401/禁用；candidates 未登录/错误 Origin/非法 body/成功/非法 copy/禁用；drafts 未登录/错误 Origin/非法 body/外部批次/成功/禁用；AI 限流 6×200 + 第 7 次 429。JSON `Content-Type` 归一化（旧 `application/json` vs API `application/json; charset=utf-8`）。证据 `~/.capy/artifacts/captain-captain/logs/batch7-browser/contract-comparison.json`。

## 代理验证

Web 3101 → API 3001 验证 4 个方法的状态码、headers、错误 envelope、AI 429 与 503（含 `RATE_LIMIT_UNAVAILABLE`），25/25 通过；证据 `~/.capy/artifacts/captain-captain/logs/batch7-browser/proxy-verify.json`。

## 浏览器实测

1920×1080 简体中文真实模式，Web 3101 + API 3001（admin DB，`BETTER_AUTH_URL=http://127.0.0.1:3101`）：`/publish` 页面 AI 按钮（标题/描述/标签翻译与扩写 6 组合、采用/撤销/丢弃、AI 未配置时禁用并提示“AI 文案辅助未开启”、空内容提示“请先输入内容”），37/37 检查通过；布局/样式/文案/交互与基线一致；0 控制台/页面错误、0 失败请求。证据 `~/.capy/artifacts/captain-captain/logs/batch7-browser/browser-test.json` 与 5 张截图。

## 已知差异与未验边界

JSON `Content-Type` 字符集差异；方法不匹配仍为 404；真实 OpenAI 兼容接口未联调（使用本地 fetch 替身，单独记录）；`deploy/`、`.cnb.yml`、`.cnb/` 未修改。

# 批次 6 验收记录（SettingsModule：5 个 live 方法）

本页记录架构拆分批次 6（个人设置）的迁移范围、测试、契约对照、代理验证与浏览器实测；质量门禁命令与验收边界见[测试与验收入口](overview.md)。

## 迁移范围

`GET/PATCH /api/settings/profile`、`POST /api/settings/password`、`DELETE /api/settings/account`、`POST /api/settings/policies` 共 5 个 live 方法由 `apps/api` 的 `SettingsModule` 承接；保持个人资料/配额/用量/管理员 storageSummary、改密校验与每用户 6 次/60 秒限流、删除账号清理/会话撤销/缓存清理/YouTube 撤权（仅事务提交后发送）、政策同意幂等与管理员不可删除/修改等既有行为；`DELETE /api/settings/account` 与 `POST /api/settings/policies` 允许待同意政策用户访问。

## 测试

- API `settings.integration.test.ts` 6 个场景：鉴权/Origin/待同意边界；profile/quota/usage/管理员 storageSummary/校验；改密与限流；政策同意幂等/并发/管理员 403；删账号清理/会话撤销/缓存清理/YouTube 撤权；自删 YouTube 撤权仅提交后发送。
- 单元测试：`packages/shared/src/storage-summary.test.ts` 1 个、`apps/api/src/modules/settings/site-availability.service.test.ts` 1 个。
- Web 测试调整：`personal-settings.integration.test.ts` 保留登录重定向测试；`site-availability.integration.test.ts` 保留会话生命周期测试；`youtube-revocation.integration.test.ts` 保留管理员删除用例；`business.integration.test.ts` 保留经 Web 代理到 API 的个人设置用例并清理 fixtures；`auth.integration.test.ts` 的 settings 调用改为 API。
- 全量集成：**129 files / 688 tests 全部通过**（70.51s，含 Temporal 25/25、API settings 6/6）。

## 契约对照

删除旧 route 前对比旧 Web route（3105）与 API（3001，同一 personal DB）20 个用例全部一致：profile member/admin/未登录/待同意；PATCH 有效/额外字段/非法 JSON/错误 Origin；policies 非法/有效/管理员/未登录；password 非法/当前密码错误/有效/限流；DELETE 管理员/邮箱错误/成员/待同意。JSON `Content-Type` 归一化（旧 `application/json` vs API `application/json; charset=utf-8`）。证据 `~/.capy/artifacts/captain-captain/logs/batch6-browser/contract-comparison.json`。

## 代理验证

Web 3101 → API 3001 共 23 项全部通过（`proxy-verify.json`）：5 方法、登录/退出 `Set-Cookie` 属性一致、401/403/400/429 错误 envelope、管理员 storageSummary、待同意政策边界、改密限流（6×401 + 第 7 次 429，代理/直连一致）与删账号（代理/直连各删一个用户，删除后会话 401）。

## 浏览器实测

1920×1080 简体中文真实模式，Web 3101 + API 3001（admin DB，`BETTER_AUTH_URL=http://127.0.0.1:3101`）：

- 成员 `/settings` 修改并还原显示名称、查看使用限额、修改密码并用新密码登录 200。
- 待同意用户 `/overview` 协议确认页勾选「同意并继续」→ `POST /api/settings/policies` 200 → 刷新进入工作台。
- 待同意用户在协议确认页打开「注销账号」确认弹窗，邮箱不匹配时按钮禁用、匹配后 `DELETE /api/settings/account` 200 → 跳转 `/login`，删除后 profile 401。
- 管理员 `/settings` 显示「全站存储空间」与 storageSummary `{usedBytes:30,totalCapacityBytes:1073741824,bucketCount:1}`。

0 非预期控制台/页面错误、0 失败请求、0 HTTP 错误；管理员 6 条基线已知 `Overview.unlimited` 缺失 key 控制台错误单独记录；Next 预取 `ERR_ABORTED` 成员 30/删除 6/待同意 8/管理员 17 单独记录。截图 `settings-member.png`、`settings-member-password.png`、`settings-delete-modal.png`、`policy-review.png`、`overview-after-consent.png`、`settings-admin.png`，日志 `browser-test.json`，均位于 `~/.capy/artifacts/captain-captain/logs/batch6-browser/`。

## 已知差异与未验边界

JSON `Content-Type` 字符集差异；方法不匹配仍为 404；真实 R2 与平台联调未做（本地 fixture）；注销账号入口按基线仅在待同意协议确认页展示（`/settings` 页面未新增入口）；`deploy/`、`.cnb.yml`、`.cnb/` 未修改。

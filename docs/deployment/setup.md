# 初装令牌与管理员创建

适用于[安装器](../../deploy/install.sh)管理的 Compose 部署。本地用[本地真实服务联调](../development/local.md#4-本地真实服务联调)配置。

## 获取令牌

服务健康后，安装器查询 `/api/setup/status`。尚无管理员时，终端显示 `Setup` 地址。首次生成令牌时，复制 `SETUP_TOKEN=` 后的 64 位十六进制值。地址本身不含令牌。

- 安装器只向直接连接终端的标准错误流显示新令牌。仅使用 `--non-interactive` 仍可能显示令牌。避免录屏、共享终端或开启 Shell 跟踪，删除文件不会清除终端历史。
- 若标准错误被重定向，或初始化前在同一卷上重复安装，安装器提示读取命令。已有有效文件不会被覆盖。可在服务器部署目录的安全终端执行以下命令。

```bash
docker compose exec web cat /var/lib/tikhub-setup/setup-token
```

[Compose](../../deploy/docker-compose.yml) 向 Web 与 API 挂载 `setup_data`。安装器在 Web 容器内生成 32 字节随机值，以独占创建方式写入权限为 `600` 的文件。`SETUP_TOKEN_FILE` 指向该文件。[配置模块](../../packages/auth/src/env.ts)每次校验都读取文件。即使页面提示从 `.env` 获取或移除令牌，生产部署也无需在 `.env` 中维护它。

## 创建管理员

通过 HTTPS 或 SSH 本地转发访问 `/setup`，手动输入令牌。请勿在公网 HTTP 下输入令牌或密码。使用隧道时，将 `BETTER_AUTH_URL` 临时设为浏览器实际使用的本机来源，执行 `docker compose up -d web api` 使配置生效。

- **步骤一（环境自检）**：向导校验 `SETUP_TOKEN` 后，自动检测数据库连接、核心环境变量（`ENCRYPTION_MASTER_KEY`、`BETTER_AUTH_SECRET`）、初装所需的数据库结构与迁移记录、默认套餐（供后续注册的普通用户使用，不绑定给管理员）及 `CADDY_ADMIN_URL` 连通性。[初装自检](../../packages/auth/src/setup.ts)只检查部分表、约束和迁移记录是否存在，完整迁移结果以部署时的迁移命令为准。核心项通过后可进入下一步，Caddy 未配置或未连通会显示降级。
- **步骤二（创建首个站点管理员）**：填写邮箱、显示名称、密码和确认密码，提交创建首个 `admin` 账号。
- **步骤三（完成）**：创建成功后显示关闭提示。选择进入工作台，若未建立会话则重新登录。初装向导与接口按初装锁定规则关闭。

## 验证与排查

- 创建事务回滚时保留令牌，修正问题后可重试。若提交后连接中断，先查看 `/api/setup/status` 返回的 `data.initialized`。为 `true` 时直接登录。
- 提交成功后，[API 初装服务](../../apps/api/src/modules/auth/setup.service.ts)（调用共享 [setup](../../packages/auth/src/setup.ts)）在尝试自动登录前删除文件。即使自动登录失败，向导也已关闭。后续安装不会重新发放令牌。
- 在部署目录运行 `docker compose exec web test ! -e /var/lib/tikhub-setup/setup-token`，退出码应为 0。若文件仍在，检查 API 日志中的 `Setup token cleanup failed` 和卷写权限。[状态接口](../../apps/api/src/modules/auth/setup.controller.ts)确认已有管理员时重试清理，Compose 健康检查会定期调用该接口。全部业务接口由 API 服务提供（路由与 live 方法清单见[系统架构总览](../architecture/overview.md)），生产由 Caddy 将 `/api` 与 `/api/*` 直连 API，Web 的同源 rewrite 仅用于本地开发或直接访问 Web；Compose 已把 `setup_data` 卷同时挂载到 Web 与 API。
- 若尚无管理员且文件缺失，确认部署目录、Compose 项目名与数据库正确，再用[配套安装器](install.md#一键在线安装与校验流程)重新部署。仅重启 Web/API 不会生成令牌。

完成后按[部署后配置](install.md#4-初装向导与部署后后台配置)绑定域名并更新站点地址。

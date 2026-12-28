# 镜像分层与本地验收

[在线安装和升级](install.md#一键在线安装与校验流程)沿用相同的发布标签和八服务拓扑。[拉取进度](install.md#镜像拉取进度)中的序号表示当前镜像。Docker 调度各层下载，顺序、大小和耗时不固定。完成层数无法换算为字节进度。

## 镜像下载并发

[安装器](../../deploy/install.sh)在拉取 Web 前将 Docker 每次拉取的并发下载层数上限设为 3。多条拉取命令仍可同时运行，调整并发不保证提高总吞吐量。Docker 仍可能一次列出多个等待下载的层。

- 使用 root、本机默认 Docker 套接字和支持热加载的 systemd `docker.service` 时，安装器检查 `/etc/docker/daemon.json`。已有文件用 Python 3 合并并保留其他配置项，已设为 3 时跳过写入。非默认套接字、服务启动参数指定配置路径或下载并发、配置文件为符号链接、已有配置但缺少 Python 3 等情况下，提示沿用现有设置。本地镜像安装跳过此步骤。
- 新配置通过 `dockerd --validate` 后，安装器备份已有文件并打印备份路径，替换配置后执行 `systemctl reload docker.service`。解析或校验失败时保留原文件并停止安装。热加载命令失败时恢复原文件或移除本次新建的配置并停止安装。命令成功只表示已请求热加载，可用 `journalctl -u docker.service --since "10 minutes ago" --no-pager` 核对守护进程日志。
- 恢复时对照备份还原 `max-concurrent-downloads` 原值，原先没有该项时移除该项，保留其他配置。执行 `dockerd --validate --config-file /etc/docker/daemon.json && systemctl reload docker.service`。下次在线安装或升级仍会尝试设为 3。

## 镜像摘要解析测试

在仓库根目录执行 `bash deploy/install-pull.test.sh`。[测试脚本](../../deploy/install-pull.test.sh)用临时 Docker 替身调用安装器的 `pull_image`，不修改主机配置。普通输出及带回车、清行和样式控制序列的输出都应返回精确的 `仓库名@sha256:摘要`。摘要缺失、过长、重复或拉取命令失败时必须拒绝使用镜像。

测试分别设置无人值守和交互模式。只有安装 util-linux 的 `script` 才会覆盖伪终端路径，否则两轮都使用普通输出。真实仓库拉取、来源标签和两镜像修订号仍按[安装步骤](install.md#安装步骤)独立验收。

## 运行依赖

[Dockerfile](../../deploy/Dockerfile) 在构建阶段编译整个工作区。[生产依赖脚本](../../deploy/production-layers.sh) 使用同一锁文件和临时 pnpm 存储，按 Web、Worker 和 API 各自的工作区依赖安装生产包。API 安装跳过可选依赖，避免 Better Auth 的可选 peer 把 Next/React 工具链带入 API 镜像；各服务虚拟存储中同名的包目录按包内容比对后共享，保留各服务自己的工作区链接和提升依赖链接。调整 pnpm 链接方式或虚拟存储目录时需复核该脚本。

| 层       | 内容                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 公共层   | Node.js 基础镜像、三服务共享依赖（common）、Worker/API 共享的平台与 AWS/Google 依赖（platforms）、Web/API 共享的 Better Auth 依赖（web-api）、Web/Worker 共享的构建与图像工具链（web-worker） |
| Web      | Next.js 编译器、框架、图像处理、UI 和其余 Web 依赖分别复制，保留 Next.js 构建产物、数据库迁移和部署包                                                                                         |
| API      | 复制 API 专属依赖（NestJS、Express 等）、共享包编译产物和 API 构建产物；不含 Next/React/Radix/Tabler 与数据库迁移文件                                                                         |
| Worker   | 从同一 Debian 软件包索引分批安装基础库、LLVM、图形与音频库、编解码库和 FFmpeg。构建时检查 ffmpeg、ffprobe 及前端/API 依赖隔离                                                                 |
| 业务代码 | 三个目标分别复制共享包编译产物和各自的应用产物，最后写入版本标签。Temporal 依赖（`@temporalio/*`、`long`、`protobufjs`）仅存在于 Worker 层，Web 与 API 镜像不包含                             |

## 初装令牌脚本测试

在安装了 Node.js、Bash、GNU stat 和 util-linux `script` 的 Linux 环境，从仓库根目录执行 `bash deploy/install-setup.test.sh`。[脚本](../../deploy/install-setup.test.sh)使用伪终端、临时文件和本机 Node.js 代替容器，检查首次显示、文件权限、重复执行保留令牌及重定向隐藏。该测试不启动 Docker 或数据库。

## 构建和安装

使用远程构建器时，可从只含 Git 跟踪文件的干净检出目录运行命令，避免发送本地文件。首页演示素材通过系统设置上传到存储池。

使用 BuildKit 从仓库根目录构建三个目标。安装器从 Web 镜像提取部署包。下列命令使用独立项目名和回环地址。后续 Compose 操作保持这两个环境变量，或将它们写入本地部署目录的 `.env`。省略 `CADDY_BIND_IP` 时按 Docker 默认方式发布 80 和 443。

```bash
export COMPOSE_PROJECT_NAME=tikhub-lab CADDY_BIND_IP=127.0.0.1
docker build -f deploy/Dockerfile --target web -t tikhub-web:local .
docker build -f deploy/Dockerfile --target worker -t tikhub-worker:local .
docker build -f deploy/Dockerfile --target api -t tikhub-api:local .
bash deploy/install.sh --local-web-image tikhub-web:local --local-worker-image tikhub-worker:local --local-api-image tikhub-api:local --directory /data/tmp/tikhub-install --address 127.0.0.1 --non-interactive
```

## 验收

1. 在空测试目录安装后执行 `docker compose --project-directory /data/tmp/tikhub-install ps`，确认八个服务健康（`temporal-admin-tools` 为一次性 profile 服务，不常驻）。访问 `http://127.0.0.1/login` 和 `http://127.0.0.1/api/setup/status`。
2. 在安全终端首次安装时确认令牌单独显示，部署目录的 `.env` 没有 `SETUP_TOKEN`。创建管理员前重跑安装，核对配置、数据和令牌保留，安装输出不再显示令牌值。
3. 按[初装指南](setup.md)验证错误令牌可重试、创建成功后文件消失、再次安装不再显示初装地址或生成令牌。核对 Web 重建后向导仍关闭。
4. 配置公开页展示后验证首页演示图和视频均可加载。
5. 在 Worker 镜像中生成短视频并探测编码与分辨率。

```bash
docker run --rm --network none tikhub-worker:local sh -ec '
  ffmpeg -loglevel error -f lavfi -i testsrc2=size=128x72:duration=1 -c:v libx264 /tmp/test.mp4
  ffprobe -loglevel error -show_entries stream=codec_name,width,height /tmp/test.mp4'
```

4. 使用 `docker image inspect --format '{{json .RootFS.Layers}}' tikhub-worker:local` 保存本地层摘要。只改 Worker 业务代码后重新构建并比较，检查公共依赖和媒体层是否复用。
5. 线上发布后，按平台读取三个镜像清单的 `layers`，对相同 `digest` 只累计一次 `size`。升级量只统计本地缺少的层。构建缓存、压缩方式及系统包版本都会影响复用和体积，实际拉取需在目标服务器验证。

## 本地实测范围

Linux amd64 下本地构建的三个镜像：`docker images` 未压缩体积为 Web 1.27 GB、Worker 1.85 GB、API 841 MB；containerd 压缩清单体积为 Web 229.5 MiB、Worker 376.6 MiB、API 123.2 MiB。共享层去重后的合计与最大层体积需按发布清单测量。上述数据不含 PostgreSQL、Redis、Caddy 与 Temporal 镜像，不能代替 CNB 发布后的清单测量。

公开素材和初装令牌卷的完整部署流程仍需按上方步骤验收。Worker 已生成并探测 H.264 短视频。同一构建器保留缓存时，仅在 Worker 入口增加测试导出并更改修订标签，17 个文件系统层中只有 Worker 应用层的摘要变化。跨构建器复用、真实平台发布和生产数据升级仍需独立验收。

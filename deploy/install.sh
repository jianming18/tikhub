#!/usr/bin/env bash
set -euo pipefail
umask 077

cleanup() {
  if [[ -n "$container" ]]; then docker rm -v "$container" >/dev/null 2>&1 || true; fi
  if [[ -n "$stage" ]]; then rm -rf -- "$stage"; fi
}
fail() { printf '%s\n' "$*" >&2; exit 1; }

progress() { printf '[Tikhub] %s\n' "$*" >&2; }

prepare_host() {
  local need_docker=false
  local missing=()
  command -v curl >/dev/null || missing+=(curl ca-certificates)
  command -v openssl >/dev/null || missing+=(openssl)
  if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
    need_docker=true
  fi
  if [[ "$need_docker" == true || ${#missing[@]} -gt 0 ]]; then
    [[ "$EUID" == 0 ]] || fail "Run as root to install missing packages, or install them before running the installer."
    command -v apt-get >/dev/null || fail "Install Docker Engine, Compose, curl and openssl on this distribution."
    if [[ "$unattended" == false ]]; then
      read -r -p "Install missing host dependencies? [y/N] " choice </dev/tty
      [[ "$choice" =~ ^[Yy]$ ]] || fail "Host dependencies are required."
    fi
    apt-get update
    if (( ${#missing[@]} )); then apt-get install -y "${missing[@]}"; fi
    if [[ "$need_docker" == true ]]; then
      (
        . /etc/os-release
        [[ "${ID:-}" == debian || "${ID:-}" == ubuntu ]] || fail "Automatic Docker installation supports Debian and Ubuntu."
        codename=${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}
        [[ "$codename" =~ ^[a-z]+$ ]] || fail "Could not determine the distribution codename."
        apt-get install -y ca-certificates
        install -m 0755 -d /etc/apt/keyrings
        curl -fSL --progress-bar --connect-timeout 15 --max-time 60 "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
        chmod 0644 /etc/apt/keyrings/docker.asc
        cat > /etc/apt/sources.list.d/docker.sources <<SOURCE
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
SOURCE
        chmod 0644 /etc/apt/sources.list.d/docker.sources
      )
      apt-get update
      if command -v docker >/dev/null; then
        apt-get install -y docker-compose-plugin
      else
        apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
      fi
    fi
  fi
  if ! docker info >/dev/null 2>&1 && [[ "$EUID" == 0 ]] && command -v systemctl >/dev/null; then
    systemctl enable --now docker
  fi
  docker info >/dev/null 2>&1 || fail "Start Docker and authorize the current user to use it."
  docker compose version >/dev/null || fail "Docker Compose v2 is required."
}

configure_downloads() {
  local download_limit=3
  local config=/etc/docker/daemon.json endpoint pid candidate backup=
  if (( EUID != 0 )) || ! command -v dockerd >/dev/null || ! command -v systemctl >/dev/null; then
    progress "无法管理本机 Docker 服务，沿用当前下载并发"
    return
  fi
  endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) || endpoint=
  pid=$(systemctl show docker.service -p MainPID --value 2>/dev/null) || pid=
  if [[ ! "$endpoint" =~ ^unix://(/var)?/run/docker\.sock$ ||
        ! "$pid" =~ ^[1-9][0-9]*$ || ! -r "/proc/$pid/cmdline" || -L "$config" ]] ||
      grep -zEq '^--(config-file|max-concurrent-downloads)(=|$)' "/proc/$pid/cmdline" ||
      [[ "$(systemctl show docker.service -p CanReload --value)" != yes ]]; then
    progress "未确认使用本机默认配置或不支持热加载，沿用当前下载并发"
    return
  fi

  mkdir -p /etc/docker
  candidate=$(mktemp /etc/docker/.tikhub-daemon.XXXXXX)
  if [[ -e "$config" ]]; then
    if ! command -v python3 >/dev/null; then
      rm -f -- "$candidate"
      progress "缺少 python3，保留已有 Docker 配置和下载并发"
      return
    fi
    if ! python3 - "$config" "$download_limit" >"$candidate" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    config = json.load(source)
if not isinstance(config, dict):
    sys.exit("Docker configuration must be a JSON object")
limit = int(sys.argv[2])
value = config.get("max-concurrent-downloads")
if type(value) is not int or value != limit:
    config["max-concurrent-downloads"] = limit
    print(json.dumps(config, indent=2))
PY
    then
      rm -f -- "$candidate"
      fail "无法读取 Docker 配置，原文件已保留"
    fi
    if [[ ! -s "$candidate" ]]; then
      rm -f -- "$candidate"
      progress "Docker 已配置每次拉取最多并发下载 $download_limit 层"
      return
    fi
  else
    printf '{"max-concurrent-downloads": %d}\n' "$download_limit" >"$candidate"
  fi

  if ! dockerd --validate --config-file "$candidate"; then
    rm -f -- "$candidate"
    fail "Docker 配置校验失败，未更改原配置"
  fi
  if [[ -e "$config" ]]; then
    backup=$(mktemp /etc/docker/daemon.json.tikhub-backup.XXXXXX)
    cp -p -- "$config" "$backup"
    progress "原 Docker 配置已备份至 $backup"
  fi
  # Docker exposes this limit per pull through the daemon, shared by all projects.
  mv -f -- "$candidate" "$config"
  if ! systemctl reload docker.service; then
    if [[ -n "$backup" ]]; then mv -f -- "$backup" "$config"; else rm -f -- "$config"; fi
    fail "Docker 热加载命令失败，已恢复原配置文件"
  fi
  progress "已提交 Docker 热加载请求，全机每次拉取最多并发下载 $download_limit 层"
}

pull_image() {
  local image_repository="$1" step="$2" digest start=$SECONDS
  local image="$image_repository:$version"
  # Resolve the reference from the pull itself in case the tag moves during installation.
  progress "正在拉取 ($step/3) $image"
  if [[ "$unattended" == false ]] && script --version 2>/dev/null | grep -q 'util-linux'; then
    # Give Docker a terminal while recording the same pull. Keep curl | bash input isolated.
    SHELL=/bin/sh TIKHUB_PULL_IMAGE="$image" script -qec 'docker pull "$TIKHUB_PULL_IMAGE"' \
      "$stage/pull.log" </dev/null >&2 || return
  else
    progress "按镜像层显示状态，大分层下载期间可能暂时没有新输出"
    docker pull "$image" | tee "$stage/pull.log" >&2 || return
  fi
  # A terminal can redraw progress with carriage returns and ANSI cursor/erase sequences.
  digest=$(awk '
    /Digest/ {
      gsub(/\033\[[0-?]*[ -\/]*[@-~]/, "")
      count = split($0, lines, "\r")
      for (i = 1; i <= count; i++) {
        if (sub(/^[[:space:]]*Digest:[[:space:]]*/, "", lines[i])) {
          sub(/[[:space:]]+$/, "", lines[i])
          digest = lines[i]
          matches++
        }
      }
    }
    END { if (matches == 1) print digest }
  ' "$stage/pull.log") || return
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "Image digest could not be resolved for $image."
  progress "拉取完成 ($step/3) $image，耗时 $((SECONDS - start)) 秒"
  printf '%s@%s\n' "$image_repository" "$digest"
}

image_revision() {
  docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1"
}

provision_setup_token() {
  local token
  token=$("${compose[@]}" exec -T web node -e '
    const fs = require("node:fs");
    const file = process.env.SETUP_TOKEN_FILE;
    const token = require("node:crypto").randomBytes(32).toString("hex");
    try {
      fs.writeFileSync(file, token, {flag: "wx", mode: 0o600});
      process.stdout.write(token);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (!/^[a-f0-9]{64}$/.test(fs.readFileSync(file, "utf8"))) process.exit(1);
    }
  ' </dev/null)
  if [[ -n "$token" && -t 2 ]]; then
    printf 'SETUP_TOKEN=%s\n' "$token" >&2
  else
    progress '请在部署目录的安全终端执行 docker compose exec web cat /var/lib/tikhub-setup/setup-token 查看初装令牌。'
  fi
  progress '请通过 HTTPS 或安全隧道输入令牌，创建管理员后令牌文件将自动删除。'
}

init_temporal_schema() {
  "${compose[@]}" run --rm -T --no-deps temporal-admin-tools sh -ec '
    set -e
    temporal-sql-tool --db temporal create-database
    temporal-sql-tool --db temporal setup-schema -v 0.0
    temporal-sql-tool --db temporal update-schema -d /etc/temporal/schema/postgresql/v12/temporal/versioned
    temporal-sql-tool --db temporal_visibility create-database
    temporal-sql-tool --db temporal_visibility setup-schema -v 0.0
    temporal-sql-tool --db temporal_visibility update-schema -d /etc/temporal/schema/postgresql/v12/visibility/versioned
  ' </dev/null
}

ensure_temporal_namespace() {
  "${compose[@]}" run --rm -T --no-deps temporal-admin-tools sh -ec '
    set -e
    temporal operator namespace describe --namespace "$TEMPORAL_NAMESPACE" --address "$TEMPORAL_ADDRESS" >/dev/null 2>&1 ||
      temporal operator namespace create --namespace "$TEMPORAL_NAMESPACE" --address "$TEMPORAL_ADDRESS"
  ' </dev/null
}

env_has_value() {
  awk -v key="$1" '
    {
      line = $0
      sub(/^[[:space:]]+/, "", line)
      if (index(line, key) != 1) next
      line = substr(line, length(key) + 1)
      if (line !~ /^[[:space:]]*=/) next
      sub(/^[[:space:]]*=[[:space:]]*/, "", line)
      sub(/[[:space:]]+$/, "", line)
      if (length(line) >= 2 && substr(line, 1, 1) == substr(line, length(line), 1) &&
          (substr(line, 1, 1) == "\"" || substr(line, 1, 1) == "\047"))
        line = substr(line, 2, length(line) - 2)
      present = length(line) > 0
    }
    END { exit present ? 0 : 1 }
  ' "$2"
}

update_env_file() {
  local env_file="$1" target="$2" web="$3" worker="$4" api="$5"
  local core= cache=
  if ! env_has_value REDIS_CORE_PASSWORD "$env_file"; then
    core=$(openssl rand -hex 32)
  fi
  if ! env_has_value REDIS_CACHE_PASSWORD "$env_file"; then
    cache=$(openssl rand -hex 32)
  fi
  awk -v web="$web" -v worker="$worker" -v api="$api" \
    -v fill_core="${core:+1}" -v fill_cache="${cache:+1}" '
    !/^(TIKHUB_(WEB|WORKER|API)_IMAGE|SETUP_TOKEN)=/ &&
    !(fill_core && /^[[:space:]]*REDIS_CORE_PASSWORD[[:space:]]*=/) &&
    !(fill_cache && /^[[:space:]]*REDIS_CACHE_PASSWORD[[:space:]]*=/) {print}
    END {
      print "TIKHUB_WEB_IMAGE=" web
      print "TIKHUB_WORKER_IMAGE=" worker
      print "TIKHUB_API_IMAGE=" api
    }
  ' "$env_file" > "$target"
  if [[ -n "$core" ]]; then
    printf 'REDIS_CORE_PASSWORD=%s\n' "$core" >> "$target"
  fi
  if [[ -n "$cache" ]]; then
    printf 'REDIS_CACHE_PASSWORD=%s\n' "$cache" >> "$target"
  fi
}

# Bash parses the installation body before any command can read from the script pipe.
main() {
  repository=docker.cnb.cool/mrzhang193/tikhub
  source_url=https://cnb.cool/mrzhang193/tikhub
  version=latest
  install_dir="$PWD/tikhub"
  address=
  local_web_image=
  local_worker_image=
  local_api_image=
  unattended=false
  stage=
  container=
  trap cleanup EXIT

  while (( $# )); do
    case "$1" in
      --version) version=${2:?Missing release tag}; shift ;;
      --directory) install_dir=${2:?Missing directory}; shift ;;
      --address) address=${2:?Missing HTTP host or IP}; shift ;;
      --local-web-image) local_web_image=${2:?Missing Web image}; shift ;;
      --local-worker-image) local_worker_image=${2:?Missing Worker image}; shift ;;
      --local-api-image) local_api_image=${2:?Missing API image}; shift ;;
      --non-interactive) unattended=true ;;
      --help)
        printf '%s\n' 'Usage: install.sh [--version TAG] [--directory PATH] [--address HOST] [--non-interactive] [--local-web-image IMAGE --local-worker-image IMAGE --local-api-image IMAGE]'
        exit ;;
      *) fail "Unknown option: $1" ;;
    esac
    shift
  done
  tag_pattern='^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$'
  export LC_ALL=C
  [[ "$version" =~ $tag_pattern ]] || fail "Version must be a valid Docker tag."
  if [[ -n "$local_web_image" || -n "$local_worker_image" || -n "$local_api_image" ]]; then
    [[ -n "$local_web_image" && -n "$local_worker_image" && -n "$local_api_image" ]] || fail "Provide all three local images."
    [[ "$version" == latest ]] || fail "Use --version only when installing from the registry."
  fi
  [[ "$unattended" == true || -t 2 ]] || unattended=true

  progress "正在检查主机依赖和 Docker 服务"
  prepare_host

  mkdir -p -- "$install_dir"
  install_dir=$(cd -- "$install_dir" && pwd)
  stage=$(mktemp -d)
  env_file="$install_dir/.env"

  if [[ -z "$local_web_image" ]]; then
    configure_downloads
    web_image=$(pull_image "$repository/web" 1)
    worker_image=$(pull_image "$repository/worker" 2)
    api_image=$(pull_image "$repository/api" 3)
    progress "正在校验镜像来源和版本"
    for image in "$web_image" "$worker_image" "$api_image"; do
      image_source=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.source"}}' "$image")
      [[ "$image_source" == "$source_url" ]] || fail "Unexpected image source for $image."
    done
    revision=$(image_revision "$web_image")
    [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || fail "Unexpected image revision."
    if [[ "$version" =~ ^[0-9a-f]{8}$ || "$version" =~ ^[0-9a-f]{40}$ ]]; then
      [[ "$version" == "${revision:0:${#version}}" ]] || fail "Image revision does not match the requested version."
    fi
  else
    web_image=$(docker image inspect -f '{{.Id}}' "$local_web_image")
    worker_image=$(docker image inspect -f '{{.Id}}' "$local_worker_image")
    api_image=$(docker image inspect -f '{{.Id}}' "$local_api_image")
    revision=$(image_revision "$web_image")
    image_source=local
  fi
  worker_revision=$(image_revision "$worker_image")
  api_revision=$(image_revision "$api_image")
  [[ "$worker_revision" == "$revision" && "$api_revision" == "$revision" ]] || fail "Web, Worker and API image revisions differ."
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || revision=local

  progress "正在提取部署文件"
  container=$(docker create "$web_image")
  for file in docker-compose.yml Caddyfile .env.example; do
    docker cp "$container:/opt/tikhub-release/$file" "$stage/$file"
    [[ -f "$stage/$file" && ! -L "$stage/$file" && -s "$stage/$file" ]] || fail "Release is missing $file."
  done
  docker rm -v "$container" >/dev/null
  container=

  grep -q "SETUP_TOKEN_FILE:" "$stage/docker-compose.yml" || fail "Release lacks file-based setup. Use the matching installer and images."

  if [[ ! -e "$env_file" ]]; then
    if [[ -z "$address" ]]; then
      progress "正在探测公网 IPv4 地址"
      address=$(curl -4fsS --max-time 8 https://api.ipify.org || true)
      if [[ "$unattended" == false && -r /dev/tty ]]; then
        read -r -p "Bootstrap hostname or IPv4 address [$address]: " choice </dev/tty
        address=${choice:-$address}
      fi
    fi
    [[ "$address" =~ ^[a-zA-Z0-9]+([.-][a-zA-Z0-9]+)*$ ]] || fail "Pass a hostname or IPv4 address using --address."
    database_password=$(openssl rand -hex 32)
    master_key=$(openssl rand -hex 32)
    auth_secret=$(openssl rand -hex 32)
    cat > "$stage/env" <<ENV
TIKHUB_WEB_IMAGE=$web_image
TIKHUB_WORKER_IMAGE=$worker_image
TIKHUB_API_IMAGE=$api_image
REDIS_CORE_PASSWORD=$(openssl rand -hex 32)
REDIS_CACHE_PASSWORD=$(openssl rand -hex 32)
POSTGRES_USER=tikhub
POSTGRES_DB=tikhub
POSTGRES_PASSWORD=$database_password
DATABASE_URL=postgresql://tikhub:$database_password@postgres:5432/tikhub
ENCRYPTION_MASTER_KEY=$master_key
BETTER_AUTH_SECRET=$auth_secret
BETTER_AUTH_URL=http://$address
CADDY_ADMIN_URL=http://caddy:2019
TIKTOK_WEBHOOK_MODE=observe
YOUTUBE_WEBHOOK_MODE=off
WORKER_PUBLISH_CONCURRENCY=3
WORKER_SYNC_CONCURRENCY=5
WORKER_CLEANUP_CONCURRENCY=3
WORKER_MEDIA_CONCURRENCY=1
ENV
  else
    update_env_file "$env_file" "$stage/env" "$web_image" "$worker_image" "$api_image"
  fi

  progress "正在校验部署配置，目标目录为 $install_dir"
  docker compose --env-file "$stage/env" -f "$stage/docker-compose.yml" config --quiet
  for file in docker-compose.yml Caddyfile .env.example; do
    install -m 0644 "$stage/$file" "$install_dir/$file"
  done
  install -m 0600 "$stage/env" "$env_file"
  cd -- "$install_dir"
  compose=(docker compose --env-file "$env_file" -f docker-compose.yml)
  progress "正在等待 PostgreSQL 和 Redis 就绪"
  "${compose[@]}" up -d --wait postgres redis-core redis-cache
  progress "正在停止 Web、Worker 和 API 并执行数据库迁移"
  "${compose[@]}" stop web worker api
  "${compose[@]}" run --rm -T --no-deps web node /app/packages/db/dist/migrate.js </dev/null
  progress "正在写入基础数据"
  "${compose[@]}" run --rm -T --no-deps web node /app/packages/db/dist/seed.js </dev/null
  progress "正在初始化 Temporal 数据库结构"
  init_temporal_schema
  progress "正在启动 Temporal 服务并等待健康检查通过"
  "${compose[@]}" up -d --wait temporal
  progress "正在创建 Temporal namespace"
  ensure_temporal_namespace
  progress "正在启动全部服务并等待健康检查通过"
  "${compose[@]}" up -d --wait
  printf '{"revision":"%s","webImage":"%s","workerImage":"%s","apiImage":"%s","source":"%s"}\n' \
    "$revision" "$web_image" "$worker_image" "$api_image" "$image_source" > deployment.json

  progress "正在检查网站初始化状态"
  state=$("${compose[@]}" exec -T web node -e 'fetch("http://127.0.0.1:3000/api/setup/status").then(r=>r.json()).then(r=>{if(!r.ok)process.exit(1);console.log(String(r.data.initialized))})' </dev/null)
  if [[ "$state" == false ]]; then
    bootstrap=$(sed -n 's/^BETTER_AUTH_URL=//p' "$env_file")
    printf 'Setup: %s/setup\n' "${bootstrap%/}"
    provision_setup_token
  fi
  progress "部署完成，版本为 $revision"
}

main "$@"

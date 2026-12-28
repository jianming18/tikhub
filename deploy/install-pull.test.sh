#!/usr/bin/env bash
set -euo pipefail

# Load the installer's functions without running host setup.
source <(sed '/^main() {/,$d' "$(dirname "$0")/install.sh")
stage=$(mktemp -d)
container=
trap cleanup EXIT
export LC_ALL=C PATH="$stage:$PATH"
version=latest
export digest_fixture="sha256:51ff881f503954840a6193eaa6824aa03e22878d0bef0629ab0f26b22b71be9d"

cat > "$stage/docker" <<'DOCKER'
#!/bin/sh
case "$fixture" in
  plain) printf 'Digest: %s\n' "$digest_fixture" ;;
  tty) printf 'Pull complete\r\033[2K\033[0mDigest: %s\033[0m\r\n' "$digest_fixture" ;;
  missing) printf 'Layer: %s\n' "$digest_fixture" ;;
  malformed) printf 'Digest: %s0\n' "$digest_fixture" ;;
  multiple) printf 'Digest: %s\nDigest: %s\n' "$digest_fixture" "$digest_fixture" ;;
  failed) printf 'Digest: %s\n' "$digest_fixture"; exit 1 ;;
esac
DOCKER
chmod +x "$stage/docker"

export fixture
for unattended in true false; do
  for fixture in plain tty; do
    result=$(pull_image example/web 1)
    [[ "$result" == "example/web@$digest_fixture" ]] || fail "Wrong reference for $fixture"
    result=$(pull_image example/api 3 2>"$stage/progress.log")
    [[ "$result" == "example/api@$digest_fixture" ]] || fail "Wrong reference for $fixture"
    grep -q '拉取完成 (3/3) example/api' "$stage/progress.log" || fail "Missing 3/3 progress for $fixture"
  done
  for fixture in missing malformed multiple failed; do
    if (pull_image example/web 1) >/dev/null 2>&1; then
      fail "Unexpected success for $fixture"
    fi
  done
done

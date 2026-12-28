#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
source <(sed '/^main() {/,$d' install.sh)
stage=$(mktemp -d)
container=
trap cleanup EXIT
export SETUP_TOKEN_FILE="$stage/setup-token"

run_in_web() {
  [[ "$1 $2 $3" == "exec -T web" ]] || return 1
  shift 3
  "$@"
}
compose=(run_in_web)
export -f run_in_web progress provision_setup_token
terminal_install() {
  SHELL=/bin/bash script -qec 'compose=(run_in_web); provision_setup_token' /dev/null
}

first=$(terminal_install)
token=$(cat "$SETUP_TOKEN_FILE")
[[ "$token" =~ ^[0-9a-f]{64}$ && "$first" == *"SETUP_TOKEN=$token"* ]]
[[ "$(stat -c %a "$SETUP_TOKEN_FILE")" == 600 ]]
second=$(terminal_install)
[[ "$second" != *"$token"* && "$(cat "$SETUP_TOKEN_FILE")" == "$token" ]]
rm "$SETUP_TOKEN_FILE"
redirected=$(provision_setup_token 2>&1)
[[ -s "$SETUP_TOKEN_FILE" && "$redirected" != *"$(cat "$SETUP_TOKEN_FILE")"* ]]
[[ "$redirected" == *"docker compose exec web cat /var/lib/tikhub-setup/setup-token"* ]]

export TEMPORAL_TEST_LOG="$stage/temporal.log"
export TEMPORAL_TEST_NAMESPACE_FILE="$stage/namespace-created"
cat > "$stage/temporal-sql-tool" <<'TOOL'
#!/bin/sh
printf 'sql-tool %s\n' "$*" >> "$TEMPORAL_TEST_LOG"
TOOL
cat > "$stage/temporal" <<'TOOL'
#!/bin/sh
printf 'temporal %s\n' "$*" >> "$TEMPORAL_TEST_LOG"
case "$1 $2 $3" in
  "operator namespace describe")
    [ -f "$TEMPORAL_TEST_NAMESPACE_FILE" ] ;;
  "operator namespace create")
    [ -z "${TEMPORAL_TEST_FAIL_CREATE:-}" ] || exit 1
    touch "$TEMPORAL_TEST_NAMESPACE_FILE" ;;
  *) exit 1 ;;
esac
TOOL
chmod +x "$stage/temporal-sql-tool" "$stage/temporal"
export PATH="$stage:$PATH"

run_temporal_tool() {
  [[ "$1 $2 $3 $4 $5 $6 $7" == "run --rm -T --no-deps temporal-admin-tools sh -ec" ]] || return 1
  TEMPORAL_NAMESPACE=default TEMPORAL_ADDRESS=temporal:7233 sh -ec "$8"
}
compose=(run_temporal_tool)
export -f run_temporal_tool

init_temporal_schema
expected_schema=$(
  cat <<'EXPECTED'
sql-tool --db temporal create-database
sql-tool --db temporal setup-schema -v 0.0
sql-tool --db temporal update-schema -d /etc/temporal/schema/postgresql/v12/temporal/versioned
sql-tool --db temporal_visibility create-database
sql-tool --db temporal_visibility setup-schema -v 0.0
sql-tool --db temporal_visibility update-schema -d /etc/temporal/schema/postgresql/v12/visibility/versioned
EXPECTED
)
[[ "$(cat "$TEMPORAL_TEST_LOG")" == "$expected_schema" ]]
: > "$TEMPORAL_TEST_LOG"

ensure_temporal_namespace
ensure_temporal_namespace
expected_namespace=$(
  cat <<'EXPECTED'
temporal operator namespace describe --namespace default --address temporal:7233
temporal operator namespace create --namespace default --address temporal:7233
temporal operator namespace describe --namespace default --address temporal:7233
EXPECTED
)
[[ "$(cat "$TEMPORAL_TEST_LOG")" == "$expected_namespace" ]]

rm "$TEMPORAL_TEST_NAMESPACE_FILE"
: > "$TEMPORAL_TEST_LOG"
if (TEMPORAL_TEST_FAIL_CREATE=1 ensure_temporal_namespace) >/dev/null 2>&1; then
  fail "namespace creation failure was ignored"
fi
[[ "$(cat "$TEMPORAL_TEST_LOG")" == $'temporal operator namespace describe --namespace default --address temporal:7233\ntemporal operator namespace create --namespace default --address temporal:7233' ]]

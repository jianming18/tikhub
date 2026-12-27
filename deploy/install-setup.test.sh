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

#!/bin/sh
set -eu

# Keep pnpm's workspace links and hoisted links service-specific. Only move
# whole virtual store entries, preserving their paths relative to one another.
store=node_modules/.pnpm
for service in web worker api; do
  cp -a /app "/$service"
  if [ "$service" = api ]; then
    # better-auth's optional peers pull Next/React tooling into the API store;
    # skip optional dependencies so the API image stays free of web packages.
    pnpm --dir "/$service" --filter "@tikhub/$service..." install --prod --frozen-lockfile --no-optional --store-dir /root/store
  else
    pnpm --dir "/$service" --filter "@tikhub/$service..." install --prod --frozen-lockfile --store-dir /root/store
  fi
  test -d "/$service/$store"
done

# Unselected manifests are needed for frozen workspace resolution only.
rm /web/apps/worker/package.json /web/apps/api/package.json
rm /worker/apps/web/package.json /worker/apps/api/package.json
rm /api/apps/web/package.json /api/apps/worker/package.json

for layer in common platforms web-api web-worker compiler framework ui images; do
  mkdir -p "/$layer/$store"
done

package_name() {
  case "$1" in
    @*+*)
      scope=${1%%+*}
      rest=${1#*+}
      printf '%s/%s\n' "$scope" "${rest%%@*}"
      ;;
    *)
      printf '%s\n' "${1%%@*}"
      ;;
  esac
}

move_entry() {
  entry="$1" layer="$2"
  shift 2
  pkg=$(package_name "$(basename "$entry")")
  for other in "$@"; do
    # pnpm leaves empty .tmp dirs after lifecycle scripts and .pnpm-shared-files
    # markers when reusing the side-effects cache; neither is package content.
    find "$entry" "$other" \( -name .tmp -o -name .pnpm-shared-files \) -prune -exec rm -rf {} +
    # API installs without optional peers, so peer symlinks can differ; the
    # package files themselves must match.
    diff -qr --no-dereference --exclude=node_modules "$entry/node_modules/$pkg" "$other/node_modules/$pkg"
    rm -rf "$other"
  done
  mv "$entry" "/$layer/$store/"
}

for entry in /web/$store/*@*/; do
  name=$(basename "$entry")
  in_worker=false
  in_api=false
  [ -d "/worker/$store/$name" ] && in_worker=true
  [ -d "/api/$store/$name" ] && in_api=true
  if [ "$in_worker" = true ] && [ "$in_api" = true ]; then
    move_entry "/api/$store/$name" common "/web/$store/$name" "/worker/$store/$name"
  elif [ "$in_worker" = true ]; then
    move_entry "$entry" web-worker "/worker/$store/$name"
  elif [ "$in_api" = true ]; then
    move_entry "/api/$store/$name" web-api "/web/$store/$name"
  else
    case "$name" in
      @next+swc-*) layer=compiler ;;
      next@*|@next+*) layer=framework ;;
      @radix-ui+*|@tabler+*|react*@*|recharts@*) layer=ui ;;
      sharp@*|@img+*) layer=images ;;
      *) continue ;;
    esac
    mv "$entry" "/$layer/$store/"
  fi
done

for entry in /worker/$store/*@*/; do
  name=$(basename "$entry")
  if [ -d "/api/$store/$name" ]; then
    move_entry "$entry" platforms "/api/$store/$name"
  fi
done

# Keep timestamps independent of the installation time on fresh CI runners.
find /common /platforms /web-api /web-worker /compiler /framework /ui /images /web /worker /api -exec touch -h -d @0 {} +

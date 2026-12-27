#!/bin/sh
set -eu

# Keep pnpm's workspace links and hoisted links service-specific. Only move
# whole virtual store entries, preserving their paths relative to one another.
store=node_modules/.pnpm
for service in web worker; do
  cp -a /app "/$service"
  pnpm --dir "/$service" --filter "@tikhub/$service..." install --prod --frozen-lockfile --store-dir /root/store
  test -d "/$service/$store"
done

# Unselected manifests are needed for frozen workspace resolution only.
rm /web/apps/worker/package.json /worker/apps/web/package.json

for layer in common platforms compiler framework ui images; do
  mkdir -p "/$layer/$store"
done

for entry in /web/$store/*@*/; do
  name=$(basename "$entry")
  if [ -d "/worker/$store/$name" ]; then
    # pnpm leaves empty .tmp dirs after lifecycle scripts and .pnpm-shared-files
    # markers when reusing the side-effects cache; neither is package content.
    find "$entry" "/worker/$store/$name" \( -name .tmp -o -name .pnpm-shared-files \) -prune -exec rm -rf {} +
    # The same peer-qualified key must resolve to identical files and links.
    diff -qr --no-dereference "$entry" "/worker/$store/$name"
    rm -rf "/worker/$store/$name"
    case "$name" in
      googleapis@*|@aws-sdk+*|@smithy+*) layer=platforms ;;
      *) layer=common ;;
    esac
  else
    case "$name" in
      @next+swc-*) layer=compiler ;;
      next@*|@next+*) layer=framework ;;
      @radix-ui+*|@tabler+*|react*@*|recharts@*) layer=ui ;;
      sharp@*|@img+*) layer=images ;;
      *) continue ;;
    esac
  fi
  mv "$entry" "/$layer/$store/"
done

# Keep timestamps independent of the installation time on fresh CI runners.
find /common /platforms /compiler /framework /ui /images /web /worker -exec touch -h -d @0 {} +

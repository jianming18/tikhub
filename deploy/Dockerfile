FROM node:26.15.0-bookworm-slim AS toolchain
RUN npm install --global pnpm@12.29.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/platforms/package.json packages/platforms/
COPY packages/redis/package.json packages/redis/
COPY packages/queue/package.json packages/queue/
COPY packages/shared/package.json packages/shared/

FROM toolchain AS build
RUN --mount=type=tmpfs,target=/root pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && rm -rf apps/web/.next/cache apps/web/.next/types

FROM toolchain AS dependencies
RUN --mount=type=tmpfs,target=/root \
    --mount=type=bind,source=deploy/production-layers.sh,target=/production-layers.sh \
    sh /production-layers.sh

FROM node:26.15.0-bookworm-slim AS apt-index
RUN apt-get update

FROM node:26.15.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=dependencies /common/ ./
COPY --from=dependencies /platforms/ ./

FROM runtime AS worker-deps
# Resolve every group against one Debian index without shipping the index.
RUN --mount=type=bind,from=apt-index,source=/var/lib/apt/lists,target=/var/lib/apt/lists,rw \
    apt-get install -y --no-install-recommends libicu72 libz3-4
RUN --mount=type=bind,from=apt-index,source=/var/lib/apt/lists,target=/var/lib/apt/lists,rw \
    apt-get install -y --no-install-recommends libllvm15
RUN --mount=type=bind,from=apt-index,source=/var/lib/apt/lists,target=/var/lib/apt/lists,rw \
    apt-get install -y --no-install-recommends libgl1-mesa-dri libflite1
RUN --mount=type=bind,from=apt-index,source=/var/lib/apt/lists,target=/var/lib/apt/lists,rw \
    apt-get install -y --no-install-recommends libavcodec59
RUN --mount=type=bind,from=apt-index,source=/var/lib/apt/lists,target=/var/lib/apt/lists,rw \
    apt-get install -y --no-install-recommends ffmpeg=7:5.1.9-0+deb12u1 \
    && ffmpeg -version && ffprobe -version
COPY --from=dependencies /worker/ ./
RUN test -z "$(find node_modules/.pnpm -maxdepth 1 \( -name 'next@*' -o -name '@radix-ui+*' -o -name '@tabler+*' \) -print -quit)"

FROM runtime AS web-deps
COPY --from=dependencies /compiler/ ./
COPY --from=dependencies /framework/ ./
COPY --from=dependencies /images/ ./
COPY --from=dependencies /ui/ ./
COPY --from=dependencies /web/ ./

FROM scratch AS shared
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/redis/dist packages/redis/dist
COPY --from=build /app/packages/queue/dist packages/queue/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/packages/platforms/dist packages/platforms/dist

FROM worker-deps AS worker
COPY --from=shared / ./
COPY --from=build /app/apps/worker/dist apps/worker/dist
WORKDIR /app/apps/worker
ARG REVISION=local
LABEL org.opencontainers.image.source="https://cnb.cool/mrzhang193/tikhub" \
      org.opencontainers.image.revision=$REVISION
USER node
CMD ["node", "dist/index.js"]

FROM web-deps AS web
RUN install -d -m 0700 -o node -g node /var/lib/tikhub-setup
COPY --from=shared / ./
COPY --from=build /app/apps/web/.next apps/web/.next
COPY --from=build /app/apps/web/next.config.ts apps/web/next.config.ts
COPY --from=build /app/apps/web/src/server/security-headers.mjs apps/web/src/server/security-headers.mjs
COPY --from=build /app/packages/db/drizzle packages/db/drizzle
COPY deploy/docker-compose.yml deploy/Caddyfile deploy/.env.example deploy/install.sh /opt/tikhub-release/
WORKDIR /app/apps/web
ARG REVISION=local
LABEL org.opencontainers.image.source="https://cnb.cool/mrzhang193/tikhub" \
      org.opencontainers.image.revision=$REVISION
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]

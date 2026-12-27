import { fileURLToPath } from "node:url";
import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

const apiSwc = swc.vite({
  include: [/\/apps\/api\//],
  tsconfigFile: true,
});

export default defineConfig({
  plugins: [
    {
      name: "tikhub-api-swc",
      enforce: "pre",
      resolveId: apiSwc.resolveId,
      transform: apiSwc.transform,
    },
  ],
  resolve: {
    alias: [
      {
        find: /^@\//,
        replacement: fileURLToPath(new URL("./apps/web/src/", import.meta.url)),
      },
      {
        find: /^@tikhub\/shared$/,
        replacement: fileURLToPath(
          new URL("./packages/shared/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/db$/,
        replacement: fileURLToPath(
          new URL("./packages/db/src/index.ts", import.meta.url),
        ),
      },
      {
        find: "@tikhub/shared/server",
        replacement: fileURLToPath(
          new URL("./packages/shared/src/server/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/shared\/messages\//,
        replacement: fileURLToPath(
          new URL("./packages/shared/src/messages/", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/accounts$/,
        replacement: fileURLToPath(
          new URL("./packages/accounts/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/auth$/,
        replacement: fileURLToPath(
          new URL("./packages/auth/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/storage$/,
        replacement: fileURLToPath(
          new URL("./packages/storage/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@tikhub\/ai$/,
        replacement: fileURLToPath(
          new URL("./packages/ai/src/index.ts", import.meta.url),
        ),
      },
    ],
  },
  test: {
    include: [
      "{apps,packages}/**/*.{test,spec}.{ts,tsx}",
      "scripts/**/*.test.mjs",
    ],
  },
});

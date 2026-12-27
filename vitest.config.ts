import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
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
    ],
  },
  test: {
    include: [
      "{apps,packages}/**/*.{test,spec}.{ts,tsx}",
      "scripts/**/*.test.mjs",
    ],
  },
});

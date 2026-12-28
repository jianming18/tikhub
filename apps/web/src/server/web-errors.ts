import { recordWebError as persistWebError } from "@tikhub/db";

export function recordWebError(input: Parameters<typeof persistWebError>[0]) {
  return persistWebError(input, async () => {
    const { webDb } = await import("./database");
    await import("@tikhub/db");
    return webDb();
  });
}

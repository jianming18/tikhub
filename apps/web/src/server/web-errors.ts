import type { webErrors } from "@tikhub/db";
import type { clientErrorSchema, ErrorCode } from "@tikhub/shared";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";

type Row = typeof webErrors.$inferSelect;
type Report = z.output<typeof clientErrorSchema>;
export function webErrorView({ id, level, label, target, occurredAt }: Row) {
  return {
    id,
    kind: "web" as const,
    level,
    label,
    target,
    timestamp: occurredAt.toISOString(),
    summary: id.startsWith("invalid-settings:")
      ? "已保存的站点配置未通过校验"
      : id.startsWith("bulk-delete:")
        ? "批量删除素材时有项目失败"
        : target === "api"
          ? "接口请求失败"
          : "浏览器上报异常",
  };
}
// Next bundles route handlers separately. Only finite code/source pairs can enter this cache.
const shared = globalThis as typeof globalThis & {
  webLogCache?: { preview: Row[]; writes: Map<string, Promise<void>> };
};
shared.webLogCache ??= { preview: [], writes: new Map() };
const cache = shared.webLogCache;
export function previewWebErrors() {
  return cache.preview.map(webErrorView);
}
async function persist(row: Row) {
  if (mockEnabled) {
    cache.preview.unshift(row);
    cache.preview.length = Math.min(200, cache.preview.length);
    return;
  }
  const { webDb } = await import("./database");
  const { webErrors } = await import("@tikhub/db");
  await webDb().insert(webErrors).values(row).onConflictDoNothing();
}
export function recordWebError(
  input:
    | Report
    | {
        page: "api";
        code: ErrorCode;
        status: number;
        operation?: "bulk-delete" | "invalid-settings";
      },
) {
  const { page: target, code: label } = input;
  const occurredAt = new Date();
  const source = ("operation" in input && input.operation) || target;
  const windowMs = source === "invalid-settings" ? 3_600_000 : 30_000;
  const id = [source, label, Math.floor(occurredAt.getTime() / windowMs)].join(
    ":",
  );
  const existing = cache.writes.get(id);
  if (existing) return existing;
  const warn = "status" in input ? input.status < 500 : label === "VALIDATION";
  const write = persist({
    id,
    target,
    label,
    occurredAt,
    level: warn ? "warn" : "error",
  }).catch((error) => {
    cache.writes.delete(id);
    throw error;
  });
  if (cache.writes.size >= 512) cache.writes.clear();
  cache.writes.set(id, write);
  return write;
}

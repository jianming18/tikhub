import type { clientErrorSchema, ErrorCode } from "@tikhub/shared";
import { type Db, getDb } from "./client.js";
import { webErrors } from "./schema/index.js";

type Row = typeof webErrors.$inferSelect;
type Report = ReturnType<typeof clientErrorSchema.parse>;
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
  webLogWrites?: Map<string, Promise<void>>;
};
shared.webLogWrites ??= new Map();
const cache = { writes: shared.webLogWrites };
async function persist(row: Row, db: () => Db | Promise<Db>) {
  const database = await db();
  await database.insert(webErrors).values(row).onConflictDoNothing();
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
  db: () => Db | Promise<Db> = getDb,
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
  const write = persist(
    {
      id,
      target,
      label,
      occurredAt,
      level: warn ? "warn" : "error",
    },
    db,
  ).catch((error) => {
    cache.writes.delete(id);
    throw error;
  });
  if (cache.writes.size >= 512) cache.writes.clear();
  cache.writes.set(id, write);
  return write;
}

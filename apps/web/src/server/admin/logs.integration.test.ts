import { randomUUID } from "node:crypto";
import { createDb, jobState, jobs, jobType } from "@tikhub/db";
import {
  adminLogsQuerySchema,
  ERROR_CODES,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { inArray } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/ops/logs/export/route";
import { webDb } from "../database";
import { errorJson } from "../http";
import { listAdminLogs } from "./logs";

vi.mock("../database", () => ({ webDb: vi.fn() }));
vi.mock("../auth-guard", () => ({
  requireAdmin: async () => ({ id: "export-admin" }),
}));
vi.mock("../reports/limit", () => ({ consumeExportBudget: async () => 0 }));
vi.mock("@/lib/config", () => ({ mockEnabled: false }));
const url = process.env.TIKHUB_ADMIN_TEST_DATABASE_URL;
it.runIf(url)(
  "merges only current failed jobs within the UTC window and filters safe fields",
  async () => {
    if (!url) return;
    const db = createDb(url);
    vi.mocked(webDb).mockReturnValue(db);
    const prefix = randomUUID();
    const ids = [prefix, `${prefix}-end`, `${prefix}-queued`];
    const query = {
      from: "2026-03-01",
      to: "2026-03-02",
      q: prefix.toUpperCase(),
    };
    const read = (args: object) =>
      listAdminLogs(prefix, adminLogsQuerySchema.parse({ ...query, ...args }));
    try {
      await db.insert(jobs).values(
        ids.map((id, i) => ({
          id,
          type: jobType.sync_account,
          status: i === 2 ? jobState.queued : jobState.failed,
          payload: { userId: "owner", hidden: "private" },
          lastError:
            i === 0 ? WORKER_FAILURE_CODES.LEASE_EXPIRED : `${prefix}private`,
          updatedAt: new Date(i === 1 ? query.to : query.from),
        })),
      );
      const all = await read({});
      expect(all.counts).toMatchObject({ all: 1, error: 1 });
      expect(all.items).toMatchObject([
        {
          id: prefix,
          kind: "job",
          timestamp: "2026-03-01T00:00:00.000Z",
          summary: {
            lastError: WORKER_FAILURE_CODES.LEASE_EXPIRED,
            payload: { userId: "owner" },
          },
        },
      ]);
      expect(JSON.stringify(all)).not.toContain("private");
      expect(await read({ kind: "job", level: "error" })).toEqual(all);
      await db
        .update(jobs)
        .set({
          type: jobType.send_notification,
          lastError: WORKER_FAILURE_CODES.SMTP_RESULT_UNKNOWN,
        })
        .where(inArray(jobs.id, [prefix]));
      expect(
        (await read({ q: WORKER_FAILURE_CODES.SMTP_RESULT_UNKNOWN })).items,
      ).toContainEqual(
        expect.objectContaining({
          id: prefix,
          label: jobType.send_notification,
          summary: expect.objectContaining({
            lastError: WORKER_FAILURE_CODES.SMTP_RESULT_UNKNOWN,
          }),
        }),
      );
      const audits = await read({ kind: "audit" });
      expect(audits.counts.all).toBe(0);
      expect(audits.items).toEqual([]);
      const warnings = await read({ kind: "job", level: "warn" });
      expect(warnings.counts).toEqual(all.counts);
      expect(warnings.pagination.total).toBe(0);
      expect((await read({ page: 2, pageSize: 1 })).pagination.total).toBe(1);
      expect(
        (await read({ from: undefined, to: undefined, q: `${prefix}private` }))
          .counts.all,
      ).toBe(0);
      await db
        .update(jobs)
        .set({ status: jobState.queued })
        .where(inArray(jobs.id, ids));
      expect((await read({})).counts.error).toBe(0);
    } finally {
      await db.delete(jobs).where(inArray(jobs.id, ids));
      await db.$client.end();
    }
  },
);

it.runIf(url)(
  "exports more than one list page from PostgreSQL without raw job fields",
  async () => {
    if (!url) return;
    const db = createDb(url);
    vi.mocked(webDb).mockReturnValue(db);
    const prefix = randomUUID();
    const ids = Array.from({ length: 101 }, (_, i) => `${prefix}-${i}`);
    try {
      await db.insert(jobs).values(
        ids.map((id) => ({
          id,
          type: jobType.sync_account,
          status: jobState.failed,
          payload: { hidden: "private-marker" },
          lastError: "private-marker",
        })),
      );
      const response = await GET(
        new Request(
          `http://localhost/api/admin/ops/logs/export?kind=job&level=error&q=${prefix}`,
        ),
      );
      expect(response.status).toBe(200);
      const csv = await response.text();
      expect(csv.trimEnd().split("\r\n")).toHaveLength(102);
      expect(csv).not.toContain("private-marker");
    } finally {
      await db.delete(jobs).where(inArray(jobs.id, ids));
      await db.$client.end();
    }
  },
);

it.runIf(url)(
  "stores safe client reports and filters and exports web errors",
  async () => {
    if (!url) return;
    const db = createDb(url);
    vi.mocked(webDb).mockReturnValue(db);
    const { POST } = await import("@/app/api/client-errors/route");
    const send = (body: object, origin = "http://localhost") =>
      POST(
        new Request("http://localhost/api/client-errors", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const input = { code: "NETWORK", page: "overview" };
    try {
      expect((await send({ ...input, message: "private" })).status).toBe(400);
      expect((await send(input, "https://other.invalid")).status).toBe(403);
      expect((await send(input)).status).toBe(204);
      const result = await listAdminLogs(
        "admin",
        adminLogsQuerySchema.parse({ kind: "web", q: "NETWORK" }),
      );
      expect(result.items).toContainEqual(
        expect.objectContaining({
          kind: "web",
          label: "NETWORK",
          target: "overview",
          level: "error",
        }),
      );
      const csv = await GET(
        new Request(
          "http://localhost/api/admin/ops/logs/export?kind=web&q=NETWORK",
        ),
      );
      expect(await csv.text()).toContain(",web,NETWORK,overview,");
      const code = ERROR_CODES.INTERNAL_ERROR;
      expect(errorJson(code, "private diagnostic").status).toBe(500);
      await vi.waitFor(async () => {
        const logs = await listAdminLogs(
          "admin",
          adminLogsQuerySchema.parse({ kind: "web", q: code }),
        );
        expect(logs.items).toContainEqual(
          expect.objectContaining({
            label: code,
            target: "api",
            level: "error",
          }),
        );
        expect(JSON.stringify(logs)).not.toContain("private diagnostic");
      });
    } finally {
      await db.$client.end();
    }
  },
);

import {
  type Db,
  mediaFiles,
  publishBatches,
  publishRecords,
  socialAccounts,
} from "@tikhub/db";
import {
  ERROR_CODES,
  platformSchema,
  publishStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { expect, it } from "vitest";

export function historyCases(
  db: Db,
  ids: {
    ownerId: string;
    ownerCookie: string;
    visitorId: string;
    visitorCookie: string;
    node: string;
    account: string;
    media: string;
  },
  api: (path: string, cookie: string) => Promise<Response>,
) {
  const platform = platformSchema.enum.youtube;
  const stamp = crypto.randomUUID();
  it("returns a JSON row limit error before sending CSV headers", async () => {
    await db.execute(sql`
        insert into publish_records (id,user_id,social_account_id,media_file_id,platform,status,title,scheduled_at,quota_utc_date)
        select ${stamp} || '-overflow-' || n, ${ids.ownerId}, ${ids.account}, ${ids.media}, ${platform},
          ${publishStatusSchema.enum.failed}, 'Overflow fixture', now(), current_date
        from generate_series(1, 10001) n
      `);
    try {
      const page = await api(
        "/api/publish?groupBy=batch&page=1&pageSize=8",
        ids.ownerCookie,
      );
      expect(page.status).toBe(200);
      const { data } = await page.json();
      expect(data.items).toHaveLength(8);
      expect(data.pagination.total).toBeGreaterThanOrEqual(10001);
      // The owner also has one published record outside the failed-action fixture.
      await db
        .delete(publishRecords)
        .where(eq(publishRecords.id, `${stamp}-overflow-2`));
      const response = await api("/api/publish/export", ids.ownerCookie);
      expect(response.status).toBe(400);
      expect(response.headers.get("Content-Disposition")).toBeNull();
      expect((await response.json()).error).toMatchObject({
        code: ERROR_CODES.EXPORT_ROW_LIMIT_EXCEEDED,
        details: { maxRows: 10_000 },
      });
      await db
        .update(publishRecords)
        .set({ status: publishStatusSchema.enum.draft, quotaDate: null })
        .where(eq(publishRecords.id, `${stamp}-overflow-1`));
      const exact = await api(
        `/api/publish/export?mediaFileId=${ids.media}`,
        ids.ownerCookie,
      );
      expect(exact.status).toBe(200);
      const body = await exact.text();
      expect(body.trimEnd().split("\r\n")).toHaveLength(10001);
      expect(body).not.toContain(",draft,");
    } finally {
      await db
        .delete(publishRecords)
        .where(sql`${publishRecords.id} like ${`${stamp}-overflow-%`}`);
    }
  });

  it("matches CSV targets to every grouped history page for mixed batches", async () => {
    const userId = ids.visitorId;
    const state = publishStatusSchema.enum;
    const now = new Date();
    const mediaFileId = crypto.randomUUID();
    const accounts = Array.from({ length: 3 }, () => crypto.randomUUID());
    const batchId = crypto.randomUUID();
    const earlierBatch = crypto.randomUUID();
    await db.insert(mediaFiles).values({
      id: mediaFileId,
      userId,
      storageNodeId: ids.node,
      objectKey: mediaFileId,
      originalFilename: "history.mp4",
      sizeBytes: 4n,
      mimeType: "video/mp4",
    });
    await db.insert(socialAccounts).values(
      accounts.map((id) => ({
        id,
        userId,
        platform,
        platformAccountId: id,
        username: id,
        displayName: id,
        accessTokenEncrypted: "fixture",
      })),
    );
    await db.insert(publishBatches).values([
      { id: batchId, userId },
      { id: earlierBatch, userId },
    ]);
    const rows = [state.queued, state.cancelled, state.draft, state.failed].map(
      (status, i) => ({
        id: `target-${i}-${batchId}`,
        userId,
        mediaFileId,
        platform,
        status,
        batchId: i === 3 ? earlierBatch : batchId,
        socialAccountId: accounts[i % 3],
        createdAt: i === 3 ? new Date(now.getTime() - 10000) : now,
        scheduledAt: now,
        quotaDate: status === state.draft ? null : utcDay(now),
      }),
    );
    await db.insert(publishRecords).values(rows);
    try {
      const endpoint = "/api/publish/export?";
      expect(
        (
          await api(
            `${endpoint}socialAccountId=${accounts[0]}`,
            ids.ownerCookie,
          )
        ).status,
      ).toBe(404);
      for (const [filter, indices] of [
        ["", [1, 0, 3]],
        [`platform=${platform}`, [1, 0, 3]],
        [`socialAccountId=${accounts[0]}`, [0, 3]],
        [`status=${state.cancelled}`, [1]],
        [`platform=${platformSchema.enum.tiktok}`, []],
      ] as const) {
        const history: string[] = [];
        let total = 1;
        for (let page = 1; page <= total; page++) {
          const res = await api(
            `/api/publish?groupBy=batch&pageSize=1&page=${page}&${filter}`,
            ids.visitorCookie,
          );
          expect(res.status).toBe(200);
          const { data } = await res.json();
          total = data.pagination.total;
          history.push(...data.items.map((row: { id: string }) => row.id));
        }
        const csv = await api(endpoint + filter, ids.visitorCookie);
        expect(csv.status).toBe(200);
        const targets = (await csv.text())
          .trimEnd()
          .split("\r\n")
          .slice(1)
          .map((line) => line.split(",")[0]);
        expect(targets).toEqual(indices.map((i) => rows[i].id));
        expect(history.sort()).toEqual([...targets].sort());
      }
      const invalid = await api(
        `${endpoint}status=${state.draft}`,
        ids.visitorCookie,
      );
      expect(invalid.status).toBe(400);
      expect((await invalid.json()).error.code).toBe(
        ERROR_CODES.VALIDATION_ERROR,
      );
    } finally {
      await db
        .delete(publishRecords)
        .where(eq(publishRecords.mediaFileId, mediaFileId));
      await db
        .delete(publishBatches)
        .where(inArray(publishBatches.id, [batchId, earlierBatch]));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, mediaFileId));
      for (const id of accounts)
        await db.delete(socialAccounts).where(eq(socialAccounts.id, id));
    }
  });
}

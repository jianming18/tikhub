import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  adminAuditLogs,
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  publishBatches,
  publishKey,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  type PublishSubmit,
  platformSchema,
  publishBatchResultsSchema,
  publishCalendarSchema,
  publishStatusSchema,
  uploadScopes,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq, inArray, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as mediaRoute } from "@/app/api/media/route";
import { POST as cancel } from "@/app/api/publish/[id]/cancel/route";
import { POST as retry } from "@/app/api/publish/[id]/retry/route";
import { PATCH as reschedule } from "@/app/api/publish/[id]/route";
import { GET as calendar } from "@/app/api/publish/calendar/route";
import { POST as completeCoverRoute } from "@/app/api/publish/covers/complete/route";
import { POST as reserveCoverRoute } from "@/app/api/publish/covers/presign/route";
import { GET as exportRoute } from "@/app/api/publish/export/route";
import { POST as publishNow } from "@/app/api/publish/route";
import { claim } from "../../../worker/src/queue";
import { webDb } from "./database";
import { checkSize, deleteMedia } from "./media";
import { getMediaFile, listMedia } from "./media-list";
import { listPublishCalendar, reschedulePublication } from "./publish-calendar";
import { creatorCases } from "./publish-creator-cases";
import { checkScheduleQuota } from "./publish-scheduling";
import { publish } from "./publish-submit";
import { changePublication, listPublications } from "./publishing";
import { lockUser, publishUsage } from "./quota";

vi.mock("./database", () => ({ webDb: vi.fn() }));
vi.mock("./auth-guard", () => import("./test-user"));

const state = publishStatusSchema.enum;
const databaseUrl = process.env.TIKHUB_PUBLISH_TEST_DATABASE_URL;
const year = new Date().getUTCFullYear() + 1;
const firstDay = `${year}-02-01`;
const secondDay = `${year}-02-02`;
const firstTime = `${firstDay}T18:55:00-05:00`;
const secondTime = `${firstDay}T19:00:00-05:00`;
const copy = { title: "Video" };
const platformParams = {
  youtube: {
    visibility: "private" as const,
    categoryId: "22" as const,
    madeForKids: false,
  },
};
const edit = {
  copy,
  platformParams,
  scheduledAt: secondTime,
  scheduleTimeZone: "America/New_York",
};
const retryInput = { ...edit, expectedVersion: 1 };

function retryRequest(id: string, owner?: string, input = retryInput) {
  return retry(
    new Request(`http://localhost/api/publish/${id}/retry`, {
      method: "POST",
      headers: owner ? { "x-test-user": owner } : undefined,
      body: JSON.stringify(input),
    }),
    { params: Promise.resolve({ id }) },
  );
}

it("returns 401 before accessing retry data without a session", async () => {
  const response = await retryRequest("missing");
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({
    error: { code: ERROR_CODES.UNAUTHORIZED },
  });
  expect(webDb).not.toHaveBeenCalled();
});

function calendarRequest(query: Record<string, string>, user?: string) {
  const request = new NextRequest(
    `http://localhost/api/publish/calendar?${new URLSearchParams(query)}`,
    {
      headers: user ? { "x-test-user": user } : undefined,
    },
  );
  return calendar(request);
}

function scheduleRequest(
  id: string,
  scheduledAt: string,
  version: number,
  user?: string,
) {
  return reschedule(
    new Request(`http://localhost/api/publish/${id}`, {
      method: "PATCH",
      headers: user ? { "x-test-user": user } : undefined,
      body: JSON.stringify({
        expectedVersion: version,
        scheduledAt,
        scheduleTimeZone: "America/New_York",
      }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

it("returns 401 for a calendar query or reschedule without a session", async () => {
  for (const response of await Promise.all([
    calendarRequest({ from: firstTime, to: secondTime }),
    scheduleRequest("missing", firstTime, 1),
  ])) {
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: ERROR_CODES.UNAUTHORIZED },
    });
  }
  expect(webDb).not.toHaveBeenCalled();
});

describe.runIf(Boolean(databaseUrl))(
  "single-request publication with PostgreSQL",
  () => {
    const prefix = randomUUID();
    const id = (name: string) => `${prefix}-${name}`;
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const owner = id("owner");
    const other = id("other");
    const account = id("account");
    const batch = id("batch");
    const tier = id("tier");
    const node = id("node");
    const media = [id("one")];
    const accounts = [account, ...["two", "three", "four", "five"].map(id)];

    beforeAll(async () => {
      vi.mocked(webDb).mockReturnValue(db);
      await db.insert(quotaTiers).values({
        id: tier,
        name: tier,
        maxAccounts: 8,
        maxDailyPublishes: 1,
        maxStorageBytes: 100n,
        maxFileSizeBytes: 20n,
      });
      await db.insert(users).values(
        [owner, other].map((id) => ({
          id,
          name: id,
          email: `${id}@example.test`,
          tierId: tier,
        })),
      );
      await db.insert(socialAccounts).values(
        accounts.map((account) => ({
          id: account,
          userId: owner,
          platform: platformSchema.enum.youtube,
          platformAccountId: account,
          username: "test",
          displayName: "Test",
          grantedScopes: [uploadScopes.youtube],
          accessTokenEncrypted: "fixture",
        })),
      );
      await db.insert(storageNodes).values({
        id: node,
        name: node,
        ...r2Fixture("http://localhost", "test"),
        accessKeyEncrypted: "fixture",
        secretKeyEncrypted: "fixture",
      });
      await db.insert(mediaFiles).values(
        media.map((id) => ({
          id,
          userId: owner,
          storageNodeId: node,
          objectKey: id,
          originalFilename: "test.mp4",
          sizeBytes: 1n,
          mimeType: "video/mp4",
          status: mediaFileStatusSchema.enum.ready,
        })),
      );
    });

    afterAll(async () => {
      await db.delete(jobs).where(sql`${jobs.payload}->>'userId' = ${owner}`);
      await db.delete(users).where(inArray(users.id, [owner, other]));
      await db.delete(mediaFiles).where(inArray(mediaFiles.id, media));
      await db.delete(storageNodes).where(eq(storageNodes.id, node));
      await db.delete(quotaTiers).where(eq(quotaTiers.id, tier));
      await db.$client.end();
    });

    it("delegates only same-owner work and records the administrator", async () => {
      const actor = id("admin"),
        file = id("delegated"),
        foreign = id("foreign"),
        task = randomUUID();
      const start = `${year}-11-10T12:00:00Z`,
        end = `${year}-11-11T12:00:00Z`;
      await db.insert(users).values({
        id: actor,
        role: "admin",
        name: "Operator",
        email: `${actor}@example.test`,
        tierId: null,
      });
      try {
        await db.insert(mediaFiles).values(
          [file, foreign].map((key) => ({
            id: key,
            userId: key === file ? owner : other,
            storageNodeId: node,
            objectKey: key,
            originalFilename: `${key}.mp4`,
            sizeBytes: 1n,
            mimeType: "video/mp4",
            status: mediaFileStatusSchema.enum.ready,
          })),
        );
        const page = { page: 1, pageSize: 100 };
        expect(
          (await listMedia(actor, { ...page, ownerId: owner })).items,
        ).toContainEqual(
          expect.objectContaining({
            id: file,
            owner: expect.objectContaining({ id: owner }),
          }),
        );
        expect(await getMediaFile(actor, foreign)).toMatchObject({
          owner: { id: other },
        });
        await expect(getMediaFile(other, file)).rejects.toMatchObject({
          code: ERROR_CODES.NOT_FOUND,
        });
        for (const q of ["scope=all", `userId=${owner}`, `ownerId=${owner}`])
          expect(
            (
              await mediaRoute(
                new NextRequest(`http://localhost/api/media?${q}`, {
                  headers: { "x-test-user": other },
                }),
              )
            ).status,
          ).toBe(403);
        expect(
          (await calendarRequest({ from: start, to: end, scope: "all" }, other))
            .status,
        ).toBe(403);
        const entry = {
          ...target(0, start),
          scheduleTimeZone: "UTC",
          id: task,
          mediaFileId: file,
        };
        await expect(
          publish(actor, {
            batchId: randomUUID(),
            targets: [
              entry,
              { ...entry, id: randomUUID(), mediaFileId: foreign },
            ],
          }),
        ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
        const batchId = randomUUID();
        expect(
          await publish(actor, { batchId, targets: [entry] }),
        ).toMatchObject({
          results: [{ target: { id: task, status: state.queued } }],
        });
        expect(await publishUsage(db, owner, start.slice(0, 10))).toBe(1);
        const result = await listPublishCalendar(actor, {
          ...page,
          from: start,
          to: end,
          socialAccountId: account,
        });
        expect(result.items).toMatchObject([
          { id: task, owner: { id: owner } },
        ]);
        await expect(deleteMedia(actor, file)).rejects.toMatchObject({
          code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
        });
        await expect(changePublication(other, task)).rejects.toMatchObject({
          code: ERROR_CODES.NOT_FOUND,
        });
        await reschedulePublication(actor, task, {
          expectedVersion: result.items[0].version,
          scheduledAt: end,
          scheduleTimeZone: "UTC",
        });
        await changePublication(actor, task);
        await deleteMedia(actor, file);
        const logs = await db
          .select()
          .from(adminAuditLogs)
          .where(eq(adminAuditLogs.actorUserId, actor));
        expect(logs.map((r) => r.actionType).sort()).toEqual([
          "cancel_publication",
          "create_publication",
          "delete_media",
          "reschedule_publication",
        ]);
        for (const log of logs)
          expect(log).toMatchObject({
            targetId: log.actionType === "delete_media" ? file : task,
            changeSummary: { ownerId: owner },
          });
      } finally {
        await db
          .delete(adminAuditLogs)
          .where(eq(adminAuditLogs.actorUserId, actor));
        await db
          .delete(jobs)
          .where(
            sql`${jobs.payload}->>'mediaFileId' = ${file} or ${jobs.dedupeKey} = ${publishKey(task)}`,
          );
        await db.delete(publishRecords).where(eq(publishRecords.id, task));
        await db
          .delete(mediaFiles)
          .where(inArray(mediaFiles.id, [file, foreign]));
        await db.delete(users).where(eq(users.id, actor));
      }
    });
    creatorCases(db, owner, other, media[0], account);

    it("reserves and completes publish covers through the route handlers", async () => {
      const objects = new Map<string, { bytes: Buffer; type: string }>();
      const endpoint = createServer((request, response) => {
        const path = new URL(request.url ?? "/", "http://localhost").pathname;
        if (request.method === "DELETE") {
          objects.delete(path);
          response.writeHead(204).end();
          return;
        }
        const object = objects.get(path);
        if (
          !object ||
          (request.method !== "GET" && request.method !== "HEAD")
        ) {
          response.writeHead(404).end();
          return;
        }
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
        if (range) {
          const start = Number(range[1]);
          const end = range[2] ? Number(range[2]) : object.bytes.length - 1;
          const slice = object.bytes.subarray(start, end + 1);
          response.writeHead(206, {
            "Content-Length": slice.length,
            "Content-Type": object.type,
            "Content-Range": `bytes ${start}-${end}/${object.bytes.length}`,
          });
          response.end(request.method === "GET" ? slice : undefined);
          return;
        }
        response.writeHead(200, {
          "Content-Length": object.bytes.length,
          "Content-Type": object.type,
        });
        response.end(request.method === "GET" ? object.bytes : undefined);
      });
      endpoint.listen(0, "127.0.0.1");
      await once(endpoint, "listening");
      const address = endpoint.address();
      if (!address || typeof address === "string")
        throw new Error("Missing S3 fixture");
      const coverOwner = id("cover-owner");
      const coverTier = id("cover-tier");
      const coverNode = id("cover-node");
      const coverVideo = id("cover-video");
      const jpeg = Buffer.from(
        "ffd8ffc0000b080001000201011100ffda0008010100003f0001ffd9",
        "hex",
      );
      const coverIds: string[] = [];
      await db.insert(quotaTiers).values({
        id: coverTier,
        name: coverTier,
        maxAccounts: 8,
        maxDailyPublishes: 10,
        maxStorageBytes: 1000n,
        maxFileSizeBytes: 100n,
      });
      await db.insert(users).values({
        id: coverOwner,
        name: coverOwner,
        email: `${coverOwner}@example.test`,
        tierId: coverTier,
      });
      await db.insert(storageNodes).values({
        id: coverNode,
        name: coverNode,
        ...r2Fixture(`http://127.0.0.1:${address.port}`, "covers"),
        accessKeyEncrypted: encryptSecret(
          "fixture-access",
          process.env.ENCRYPTION_MASTER_KEY ?? "",
        ),
        secretKeyEncrypted: encryptSecret(
          "fixture-secret",
          process.env.ENCRYPTION_MASTER_KEY ?? "",
        ),
        capacityLimitBytes: 1000n,
      });
      await db.insert(mediaFiles).values({
        id: coverVideo,
        userId: coverOwner,
        storageNodeId: coverNode,
        objectKey: coverVideo,
        originalFilename: "cover.mp4",
        sizeBytes: 1n,
        mimeType: "video/mp4",
        status: mediaFileStatusSchema.enum.ready,
      });
      const presign = (actor?: string) =>
        reserveCoverRoute(
          new Request("http://localhost/api/publish/covers/presign", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(actor ? { "x-test-user": actor } : {}),
            },
            body: JSON.stringify({
              mediaFileId: coverVideo,
              mimeType: "image/jpeg",
              sizeBytes: jpeg.length,
            }),
          }),
        );
      const complete = (actor: string | undefined, coverFileId: string) =>
        completeCoverRoute(
          new Request("http://localhost/api/publish/covers/complete", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(actor ? { "x-test-user": actor } : {}),
            },
            body: JSON.stringify({ coverFileId }),
          }),
        );
      try {
        expect((await presign()).status).toBe(401);
        const reserved = await presign(coverOwner);
        expect(reserved.status).toBe(200);
        const { data } = await reserved.json();
        expect(data.coverFileId).toBeTruthy();
        expect(data.uploadUrl).toContain("http://127.0.0.1:");
        coverIds.push(data.coverFileId);
        const path = new URL(data.uploadUrl).pathname;
        objects.set(path, { bytes: jpeg, type: "image/jpeg" });
        expect((await complete(undefined, data.coverFileId)).status).toBe(401);
        expect((await complete(other, data.coverFileId)).status).toBe(404);
        const done = await complete(coverOwner, data.coverFileId);
        expect(done.status).toBe(200);
        expect((await done.json()).data).toEqual({
          coverFileId: data.coverFileId,
        });
        const [row] = await db
          .select()
          .from(mediaFiles)
          .where(eq(mediaFiles.id, data.coverFileId));
        expect(row).toMatchObject({
          coverForId: coverVideo,
          status: mediaFileStatusSchema.enum.ready,
          mimeType: "image/jpeg",
        });
      } finally {
        endpoint.close();
        await db
          .delete(mediaFiles)
          .where(inArray(mediaFiles.id, [coverVideo, ...coverIds]));
        await db.delete(storageNodes).where(eq(storageNodes.id, coverNode));
        await db.delete(users).where(eq(users.id, coverOwner));
        await db.delete(quotaTiers).where(eq(quotaTiers.id, coverTier));
      }
    });

    it("exports only history targets from mixed batches and keeps drafts out of history", async () => {
      vi.stubEnv("DATABASE_URL", databaseUrl ?? "");
      vi.stubEnv("BETTER_AUTH_URL", "http://localhost");
      const mixedBatch = id("mixed-batch");
      const mixedIds = [
        id("mixed-queued"),
        id("mixed-cancelled"),
        id("mixed-draft"),
      ];
      const statuses = [state.queued, state.cancelled, state.draft];
      await db.insert(publishBatches).values({ id: mixedBatch, userId: owner });
      await db.insert(publishRecords).values(
        mixedIds.map((recordId, index) => ({
          id: recordId,
          userId: owner,
          batchId: mixedBatch,
          socialAccountId: accounts[index],
          mediaFileId: media[0],
          platform: platformSchema.enum.youtube,
          status: statuses[index],
          title: recordId,
          scheduledAt:
            statuses[index] === state.draft
              ? null
              : new Date(`${year}-12-01T12:00:00Z`),
          quotaDate: statuses[index] === state.draft ? null : `${year}-12-01`,
        })),
      );
      try {
        const history = await listPublications(owner, {
          page: 1,
          pageSize: 100,
          groupBy: "batch",
        });
        expect(
          history.items.filter((row) => row.batchId === mixedBatch),
        ).toHaveLength(2);
        expect(history.items.every((row) => row.status !== state.draft)).toBe(
          true,
        );
        const response = await exportRoute(
          new Request("http://localhost/api/publish/export", {
            headers: { "x-test-user": owner },
          }),
        );
        expect(response.status).toBe(200);
        const lines = (await response.text()).trimEnd().split("\r\n");
        const exported = lines.slice(1).map((line) => line.split(",")[0]);
        expect(exported).toEqual(
          expect.arrayContaining([mixedIds[0], mixedIds[1]]),
        );
        expect(exported).not.toContain(mixedIds[2]);
        expect(exported.sort()).toEqual(
          history.items.map((row) => row.id).sort(),
        );
        const drafts = await listPublications(owner, {
          page: 1,
          pageSize: 100,
          status: state.draft,
        });
        expect(drafts.items).toContainEqual(
          expect.objectContaining({ id: mixedIds[2] }),
        );
        const invalid = await exportRoute(
          new Request(
            `http://localhost/api/publish/export?status=${state.draft}`,
            { headers: { "x-test-user": owner } },
          ),
        );
        expect(invalid.status).toBe(400);
        expect((await invalid.json()).error.code).toBe(
          ERROR_CODES.VALIDATION_ERROR,
        );
      } finally {
        vi.unstubAllEnvs();
        await db
          .delete(publishRecords)
          .where(inArray(publishRecords.id, mixedIds));
        await db
          .delete(publishBatches)
          .where(eq(publishBatches.id, mixedBatch));
      }
    });

    function target(
      index: number,
      scheduledAt: string,
      params = edit.platformParams,
    ): PublishSubmit["targets"][number] {
      return {
        ...edit,
        id: id(`target-${index}`),
        mediaFileId: media[0],
        socialAccountId: accounts[index],
        scheduledAt,
        platformParams: params,
      };
    }

    it("rejects duplicate platforms on submission and concurrent append", async () => {
      const batchId = randomUUID();
      const targets = [0, 1].map((i) => ({
        ...target(i, `${year}-06-01T14:00:00-04:00`),
        id: randomUUID(),
      }));
      const conflict = {
        code: ERROR_CODES.VALIDATION_ERROR,
        details: {
          field: "socialAccountId",
          reason: "duplicate_platform",
          platform: "youtube",
        },
      };
      await expect(publish(owner, { batchId, targets })).rejects.toMatchObject(
        conflict,
      );
      const writes = await Promise.allSettled(
        targets.map((t) => publish(owner, { batchId, targets: [t] })),
      );
      expect(writes.filter((w) => w.status === "fulfilled")).toHaveLength(1);
      const failed = writes.findIndex((w) => w.status === "rejected");
      expect(writes[failed]).toMatchObject({ reason: conflict });
    });
    it("reserves slots by UTC day only for valid targets", async () => {
      const targets = [
        {
          ...target(0, firstTime),
          platformParams: {
            youtube: {
              visibility: "private" as const,
              categoryId: "22" as const,
            },
          },
        },
        target(1, firstTime),
        target(2, secondTime),
      ];
      const submitted = {
        results: await Promise.all(
          targets.map(
            async (t, i) =>
              (
                await publish(owner, {
                  batchId: i === 1 ? batch : randomUUID(),
                  targets: [t],
                })
              ).results[0],
          ),
        ),
      };
      const history = await listPublications(owner, {
        groupBy: "batch",
        page: 1,
        pageSize: 20,
      });
      expect(history.items.filter((row) => row.batchId === batch)).toHaveLength(
        1,
      );
      expect(history.items.every((row) => row.status !== state.draft)).toBe(
        true,
      );
      expect(submitted.results[0]).toMatchObject({
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
      expect(submitted.results[1]).toMatchObject({
        target: { status: state.queued, quotaUtcDate: firstDay, version: 1 },
      });
      expect(submitted.results[2]).toMatchObject({
        target: { status: state.queued, quotaUtcDate: secondDay, version: 1 },
      });
      await db
        .update(publishRecords)
        .set({ status: state.failed })
        .where(eq(publishRecords.id, targets[1].id));
    });

    it("retries a confirmed failed target once and preserves ambiguous results", async () => {
      const failed = id("target-1");
      const unclear = id("target-2");
      await db
        .update(publishRecords)
        .set({ status: state.manual_review })
        .where(eq(publishRecords.id, unclear));

      const denied = await retryRequest(failed, other);
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({
        error: { code: ERROR_CODES.NOT_FOUND },
      });
      const ambiguous = await retryRequest(unclear, owner, {
        ...retryInput,
        expectedVersion: 2,
      });
      expect(ambiguous.status).toBe(409);
      expect(await ambiguous.json()).toMatchObject({
        error: { details: { status: state.manual_review, version: 2 } },
      });

      const input = {
        ...retryInput,
        expectedVersion: 2,
        copy: { title: "Corrected" },
        scheduledAt: `${secondDay}T19:00:00-05:00`,
      };
      const repeated = await Promise.all([
        retryRequest(failed, owner, input),
        retryRequest(failed, owner, input),
      ]);
      expect(repeated.map(({ status }) => status).sort()).toEqual([200, 409]);
      const success = await repeated.find((response) => response.ok)?.json();
      expect(success).toMatchObject({
        data: {
          target: {
            batchId: batch,
            retryOfId: failed,
            status: state.queued,
            quotaUtcDate: `${year}-02-03`,
            copy: { title: "Corrected" },
          },
        },
      });
      const conflict = await repeated
        .find((response) => response.status === 409)
        ?.json();
      expect(conflict).toMatchObject({
        error: {
          code: ERROR_CODES.PUBLISH_TARGET_CONFLICT,
          details: { retryTargetId: success.data.target.id },
        },
      });
      expect(await publishUsage(db, owner, `${year}-02-03`)).toBe(1);
      const [prior] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, failed));
      expect(prior).toMatchObject({ status: state.failed, title: "Video" });
    });

    async function calendarRecord(
      name: string,
      date: string,
      status = state.queued as (typeof publishStatusSchema.options)[number],
    ) {
      const row = id(name);
      const scheduledAt = new Date(date);
      await db.insert(publishRecords).values({
        id: row,
        userId: owner,
        mediaFileId: media[0],
        socialAccountId: account,
        platform: platformSchema.enum.youtube,
        status,
        title: name,
        scheduledAt,
        scheduleTimeZone: "America/New_York",
        quotaDate:
          status === state.draft
            ? null
            : scheduledAt.toISOString().slice(0, 10),
      });
      if (status === state.queued)
        await db.insert(jobs).values({
          id: row,
          type: jobType.publish_video,
          dedupeKey: publishKey(row),
          payload: { userId: owner, publishRecordId: row },
          runAt: scheduledAt,
        });
      return row;
    }

    it("lists published and queued together and releases quota only on owned cancellation", async () => {
      const day = `${year}-04-12`;
      const from = `${day}T00:00:00Z`;
      const to = `${year}-04-13T00:00:00Z`;
      const queued = await calendarRecord("to-cancel", from);
      const published = await calendarRecord(
        "already-published",
        from,
        state.published,
      );
      const response = await calendarRequest({ from, to }, owner);
      const { items } = publishCalendarSchema.parse(
        (await response.json()).data,
      );
      expect(items.map((item) => item.id).sort()).toEqual(
        [published, queued].sort(),
      );
      const post = (id: string, user: string) =>
        cancel(
          new Request(`http://localhost/api/publish/${id}/cancel`, {
            method: "POST",
            headers: { "x-test-user": user },
          }),
          { params: Promise.resolve({ id }) },
        );
      expect((await post(queued, other)).status).toBe(404);
      const rejected = await post(published, owner);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toMatchObject({
        error: { code: ERROR_CODES.INVALID_STATE_TRANSITION },
      });
      expect(await publishUsage(db, owner, day)).toBe(2);
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await post(queued, owner);
        expect(result.status).toBe(200);
        expect(await result.json()).toMatchObject({
          data: { status: state.cancelled },
        });
        expect(await publishUsage(db, owner, day)).toBe(1);
      }
      expect(
        await db.select().from(jobs).where(eq(jobs.id, queued)),
      ).toMatchObject([{ status: jobState.cancelled }]);
    });

    it("lists only owned non-drafts in an end-exclusive range with account, media and filters", async () => {
      const from = `${year}-03-01T00:00:00Z`;
      const to = `${year}-03-05T00:00:00Z`;
      const queued = await calendarRecord("calendar-queued", from);
      await calendarRecord("calendar-draft", from, state.draft);
      await calendarRecord("calendar-failed", from, state.failed);
      await calendarRecord("calendar-end", to);
      const query = {
        from,
        to,
        platform: platformSchema.enum.youtube,
        socialAccountId: account,
        status: state.queued,
      };
      const response = await calendarRequest(query, owner);
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(publishCalendarSchema.parse(data)).toMatchObject({
        items: [
          {
            id: queued,
            scheduledAt: new Date(from).toISOString(),
            canReschedule: true,
            account: { displayName: "Test" },
            media: { originalFilename: "test.mp4" },
          },
        ],
        pagination: { total: 1 },
      });
      const denied = await calendarRequest(query, other);
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({
        error: { code: ERROR_CODES.NOT_FOUND },
      });
    });

    it("moves schedule and job atomically, retaining same-day quota and rejecting a full destination", async () => {
      const before = `${year}-03-01`;
      const after = `${year}-03-02`;
      const scheduled = id("calendar-queued");
      const same = `${before}T18:55:00-05:00`;
      const crosses = `${before}T19:00:00-05:00`;
      const occupied = await calendarRecord(
        "calendar-occupied",
        `${after}T15:00:00Z`,
        state.published,
      );
      const foreign = await scheduleRequest(scheduled, same, 1, other);
      expect(foreign.status).toBe(404);

      const movedSame = await scheduleRequest(scheduled, same, 1, owner);
      expect(movedSame.status).toBe(200);
      expect(await movedSame.json()).toMatchObject({
        data: { target: { quotaUtcDate: before, version: 2 } },
      });
      expect(await publishUsage(db, owner, before)).toBe(1);

      const stale = await scheduleRequest(scheduled, crosses, 1, owner);
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({
        error: {
          code: ERROR_CODES.PUBLISH_TARGET_CONFLICT,
          details: { version: 2, status: state.queued },
        },
      });
      const blocked = await scheduleRequest(scheduled, crosses, 2, owner);
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({
        error: {
          code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
          details: { quotaUtcDate: after, used: 1, limit: 1 },
        },
      });
      const [unchanged] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, scheduled));
      expect(unchanged.runAt.toISOString()).toBe(new Date(same).toISOString());

      await db
        .update(publishRecords)
        .set({ status: state.failed })
        .where(eq(publishRecords.id, occupied));
      const moved = await scheduleRequest(scheduled, crosses, 2, owner);
      expect(moved.status).toBe(200);
      expect(await moved.json()).toMatchObject({
        data: { target: { quotaUtcDate: after, version: 3 } },
      });
      const [updated] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, scheduled));
      expect(updated.runAt.toISOString()).toBe(new Date(crosses).toISOString());
      expect(await publishUsage(db, owner, before)).toBe(0);
      expect(await publishUsage(db, owner, after)).toBe(1);
    });

    it("reports the worker claim and terminal state without mutating either schedule", async () => {
      const past = new Date(Date.now() - 10_000);
      const scheduled = await calendarRecord(
        "calendar-claim",
        past.toISOString(),
      );
      const claimed = await claim(
        db,
        "calendar-test-worker",
        [jobType.publish_video],
        50,
      );
      expect(claimed.some(({ id: jobId }) => jobId === scheduled)).toBe(true);

      const time = `${year}-03-08T18:00:00-05:00`;
      const denied = await scheduleRequest(scheduled, time, 1, owner);
      expect(denied.status).toBe(409);
      expect(await denied.json()).toMatchObject({
        error: {
          code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
          details: {
            status: state.queued,
            jobStatus: jobState.running,
            version: 1,
            scheduledAt: past.toISOString(),
          },
        },
      });
      const [unchanged] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.id, scheduled));
      expect(unchanged.runAt.toISOString()).toBe(past.toISOString());

      await db
        .update(jobs)
        .set({ status: jobState.succeeded })
        .where(eq(jobs.id, scheduled));
      await db
        .update(publishRecords)
        .set({ status: state.published })
        .where(eq(publishRecords.id, scheduled));
      const terminal = await scheduleRequest(scheduled, time, 2, owner);
      expect(terminal.status).toBe(409);
      expect(await terminal.json()).toMatchObject({
        error: {
          code: ERROR_CODES.PUBLISH_TARGET_CONFLICT,
          details: {
            status: state.published,
            jobStatus: jobState.succeeded,
            version: 2,
          },
        },
      });
    });
    it("rejects cancellation after the worker claims the job", async () => {
      const past = new Date(Date.now() - 10_000);
      const scheduled = await calendarRecord(
        "calendar-cancel-claim",
        past.toISOString(),
      );
      try {
        const claimed = await claim(
          db,
          "calendar-test-worker",
          [jobType.publish_video],
          50,
        );
        expect(claimed.some(({ id: jobId }) => jobId === scheduled)).toBe(true);
        const response = await cancel(
          new Request(`http://localhost/api/publish/${scheduled}/cancel`, {
            method: "POST",
            headers: { "x-test-user": owner },
          }),
          { params: Promise.resolve({ id: scheduled }) },
        );
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          error: { code: ERROR_CODES.INVALID_STATE_TRANSITION },
        });
        const [job] = await db
          .select()
          .from(jobs)
          .where(eq(jobs.id, scheduled));
        expect(job.status).toBe(jobState.running);
        const [record] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, scheduled));
        expect(record.status).toBe(state.queued);
      } finally {
        await db.delete(jobs).where(eq(jobs.id, scheduled));
        await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
      }
    });

    it("serializes reschedule against a concurrent worker claim", async () => {
      const past = new Date(Date.now() - 10_000);
      const scheduled = await calendarRecord(
        "calendar-reschedule-race",
        past.toISOString(),
      );
      const time = `${year}-03-09T18:00:00-05:00`;
      try {
        const [claimed, response] = await Promise.all([
          claim(db, "calendar-race-worker", [jobType.publish_video], 50),
          scheduleRequest(scheduled, time, 1, owner),
        ]);
        const claimedJob = claimed.some(({ id: jobId }) => jobId === scheduled);
        if (claimedJob) {
          expect(response.status).toBe(409);
          expect(await response.json()).toMatchObject({
            error: { code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS },
          });
        } else {
          expect(response.status).toBe(200);
          const [job] = await db
            .select()
            .from(jobs)
            .where(eq(jobs.id, scheduled));
          expect(job.status).toBe(jobState.queued);
          expect(job.runAt.toISOString()).toBe(new Date(time).toISOString());
        }
      } finally {
        await db.delete(jobs).where(eq(jobs.id, scheduled));
        await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
      }
    });

    it("serializes cancellation against a concurrent worker claim", async () => {
      const past = new Date(Date.now() - 10_000);
      const scheduled = await calendarRecord(
        "calendar-cancel-race",
        past.toISOString(),
      );
      try {
        const [claimed, response] = await Promise.all([
          claim(db, "calendar-race-worker", [jobType.publish_video], 50),
          cancel(
            new Request(`http://localhost/api/publish/${scheduled}/cancel`, {
              method: "POST",
              headers: { "x-test-user": owner },
            }),
            { params: Promise.resolve({ id: scheduled }) },
          ),
        ]);
        const claimedJob = claimed.some(({ id: jobId }) => jobId === scheduled);
        if (claimedJob) {
          expect(response.status).toBe(400);
          expect(await response.json()).toMatchObject({
            error: { code: ERROR_CODES.INVALID_STATE_TRANSITION },
          });
        } else {
          expect(response.status).toBe(200);
          const [job] = await db
            .select()
            .from(jobs)
            .where(eq(jobs.id, scheduled));
          expect(job.status).toBe(jobState.cancelled);
          const [record] = await db
            .select()
            .from(publishRecords)
            .where(eq(publishRecords.id, scheduled));
          expect(record.status).toBe(state.cancelled);
        }
      } finally {
        await db.delete(jobs).where(eq(jobs.id, scheduled));
        await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
      }
    });

    it("publishes without drafts and serializes duplicate and competing submissions", async () => {
      const send = async (input: PublishSubmit) =>
        publishNow(
          new Request("http://localhost/api/publish", {
            method: "POST",
            headers: { "x-test-user": owner },
            body: JSON.stringify(input),
          }),
        );
      const build = (index: number) => ({
        batchId: randomUUID(),
        targets: [
          {
            ...target(index, `${year}-05-05T16:00:00-04:00`),
            id: randomUUID(),
          },
        ],
      });
      const left = build(0),
        right = build(1);
      expect(
        (await send({ ...left, targets: [...left.targets, ...right.targets] }))
          .status,
      ).toBe(400);
      const run = async (input: PublishSubmit) => {
        const response = await send(input);
        expect(response.status).toBe(200);
        return publishBatchResultsSchema.parse((await response.json()).data)
          .results[0];
      };
      const [a, b, c] = await Promise.all([run(left), run(left), run(right)]);
      expect(a).toEqual(b);
      expect([a, c]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            target: expect.objectContaining({
              status: state.queued,
              scheduledAt: `${year}-05-05T20:00:00.000Z`,
            }),
          }),
          expect.objectContaining({
            error: expect.objectContaining({
              code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
            }),
          }),
        ]),
      );
      const ids = [a.id, c.id];
      expect(
        await db
          .select()
          .from(publishRecords)
          .where(inArray(publishRecords.id, ids)),
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(jobs)
          .where(
            inArray(
              jobs.dedupeKey,
              ids.map((x) => publishKey(x)),
            ),
          ),
      ).toHaveLength(1);
      const accepted = "target" in a ? left : right;
      await db
        .update(publishRecords)
        .set({ status: state.manual_review })
        .where(eq(publishRecords.id, accepted.targets[0].id));
      expect(await run(accepted)).toMatchObject({
        target: { status: state.manual_review },
      });
      await db
        .update(quotaTiers)
        .set({ maxDailyPublishes: 2 })
        .where(eq(quotaTiers.id, tier));
      const immediate = {
        batchId: randomUUID(),
        targets: [
          { ...build(0).targets[0], scheduledAt: null, scheduleTimeZone: null },
        ],
      };
      const first = await run(immediate);
      expect(first).toMatchObject({ target: { status: state.queued } });
      expect(await run(immediate)).toEqual(first);
      expect(
        await run({
          ...immediate,
          targets: [{ ...immediate.targets[0], copy: { title: "changed" } }],
        }),
      ).toMatchObject({
        error: { code: ERROR_CODES.PUBLISH_TARGET_CONFLICT },
      });
    });

    it("keeps admin usage without applying personal upload or daily limits", async () => {
      const day = `${year}-08-15`;
      await db
        .update(users)
        .set({ role: "admin", tierId: null })
        .where(eq(users.id, owner));
      for (const index of [0, 1, 2]) {
        const entry = {
          ...target(index, `${day}T14:00:00-04:00`),
          id: randomUUID(),
        };
        expect(
          (await publish(owner, { batchId: randomUUID(), targets: [entry] }))
            .results[0],
        ).toMatchObject({ target: { status: state.queued } });
      }
      expect(await publishUsage(db, owner, day)).toBe(3);
      await db.transaction(async (tx) => {
        const user = await lockUser(tx, owner);
        await checkSize(tx, owner, user.tierId, 101n, 0n);
        expect(
          await checkScheduleQuota(tx, owner, user.tierId, null, new Date(day)),
        ).toBe(day);
        const member = await lockUser(tx, other);
        await expect(
          checkSize(tx, other, member.tierId, 101n, 0n),
        ).rejects.toMatchObject({ code: ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED });
      });
    });
  },
);

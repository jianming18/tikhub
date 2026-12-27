import { type Db, jobs, mediaFiles, publishRecords } from "@tikhub/db";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  type Publication,
  publishStatusSchema,
  putSignatureSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { expect } from "vitest";

export async function checkMediaReferences(
  db: Db,
  post: Publication,
  remove: () => Promise<Response>,
) {
  const state = publishStatusSchema.enum;
  // Stage each blocking state independently, ending with the original queued target for cancellation.
  for (const status of [state.draft, state.running, state.queued]) {
    await db
      .update(publishRecords)
      .set({
        status,
        quotaDate: status === state.draft ? null : post.quotaDate,
      })
      .where(eq(publishRecords.id, post.id));
    const response = await remove();
    expect(response.status, status).toBe(409);
    expect((await response.json()).error.code).toBe(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    );
    expect(
      await db
        .select({ status: mediaFiles.status })
        .from(mediaFiles)
        .where(eq(mediaFiles.id, post.mediaFileId)),
    ).toEqual([{ status: mediaFileStatusSchema.enum.ready }]);
    expect(
      await db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${post.mediaFileId}`)),
    ).toEqual([]);
  }
}

export async function checkRetryRoute(
  api: (
    path: string,
    method: string,
    cookie: string,
    body?: unknown,
  ) => Promise<Response>,
  cookie: string,
  other: string,
  reservation: { mediaFileId: string; uploadUrl?: string },
) {
  const url = `/api/media/${reservation.mediaFileId}/retry-upload`;
  const retry = (session: string, thumbnail: boolean) =>
    api(url, "POST", session, { thumbnail });
  expect((await retry(other, false)).status).toBe(404);
  expect((await retry(cookie, true)).status).toBe(400);
  expect(
    (await api(url, "POST", cookie, { thumbnail: false, objectKey: "foreign" }))
      .status,
  ).toBe(400);
  const response = await retry(cookie, false);
  expect(response.status).toBe(200);
  const signed = putSignatureSchema.parse((await response.json()).data).url;
  expect(new URL(signed).pathname).toBe(
    new URL(reservation.uploadUrl ?? "").pathname,
  );
  return signed;
}

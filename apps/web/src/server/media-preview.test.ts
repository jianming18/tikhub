import { users } from "@tikhub/db";
import { ERROR_CODES, mediaFileStatusSchema } from "@tikhub/shared";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/media/[id]/presign-download/route";
import { ApiFailure } from "./http";

const { requireUser, where, sign } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  where: vi.fn(),
  sign: vi.fn(),
}));
vi.mock("@/lib/config", () => ({ mockEnabled: false }));
vi.mock("@/mocks/media-actions", () => ({ previewMedia: vi.fn() }));
vi.mock("@/mocks/route", () => ({ mockList: vi.fn() }));
vi.mock("./auth-guard", () => ({ requireUser }));
vi.mock("./auth-response", () => ({ assertAuthOrigin: vi.fn() }));
vi.mock("./database", () => ({
  webDb: () => ({
    select: () => ({
      from: (table: unknown) =>
        table === users ? { where: () => [] } : { leftJoin: () => ({ where }) },
    }),
  }),
}));
vi.mock("./storage", () => ({
  downloadUrlSeconds: 300,
  createPresignedGetUrl: sign,
}));

const statuses = mediaFileStatusSchema.enum;
const ready = {
  id: "ready-video",
  originalFilename: "owned.mp4",
  userId: "owner",
  objectKey: "private/ready",
  status: statuses.ready,
};
const pending = {
  id: "pending-video",
  userId: "owner",
  objectKey: "private/pending",
  status: statuses.pending_upload,
};
const node = { id: "storage-node" };
const signedUrl =
  "https://objects.example.test/private/ready?X-Amz-Signature=test";

beforeEach(() => {
  vi.resetAllMocks();
  requireUser.mockResolvedValue({ id: "owner" });
  sign.mockResolvedValue(signedUrl);
  where.mockImplementation((condition: SQL) => {
    const { sql, params } = new PgDialect().sqlToQuery(condition);
    expect(sql).toContain('"media_files"."user_id" =');
    expect(sql).toContain('"media_files"."id" =');
    const [owner, id] = params;
    return [ready, pending]
      .filter((file) => file.userId === owner && file.id === id)
      .map((file) => ({ file, node }));
  });
});

function preview(id: string, query = "") {
  return POST(
    new NextRequest(
      `http://localhost/api/media/${id}/presign-download${query}`,
      {
        method: "POST",
      },
    ),
    {
      params: Promise.resolve({ id }),
    },
  );
}

async function expectFailure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toMatchObject({
    ok: false,
    error: { code },
  });
  expect(sign).not.toHaveBeenCalled();
}

it("returns 401 before looking up media when unauthenticated", async () => {
  requireUser.mockRejectedValue(
    new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required"),
  );
  await expectFailure(await preview(ready.id), 401, ERROR_CODES.UNAUTHORIZED);
  expect(where).not.toHaveBeenCalled();
});

it("returns the same 404 for another user's media and missing media", async () => {
  requireUser.mockResolvedValue({ id: "someone-else" });
  await expectFailure(await preview(ready.id), 404, ERROR_CODES.NOT_FOUND);
  await expectFailure(await preview("missing"), 404, ERROR_CODES.NOT_FOUND);
});

it("returns 400 for an owned video that is not ready", async () => {
  await expectFailure(
    await preview(pending.id),
    400,
    ERROR_CODES.INVALID_STATE_TRANSITION,
  );
});

it("signs a ready owned video with a short expiration and a non-cacheable response", async () => {
  const response = await preview(ready.id);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  await expect(response.json()).resolves.toEqual({
    ok: true,
    data: { url: signedUrl, expiresIn: 300 },
  });
  expect(sign).toHaveBeenCalledExactlyOnceWith(node, ready.objectKey);
});
it("uses the owned filename only when downloading", async () => {
  await expectFailure(
    await preview(ready.id, "?attachment=invalid"),
    400,
    ERROR_CODES.VALIDATION_ERROR,
  );
  const result = await preview(ready.id, "?attachment=true");
  expect(result.status).toBe(200);
  expect(sign).toHaveBeenCalledExactlyOnceWith(
    node,
    ready.objectKey,
    ready.originalFilename,
  );
});

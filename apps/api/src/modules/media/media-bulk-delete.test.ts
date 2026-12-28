import { ERROR_CODES, type ProfileUser } from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { beforeEach, expect, it, vi } from "vitest";

const { recordWebError } = vi.hoisted(() => ({
  recordWebError: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  recordWebError,
}));

import { webErrorView } from "@tikhub/db";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { MediaController } from "./media.controller.js";

const user: ProfileUser = {
  id: "owner",
  name: "Owner",
  email: "owner@example.test",
  role: "user",
  status: "active",
};

beforeEach(() => {
  recordWebError.mockClear();
});

it("logs distinct failure codes on HTTP 200 without file details", async () => {
  const results = [
    { id: "a", cleanupStatus: "deleted" },
    ...[
      ERROR_CODES.NOT_FOUND,
      ERROR_CODES.NOT_FOUND,
      ERROR_CODES.INTERNAL_ERROR,
    ].map((code, i) => ({
      id: `private${i}`,
      error: { code, message: "private.mp4" },
    })),
  ];
  const deleteMediaBatch = vi.fn().mockResolvedValue({ results });
  const recordBulkDeleteError = vi.fn().mockResolvedValue(undefined);
  const controller = new MediaController(
    {} as never,
    { deleteMediaBatch } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { recordBulkDeleteError } as never,
  );
  const request = {
    originalUrl: "/api/media/bulk/delete",
    body: Buffer.from(
      JSON.stringify({
        mediaFileIds: results.map((r) => r.id),
        confirmed: true,
      }),
    ),
  } as ExpressRequest;
  const data = await controller.bulkDelete(user, request);
  expect(data).toEqual({ results });
  expect(recordBulkDeleteError.mock.calls).toEqual([
    [ERROR_CODES.NOT_FOUND, 404],
    [ERROR_CODES.INTERNAL_ERROR, 500],
  ]);
});

it("records bulk-delete failures with the dedicated operation and view", async () => {
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const service = new WebErrorsService(logger as never);
  await service.recordBulkDeleteError(ERROR_CODES.NOT_FOUND, 404);
  expect(recordWebError).toHaveBeenCalledWith({
    page: "api",
    operation: "bulk-delete",
    code: ERROR_CODES.NOT_FOUND,
    status: 404,
  });
  const view = webErrorView({
    id: "bulk-delete:NOT_FOUND:1",
    target: "api",
    label: ERROR_CODES.NOT_FOUND,
    level: "warn",
    occurredAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  expect(view).toMatchObject({
    kind: "web",
    label: ERROR_CODES.NOT_FOUND,
    summary: "批量删除素材时有项目失败",
  });
  recordWebError.mockRejectedValueOnce(new Error("offline"));
  await service.recordBulkDeleteError(ERROR_CODES.INTERNAL_ERROR, 500);
  expect(logger.error).toHaveBeenCalledWith(
    { err: expect.any(Error) },
    "Web log unavailable",
  );
});

import { ERROR_CODES } from "@tikhub/shared";
import { expect, it } from "vitest";
import {
  assertDailyPublishQuota,
  assertStorageQuota,
  checkStorageQuota,
} from "./quota.js";

const tier = { maxFileSizeBytes: 100n, maxStorageBytes: 1000n };

function reader(saved: typeof tier | undefined, total: bigint) {
  let calls = 0;
  return {
    select: () => {
      calls++;
      const rows =
        calls === 1 ? (saved ? [saved] : []) : [{ total, largest: total }];
      return { from: () => ({ where: async () => rows }) };
    },
  } as never;
}

it("allows uploads within the tier limits and skips unconstrained owners", async () => {
  await expect(
    checkStorageQuota(reader(tier, 500n), "owner", "tier", 100n, 10n),
  ).resolves.toBeNull();
  await expect(
    checkStorageQuota(reader(tier, 500n), "owner", null, 100n, 10n),
  ).resolves.toBeNull();
});

it("rejects files above the single-file limit", async () => {
  const failure = await checkStorageQuota(
    reader(tier, 0n),
    "owner",
    "tier",
    101n,
    0n,
  );
  expect(failure).toMatchObject({
    code: ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
  });
  await expect(
    assertStorageQuota(reader(tier, 0n), "owner", "tier", 101n, 0n),
  ).rejects.toMatchObject({ code: ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED });
});

it("rejects uploads above the storage limit including thumbnails", async () => {
  const failure = await checkStorageQuota(
    reader(tier, 950n),
    "owner",
    "tier",
    40n,
    20n,
  );
  expect(failure).toMatchObject({ code: ERROR_CODES.STORAGE_QUOTA_EXCEEDED });
  await expect(
    checkStorageQuota(reader(tier, 930n), "owner", "tier", 40n, 20n),
  ).resolves.toBeNull();
});

it("fails explicitly when the quota tier is missing", async () => {
  await expect(
    checkStorageQuota(reader(undefined, 0n), "owner", "missing", 1n, 0n),
  ).rejects.toMatchObject({
    code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
  });
});

function publishReader(
  saved: { maxDailyPublishes: number } | undefined,
  used: number,
) {
  let calls = 0;
  return {
    select: () => {
      calls++;
      const rows = calls === 1 ? (saved ? [saved] : []) : [{ used }];
      return { from: () => ({ where: async () => rows }) };
    },
  } as never;
}

it("enforces the daily publish quota with shared details", async () => {
  await expect(
    assertDailyPublishQuota(reader(tier, 0n), "owner", null, "2026-01-01"),
  ).resolves.toBeNull();
  await expect(
    assertDailyPublishQuota(
      publishReader({ maxDailyPublishes: 2 }, 1),
      "owner",
      "tier",
      "2026-01-01",
    ),
  ).resolves.toEqual({ used: 1, limit: 2 });
  await expect(
    assertDailyPublishQuota(
      publishReader({ maxDailyPublishes: 1 }, 1),
      "owner",
      "tier",
      "2026-01-01",
    ),
  ).rejects.toMatchObject({
    code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
    message: "Daily publishing limit exceeded",
    details: { quotaUtcDate: "2026-01-01", used: 1, limit: 1 },
  });
});

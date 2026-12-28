import { createDb, quotaTiers, storageNodes, users } from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  r2Limits,
  storageNodeStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { eq, inArray } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import * as database from "./database";
import { getProfile, updateProfile } from "./settings";
import { lockTestDatabase, personalTestLockKey } from "./test-db-lock";

const url = process.env.TIKHUB_PERSONAL_TEST_DATABASE_URL;
it.runIf(url)(
  "reports all buckets only to admins on profile read and save",
  async () => {
    if (!url) throw new Error("Missing test database URL");
    const db = createDb(url);
    const mock = vi.spyOn(database, "webDb").mockReturnValue(db);
    const admin = crypto.randomUUID(),
      user = crypto.randomUUID();
    const ids = [admin, user];
    const releaseLock = await lockTestDatabase(db, personalTestLockKey);
    try {
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      await db.insert(users).values(
        ids.map((id) => ({
          id,
          email: `${id}@example.test`,
          name: "Profile",
          tierId: id === admin ? null : tier.id,
          role:
            id === admin ? userRoleSchema.enum.admin : userRoleSchema.enum.user,
        })),
      );
      const before = await getProfile(admin);
      expect(before.quotaTier).toBeNull();
      expect((await getProfile(user)).quotaTier?.id).toBe(tier.id);
      const initial = before.storageSummary;
      if (!initial) throw new Error("Missing summary");
      if (!initial.bucketCount)
        expect(initial).toEqual({
          bucketCount: 0,
          usedBytes: 0,
          totalCapacityBytes: 0,
        });
      await db.insert(storageNodes).values(
        ids.map((id) => ({
          ...r2Fixture("http://localhost", id),
          id,
          name: id,
          accessKeyEncrypted: "unused",
          secretKeyEncrypted: "unused",
          status:
            id === admin
              ? storageNodeStatusSchema.enum.disabled
              : storageNodeStatusSchema.enum.readonly,
          capacityLimitBytes: id === admin ? 100n : 0n,
          usedBytes: id === admin ? 10n : 20n,
          objectBytes: id === admin ? 30n : null,
        })),
      );
      const saved = await updateProfile(admin, { name: "Updated" });
      expect(saved.storageSummary).toEqual({
        bucketCount: initial.bucketCount + 2,
        usedBytes: initial.usedBytes + 50,
        totalCapacityBytes: initial.totalCapacityBytes + 100 + r2Limits.bytes,
      });
      expect(saved.usage).toEqual(before.usage);
      expect(saved.quotaTier).toEqual(before.quotaTier);
      expect(await getProfile(user)).not.toHaveProperty("storageSummary");
    } finally {
      try {
        mock.mockRestore();
        await db.delete(storageNodes).where(inArray(storageNodes.id, ids));
        await db.delete(users).where(inArray(users.id, ids));
      } finally {
        try {
          await releaseLock();
        } finally {
          await db.$client.end();
        }
      }
    }
  },
  20_000,
);

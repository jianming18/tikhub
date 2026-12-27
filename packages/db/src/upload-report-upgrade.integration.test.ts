import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { createDb, quotaTiers, storageNodes, systemSettings } from "./index.js";
import { defaultQuotaTier, defaultSystemSettings, seedDb } from "./seed.js";

const url = process.env.TIKHUB_UPLOAD_UPGRADE_TEST_DATABASE_URL;

it.runIf(Boolean(url))(
  "upgrades 0009 to 0032 while preserving video metadata, cover identifiers and ledger balances",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const full = fileURLToPath(new URL("../drizzle/", import.meta.url));
    const previous = await mkdtemp(join(tmpdir(), "tikhub-upload-migrations-"));
    try {
      await cp(full, previous, { recursive: true });
      const journalPath = join(previous, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8"));
      async function migrateThrough(last: number) {
        const entries = journal.entries.filter(
          ({ idx }: { idx: number }) => idx <= last,
        );
        expect(entries.at(-1)?.idx).toBe(last);
        await writeFile(journalPath, JSON.stringify({ ...journal, entries }));
        await migrate(db, { migrationsFolder: previous });
      }
      await migrateThrough(9);
      await db.execute(sql`
      insert into storage_nodes (id,name,endpoint,bucket,access_key_encrypted,secret_key_encrypted,used_bytes)
        values ('historical-node','Historical','https://fixture.test','videos','fixture','fixture',4);
      insert into media_files (id,storage_node_id,object_key,original_filename,mime_type,size_bytes,duration_seconds,width,height,thumbnail_key,metadata_status,status)
        values ('historical-video','historical-node','video.mp4','video.mp4','video/mp4',4,1.25,1920,1080,'previous-cover','ready','ready');
    `);
      // 0033 requires an empty storage_nodes table. Read only the historical columns.
      await migrateThrough(32);
      expect(
        (
          await db.execute(sql`select id, size_bytes as "sizeBytes",thumbnail_key as "thumbnailKey",
      thumbnail_size_bytes as "thumbnailSizeBytes",width,height,duration_seconds::float8 as "durationSeconds" from media_files`)
        ).rows,
      ).toMatchObject([
        {
          id: "historical-video",
          sizeBytes: "4",
          thumbnailKey: "previous-cover",
          thumbnailSizeBytes: null,
          width: 1920,
          height: 1080,
          durationSeconds: 1.25,
        },
      ]);
      expect(
        (
          await db.execute(
            sql`select used_bytes as "usedBytes" from storage_nodes where id='historical-node'`,
          )
        ).rows,
      ).toMatchObject([{ usedBytes: "4" }]);
      expect(
        (
          await db.execute(
            sql`select to_regclass('public.report_export_rate_limits') as name`,
          )
        ).rows,
      ).toEqual([{ name: null }]);
    } finally {
      await db.$client.end();
      await rm(previous, { recursive: true, force: true });
    }
  },
  30_000,
);

const freshUrl = process.env.TIKHUB_UPLOAD_INSTALL_TEST_DATABASE_URL;
it.runIf(Boolean(freshUrl))(
  "installs current R2 storage and seeds defaults idempotently",
  async () => {
    const db = createDb(freshUrl ?? "postgres://localhost/tikhub_unused");
    try {
      expect(
        (
          await db.execute(
            sql`select to_regclass('public.storage_nodes') as name`,
          )
        ).rows,
      ).toEqual([{ name: null }]);
      await migrate(db, {
        migrationsFolder: fileURLToPath(
          new URL("../drizzle/", import.meta.url),
        ),
      });
      await seedDb(db);
      await seedDb(db);
      expect(await db.select().from(quotaTiers)).toMatchObject([
        defaultQuotaTier,
      ]);
      expect(
        await db
          .select({
            key: systemSettings.key,
            valueJson: systemSettings.valueJson,
          })
          .from(systemSettings)
          .orderBy(systemSettings.key),
      ).toEqual(
        [...defaultSystemSettings].sort((a, b) => a.key.localeCompare(b.key)),
      );
      const node = {
        id: "install-node",
        name: "Install",
        bucket: "videos",
        accessKeyEncrypted: "fixture",
        secretKeyEncrypted: "fixture",
        accountId: "a".repeat(32),
        analyticsEncrypted: "fixture",
        periodStart: new Date("2026-01-01"),
        periodEnd: new Date("2026-02-01"),
        usedBytes: 4n,
      };
      for (const key of [
        "accountId",
        "analyticsEncrypted",
        "periodStart",
        "periodEnd",
      ] as const) {
        await expect(
          db
            .insert(storageNodes)
            .values({ ...node, [key]: sql`null` })
            .execute(),
        ).rejects.toMatchObject({
          cause: { code: "23502", column: storageNodes[key].name },
        });
      }
      await expect(
        db
          .insert(storageNodes)
          .values({ ...node, periodEnd: node.periodStart })
          .execute(),
      ).rejects.toMatchObject({
        cause: { code: "23514", constraint: "storage_period" },
      });
      await db.insert(storageNodes).values(node);
      expect(await db.select().from(storageNodes)).toMatchObject([
        { id: node.id, usedBytes: 4n, accountingGeneration: 0n },
      ]);
    } finally {
      await db.$client.end();
    }
  },
  30000,
);

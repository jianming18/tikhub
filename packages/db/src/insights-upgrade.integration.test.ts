import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { kpiStatusSchema } from "@tikhub/shared";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { createDb, socialAccountMetricsDaily } from "./index.js";

const url = process.env.TIKHUB_INSIGHTS_UPGRADE_TEST_DATABASE_URL;

it.runIf(Boolean(url))(
  "upgrades an 0008 database and backfills metric states from known values",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const directory = await mkdtemp(
      join(tmpdir(), "tikhub-insights-migrations-"),
    );
    const full = fileURLToPath(new URL("../drizzle/", import.meta.url));
    try {
      await cp(full, directory, { recursive: true });
      const file = join(directory, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(file, "utf8"));
      journal.entries = journal.entries.filter(
        ({ idx }: { idx: number }) => idx <= 8,
      );
      await writeFile(file, JSON.stringify(journal));
      await migrate(db, { migrationsFolder: directory });
      await db.execute(sql`
      insert into quota_tiers (id,name,max_accounts,max_daily_publishes,max_storage_bytes,max_file_size_bytes) values ('upgrade-tier','Upgrade tier',2,5,10000,5000);
      insert into users (id,name,email,tier_id) values ('upgrade-user','Upgrade fixture','upgrade@example.test','upgrade-tier');
      insert into social_accounts (id,user_id,platform,platform_account_id,username,display_name,access_token_encrypted)
        values ('upgrade-account','upgrade-user','youtube','external','fixture','Fixture','fixture');
      insert into social_account_metrics_daily (id,social_account_id,metric_date,created_at,follower_count,total_views,total_likes,video_count)
        values ('upgrade-snapshot','upgrade-account','2025-01-02','2025-01-02T09:00:00Z',0,192,null,null);
    `);
      await migrate(db, { migrationsFolder: full });
      const [row] = await db.select().from(socialAccountMetricsDaily);
      expect(row).toMatchObject({
        metricDate: "2025-01-02",
        collectedAt: new Date("2025-01-02T09:00:00Z"),
        followerCount: 0n,
        totalViews: 192n,
        totalLikes: null,
        videoCount: null,
        dataStatus: kpiStatusSchema.enum.available,
        metricStates: {
          followers: "available",
          views: "available",
          likes: "platform_unavailable",
          video_count: "platform_unavailable",
        },
      });
    } finally {
      await db.$client.end();
      await rm(directory, { force: true, recursive: true });
    }
  },
  30_000,
);

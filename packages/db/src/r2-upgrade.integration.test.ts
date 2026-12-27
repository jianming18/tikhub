import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { createDb, estimatedR2, r2Budgets, storageNodes } from "./index.js";

const url = process.env.TIKHUB_R2_UPGRADE_TEST_DATABASE_URL;

it.runIf(Boolean(url))(
  "moves a populated 0037 budget to its account without resetting it on reconnection",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const full = fileURLToPath(new URL("../drizzle/", import.meta.url));
    const previous = await mkdtemp(join(tmpdir(), "tikhub-r2-migrations-"));
    const account = "a".repeat(32);
    try {
      expect(
        (
          await db.execute(
            sql`select to_regclass('public.storage_nodes') as name`,
          )
        ).rows,
      ).toEqual([{ name: null }]);
      await cp(full, previous, {
        recursive: true,
        filter: (src) => !src.endsWith("_snapshot.json"),
      });
      const path = join(previous, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(path, "utf8"));
      const entries = journal.entries.filter(
        ({ idx }: { idx: number }) => idx <= 37,
      );
      expect(entries.at(-1)?.idx).toBe(37);
      await writeFile(path, JSON.stringify({ ...journal, entries }));
      await migrate(db, { migrationsFolder: previous });
      await db.execute(sql`
        insert into storage_nodes (id,name,account_id,endpoint,bucket,access_key_encrypted,secret_key_encrypted,analytics_encrypted,
          period_start,period_end,object_bytes,class_a,class_b,unclassified_requests,verified_empty)
        values ('prior','Prior',${account},'https://storage.example.test','videos','fixture','fixture','fixture',
          '2026-01-01T00:00Z','2026-02-01T00:00Z',0,12,16,2,true)
      `);
      await db.execute(sql`
        insert into r2_budgets(node_id,period,kind,baseline,reserved,consumed)
        values ('prior','2026-01-01T00:00Z','a',12,3,2),('prior','2026-01-01T00:00Z','b',16,4,1)
      `);
      await migrate(db, { migrationsFolder: full });
      const [old] = await db.select().from(storageNodes);
      expect(old).toMatchObject({
        accountId: account,
        classA: 14,
        classB: 18,
        lastSuccessAt: null,
        sampleAt: null,
        operationsAt: null,
      });
      await db.delete(storageNodes).where(eq(storageNodes.id, old.id));
      const rows = await db.select().from(r2Budgets).orderBy(r2Budgets.kind);
      expect(rows).toMatchObject([
        {
          accountId: account,
          kind: "a",
          baseline: 14,
          reserved: 3,
          consumed: 2,
        },
        {
          accountId: account,
          kind: "b",
          baseline: 18,
          reserved: 4,
          consumed: 1,
        },
      ]);
      await db
        .insert(storageNodes)
        .values({ ...old, id: "reconnected", name: "Restored" });
      expect(
        await db
          .select({ a: estimatedR2("a"), b: estimatedR2("b") })
          .from(storageNodes),
      ).toEqual([{ a: 19, b: 23 }]);
    } finally {
      await db.$client.end();
      await rm(previous, { recursive: true, force: true });
    }
  },
  30000,
);

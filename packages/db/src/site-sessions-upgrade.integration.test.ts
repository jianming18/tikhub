import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { expect, it } from "vitest";
import { adminAuditLogs, createDb, sessions, systemSettings } from "./index.js";

const url = process.env.TIKHUB_SITE_UPGRADE_TEST_DATABASE_URL;

it.runIf(Boolean(url))(
  "upgrades from 0010 with existing sessions, settings and audit rows",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const full = fileURLToPath(new URL("../drizzle/", import.meta.url));
    const previous = await mkdtemp(join(tmpdir(), "tikhub-site-migrations-"));
    try {
      await cp(full, previous, { recursive: true });
      const journalPath = join(previous, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8"));
      journal.entries = journal.entries.filter(
        ({ idx }: { idx: number }) => idx <= 10,
      );
      await writeFile(journalPath, JSON.stringify(journal));
      await migrate(db, { migrationsFolder: previous });
      await db.execute(sql`
      insert into quota_tiers (id,name,max_accounts,max_daily_publishes,max_storage_bytes,max_file_size_bytes)
        values ('historical-tier','Historical',1,1,1,1);
      insert into users (id,email,name,role,tier_id)
        values ('historical-admin','historical@example.test','Historical admin','admin','historical-tier');
      insert into sessions (id,user_id,token,expires_at,created_at,updated_at)
        values ('historical-session','historical-admin','historical-token',now() + interval '1 hour',now(),now());
      insert into system_settings (key,value_json,updated_by)
        values ('auth','{"registrationEnabled":false}','historical-admin');
      insert into admin_audit_logs (id,actor_user_id,action_type,target_type,target_id,change_summary)
        values ('historical-audit','historical-admin','update_site_settings','setting','auth','{}');
    `);
      const before = await Promise.all([
        db.select().from(sessions),
        db.select().from(systemSettings),
        db.select().from(adminAuditLogs),
      ]);
      await migrate(db, { migrationsFolder: full });
      expect(
        (
          await db.execute(
            sql`select role, tier_id from users where id='historical-admin'`,
          )
        ).rows,
      ).toEqual([{ role: "admin", tier_id: null }]);
      await expect(
        db.execute(
          sql`update users set tier_id='historical-tier' where id='historical-admin'`,
        ),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
      await expect(
        db.execute(
          sql`insert into users(id, email, name) values ('member','member@example.test','Member')`,
        ),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
      expect(
        await Promise.all([
          db.select().from(sessions),
          db.select().from(systemSettings),
          db.select().from(adminAuditLogs),
        ]),
      ).toEqual(before);
      const { rows } = await db.execute(
        sql`select to_regclass('public.sessions_user_activity_idx') as name`,
      );
      expect(rows).toEqual([{ name: "sessions_user_activity_idx" }]);
      await expect(
        db.execute(sql`
        insert into system_settings (key, value_json, secrets_encrypted)
          values ('site_availability', '{}', 'unexpected-secret');
      `),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    } finally {
      await db.$client.end();
      await rm(previous, { recursive: true, force: true });
    }
  },
  30_000,
);

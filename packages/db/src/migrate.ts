import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { runDatabaseCommand } from "./run-command.js";

await runDatabaseCommand("migrate", (db) =>
  migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  }),
);

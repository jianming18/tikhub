import { randomUUID } from "node:crypto";
import {
  closeDb,
  getDb,
  quotaTiers,
  socialAccounts,
  users,
  youtubeRevocations,
} from "@tikhub/db";
import { platformSchema } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq, inArray } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { deleteUser as adminDelete } from "./admin/users";
import { webRedis } from "./redis";
import { deleteUser } from "./settings";

const url = process.env.TIKHUB_WEB_REVOCATION_TEST_DATABASE_URL;
const master = "98".repeat(32);
describe.runIf(!!url)("YouTube revocation from Web", () => {
  const db = getDb(url ?? "postgres://localhost/tikhub_unused");
  const owners: string[] = [];
  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("ENCRYPTION_MASTER_KEY", master);
    vi.stubEnv("BETTER_AUTH_SECRET", "ab".repeat(32));
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    if (owners.length) await db.delete(users).where(inArray(users.id, owners));
    webRedis().core.disconnect();
    webRedis().cache.disconnect();
    vi.unstubAllEnvs();
    await closeDb();
  });
  async function fixture() {
    const id = randomUUID(),
      email = `${id}@example.test`,
      account = randomUUID();
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    await db.insert(users).values({ id, email, name: "Test", tierId: tier.id });
    owners.push(id);
    await db.insert(socialAccounts).values({
      id: account,
      userId: id,
      platform: platformSchema.enum.youtube,
      platformAccountId: randomUUID(),
      displayName: "User",
      username: "test",
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    return { id, email, account };
  }
  it.each(["delete", "admin"] as const)(
    "sends only after commit on %s",
    async (mode) => {
      const { id, account, email } = await fixture();
      const fetch = vi.fn(async (_url: URL, init: RequestInit) => {
        const rows = await db
          .select({ id: socialAccounts.id })
          .from(socialAccounts)
          .where(eq(socialAccounts.id, account));
        expect(rows).toHaveLength(0);
        expect(String(init.body)).toBe("token=local-fixture");
        return new Response("");
      });
      vi.stubGlobal("fetch", fetch);
      if (mode === "delete") await deleteUser(id, email);
      else await adminDelete(id);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await db.select().from(youtubeRevocations)).toHaveLength(0);
    },
  );
});

import { randomUUID } from "node:crypto";
import {
  closeDb,
  getDb,
  jobs,
  jobType,
  quotaTiers,
  socialAccounts,
  users,
  youtubeRevocations,
} from "@tikhub/db";
import { ERROR_CODES, platformSchema } from "@tikhub/shared";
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
import { unlinkAccount } from "./accounts";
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
  it.each(["disconnect", "delete", "admin"] as const)(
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
      if (mode === "disconnect") await unlinkAccount(id, account);
      else if (mode === "delete") await deleteUser(id, email);
      else await adminDelete(id);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await db.select().from(youtubeRevocations)).toHaveLength(0);
    },
  );
  it("forbids foreign disconnect and retains only a sealed retry on outage", async () => {
    const { id, account } = await fixture();
    const other = await fixture();
    const fetch = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    await expect(unlinkAccount(other.id, account)).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await unlinkAccount(id, account)).toEqual({
      googleRevocationPending: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [pending] = await db.select().from(youtubeRevocations);
    expect(pending.tokenEncrypted).toMatch(/^v1:/);
    const [job] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, pending.jobId));
    expect(job.type).toBe(jobType.revoke_youtube);
    expect(JSON.stringify(job)).not.toContain("local-fixture");
    await db.delete(jobs).where(eq(jobs.id, job.id));
  });
});

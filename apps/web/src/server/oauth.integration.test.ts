import { randomUUID } from "node:crypto";
import {
  closeDb,
  getDb,
  quotaTiers,
  socialAccounts,
  systemSettings,
  users,
} from "@tikhub/db";
import { platformAdapters } from "@tikhub/platforms";
import { ERROR_CODES, oauthPermissions, platformSchema } from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAccountDetails } from "./account-governance";
import { listAdminLogs } from "./admin/logs";
import { finishOAuth, startOAuth } from "./oauth";
import { currentPolicyRecord } from "./policy-record";
import { webCore } from "./redis";

const url = process.env.TIKHUB_OAUTH_TEST_DATABASE_URL;
describe.runIf(!!url)("OAuth result and reauthorization", () => {
  const db = getDb(url ?? "postgres://localhost/tikhub_unused");
  const owner = randomUUID();
  const platform = platformSchema.enum.youtube;
  const key = `platform_${platform}`;
  const origin = "http://localhost:3000";
  const adapter = platformAdapters[platform];
  const master = "83".repeat(32);
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("BETTER_AUTH_URL", origin);
    vi.stubEnv("BETTER_AUTH_SECRET", "ab".repeat(32));
    vi.stubEnv("ENCRYPTION_MASTER_KEY", master);
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    await db.insert(users).values({
      id: owner,
      email: `${owner}@example.test`,
      name: "Test",
      tierId: tier.id,
      ...currentPolicyRecord(),
    });
    await db.insert(systemSettings).values({
      key,
      updatedBy: owner,
      valueJson: { clientId: "test" },
      secretsEncrypted: encryptJson({ clientSecret: "test" }, master),
    });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await db.delete(systemSettings).where(eq(systemSettings.updatedBy, owner));
    await db.delete(users).where(eq(users.id, owner));
    webCore().core.disconnect();
    await closeDb();
    vi.unstubAllEnvs();
  });
  async function callback(accountId?: string) {
    const start = await startOAuth(owner, platform, accountId, true);
    const auth = new URL((await start.json()).data.authorizeUrl);
    const callback = new URL(auth.searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("state", auth.searchParams.get("state") ?? "");
    callback.searchParams.set("code", "fixture-code");
    const cookie = start.headers.getSetCookie()[0].split(";")[0];
    const response = await finishOAuth(
      new Request(callback, { headers: { cookie } }),
      owner,
      platform,
    );
    expect(response.status).toBe(303);
    return new URL(response.headers.get("location") ?? "");
  }
  it("opens only the committed account and preserves its grants on a mismatched retry", async () => {
    const identity = {
      platformAccountId: randomUUID(),
      username: "channel",
      displayName: "Sample",
      avatarUrl: null,
      followerCount: null,
      totalViews: null,
      totalLikes: null,
      videoCount: null,
    };
    const tokens = {
      accessToken: "fixture-access",
      refreshToken: "fixture-refresh",
      expiresIn: 3600,
      grantedScopes: [oauthPermissions.youtube.channel],
    };
    const exchange = vi.spyOn(adapter, "exchange").mockResolvedValue(tokens);
    const identify = vi.spyOn(adapter, "identity").mockResolvedValue(identity);
    const result = await callback();
    const [row] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.userId, owner));
    expect(result.href).toBe(`${origin}/accounts?account=${row.id}`);
    const details = await getAccountDetails(owner, row.id);
    expect(details.authorization).toMatchObject({
      canReauthorize: true,
      grantedScopes: tokens.grantedScopes,
    });
    await expect(getAccountDetails(randomUUID(), row.id)).rejects.toMatchObject(
      { code: ERROR_CODES.NOT_FOUND },
    );
    exchange.mockResolvedValue({
      ...tokens,
      grantedScopes: Object.values(oauthPermissions.youtube),
    });
    identify.mockResolvedValueOnce({
      ...identity,
      platformAccountId: randomUUID(),
    });
    const query = {
      kind: "all" as const,
      level: "error" as const,
      page: 1,
      pageSize: 1,
    };
    const before = await listAdminLogs(owner, query);
    const rejected = await callback(row.id);
    const after = await listAdminLogs(owner, query);
    expect(after.counts.error).toBe(before.counts.error + 1);
    expect(after.items).toMatchObject([
      { platform, endpoint: "oauth_callback", label: "auth_error" },
    ]);
    expect(JSON.stringify(after.items)).not.toMatch(/fixture|secret|state=/);
    expect(rejected.searchParams.get("oauthError")).toBe(
      ERROR_CODES.OAUTH_FAILED,
    );
    expect(rejected.searchParams.has("account")).toBe(false);
    expect(
      (await getAccountDetails(owner, row.id)).authorization.grantedScopes,
    ).toEqual(tokens.grantedScopes);
    expect((await callback(row.id)).href).toBe(result.href);
    expect(
      (await getAccountDetails(owner, row.id)).authorization.grantedScopes,
    ).toEqual(Object.values(oauthPermissions.youtube));
  });
});

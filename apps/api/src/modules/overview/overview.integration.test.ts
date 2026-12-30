import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import {
  createDb,
  socialAccounts,
  socialAccountViewsHourly,
  users,
} from "@tikhub/db";
import {
  ERROR_CODES,
  legalVersions,
  overviewSchema,
  platformSchema,
  userRoleSchema,
  utcHourStart,
} from "@tikhub/shared";
import { eq, inArray } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../app.module.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";

const databaseUrl = process.env.TIKHUB_INSIGHTS_TEST_DATABASE_URL;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const webOrigin =
  process.env.TIKHUB_INSIGHTS_TEST_ORIGIN ?? "http://127.0.0.1:3104";
const run = Boolean(
  databaseUrl && master && authSecret && setupToken && redisCore && redisCache,
);
const fixturePassword = "Insights-fixture-only!2026";
const sharedAdminEmail = "insights-admin@example.test";
const insightsTestLockKey = 0x696e7369;
const hourMs = 3_600_000;
const platform = platformSchema.enum;

let apiOrigin = "";

function api(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const { method = "GET", cookie, body, headers = {} } = options;
  return fetch(new URL(path, apiOrigin), {
    method,
    redirect: "manual",
    headers: {
      origin: webOrigin,
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe.runIf(run)("OverviewModule ticker API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const stamp = randomUUID();
  const names = {
    owner: `owner-${stamp}`,
    visitor: `visitor-${stamp}`,
    empty: `empty-${stamp}`,
  };
  const emails = {
    owner: `${names.owner}@example.test`,
    visitor: `${names.visitor}@example.test`,
    empty: `${names.empty}@example.test`,
  };
  const ids = {
    owner: names.owner,
    visitor: names.visitor,
    empty: names.empty,
    admin: "",
  };
  const cookies = new Map<string, string>();

  function request(path: string, actor?: string) {
    return api(path, { cookie: cookies.get(actor ?? "") ?? "" });
  }

  async function signIn(email: string, actor: string) {
    const response = await api("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: fixturePassword },
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const cookie = response.headers
      .getSetCookie()
      .map((part) => part.split(";")[0])
      .join("; ");
    expect(cookie).toContain("session_token=");
    cookies.set(actor, cookie);
  }

  async function lockTestDatabase(key: number) {
    const client = await db.$client.connect();
    try {
      await client.query("select pg_advisory_lock($1::bigint)", [key]);
    } catch (error) {
      client.release();
      throw error;
    }
    return async () => {
      try {
        await client.query("select pg_advisory_unlock($1::bigint)", [key]);
      } finally {
        client.release();
      }
    };
  }

  beforeAll(async () => {
    if (!databaseUrl || !master || !authSecret || !setupToken)
      throw new Error("Missing isolated test environment");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore ?? "";
    process.env.REDIS_CACHE_URL = redisCache ?? "";
    process.env.REDIS_KEY_PREFIX = "tikhub_it_overview_ticker";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    if (!address || typeof address === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${address.port}`;

    const releaseAdminLock = await lockTestDatabase(insightsTestLockKey);
    try {
      const [existingAdmin] = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.role, userRoleSchema.enum.admin));
      if (existingAdmin) {
        expect(existingAdmin.email).toBe(sharedAdminEmail);
        ids.admin = existingAdmin.id;
      } else {
        const setup = await api("/api/setup/admin", {
          method: "POST",
          headers: { "x-setup-token": setupToken },
          body: {
            name: "Overview admin",
            email: sharedAdminEmail,
            password: fixturePassword,
            confirmPassword: fixturePassword,
          },
        });
        expect(setup.status, await setup.clone().text()).toBe(201);
        const [created] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, sharedAdminEmail));
        ids.admin = created.id;
      }
    } finally {
      await releaseAdminLock();
    }
    await signIn(sharedAdminEmail, ids.admin);
    const consent = {
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
      confirmPassword: fixturePassword,
    };
    for (const key of ["owner", "visitor", "empty"] as const) {
      const signUp = await api("/api/auth/sign-up/email", {
        method: "POST",
        body: {
          ...consent,
          name: names[key],
          email: emails[key],
          password: fixturePassword,
        },
      });
      expect(signUp.status, await signUp.clone().text()).toBe(201);
      const [created] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, emails[key]));
      if (!created) throw new Error(`Missing signed-up user ${emails[key]}`);
      ids[key] = created.id;
      await signIn(emails[key], ids[key]);
    }
  }, 35_000);

  afterAll(async () => {
    try {
      await db
        .delete(users)
        .where(inArray(users.id, [ids.owner, ids.visitor, ids.empty]));
    } finally {
      await app?.close();
      await db.$client.end();
    }
  });

  async function seedAccount(
    key: string,
    owner: string,
    kind: (typeof platform)[keyof typeof platform],
    status: (typeof socialAccounts.$inferInsert)["status"] = "active",
  ) {
    const id = `${key}-${stamp}`;
    await db.insert(socialAccounts).values({
      id,
      userId: owner,
      platform: kind,
      platformAccountId: id,
      username: key,
      displayName: key,
      status,
      accessTokenEncrypted: "fixture",
    });
    return id;
  }

  function hourly(
    socialAccountId: string,
    hourStart: Date,
    views: bigint,
    collectedAt: Date,
  ) {
    return { socialAccountId, hourStart, views, collectedAt };
  }

  it("aggregates 24 buckets with carry-forward, platforms, and owner vs admin scope", async () => {
    const currentHour = utcHourStart();
    const hour = (offset: number) =>
      new Date(currentHour.getTime() + offset * hourMs);
    const collected = (offset: number, minutes = 10) =>
      new Date(hour(offset).getTime() + minutes * 60_000);
    const ownerTiktok = await seedAccount(
      "ticker-owner-tt",
      ids.owner,
      platform.tiktok,
    );
    const ownerYoutube = await seedAccount(
      "ticker-owner-yt",
      ids.owner,
      platform.youtube,
    );
    const visitorYoutube = await seedAccount(
      "ticker-visitor-yt",
      ids.visitor,
      platform.youtube,
    );
    const disconnected = await seedAccount(
      "ticker-disconnected",
      ids.visitor,
      platform.tiktok,
      "disconnected",
    );
    const accountIds = [
      ownerTiktok,
      ownerYoutube,
      visitorYoutube,
      disconnected,
    ];
    await db
      .insert(socialAccountViewsHourly)
      .values([
        hourly(ownerTiktok, hour(-25), 100n, collected(-25)),
        hourly(ownerTiktok, hour(-24), 110n, collected(-24)),
        hourly(ownerTiktok, hour(-23), 130n, collected(-23)),
        hourly(ownerTiktok, hour(-2), 150n, collected(-2)),
        hourly(ownerTiktok, hour(-1), 180n, collected(-1)),
        hourly(ownerTiktok, hour(0), 210n, collected(0, 5)),
        hourly(ownerYoutube, hour(-2), 50n, collected(-2)),
        hourly(ownerYoutube, hour(-1), 80n, collected(-1)),
        hourly(ownerYoutube, hour(0), 120n, collected(0)),
        hourly(visitorYoutube, hour(0), 40n, collected(0)),
        hourly(disconnected, hour(0), 9999n, collected(0)),
      ]);
    try {
      const owner = await request("/api/overview", ids.owner);
      expect(owner.status).toBe(200);
      expect(owner.headers.get("cache-control")).toBe("private, no-store");
      const ownerBody = await owner.json();
      expect(ownerBody.ok).toBe(true);
      const data = overviewSchema.parse(ownerBody.data);
      expect(data.hours).toHaveLength(24);
      expect(data.hours[0]).toMatchObject({
        hour: hour(-23).toISOString(),
        current: false,
        views: 130,
        newViews: 20,
        change: { value: 10, percent: 100 },
        platforms: {
          tiktok: { views: 130, newViews: 20 },
          youtube: { views: null, newViews: null },
        },
      });
      expect(data.hours.at(-1)).toMatchObject({
        hour: hour(0).toISOString(),
        current: true,
        views: 330,
        newViews: 70,
        change: { value: 10, percent: (10 / 60) * 100 },
        platforms: {
          tiktok: { views: 210, newViews: 30 },
          youtube: { views: 120, newViews: 40 },
        },
      });
      expect(data.summary).toEqual({
        views: 330,
        newViews: 70,
        change: { value: 10, percent: (10 / 60) * 100 },
        totalNewViews: 220,
        updatedAt: collected(0).toISOString(),
        currentHourPending: false,
      });
      expect(data.platforms).toEqual({
        tiktok: {
          views: 210,
          newViews: 30,
          change: { value: 0, percent: 0 },
          totalNewViews: 100,
        },
        youtube: {
          views: 120,
          newViews: 40,
          change: { value: 10, percent: (10 / 30) * 100 },
          totalNewViews: 70,
        },
      });

      const pending = await seedAccount(
        "ticker-owner-pending",
        ids.owner,
        platform.tiktok,
      );
      accountIds.push(pending);
      const pendingOwner = overviewSchema.parse(
        (await (await request("/api/overview", ids.owner)).json()).data,
      );
      expect(pendingOwner.summary.currentHourPending).toBe(true);
      expect(pendingOwner.summary.views).toBe(330);
      await db
        .insert(socialAccountViewsHourly)
        .values(hourly(pending, hour(0), 0n, collected(0)));
      const readyOwner = overviewSchema.parse(
        (await (await request("/api/overview", ids.owner)).json()).data,
      );
      expect(readyOwner.summary.currentHourPending).toBe(false);
      expect(readyOwner.summary.views).toBe(330);

      const visitor = await request("/api/overview", ids.visitor);
      expect(visitor.status).toBe(200);
      const visitorData = overviewSchema.parse((await visitor.json()).data);
      expect(
        visitorData.hours.slice(0, 23).every((row) => row.views === null),
      ).toBe(true);
      expect(visitorData.hours.at(-1)).toMatchObject({
        current: true,
        views: 40,
        newViews: null,
        change: { value: null, percent: null },
        platforms: {
          tiktok: { views: null, newViews: null },
          youtube: { views: 40, newViews: null },
        },
      });
      expect(visitorData.summary).toEqual({
        views: 40,
        newViews: null,
        change: { value: null, percent: null },
        totalNewViews: null,
        updatedAt: collected(0).toISOString(),
        currentHourPending: false,
      });

      const admin = await request("/api/overview", ids.admin);
      expect(admin.status).toBe(200);
      const adminData = overviewSchema.parse((await admin.json()).data);
      expect(adminData.summary.views).toBe(370);
      expect(adminData.summary.newViews).toBe(110);
      expect(adminData.platforms.tiktok.views).toBe(210);
      expect(adminData.platforms.youtube.views).toBe(160);
      expect(adminData).not.toHaveProperty("dashboard");
      const adminScoped = await request("/api/overview?scope=all", ids.admin);
      expect(adminScoped.status).toBe(200);
      expect(overviewSchema.parse((await adminScoped.json()).data)).toEqual(
        adminData,
      );

      for (const [path, status, code] of [
        ["/api/overview?scope=all", 403, ERROR_CODES.FORBIDDEN],
        ["/api/overview", 401, ERROR_CODES.UNAUTHORIZED],
      ] as const) {
        const response = path.includes("scope")
          ? await request(path, ids.owner)
          : await request(path);
        expect(response.status).toBe(status);
        const body = await response.json();
        expect(body).toMatchObject({ ok: false, error: { code } });
        expect(response.headers.get("cache-control")).toBe("private, no-store");
      }
    } finally {
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, accountIds));
    }
  });

  it("returns empty buckets for a user without snapshots and tracks first-hour completion", async () => {
    const response = await request("/api/overview", ids.empty);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    const data = overviewSchema.parse((await response.json()).data);
    expect(data.hours).toHaveLength(24);
    expect(data.hours.every((row) => row.views === null)).toBe(true);
    expect(data.hours.at(-1)?.current).toBe(true);
    expect(data.summary).toEqual({
      views: null,
      newViews: null,
      change: { value: null, percent: null },
      totalNewViews: null,
      updatedAt: null,
      currentHourPending: false,
    });
    expect(data.platforms.tiktok.views).toBeNull();
    expect(data.platforms.youtube.views).toBeNull();

    const pending = await seedAccount(
      "ticker-empty-pending",
      ids.empty,
      platform.tiktok,
    );
    try {
      const pendingResponse = await request("/api/overview", ids.empty);
      const pendingData = overviewSchema.parse(
        (await pendingResponse.json()).data,
      );
      expect(pendingData.summary.views).toBeNull();
      expect(pendingData.summary.updatedAt).toBeNull();
      expect(pendingData.summary.currentHourPending).toBe(true);
      await db
        .insert(socialAccountViewsHourly)
        .values(hourly(pending, utcHourStart(), 7n, new Date()));
      const readyResponse = await request("/api/overview", ids.empty);
      const readyData = overviewSchema.parse((await readyResponse.json()).data);
      expect(readyData.summary.views).toBe(7);
      expect(readyData.summary.currentHourPending).toBe(false);
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, pending));
    }
  });
});

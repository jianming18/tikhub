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
  overviewWindow,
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
const minuteMs = 60_000;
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

function middayZone(now: Date) {
  const utcHour = now.getUTCHours();
  let offset = (12 - utcHour + 24) % 24;
  if (offset > 12) offset -= 24;
  if (offset === 0) return "UTC";
  return offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

function ceilHour(ms: number) {
  return Math.ceil(ms / hourMs) * hourMs;
}

function floorHour(ms: number) {
  return Math.floor(ms / hourMs) * hourMs;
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

  function collected(hour: Date, now: Date) {
    return new Date(Math.min(hour.getTime() + 10 * minuteMs, now.getTime()));
  }

  it("serves the local-day minute view with real boundaries, platforms and scope rules", async () => {
    const now = new Date();
    const lastBoundary = utcHourStart(now);
    const hour = (offset: number) =>
      new Date(lastBoundary.getTime() + offset * hourMs);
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
    const tiktokAt = (offset: number) => 100_000n + BigInt(offset + 30) * 100n;
    const youtubeAt = (offset: number) => 50_000n + BigInt(offset + 30) * 50n;
    const totalAt = (offset: number) => tiktokAt(offset) + youtubeAt(offset);
    const rows = [];
    for (let offset = -30; offset <= 0; offset++) {
      rows.push(
        hourly(
          ownerTiktok,
          hour(offset),
          tiktokAt(offset),
          collected(hour(offset), now),
        ),
        hourly(
          ownerYoutube,
          hour(offset),
          youtubeAt(offset),
          collected(hour(offset), now),
        ),
      );
    }
    rows.push(
      hourly(visitorYoutube, hour(0), 40n, collected(hour(0), now)),
      hourly(disconnected, hour(0), 9_999n, collected(hour(0), now)),
    );
    await db.insert(socialAccountViewsHourly).values(rows);
    try {
      const ownerResponse = await request("/api/overview", ids.owner);
      expect(ownerResponse.status).toBe(200);
      expect(ownerResponse.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      const data = overviewSchema.parse((await ownerResponse.json()).data);
      const expectedWindow = overviewWindow(new Date(), "Asia/Shanghai");
      expect(data.day.zone).toBe("Asia/Shanghai");
      expect(data.day.date).toBe(expectedWindow.day.date);
      expect(data.day.start).toBe(expectedWindow.day.start);
      expect(data.day.end).toBe(expectedWindow.day.end);
      expect(data.minutes).toHaveLength(1441);
      expect(data.minutes[0].time).toBe(data.day.start);
      expect(data.minutes.at(-1)?.time).toBe(data.day.end);

      const dayStartMs = Date.parse(data.day.start);
      const dayEndMs = Date.parse(data.day.end);
      const endHourMs = floorHour(Math.min(lastBoundary.getTime(), dayEndMs));
      const startHourMs = ceilHour(dayStartMs);
      const expectedHours: string[] = [];
      for (let t = startHourMs; t <= endHourMs; t += hourMs)
        expectedHours.push(new Date(t).toISOString());
      expect(data.hours.map((entry) => entry.hour)).toEqual(expectedHours);
      const offsetOf = (hourMsValue: number) =>
        Math.round((hourMsValue - lastBoundary.getTime()) / hourMs);
      for (const entry of data.hours) {
        const offset = offsetOf(Date.parse(entry.hour));
        expect(entry.views).toBe(Number(totalAt(offset)));
        expect(entry.newViews).toBe(
          Number(totalAt(offset) - totalAt(offset - 1)),
        );
        expect(entry.platforms.tiktok).toEqual({
          views: Number(tiktokAt(offset)),
          newViews: 100,
        });
        expect(entry.platforms.youtube).toEqual({
          views: Number(youtubeAt(offset)),
          newViews: 50,
        });
      }
      for (const entry of data.hours) {
        const minute = data.minutes.find((item) => item.time === entry.hour);
        expect(minute?.views).toBe(entry.views);
      }
      const lastBoundaryMinute = data.minutes.find(
        (item) => item.time === lastBoundary.toISOString(),
      );
      expect(lastBoundaryMinute?.views).toBe(Number(totalAt(0)));
      expect(lastBoundaryMinute?.newViews).toBeGreaterThanOrEqual(0);
      expect(lastBoundaryMinute?.newViews).toBeLessThanOrEqual(
        Number(totalAt(0) - totalAt(-1)),
      );
      const lastBoundaryNewViews = lastBoundaryMinute?.newViews ?? null;
      if (lastBoundaryNewViews === null)
        throw new Error("Missing last boundary new views");
      expect(lastBoundaryMinute?.changePercent).toBeCloseTo(
        (lastBoundaryNewViews / (Number(totalAt(0)) - lastBoundaryNewViews)) *
          100,
        10,
      );
      expect(data.summary.views).toBe(Number(totalAt(0)));
      expect(data.summary.newViews).toBe(lastBoundaryMinute?.newViews);
      expect(data.summary.changePercent).toBe(
        lastBoundaryMinute?.changePercent,
      );
      expect(data.summary.totalNewViews).toBe(150 * data.hours.length);
      expect(data.summary.updatedAt).toBe(
        collected(hour(0), now).toISOString(),
      );
      expect(data.summary.currentHourPending).toBe(false);
      expect(data.platforms).toEqual({
        tiktok: {
          views: Number(tiktokAt(0)),
          newViews: 100,
          change: { value: 0, percent: 0 },
          totalNewViews: 100 * data.hours.length,
        },
        youtube: {
          views: Number(youtubeAt(0)),
          newViews: 50,
          change: { value: 0, percent: 0 },
          totalNewViews: 50 * data.hours.length,
        },
      });

      const explicit = overviewSchema.parse(
        (
          await (
            await request("/api/overview?zone=Asia/Shanghai", ids.owner)
          ).json()
        ).data,
      );
      expect(explicit.day).toEqual(data.day);
      expect(explicit.minutes).toHaveLength(1441);

      const utc = overviewSchema.parse(
        (await (await request("/api/overview?zone=UTC", ids.owner)).json())
          .data,
      );
      expect(utc.day).toMatchObject({ zone: "UTC" });
      expect(utc.minutes).toHaveLength(1441);
      expect(
        utc.minutes.find((item) => item.time === lastBoundary.toISOString())
          ?.views,
      ).toBe(Number(totalAt(0)));

      const kolkata = overviewSchema.parse(
        (
          await (
            await request("/api/overview?zone=Asia/Kolkata", ids.owner)
          ).json()
        ).data,
      );
      const kolkataWindow = overviewWindow(new Date(), "Asia/Kolkata");
      expect(kolkata.day).toEqual(kolkataWindow.day);
      expect(kolkata.minutes).toHaveLength(1441);
      expect(kolkata.minutes[0].time).toBe(kolkata.day.start);
      expect(kolkata.minutes.at(-1)?.time).toBe(kolkata.day.end);
      if (lastBoundary.getTime() <= Date.parse(kolkata.day.end)) {
        expect(
          kolkata.minutes.find(
            (item) => item.time === lastBoundary.toISOString(),
          )?.views,
        ).toBe(Number(totalAt(0)));
      } else {
        expect(kolkata.minutes.at(-1)?.views).toBeGreaterThanOrEqual(
          Number(totalAt(-1)),
        );
        expect(kolkata.minutes.at(-1)?.views).toBeLessThanOrEqual(
          Number(totalAt(0)),
        );
      }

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
      expect(pendingOwner.summary.views).toBe(Number(totalAt(0)));
      await db
        .insert(socialAccountViewsHourly)
        .values(hourly(pending, hour(0), 0n, collected(hour(0), now)));
      const readyOwner = overviewSchema.parse(
        (await (await request("/api/overview", ids.owner)).json()).data,
      );
      expect(readyOwner.summary.currentHourPending).toBe(false);
      expect(readyOwner.summary.views).toBe(Number(totalAt(0)));

      const visitorResponse = await request("/api/overview", ids.visitor);
      expect(visitorResponse.status).toBe(200);
      const visitor = overviewSchema.parse((await visitorResponse.json()).data);
      expect(visitor.hours).toHaveLength(1);
      expect(visitor.hours[0]).toMatchObject({
        hour: hour(0).toISOString(),
        views: 40,
        newViews: null,
        change: { value: null, percent: null },
        platforms: {
          tiktok: { views: null, newViews: null },
          youtube: { views: 40, newViews: null },
        },
      });
      expect(
        visitor.minutes.find((item) => item.time === hour(0).toISOString()),
      ).toMatchObject({
        views: 40,
        newViews: 40,
        changePercent: null,
      });
      expect(visitor.summary).toEqual({
        views: 40,
        newViews: 40,
        changePercent: null,
        totalNewViews: null,
        updatedAt: collected(hour(0), now).toISOString(),
        currentHourPending: false,
      });
      expect(visitor.platforms).toEqual({
        tiktok: {
          views: null,
          newViews: null,
          change: { value: null, percent: null },
          totalNewViews: null,
        },
        youtube: {
          views: 40,
          newViews: null,
          change: { value: null, percent: null },
          totalNewViews: null,
        },
      });

      const adminResponse = await request("/api/overview", ids.admin);
      expect(adminResponse.status).toBe(200);
      const adminData = overviewSchema.parse((await adminResponse.json()).data);
      expect(adminData.summary.views).toBe(Number(totalAt(0)) + 40);
      expect(adminData.platforms.tiktok.views).toBe(Number(tiktokAt(0)));
      expect(adminData.platforms.youtube.views).toBe(Number(youtubeAt(0)) + 40);
      expect(adminData).not.toHaveProperty("dashboard");
      const adminScoped = await request("/api/overview?scope=all", ids.admin);
      expect(adminScoped.status).toBe(200);
      expect(overviewSchema.parse((await adminScoped.json()).data)).toEqual(
        adminData,
      );

      for (const [path, status, code] of [
        ["/api/overview?scope=all", 403, ERROR_CODES.FORBIDDEN],
        ["/api/overview", 401, ERROR_CODES.UNAUTHORIZED],
        ["/api/overview?zone=Invalid/Zone", 400, ERROR_CODES.VALIDATION_ERROR],
        ["/api/overview?zone=%2B05%3A30", 400, ERROR_CODES.VALIDATION_ERROR],
      ] as const) {
        const response = path.includes("scope")
          ? await request(path, ids.owner)
          : path === "/api/overview"
            ? await request(path)
            : await request(path, ids.owner);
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

  it("returns empty data for a user without snapshots and tracks first-hour completion", async () => {
    const response = await request("/api/overview", ids.empty);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    const data = overviewSchema.parse((await response.json()).data);
    expect(data.day.zone).toBe("Asia/Shanghai");
    expect(data.minutes).toHaveLength(1441);
    expect(
      data.minutes.every(
        (item) =>
          item.views === null &&
          item.newViews === null &&
          item.changePercent === null,
      ),
    ).toBe(true);
    expect(data.hours).toEqual([]);
    expect(data.summary).toEqual({
      views: null,
      newViews: null,
      changePercent: null,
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
      const pendingData = overviewSchema.parse(
        (await (await request("/api/overview", ids.empty)).json()).data,
      );
      expect(pendingData.summary.views).toBeNull();
      expect(pendingData.summary.updatedAt).toBeNull();
      expect(pendingData.summary.currentHourPending).toBe(true);
      const now = new Date();
      await db
        .insert(socialAccountViewsHourly)
        .values(
          hourly(
            pending,
            utcHourStart(now),
            7n,
            collected(utcHourStart(now), now),
          ),
        );
      const readyData = overviewSchema.parse(
        (await (await request("/api/overview", ids.empty)).json()).data,
      );
      expect(readyData.summary.views).toBe(7);
      expect(readyData.summary.newViews).toBe(7);
      expect(readyData.summary.changePercent).toBeNull();
      expect(readyData.summary.currentHourPending).toBe(false);
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, pending));
    }
  });

  it("renders missing whole hours as 60 minutes of 0 and rejects invalid zones", async () => {
    const now = new Date();
    const zone = middayZone(now);
    const window = overviewWindow(now, zone);
    const lastBoundary = window.lastBoundary;
    const firstHour = window.firstHour.getTime();
    const dayStartMs = window.dayStart.getTime();
    const holeHourMs = dayStartMs + 2 * hourMs;
    const holeHour = new Date(holeHourMs);
    const endHourMs = floorHour(
      Math.min(lastBoundary.getTime(), window.dayEnd.getTime()),
    );
    const viewsAt = (hourMsValue: number) =>
      1_000n + BigInt((hourMsValue - firstHour) / hourMs) * 10n;
    const account = await seedAccount(
      "ticker-missing-hour",
      ids.empty,
      platform.tiktok,
    );
    const rows = [];
    for (let time = firstHour; time <= lastBoundary.getTime(); time += hourMs) {
      if (time === holeHourMs) continue;
      rows.push(
        hourly(
          account,
          new Date(time),
          viewsAt(time),
          collected(new Date(time), now),
        ),
      );
    }
    await db.insert(socialAccountViewsHourly).values(rows);
    try {
      const response = await request(
        `/api/overview?zone=${encodeURIComponent(zone)}`,
        ids.empty,
      );
      expect(response.status).toBe(200);
      const data = overviewSchema.parse((await response.json()).data);
      expect(data.day).toEqual(window.day);
      expect(data.minutes).toHaveLength(1441);
      const minuteAt = (iso: string) =>
        data.minutes.find((item) => item.time === iso);
      const beforeHole = viewsAt(holeHourMs - hourMs);
      expect(
        minuteAt(new Date(holeHourMs - minuteMs).toISOString())?.views,
      ).toBe(Number(beforeHole));
      expect(minuteAt(holeHour.toISOString())).toMatchObject({
        views: 0,
        newViews: -Number(beforeHole),
        changePercent: -100,
      });
      for (const offset of [1, 30, 59])
        expect(
          minuteAt(new Date(holeHourMs + offset * minuteMs).toISOString())
            ?.views,
        ).toBe(0);
      const recoveryHourMs = holeHourMs + hourMs;
      expect(minuteAt(new Date(recoveryHourMs).toISOString())).toMatchObject({
        views: Number(viewsAt(recoveryHourMs)),
        newViews: Number(viewsAt(recoveryHourMs)),
        changePercent: null,
      });
      expect(data.hours.map((entry) => entry.hour)).not.toContain(
        holeHour.toISOString(),
      );
      const recovery = data.hours.find(
        (entry) => entry.hour === new Date(recoveryHourMs).toISOString(),
      );
      expect(recovery).toMatchObject({
        views: Number(viewsAt(recoveryHourMs)),
        newViews: null,
        change: { value: null, percent: null },
      });
      const afterRecovery = data.hours.find(
        (entry) =>
          entry.hour === new Date(recoveryHourMs + hourMs).toISOString(),
      );
      expect(afterRecovery).toMatchObject({
        views: Number(viewsAt(recoveryHourMs + hourMs)),
        newViews: 10,
        change: { value: null, percent: null },
      });
      const settled = data.hours.find(
        (entry) =>
          entry.hour === new Date(recoveryHourMs + 2 * hourMs).toISOString(),
      );
      expect(settled).toMatchObject({
        views: Number(viewsAt(recoveryHourMs + 2 * hourMs)),
        newViews: 10,
        change: { value: 0, percent: 0 },
      });
      expect(data.hours).toHaveLength(
        (endHourMs - ceilHour(dayStartMs)) / hourMs + 1 - 1,
      );
      const lastMinute = minuteAt(new Date(endHourMs).toISOString());
      expect(data.summary.views).toBe(Number(viewsAt(endHourMs)));
      expect(data.summary.newViews).toBe(lastMinute?.newViews);
      expect(data.summary.changePercent).toBe(lastMinute?.changePercent);
      expect(data.summary.totalNewViews).toBe(
        data.hours.reduce((sum, entry) => sum + (entry.newViews ?? 0), 0),
      );

      const invalid = await request(
        "/api/overview?zone=Invalid/Zone",
        ids.empty,
      );
      expect(invalid.status).toBe(400);
      expect(invalid.headers.get("cache-control")).toBe("private, no-store");
      expect(await invalid.json()).toMatchObject({
        ok: false,
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, account));
    }
  });
});

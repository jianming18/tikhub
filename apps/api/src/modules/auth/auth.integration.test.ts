import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { NestFactory } from "@nestjs/core";
import {
  authAccounts,
  createDb,
  quotaTiers,
  sessions,
  storageNodes,
  systemSettings,
  tourAssets,
  users,
  webErrors,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  emptyTour,
  legalVersions,
  tourPolicy,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { encryptJson, encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../app.module.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";

const webOrigin = process.env.TIKHUB_AUTH_TEST_ORIGIN ?? "";
const databaseUrl = process.env.TIKHUB_AUTH_TEST_DATABASE_URL;
const setupToken = process.env.SETUP_TOKEN;
const masterKey = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const run = Boolean(
  webOrigin &&
    databaseUrl &&
    setupToken &&
    masterKey &&
    authSecret &&
    redisCore &&
    redisCache,
);
const password = "Integration-password!2026";
const consent = {
  acceptedPolicies: true,
  termsVersion: legalVersions.terms,
  privacyVersion: legalVersions.privacy,
  confirmPassword: password,
};
const member = {
  ...consent,
  name: "Test member",
  email: "member@example.test",
  password,
};
const admin = {
  name: "Test admin",
  email: "admin@example.test",
  password,
  confirmPassword: password,
};
const signupPath = "/api/auth/sign-up/email";
const loginPath = "/api/auth/sign-in/email";
const sessionPath = "/api/auth/get-session";

let apiOrigin = "";

function apiGet(path: string, headers?: HeadersInit) {
  return fetch(new URL(path, apiOrigin), { headers, redirect: "manual" });
}

function apiPost(path: string, data: object, headers?: Record<string, string>) {
  return fetch(new URL(path, apiOrigin), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: webOrigin,
      ...headers,
    },
    body: JSON.stringify(data),
    redirect: "manual",
  });
}

function apiGetUrl(url: string, headers?: HeadersInit) {
  return fetch(url.replace(webOrigin, apiOrigin), {
    headers,
    redirect: "manual",
  });
}

function pageGet(path: string, headers?: HeadersInit) {
  return fetch(new URL(path, webOrigin), { headers, redirect: "manual" });
}

async function expectError(response: Response, status: number, code: string) {
  const data = await response.json();
  expect(response.status, JSON.stringify(data)).toBe(status);
  expect(data).toMatchObject({ ok: false, error: { code } });
}

function sessionCookie(response: Response) {
  const cookie = response.headers
    .getSetCookie()
    .find((part) => part.includes("session_token="));
  expect(cookie).toBeDefined();
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  expect(cookie).toMatch(/Path=\//i);
  return cookie?.split(";")[0] ?? "";
}

async function smtpInbox() {
  const messages: string[] = [];
  const server = createNetServer((socket) => {
    let buffer = "";
    let message: string[] | null = null;
    socket.setEncoding("utf8");
    socket.write("220 tikhub.test SMTP ready\r\n");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\r\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        if (message) {
          if (line === ".") {
            messages.push(message.join("\r\n"));
            message = null;
            socket.write("250 Delivered\r\n");
          } else {
            message.push(line);
          }
        } else if (line === "DATA") {
          message = [];
          socket.write("354 Send data\r\n");
        } else if (line === "QUIT") {
          socket.end("221 Goodbye\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
        newline = buffer.indexOf("\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("SMTP test port unavailable");
  return { messages, port: address.port, close: () => server.close() };
}

function mailLink(messages: string[], path: string) {
  const lines = messages.flatMap((message) =>
    message.replace(/=\r\n/g, "").split("\r\n"),
  );
  const link = lines.find((line) => line.startsWith(`${webOrigin}${path}`));
  expect(link).toBeDefined();
  return (link ?? "").replace(/=([A-F0-9]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

describe.runIf(run)("AuthModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let db: ReturnType<typeof createDb>;
  let adminCookie: string;
  let memberCookie: string;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Missing isolated test database");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken ?? "";
    process.env.ENCRYPTION_MASTER_KEY = masterKey ?? "";
    process.env.BETTER_AUTH_SECRET = authSecret ?? "";
    process.env.REDIS_CORE_URL = redisCore ?? "";
    process.env.REDIS_CACHE_URL = redisCache ?? "";
    process.env.REDIS_KEY_PREFIX = "tikhub_it_auth";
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
    db = createDb(databaseUrl);
    const status = await apiGet("/api/setup/status");
    expect(await status.json()).toEqual({
      ok: true,
      data: { initialized: false },
    });
    expect(await db.select({ id: users.id }).from(users).limit(1)).toEqual([]);
  });

  afterAll(async () => {
    await app?.close();
    await db?.$client.end();
  });

  it("keeps public pages available before setup and initializes exactly once with header authentication", async () => {
    for (const path of ["/", "/privacy", "/terms"]) {
      expect((await pageGet(path)).status, path).toBe(200);
    }
    expect((await pageGet("/setup")).status).toBe(200);
    for (const path of ["/overview", "/admin"]) {
      expect((await pageGet(path)).headers.get("location")).toBe("/setup");
    }
    const config = await apiGet("/api/auth/config");
    expect(config.headers.get("cache-control")).toBe("private, no-store");
    expect(config.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await config.json()).toEqual({
      ok: true,
      data: {
        initialized: false,
        registrationEnabled: true,
        smtpEnabled: false,
      },
    });
    await expectError(
      await apiPost(signupPath, member),
      409,
      ERROR_CODES.SYSTEM_NOT_INITIALIZED,
    );
    await expectError(
      await apiGet("/api/setup/preflight"),
      401,
      ERROR_CODES.INVALID_SETUP_TOKEN,
    );
    await expectError(
      await apiGet("/api/setup/preflight?token=invalid"),
      401,
      ERROR_CODES.INVALID_SETUP_TOKEN,
    );
    const preflight = await apiGet("/api/setup/preflight", {
      "x-setup-token": setupToken ?? "",
    });
    expect(preflight.headers.get("cache-control")).toBe("private, no-store");
    expect(preflight.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await preflight.json()).toMatchObject({
      ok: true,
      data: {
        postgres: true,
        postgresLatencyMs: expect.any(Number),
        environment: true,
        migrations: true,
        defaultTier: true,
        caddyStatus: "unconfigured",
      },
    });

    const headers = { "x-setup-token": setupToken ?? "" };
    const results = await Promise.all([
      apiPost("/api/setup/admin", admin, headers),
      apiPost(
        "/api/setup/admin",
        { ...admin, email: "another-admin@example.test" },
        headers,
      ),
    ]);
    const created = results.find((result) => result.status === 201);
    if (!created)
      throw new Error(
        `Setup statuses: ${results.map(({ status }) => status).join(", ")}`,
      );
    adminCookie = sessionCookie(created);
    expect(created.headers.get("cache-control")).toBe("private, no-store");
    expect(created.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await created.json()).toEqual({
      ok: true,
      data: { message: "adminCreated" },
    });
    const [rejected] = results.filter((result) => result !== created);
    await expectError(rejected, 409, ERROR_CODES.ADMIN_ALREADY_INITIALIZED);
    await expectError(
      await apiPost("/api/setup/admin", admin, headers),
      409,
      ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
    );
    await expectError(
      await apiGet("/api/setup/preflight", headers),
      409,
      ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
    );
    for (const path of ["/", "/privacy", "/terms"]) {
      expect((await pageGet(path)).status, path).toBe(200);
    }
    for (const path of ["/setup", "/setup?token=expired"]) {
      const closed = await pageGet(path);
      expect(closed.status).toBe(307);
      expect(closed.headers.get("location")).toBe("/login");
    }
    for (const path of [
      "/overview",
      "/publish?tab=drafts",
      "/admin?tab=logs",
    ]) {
      const response = await pageGet(path);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        `/login?next=${encodeURIComponent(path)}`,
      );
    }
    expect(
      await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, userRoleSchema.enum.admin)),
    ).toHaveLength(1);
    expect(
      await pageGet("/admin", { cookie: adminCookie }).then(
        (response) => response.status,
      ),
    ).toBe(200);
    const after = await apiGet("/api/auth/config");
    expect(await after.json()).toMatchObject({
      ok: true,
      data: { initialized: true },
    });
    await expectError(
      await apiGet("/api/auth/unknown"),
      404,
      ERROR_CODES.NOT_FOUND,
    );
  });

  it("applies registration settings, guards active sessions and throttles activity writes", async () => {
    await db
      .update(systemSettings)
      .set({ valueJson: { registrationEnabled: false } })
      .where(eq(systemSettings.key, "auth"));
    await expectError(
      await apiPost(signupPath, member),
      403,
      ERROR_CODES.REGISTRATION_DISABLED,
    );
    await db
      .update(systemSettings)
      .set({ valueJson: { registrationEnabled: true } })
      .where(eq(systemSettings.key, "auth"));
    for (const invalid of [
      { confirmPassword: "wrong" },
      { acceptedPolicies: false },
      { termsVersion: "expired" },
    ]) {
      await expectError(
        await apiPost(signupPath, { ...member, ...invalid }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
    }
    const registered = await apiPost(signupPath, member);
    expect(registered.status, await registered.text()).toBe(201);
    await expectError(
      await apiPost(signupPath, {
        ...member,
        email: member.email.toUpperCase(),
      }),
      409,
      ERROR_CODES.EMAIL_ALREADY_REGISTERED,
    );
    await expectError(
      await apiPost(signupPath, { ...member, role: "admin" }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
    );

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, member.email));
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    expect(user).toMatchObject({
      role: userRoleSchema.enum.user,
      status: userStatusSchema.enum.active,
      tierId: tier.id,
      policiesAcceptedAt: expect.any(Date),
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    });
    expect(tier.name).toBe("Default");
    const [credential] = await db
      .select()
      .from(authAccounts)
      .where(eq(authAccounts.userId, user.id));
    expect(credential).toMatchObject({
      providerId: "credential",
      accountId: user.id,
      accessToken: null,
    });
    expect(credential.password).not.toContain(password);

    await expectError(
      await apiPost(loginPath, { email: "missing@example.test", password }),
      404,
      ERROR_CODES.EMAIL_NOT_REGISTERED,
    );
    await expectError(
      await apiPost(loginPath, { email: member.email, password: "wrong" }),
      401,
      ERROR_CODES.INVALID_PASSWORD,
    );
    const loggedIn = await apiPost(loginPath, {
      email: member.email,
      password,
    });
    memberCookie = sessionCookie(loggedIn);
    expect(loggedIn.headers.get("cache-control")).toBe("private, no-store");
    expect(await loggedIn.json()).toEqual({
      ok: true,
      data: { message: "signedIn" },
    });
    await expectError(await apiGet(sessionPath), 401, ERROR_CODES.UNAUTHORIZED);
    const context = { cookie: memberCookie };
    expect(
      await apiGet(sessionPath, context).then((response) => response.json()),
    ).toMatchObject({
      ok: true,
      data: {
        user: {
          id: user.id,
          name: member.name,
          role: userRoleSchema.enum.user,
        },
      },
    });
    const activeTime = async () =>
      (
        await db
          .select({ time: users.lastActiveAt })
          .from(users)
          .where(eq(users.id, user.id))
      )[0].time;
    const updated = await activeTime();
    expect(updated).toBeInstanceOf(Date);
    expect((await apiGet(sessionPath, context)).status).toBe(200);
    expect(await activeTime()).toEqual(updated);

    await expectError(
      await apiGet("/api/admin/health", context),
      403,
      ERROR_CODES.FORBIDDEN,
    );
    const deniedPage = await pageGet("/admin", context);
    expect(deniedPage.status).toBe(403);
    expect(await deniedPage.text()).toContain("无权访问");
    expect(
      (await apiGet("/api/admin/health", { cookie: adminCookie })).status,
    ).toBe(200);
    await expectError(
      await apiPost("/api/setup/mock-state", {}),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await db
      .update(users)
      .set({ status: userStatusSchema.enum.disabled })
      .where(eq(users.id, user.id));
    await expectError(
      await apiPost(loginPath, { email: member.email, password }),
      403,
      ERROR_CODES.USER_DISABLED,
    );
    await expectError(
      await apiGet(sessionPath, context),
      403,
      ERROR_CODES.USER_DISABLED,
    );
    await db
      .update(users)
      .set({ status: userStatusSchema.enum.active })
      .where(eq(users.id, user.id));
    const second = {
      cookie: sessionCookie(
        await apiPost(loginPath, { email: member.email, password }),
      ),
    };
    expect((await apiGet(sessionPath, second)).status).toBe(200);
    const signOut = await apiPost("/api/auth/sign-out", {}, context);
    expect(await signOut.json()).toEqual({
      ok: true,
      data: { message: "signedOut" },
    });
    await expectError(
      await apiGet(sessionPath, context),
      401,
      ERROR_CODES.UNAUTHORIZED,
    );
    expect((await apiGet(sessionPath, second)).status).toBe(200);
    await db.delete(sessions).where(eq(sessions.userId, user.id));
    await expectError(
      await apiGet(sessionPath, second),
      401,
      ERROR_CODES.UNAUTHORIZED,
    );
  });

  it("checks current consent on live sessions and accepts the current versions only once", async () => {
    const context = {
      cookie: sessionCookie(
        await apiPost(loginPath, { email: member.email, password }),
      ),
    };
    const path = "/api/settings/policies";
    const current = {
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    };
    const owned = eq(users.email, member.email);
    const record = async () => (await db.select().from(users).where(owned))[0];
    const original = await record();
    await db.update(users).set({ privacyVersion: "previous" }).where(owned);
    for (const response of [
      await apiGet("/api/settings/profile", context),
      await apiPost("/api/accounts/groups", {}, context),
      await apiGet("/api/accounts/oauth/youtube/callback", context),
    ]) {
      await expectError(response, 403, ERROR_CODES.POLICY_CONSENT_REQUIRED);
    }
    expect((await apiGet(sessionPath, context)).status).toBe(200);
    expect((await pageGet("/terms", context)).status).toBe(200);
    await expectError(
      await apiPost(path, current),
      401,
      ERROR_CODES.UNAUTHORIZED,
    );
    await expectError(
      await apiPost(path, current, { cookie: adminCookie }),
      403,
      ERROR_CODES.FORBIDDEN,
    );
    for (const invalid of [
      { acceptedPolicies: false },
      { privacyVersion: "previous" },
      { termsVersion: "other" },
      { userId: original.id },
    ]) {
      await expectError(
        await apiPost(path, { ...current, ...invalid }, context),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
    }
    expect((await record()).policiesAcceptedAt).toEqual(
      original.policiesAcceptedAt,
    );
    const responses = await Promise.all([
      apiPost(path, current, context),
      apiPost(path, current, context),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const accepted = await record();
    expect(accepted.privacyVersion).toBe(legalVersions.privacy);
    expect(accepted.policiesAcceptedAt?.getTime()).toBeGreaterThan(
      original.policiesAcceptedAt?.getTime() ?? 0,
    );
    expect((await apiPost(path, current, context)).status).toBe(200);
    expect((await record()).policiesAcceptedAt).toEqual(
      accepted.policiesAcceptedAt,
    );
    expect((await apiGet("/api/settings/profile", context)).status).toBe(200);
    await db.update(users).set({ policiesAcceptedAt: null }).where(owned);
    await expectError(
      await apiGet("/api/accounts", context),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
    );
    expect((await apiPost("/api/auth/sign-out", {}, context)).status).toBe(200);
  });

  it("delivers verification and password reset links to an SMTP inbox and consumes reset tokens", async () => {
    await expectError(
      await apiPost("/api/auth/request-password-reset", {
        email: member.email,
      }),
      503,
      ERROR_CODES.EMAIL_SERVICE_DISABLED,
    );
    const inbox = await smtpInbox();
    const email = "verify@example.test";
    try {
      await db.insert(systemSettings).values({
        key: "smtp",
        valueJson: {
          enabled: true,
          host: "127.0.0.1",
          port: inbox.port,
          from: "tikhub@example.test",
          username: "",
        },
        secretsEncrypted: "not-encrypted",
      });
      await expectError(
        await apiPost("/api/auth/request-password-reset", {
          email: member.email,
        }),
        500,
        ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      );
      await expectError(
        await apiGet("/api/auth/config"),
        500,
        ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      );
      await db
        .update(systemSettings)
        .set({
          secretsEncrypted: encryptJson(
            { password: "local-smtp-fixture" },
            masterKey ?? "",
          ),
        })
        .where(eq(systemSettings.key, "smtp"));
      const registered = await apiPost(signupPath, {
        ...consent,
        name: "Email test",
        email,
        password,
      });
      expect(registered.status, await registered.text()).toBe(201);
      await expectError(
        await apiPost(loginPath, { email, password }),
        403,
        ERROR_CODES.EMAIL_NOT_VERIFIED,
      );

      const verified = await apiGetUrl(
        mailLink(inbox.messages, "/api/auth/verify-email"),
      );
      expect(verified.status).toBe(302);
      expect(verified.headers.get("cache-control")).toBe("private, no-store");
      expect(verified.headers.get("referrer-policy")).toBe("no-referrer");
      expect(
        new URL(verified.headers.get("location") ?? "", webOrigin).pathname,
      ).toBe("/login");
      const oldCookie = sessionCookie(
        await apiPost(loginPath, { email, password }),
      );
      const reset = await apiPost("/api/auth/request-password-reset", {
        email,
      });
      expect(await reset.json()).toEqual({
        ok: true,
        data: { message: "resetRequested" },
      });
      const callback = await apiGetUrl(
        mailLink(inbox.messages, "/api/auth/reset-password/"),
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("referrer-policy")).toBe("no-referrer");
      const link = new URL(callback.headers.get("location") ?? "", webOrigin);
      expect(link.pathname).toBe("/forgot-password");
      const token = link.searchParams.get("token");
      expect(token).toBeTruthy();

      const replacement = "Replacement-password!2026";
      const resetData = {
        token,
        password: replacement,
        confirmPassword: replacement,
      };
      const changed = await apiPost("/api/auth/reset-password", resetData);
      expect(await changed.json()).toEqual({
        ok: true,
        data: { message: "passwordReset" },
      });
      await expectError(
        await apiPost("/api/auth/reset-password", resetData),
        400,
        ERROR_CODES.INVALID_RESET_TOKEN,
      );
      await expectError(
        await apiGet(sessionPath, { cookie: oldCookie }),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await expectError(
        await apiPost(loginPath, { email, password }),
        401,
        ERROR_CODES.INVALID_PASSWORD,
      );
      expect(
        sessionCookie(
          await apiPost(loginPath, { email, password: replacement }),
        ),
      ).toBeTruthy();
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email));
      expect(
        await db
          .select({ id: sessions.id })
          .from(sessions)
          .where(eq(sessions.userId, user.id)),
      ).toHaveLength(1);
    } finally {
      inbox.close();
    }
  });

  it("rate limits repeated identity attempts with stable error codes", async () => {
    const email = `limited-${randomUUID()}@example.test`;
    for (let i = 0; i < 10; i++) {
      await expectError(
        await apiPost(loginPath, { email, password }),
        404,
        ERROR_CODES.EMAIL_NOT_REGISTERED,
      );
    }
    const limited = await apiPost(loginPath, { email, password });
    await expectError(limited, 429, ERROR_CODES.RATE_LIMITED);
    expect(limited.headers.get("cache-control")).toBe("private, no-store");
  });

  it("serves site status with no-store and active announcements", async () => {
    const initial = await apiGet("/api/site/status");
    expect(initial.status).toBe(200);
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(initial.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(initial.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await initial.json()).toEqual({
      ok: true,
      data: { announcement: null },
    });
    const valueJson = {
      announcement: {
        enabled: true,
        level: "notice",
        message: { zh: "维护通知" },
        startsAt: null,
        endsAt: null,
        version: 1,
      },
      updatedAt: new Date().toISOString(),
    };
    await db
      .insert(systemSettings)
      .values({ key: "site_availability", valueJson })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { valueJson },
      });
    try {
      const active = await apiGet("/api/site/status");
      expect(active.status).toBe(200);
      expect(await active.json()).toMatchObject({
        ok: true,
        data: {
          announcement: {
            level: "notice",
            message: { zh: "维护通知" },
            version: 1,
          },
        },
      });
    } finally {
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "site_availability"));
    }
  });

  it("records client error reports with same-origin validation", async () => {
    const report = { code: "CLIENT_ERROR", page: "settings" };
    const direct = { origin: apiOrigin, "content-type": "application/json" };
    const send = (body: object, headers: Record<string, string> = direct) =>
      fetch(new URL("/api/client-errors", apiOrigin), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    expect(
      (await send(report, { "content-type": "application/json" })).status,
    ).toBe(403);
    expect(
      (
        await send(report, {
          origin: "https://other.invalid",
          "content-type": "application/json",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await send(report, {
          origin: apiOrigin,
          "content-type": "text/plain",
        })
      ).status,
    ).toBe(415);
    expect((await send({ ...report, message: "private" })).status).toBe(400);
    expect(
      (
        await send({
          ...report,
          code: "NETWORK",
          page: "overview",
          padding: "x".repeat(600),
        })
      ).status,
    ).toBe(400);
    const accepted = await send(report);
    expect(accepted.status).toBe(204);
    expect(await accepted.text()).toBe("");
    const proxied = await send(
      { code: "NETWORK", page: "overview" },
      {
        origin: webOrigin,
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "x-forwarded-host": new URL(webOrigin).host,
        "x-forwarded-proto": "http",
      },
    );
    expect(proxied.status).toBe(204);
    const rows = await db
      .select()
      .from(webErrors)
      .where(eq(webErrors.label, "CLIENT_ERROR"));
    expect(rows).toContainEqual(
      expect.objectContaining({
        target: "settings",
        level: "error",
      }),
    );
  });

  it("serves public tour assets with range, head and CSP headers", async () => {
    const id = randomUUID();
    const bytes = Buffer.from("0123456789");
    const objects = new Map<string, Buffer>();
    const storage = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      const object = objects.get(path);
      if (!object) {
        response.writeHead(404).end();
        return;
      }
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = Number(range[2]);
        response.writeHead(206, {
          "content-length": end - start + 1,
          "content-type": "video/mp4",
          "content-range": `bytes ${start}-${end}/${object.length}`,
          "accept-ranges": "bytes",
        });
        response.end(
          request.method === "GET"
            ? object.subarray(start, end + 1)
            : undefined,
        );
        return;
      }
      response.writeHead(200, {
        "content-length": object.length,
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
      });
      response.end(request.method === "GET" ? object : undefined);
    });
    storage.listen(0, "127.0.0.1");
    await once(storage, "listening");
    const address = storage.address();
    if (!address || typeof address === "string")
      throw new Error("Missing S3 test endpoint");
    const nodeId = `node-${randomUUID()}`;
    objects.set(`/tour/tour/${id}`, bytes);
    await db.insert(storageNodes).values({
      id: nodeId,
      name: nodeId,
      ...r2Fixture(`http://127.0.0.1:${address.port}`, "tour"),
      accessKeyEncrypted: encryptSecret("fixture-access", masterKey ?? ""),
      secretKeyEncrypted: encryptSecret("fixture-secret", masterKey ?? ""),
    });
    await db.insert(tourAssets).values({
      id,
      storageNodeId: nodeId,
      mime: "video/mp4",
      sizeBytes: BigInt(bytes.length),
    });
    const tour = {
      ...emptyTour(),
      version: 1,
      video: { id, duration: 10 },
    };
    await db
      .insert(systemSettings)
      .values({ key: "public_tour", valueJson: tour })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { valueJson: tour },
      });
    try {
      const full = await apiGet(`/api/tour/${id}`);
      expect(full.status).toBe(200);
      expect(full.headers.get("content-type")).toBe("video/mp4");
      expect(full.headers.get("accept-ranges")).toBe("bytes");
      expect(full.headers.get("cache-control")).toBe("private, no-store");
      expect(full.headers.get("x-content-type-options")).toBe("nosniff");
      expect(full.headers.get("content-security-policy")).toBe(tourPolicy);
      expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes);

      const ranged = await apiGet(`/api/tour/${id}`, {
        range: "bytes=2-5",
      });
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get("content-range")).toBe(
        `bytes 2-5/${bytes.length}`,
      );
      expect(ranged.headers.get("content-length")).toBe("4");
      expect(Buffer.from(await ranged.arrayBuffer())).toEqual(
        bytes.subarray(2, 6),
      );

      const head = await fetch(new URL(`/api/tour/${id}`, apiOrigin), {
        method: "HEAD",
      });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe(String(bytes.length));
      expect(head.headers.get("content-security-policy")).toBe(tourPolicy);
      expect(await head.text()).toBe("");

      const invalid = await apiGet(`/api/tour/${id}`, {
        range: "bytes=20-10",
      });
      expect(invalid.status).toBe(416);
      expect(invalid.headers.get("content-range")).toBe(
        `bytes */${bytes.length}`,
      );
      expect(await invalid.text()).toBe("");

      const hidden = randomUUID();
      await expectError(
        await apiGet(`/api/tour/${hidden}`),
        404,
        ERROR_CODES.NOT_FOUND,
      );
    } finally {
      storage.close();
      await db.delete(tourAssets).where(eq(tourAssets.id, id));
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "public_tour"));
      await db.delete(storageNodes).where(eq(storageNodes.id, nodeId));
    }
  });
});

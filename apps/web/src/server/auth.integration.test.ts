import { once } from "node:events";
import { createServer } from "node:net";
import {
  authAccounts,
  createDb,
  quotaTiers,
  sessions,
  systemSettings,
  users,
} from "@tikhub/db";
import {
  ERROR_CODES,
  legalVersions,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const origin = process.env.TIKHUB_AUTH_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_AUTH_TEST_DATABASE_URL;
const setupToken = process.env.SETUP_TOKEN;
const masterKey = process.env.ENCRYPTION_MASTER_KEY;
const run = Boolean(origin && databaseUrl && setupToken && masterKey);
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

function get(path: string, headers?: HeadersInit) {
  return fetch(new URL(path, origin), { headers, redirect: "manual" });
}

function post(path: string, data: object, headers?: Record<string, string>) {
  return fetch(new URL(path, origin), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: origin ?? "",
      ...headers,
    },
    body: JSON.stringify(data),
    redirect: "manual",
  });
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
  return cookie?.split(";")[0] ?? "";
}

async function smtpInbox() {
  const messages: string[] = [];
  const server = createServer((socket) => {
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
  const link = lines.find((line) => line.startsWith(`${origin}${path}`));
  expect(link).toBeDefined();
  return (link ?? "").replace(/=([A-F0-9]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

describe.skipIf(!run)("real Web authentication with PostgreSQL", () => {
  let db: ReturnType<typeof createDb>;
  let adminCookie: string;
  let memberCookie: string;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Missing isolated test database");
    db = createDb(databaseUrl);
    const status = await get("/api/setup/status");
    expect(await status.json()).toEqual({
      ok: true,
      data: { initialized: false },
    });
    expect(await db.select({ id: users.id }).from(users).limit(1)).toEqual([]);
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  it("keeps public pages available before setup and initializes exactly once with header authentication", async () => {
    for (const path of ["/", "/privacy", "/terms"]) {
      expect((await get(path)).status, path).toBe(200);
    }
    expect((await get("/setup")).status).toBe(200);
    for (const path of ["/overview", "/admin"]) {
      expect((await get(path)).headers.get("location")).toBe("/setup");
    }
    await expectError(
      await post(signupPath, member),
      409,
      ERROR_CODES.SYSTEM_NOT_INITIALIZED,
    );
    await expectError(
      await get("/api/setup/preflight"),
      401,
      ERROR_CODES.INVALID_SETUP_TOKEN,
    );
    await expectError(
      await get("/api/setup/preflight?token=invalid"),
      401,
      ERROR_CODES.INVALID_SETUP_TOKEN,
    );
    const preflight = await get("/api/setup/preflight", {
      "x-setup-token": setupToken ?? "",
    });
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
      post("/api/setup/admin", admin, headers),
      post(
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
    expect(await created.json()).toEqual({
      ok: true,
      data: { message: "adminCreated" },
    });
    const [rejected] = results.filter((result) => result !== created);
    await expectError(rejected, 409, ERROR_CODES.ADMIN_ALREADY_INITIALIZED);
    await expectError(
      await post("/api/setup/admin", admin, headers),
      409,
      ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
    );
    await expectError(
      await get("/api/setup/preflight", headers),
      409,
      ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
    );
    for (const path of ["/", "/privacy", "/terms"]) {
      expect((await get(path)).status, path).toBe(200);
    }
    for (const path of ["/setup", "/setup?token=expired"]) {
      const closed = await get(path);
      expect(closed.status).toBe(307);
      expect(closed.headers.get("location")).toBe("/login");
    }
    for (const path of [
      "/overview",
      "/publish?tab=drafts",
      "/admin?tab=logs",
    ]) {
      const response = await get(path);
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
      await get("/admin", { cookie: adminCookie }).then(
        (response) => response.status,
      ),
    ).toBe(200);
  });

  it("applies registration settings, guards active sessions and throttles activity writes", async () => {
    await db
      .update(systemSettings)
      .set({ valueJson: { registrationEnabled: false } })
      .where(eq(systemSettings.key, "auth"));
    await expectError(
      await post(signupPath, member),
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
        await post(signupPath, { ...member, ...invalid }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
    }
    const registered = await post(signupPath, member);
    expect(registered.status, await registered.text()).toBe(201);
    await expectError(
      await post(signupPath, { ...member, email: member.email.toUpperCase() }),
      409,
      ERROR_CODES.EMAIL_ALREADY_REGISTERED,
    );
    await expectError(
      await post(signupPath, { ...member, role: "admin" }),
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
      await post(loginPath, { email: "missing@example.test", password }),
      404,
      ERROR_CODES.EMAIL_NOT_REGISTERED,
    );
    await expectError(
      await post(loginPath, { email: member.email, password: "wrong" }),
      401,
      ERROR_CODES.INVALID_PASSWORD,
    );
    const loggedIn = await post(loginPath, { email: member.email, password });
    memberCookie = sessionCookie(loggedIn);
    expect(await loggedIn.json()).toEqual({
      ok: true,
      data: { message: "signedIn" },
    });
    await expectError(await get(sessionPath), 401, ERROR_CODES.UNAUTHORIZED);
    const context = { cookie: memberCookie };
    expect(
      await get(sessionPath, context).then((response) => response.json()),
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
    expect((await get(sessionPath, context)).status).toBe(200);
    expect(await activeTime()).toEqual(updated);

    await expectError(
      await get("/api/admin/health", context),
      403,
      ERROR_CODES.FORBIDDEN,
    );
    const deniedPage = await get("/admin", context);
    expect(deniedPage.status).toBe(403);
    expect(await deniedPage.text()).toContain("无权访问");
    expect(
      (await get("/api/admin/health", { cookie: adminCookie })).status,
    ).toBe(200);
    await expectError(
      await post("/api/setup/mock-state", {}),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await db
      .update(users)
      .set({ status: userStatusSchema.enum.disabled })
      .where(eq(users.id, user.id));
    await expectError(
      await post(loginPath, { email: member.email, password }),
      403,
      ERROR_CODES.USER_DISABLED,
    );
    await expectError(
      await get(sessionPath, context),
      403,
      ERROR_CODES.USER_DISABLED,
    );
    await db
      .update(users)
      .set({ status: userStatusSchema.enum.active })
      .where(eq(users.id, user.id));
    const second = {
      cookie: sessionCookie(
        await post(loginPath, { email: member.email, password }),
      ),
    };
    expect((await get(sessionPath, second)).status).toBe(200);
    const signOut = await post("/api/auth/sign-out", {}, context);
    expect(await signOut.json()).toEqual({
      ok: true,
      data: { message: "signedOut" },
    });
    await expectError(
      await get(sessionPath, context),
      401,
      ERROR_CODES.UNAUTHORIZED,
    );
    expect((await get(sessionPath, second)).status).toBe(200);
    await db.delete(sessions).where(eq(sessions.userId, user.id));
    await expectError(
      await get(sessionPath, second),
      401,
      ERROR_CODES.UNAUTHORIZED,
    );
  });

  it("checks current consent on live sessions and accepts the current versions only once", async () => {
    const context = {
      cookie: sessionCookie(
        await post(loginPath, { email: member.email, password }),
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
      await get("/api/settings/profile", context),
      await post("/api/accounts/groups", {}, context),
      await get("/api/accounts/oauth/youtube/callback", context),
    ]) {
      await expectError(response, 403, ERROR_CODES.POLICY_CONSENT_REQUIRED);
    }
    expect((await get(sessionPath, context)).status).toBe(200);
    expect((await get("/terms", context)).status).toBe(200);
    await expectError(await post(path, current), 401, ERROR_CODES.UNAUTHORIZED);
    await expectError(
      await post(path, current, { cookie: adminCookie }),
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
        await post(path, { ...current, ...invalid }, context),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
    }
    expect((await record()).policiesAcceptedAt).toEqual(
      original.policiesAcceptedAt,
    );
    const responses = await Promise.all([
      post(path, current, context),
      post(path, current, context),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const accepted = await record();
    expect(accepted.privacyVersion).toBe(legalVersions.privacy);
    expect(accepted.policiesAcceptedAt?.getTime()).toBeGreaterThan(
      original.policiesAcceptedAt?.getTime() ?? 0,
    );
    expect((await post(path, current, context)).status).toBe(200);
    expect((await record()).policiesAcceptedAt).toEqual(
      accepted.policiesAcceptedAt,
    );
    expect((await get("/api/settings/profile", context)).status).toBe(200);
    await db.update(users).set({ policiesAcceptedAt: null }).where(owned);
    await expectError(
      await get("/api/accounts", context),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
    );
    expect((await post("/api/auth/sign-out", {}, context)).status).toBe(200);
  });

  it("delivers verification and password reset links to an SMTP inbox and consumes reset tokens", async () => {
    await expectError(
      await post("/api/auth/request-password-reset", { email: member.email }),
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
        secretsEncrypted: encryptJson(
          { password: "local-smtp-fixture" },
          masterKey ?? "",
        ),
      });
      const registered = await post(signupPath, {
        ...consent,
        name: "Email test",
        email,
        password,
      });
      expect(registered.status, await registered.text()).toBe(201);
      await expectError(
        await post(loginPath, { email, password }),
        403,
        ERROR_CODES.EMAIL_NOT_VERIFIED,
      );

      const verified = await get(
        mailLink(inbox.messages, "/api/auth/verify-email"),
      );
      expect(
        new URL(verified.headers.get("location") ?? "", origin).pathname,
      ).toBe("/login");
      const oldCookie = sessionCookie(
        await post(loginPath, { email, password }),
      );
      const reset = await post("/api/auth/request-password-reset", { email });
      expect(await reset.json()).toEqual({
        ok: true,
        data: { message: "resetRequested" },
      });
      const callback = await get(
        mailLink(inbox.messages, "/api/auth/reset-password/"),
      );
      const link = new URL(callback.headers.get("location") ?? "", origin);
      expect(link.pathname).toBe("/forgot-password");
      const token = link.searchParams.get("token");
      expect(token).toBeTruthy();

      const replacement = "Replacement-password!2026";
      const resetData = {
        token,
        password: replacement,
        confirmPassword: replacement,
      };
      const changed = await post("/api/auth/reset-password", resetData);
      expect(await changed.json()).toEqual({
        ok: true,
        data: { message: "passwordReset" },
      });
      await expectError(
        await post("/api/auth/reset-password", resetData),
        400,
        ERROR_CODES.INVALID_RESET_TOKEN,
      );
      await expectError(
        await get(sessionPath, { cookie: oldCookie }),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await expectError(
        await post(loginPath, { email, password }),
        401,
        ERROR_CODES.INVALID_PASSWORD,
      );
      expect(
        sessionCookie(await post(loginPath, { email, password: replacement })),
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
});

import { randomUUID } from "node:crypto";
import {
  authAccounts,
  type Db,
  recordMailResult,
  recordMetricEvents,
  type SettingKey,
  sessions,
  type Transaction,
  users,
  verifications,
} from "@tikhub/db";
import type { AppRedis } from "@tikhub/redis";
import {
  ApiFailure,
  type authSuccessSchema,
  ERROR_CODES,
  type ErrorCode,
  errorCodeSchema,
  loginSchema,
  type ProfileUser,
  passwordResetRequestSchema,
  passwordResetSchema,
  registrationSchema,
  siteSettingsSchema,
  userRoleSchema,
  userStatusSchema,
  utcDay,
} from "@tikhub/shared";
import home from "@tikhub/shared/messages/zh.home.json" with { type: "json" };
import {
  createSmtpMailer,
  mailerFromSettings,
  okJson,
  parseJsonBody,
  renderEmail,
  smtpFailure,
} from "@tikhub/shared/server";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { currentPolicyRecord, needsPolicyConsent } from "./policy-record.js";

type DbReader = Pick<Db, "select">;
type SettingRow = {
  valueJson: Record<string, unknown>;
  secretsEncrypted: string | null;
};
type AuthEnv = {
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  ENCRYPTION_MASTER_KEY: string;
};
type AuthLogger = { error: (message: string) => void };
type SuccessMessage = z.infer<typeof authSuccessSchema>["message"];
type Authorize = (
  user: ProfileUser,
  consentRequired: boolean,
) => void | Promise<void>;

export type AuthRuntimeDeps = {
  getEnv: () => AuthEnv;
  getDb: () => Db;
  isInitialized: (db?: DbReader) => Promise<boolean>;
  readSetting: (
    key: SettingKey,
    db?: DbReader,
  ) => Promise<SettingRow | undefined>;
  registrationEnabled: (db?: DbReader) => Promise<boolean>;
  defaultTierId: (db?: DbReader) => Promise<string | undefined>;
  findUserByEmail: (
    email: string,
    db?: DbReader,
  ) => Promise<{ id: string; status: string } | undefined>;
  getRedis: () => AppRedis;
  limitAuthAttempt?: (
    operation:
      | "ai"
      | "password"
      | "setup"
      | "login"
      | "register"
      | "reset"
      | "verify",
    identity?: string,
  ) => Promise<void>;
  limitAuthRequest?: (
    request: Request,
    operation: "setup" | "login" | "register" | "reset" | "password" | "verify",
  ) => Promise<void>;
  logger: AuthLogger;
};

const activityInterval = 5 * 60 * 1000;
const authLinkSeconds = 3600;
const upstreamErrorSchema = z.object({ code: z.string() });
const signedUpSchema = z.object({ user: z.object({ id: z.string() }) });

export function createAuthRuntime(deps: AuthRuntimeDeps) {
  const {
    getEnv,
    getDb,
    isInitialized,
    readSetting,
    registrationEnabled,
    defaultTierId,
    findUserByEmail,
    getRedis,
    limitAuthAttempt,
    limitAuthRequest,
    logger,
  } = deps;

  function requireLimiters() {
    if (!limitAuthAttempt || !limitAuthRequest)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Auth rate limiting is not configured",
      );
    return { attempt: limitAuthAttempt, request: limitAuthRequest };
  }

  async function siteOrigin() {
    const site = siteSettingsSchema.safeParse({
      domain: (await readSetting("site"))?.valueJson.domain,
    });
    return site.success
      ? `https://${site.data.domain}`
      : new URL(getEnv().BETTER_AUTH_URL).origin;
  }

  async function authOrigin(headers: Headers) {
    const configured = await siteOrigin();
    const host = headers.get("host");
    if (host === new URL(configured).host) return configured;
    return new URL(getEnv().BETTER_AUTH_URL).origin;
  }

  function rejectAuth(
    status: "BAD_REQUEST" | "CONFLICT" | "FORBIDDEN",
    code: ErrorCode,
    message: string,
  ): never {
    throw APIError.from(status, { code, message });
  }

  function createAuth(requireEmailVerification: boolean, baseURL: string) {
    const env = getEnv();
    return betterAuth({
      baseURL,
      secret: env.BETTER_AUTH_SECRET,
      database: drizzleAdapter(getDb(), {
        provider: "pg",
        transaction: true,
        schema: {
          user: users,
          session: sessions,
          account: authAccounts,
          verification: verifications,
        },
      }),
      logger: { disabled: true },
      telemetry: { enabled: false },
      secondaryStorage: getRedis().storage,
      session: {
        storeSessionInDatabase: true,
        expiresIn: 8 * 60 * 60,
        disableSessionRefresh: true,
      },
      verification: { storeInDatabase: true, storeIdentifier: "hashed" },
      // The HTTP entry point applies the same bounded limits to Better Auth and setup.
      rateLimit: { enabled: false },
      advanced: {
        useSecureCookies: new URL(baseURL).protocol === "https:",
      },
      user: {
        additionalFields: {
          role: { type: "string", input: false, required: false },
          status: { type: "string", input: false, required: false },
          termsVersion: {
            type: "string",
            input: false,
            required: false,
            returned: false,
          },
          privacyVersion: {
            type: "string",
            input: false,
            required: false,
            returned: false,
          },
          policiesAcceptedAt: {
            type: "date",
            input: false,
            required: false,
            returned: false,
          },
          tierId: { type: "string", input: false, required: false },
        },
      },
      emailAndPassword: {
        resetPasswordTokenExpiresIn: authLinkSeconds,
        enabled: true,
        autoSignIn: false,
        minPasswordLength: registrationSchema.shape.password.minLength ?? 8,
        maxPasswordLength: registrationSchema.shape.password.maxLength ?? 128,
        requireEmailVerification,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: async ({ user, url }) => {
          await (await requireMailer()).sendLink(user.email, url, "reset");
        },
      },
      emailVerification: {
        expiresIn: authLinkSeconds,
        sendOnSignUp: requireEmailVerification,
        sendOnSignIn: requireEmailVerification,
        sendVerificationEmail: async ({ user, url }) => {
          await (await requireMailer()).sendLink(
            user.email,
            url,
            "verification",
          );
        },
      },
      hooks: {
        before: createAuthMiddleware(async (ctx) => {
          if (ctx.path !== "/sign-up/email") return;
          if (!(await isInitialized())) {
            rejectAuth(
              "CONFLICT",
              ERROR_CODES.SYSTEM_NOT_INITIALIZED,
              "Initial setup is required",
            );
          }
          if (!(await registrationEnabled())) {
            rejectAuth(
              "FORBIDDEN",
              ERROR_CODES.REGISTRATION_DISABLED,
              "Registration is disabled",
            );
          }
          const email = registrationSchema.shape.email.parse(ctx.body?.email);
          if (await findUserByEmail(email)) {
            rejectAuth(
              "CONFLICT",
              ERROR_CODES.EMAIL_ALREADY_REGISTERED,
              "Email is already registered",
            );
          }
          const tierId = await defaultTierId();
          if (!tierId) {
            rejectAuth(
              "BAD_REQUEST",
              ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
              "Default quota tier is missing",
            );
          }
          // Read policy before Better Auth opens its write transaction so the hook never waits on a second pool slot.
          return { context: { context: { registrationTierId: tierId } } };
        }),
      },
      databaseHooks: {
        user: {
          create: {
            before: async (user, ctx) => {
              const context = ctx?.context;
              if (
                !context ||
                !("registrationTierId" in context) ||
                typeof context.registrationTierId !== "string"
              ) {
                rejectAuth(
                  "BAD_REQUEST",
                  ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
                  "Default quota tier is missing",
                );
              }
              return {
                data: {
                  ...user,
                  role: userRoleSchema.enum.user,
                  status: userStatusSchema.enum.active,
                  tierId: context.registrationTierId,
                  ...currentPolicyRecord(),
                },
              };
            },
          },
        },
        session: {
          create: {
            before: async ({ userId }) => {
              const [user] = await getDb()
                .select({ status: users.status })
                .from(users)
                .where(eq(users.id, userId))
                .limit(1);
              if (user?.status === userStatusSchema.enum.disabled) {
                rejectAuth(
                  "FORBIDDEN",
                  ERROR_CODES.USER_DISABLED,
                  "User account is disabled",
                );
              }
            },
          },
        },
      },
    });
  }

  const authInstances = new Map<string, ReturnType<typeof createAuth>>();

  function getAuth(
    requireEmailVerification = false,
    baseURL = getEnv().BETTER_AUTH_URL,
  ) {
    const key = `${baseURL}:${requireEmailVerification}`;
    const existing = authInstances.get(key);
    if (existing) return existing;
    if (authInstances.size >= 4) authInstances.clear();
    const auth = createAuth(requireEmailVerification, baseURL);
    authInstances.set(key, auth);
    return auth;
  }

  async function readSession(requestHeaders: Headers, authorize?: Authorize) {
    const session = await getAuth(
      false,
      await authOrigin(requestHeaders),
    ).api.getSession({ headers: requestHeaders });
    if (!session) return null;

    const db = getDb();
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        status: users.status,
        role: users.role,
        termsVersion: users.termsVersion,
        privacyVersion: users.privacyVersion,
        policiesAcceptedAt: users.policiesAcceptedAt,
        lastActiveAt: users.lastActiveAt,
        sessionActivity: sessions.updatedAt,
      })
      .from(users)
      .innerJoin(sessions, eq(sessions.userId, users.id))
      .where(
        and(
          eq(users.id, session.user.id),
          eq(sessions.id, session.session.id),
          eq(sessions.token, session.session.token),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (!user) return null;
    if (user.status === userStatusSchema.enum.disabled) {
      throw new ApiFailure(
        ERROR_CODES.USER_DISABLED,
        "User account is disabled",
      );
    }

    const {
      lastActiveAt,
      sessionActivity,
      termsVersion,
      privacyVersion,
      policiesAcceptedAt,
      ...profile
    } = user;
    const consentRequired =
      user.role === userRoleSchema.enum.user &&
      needsPolicyConsent({ termsVersion, privacyVersion, policiesAcceptedAt });
    await authorize?.(profile, consentRequired);
    if (consentRequired) return { user: profile, consentRequired };
    const now = new Date();
    const cutoff = new Date(now.getTime() - activityInterval);
    if (sessionActivity < cutoff) {
      await db
        .update(sessions)
        .set({ updatedAt: now })
        .where(
          and(
            eq(sessions.id, session.session.id),
            eq(sessions.userId, user.id),
            gt(sessions.expiresAt, now),
            lt(sessions.updatedAt, cutoff),
          ),
        );
    }
    if (!lastActiveAt || lastActiveAt < cutoff) {
      await db
        .update(users)
        .set({ lastActiveAt: now })
        .where(
          and(
            eq(users.id, user.id),
            eq(users.status, userStatusSchema.enum.active),
            or(isNull(users.lastActiveAt), lt(users.lastActiveAt, cutoff)),
          ),
        );
    }
    if (user.role === userRoleSchema.enum.user) {
      await recordMetricEvents(db, [
        {
          metric: "active_user",
          eventKey: `${utcDay(now)}:${user.id}`,
          dimensionKey: "user",
          occurredAt: now,
          value: 1n,
        },
      ]);
    }
    return { user: profile, consentRequired };
  }

  async function getSessionUser(
    requestHeaders: Headers,
    authorize?: Authorize,
  ) {
    const session = await readSession(requestHeaders, authorize);
    return session?.user ?? null;
  }

  async function requireUser(
    requestHeaders: Headers,
    options?: { authorize: Authorize },
  ) {
    const session = await readSession(requestHeaders, options?.authorize);
    if (!session)
      throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
    return session.user;
  }

  async function requireAdmin(requestHeaders: Headers) {
    const user = await requireUser(requestHeaders);
    if (user.role !== userRoleSchema.enum.admin) {
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    }
    return user;
  }

  async function assertAuthOrigin(request: Request) {
    const origin = request.headers.get("origin");
    if (
      request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== (await authOrigin(request.headers)))
    ) {
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
    }
  }

  async function runAuthPost(
    request: Request,
    endpoint: string,
    body: object,
    requireEmailVerification = false,
  ) {
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    const baseURL = await authOrigin(headers);
    const url = new URL(`/api/auth/${endpoint}`, baseURL);
    return getAuth(requireEmailVerification, baseURL).handler(
      new Request(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
  }

  async function readAuthError(response: Response) {
    const parsed = upstreamErrorSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    return parsed.success ? parsed.data.code : undefined;
  }

  function authFailure(code: string | undefined) {
    const stable = errorCodeSchema.safeParse(code);
    if (stable.success)
      return new ApiFailure(stable.data, "Authentication request was rejected");
    switch (code) {
      case "INVALID_EMAIL_OR_PASSWORD":
        return new ApiFailure(
          ERROR_CODES.INVALID_PASSWORD,
          "Password is incorrect",
        );
      case "INVALID_TOKEN":
      case "TOKEN_EXPIRED":
        return new ApiFailure(
          ERROR_CODES.INVALID_RESET_TOKEN,
          "Reset link is invalid or expired",
        );
      case "INVALID_ORIGIN":
      case "MISSING_OR_NULL_ORIGIN":
      case "CROSS_SITE_NAVIGATION_LOGIN_BLOCKED":
        return new ApiFailure(
          ERROR_CODES.FORBIDDEN,
          "Request origin is not allowed",
        );
      default:
        return new ApiFailure(
          ERROR_CODES.INTERNAL_ERROR,
          "Authentication request failed",
        );
    }
  }

  function authSuccess(
    message: SuccessMessage,
    upstream?: Response,
    status = 200,
  ) {
    const response = okJson({ message }, status);
    for (const cookie of upstream?.headers.getSetCookie() ?? []) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  }

  async function signUp(request: Request) {
    const limit = requireLimiters();
    await limit.request(request, "register");
    const input = await parseJsonBody(request, registrationSchema);
    await limit.attempt("register", input.email);
    const response = await runAuthPost(
      request,
      "sign-up/email",
      {
        email: input.email,
        name: input.name,
        password: input.password,
        callbackURL: "/login",
      },
      Boolean(await readMailer()),
    );
    if (!response.ok) {
      const code = await readAuthError(response);
      if (
        code === "FAILED_TO_CREATE_USER" &&
        (await findUserByEmail(input.email))
      ) {
        throw authFailure(ERROR_CODES.EMAIL_ALREADY_REGISTERED);
      }
      throw authFailure(code);
    }

    // With verification enabled Better Auth may return a synthetic user for a concurrent duplicate.
    const result = signedUpSchema.parse(await response.json());
    const persisted = await findUserByEmail(input.email);
    if (persisted && persisted.id !== result.user.id)
      throw authFailure(ERROR_CODES.EMAIL_ALREADY_REGISTERED);
    if (!persisted) throw authFailure(undefined);
    return authSuccess("registered", undefined, 201);
  }

  async function signIn(request: Request) {
    const limit = requireLimiters();
    await limit.request(request, "login");
    const input = await parseJsonBody(request, loginSchema);
    await limit.attempt("login", input.email);
    const user = await findUserByEmail(input.email);
    if (!user)
      throw new ApiFailure(
        ERROR_CODES.EMAIL_NOT_REGISTERED,
        "Email is not registered",
      );
    if (user.status === userStatusSchema.enum.disabled) {
      throw new ApiFailure(
        ERROR_CODES.USER_DISABLED,
        "User account is disabled",
      );
    }
    const response = await runAuthPost(
      request,
      "sign-in/email",
      { ...input, callbackURL: "/login" },
      Boolean(await readMailer()),
    );
    if (!response.ok) throw authFailure(await readAuthError(response));
    return authSuccess("signedIn", response);
  }

  async function requestPasswordReset(request: Request) {
    const limit = requireLimiters();
    await limit.request(request, "reset");
    const input = await parseJsonBody(request, passwordResetRequestSchema);
    await limit.attempt("reset", input.email);
    await requireMailer();
    const response = await runAuthPost(request, "request-password-reset", {
      ...input,
      redirectTo: "/forgot-password",
    });
    if (!response.ok) throw authFailure(await readAuthError(response));
    return authSuccess("resetRequested");
  }

  async function resetPassword(request: Request) {
    const limit = requireLimiters();
    await limit.request(request, "reset");
    const { password, token } = await parseJsonBody(
      request,
      passwordResetSchema,
    );
    const response = await runAuthPost(request, "reset-password", {
      newPassword: password,
      token,
    });
    if (!response.ok) throw authFailure(await readAuthError(response));
    return authSuccess("passwordReset");
  }

  async function signOut(request: Request) {
    const response = await runAuthPost(request, "sign-out", {});
    if (!response.ok) throw authFailure(await readAuthError(response));
    return authSuccess("signedOut", response);
  }

  const posts: Record<string, (request: Request) => Promise<Response>> = {
    "sign-up/email": signUp,
    "sign-in/email": signIn,
    "request-password-reset": requestPasswordReset,
    "reset-password": resetPassword,
    "sign-out": signOut,
  };

  async function authPost(request: Request, endpoint: string) {
    const handler = Object.hasOwn(posts, endpoint)
      ? posts[endpoint]
      : undefined;
    if (!handler)
      throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
    await assertAuthOrigin(request);
    return handler(request);
  }

  async function authGet(request: Request, endpoint: string) {
    if (endpoint === "config") {
      const [initialized, registration, mailer] = await Promise.all([
        isInitialized(),
        registrationEnabled(),
        readMailer(),
      ]);
      return okJson({
        initialized,
        registrationEnabled: registration,
        smtpEnabled: Boolean(mailer),
      });
    }
    if (endpoint === "get-session")
      return okJson({ user: await requireUser(request.headers) });

    const reset = /^reset-password\/[a-zA-Z0-9_-]+$/.test(endpoint);
    if (reset || endpoint === "verify-email") {
      const limit = requireLimiters();
      await limit.request(request, "verify");
      const base = await authOrigin(request.headers);
      const url = new URL(`/api/auth/${endpoint}`, base);
      if (reset) {
        url.searchParams.set("callbackURL", "/forgot-password");
      } else {
        const token = new URL(request.url).searchParams.get("token");
        if (token) url.searchParams.set("token", token);
        url.searchParams.set("callbackURL", "/login");
      }
      const response = await getAuth(false, base).handler(
        new Request(url, { headers: request.headers }),
      );
      if (!response.ok && response.status !== 302)
        throw authFailure(await readAuthError(response));
      const safeHeaders = new Headers(response.headers);
      safeHeaders.set("Cache-Control", "private, no-store");
      safeHeaders.set("Referrer-Policy", "no-referrer");
      return new Response(response.body, {
        status: response.status,
        headers: safeHeaders,
      });
    }
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
  }

  async function readMailer() {
    return webMailer(
      mailerFromSettings(
        await readSetting("smtp"),
        () => getEnv().ENCRYPTION_MASTER_KEY,
      ),
    );
  }

  function createMailer(config: Parameters<typeof createSmtpMailer>[0]) {
    return webMailer(createSmtpMailer(config));
  }

  function webMailer(transport: ReturnType<typeof createSmtpMailer>) {
    if (!transport) return null;
    async function send(to: string, message: ReturnType<typeof renderEmail>) {
      const key = randomUUID();
      try {
        await transport?.send(to, message);
      } catch (error) {
        await recordMailResult(
          getDb(),
          key,
          smtpFailure(error) === "unknown" ? "unknown" : "failed",
          "auth",
        ).catch(() => undefined);
        logger.error("SMTP delivery failed");
        throw new ApiFailure(
          ERROR_CODES.EMAIL_SERVICE_DISABLED,
          "Email delivery is unavailable",
        );
      }
      await recordMailResult(getDb(), key, "accepted", "auth").catch(
        () => undefined,
      );
    }
    return {
      send,
      sendLink(to: string, url: string, purpose: "reset" | "verification") {
        return send(
          to,
          renderEmail(
            { kind: purpose, url, expiresInSeconds: authLinkSeconds },
            home.title,
          ),
        );
      },
    };
  }

  async function requireMailer() {
    const mailer = await readMailer();
    if (!mailer)
      throw new ApiFailure(
        ERROR_CODES.EMAIL_SERVICE_DISABLED,
        "Email service is disabled",
      );
    return mailer;
  }

  function revokeSessions(tx: Transaction, owner: string) {
    return tx
      .delete(sessions)
      .where(eq(sessions.userId, owner))
      .returning({ token: sessions.token });
  }

  async function clearSessionCache(owner: string, rows: { token: string }[]) {
    if (!rows.length) return;
    const { storage } = getRedis();
    await Promise.all([
      storage.delete(`active-sessions-${owner}`),
      ...rows.map((row) => storage.delete(row.token)),
    ]);
  }

  return {
    authLinkSeconds,
    siteOrigin,
    authOrigin,
    getAuth,
    readSession,
    getSessionUser,
    requireUser,
    requireAdmin,
    assertAuthOrigin,
    runAuthPost,
    readAuthError,
    authFailure,
    authSuccess,
    authGet,
    authPost,
    readMailer,
    requireMailer,
    createMailer,
    revokeSessions,
    clearSessionCache,
  };
}

export type AuthRuntime = ReturnType<typeof createAuthRuntime>;
export type { Authorize };

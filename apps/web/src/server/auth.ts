import { authAccounts, sessions, users, verifications } from "@tikhub/db";
import {
  ERROR_CODES,
  type ErrorCode,
  registrationSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { eq } from "drizzle-orm";
import {
  defaultTierId,
  findUserByEmail,
  isInitialized,
  registrationEnabled,
  webDb,
} from "./database";
import { getWebEnv } from "./env";
import { authLinkSeconds, requireMailer } from "./mailer";
import { currentPolicyRecord } from "./policy-record";
import { webRedis } from "./redis";

function rejectAuth(
  status: "BAD_REQUEST" | "CONFLICT" | "FORBIDDEN",
  code: ErrorCode,
  message: string,
): never {
  throw APIError.from(status, { code, message });
}

function createAuth(requireEmailVerification: boolean, baseURL: string) {
  const env = getWebEnv();
  return betterAuth({
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(webDb(), {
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
    secondaryStorage: webRedis().storage,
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
        await (await requireMailer()).sendLink(user.email, url, "verification");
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
            const [user] = await webDb()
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

export function getAuth(
  requireEmailVerification = false,
  baseURL = getWebEnv().BETTER_AUTH_URL,
) {
  const key = `${baseURL}:${requireEmailVerification}`;
  const existing = authInstances.get(key);
  if (existing) return existing;
  if (authInstances.size >= 4) authInstances.clear();
  const auth = createAuth(requireEmailVerification, baseURL);
  authInstances.set(key, auth);
  return auth;
}

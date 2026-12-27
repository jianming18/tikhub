import {
  ERROR_CODES,
  loginSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  registrationSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { getAuth } from "./auth";
import { requireUser } from "./auth-guard";
import {
  assertAuthOrigin,
  authFailure,
  authSuccess,
  readAuthError,
  runAuthPost,
} from "./auth-response";
import {
  findUserByEmail,
  isInitialized,
  registrationEnabled,
} from "./database";
import { ApiFailure, okJson, parseJsonBody } from "./http";
import { readMailer, requireMailer } from "./mailer";
import { limitAuthAttempt, limitAuthRequest } from "./rate-limit";
import { authOrigin } from "./site";

const signedUpSchema = z.object({ user: z.object({ id: z.string() }) });

async function signUp(request: Request) {
  await limitAuthRequest(request, "register");
  const input = await parseJsonBody(request, registrationSchema);
  await limitAuthAttempt("register", input.email);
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
  await limitAuthRequest(request, "login");
  const input = await parseJsonBody(request, loginSchema);
  await limitAuthAttempt("login", input.email);
  const user = await findUserByEmail(input.email);
  if (!user)
    throw new ApiFailure(
      ERROR_CODES.EMAIL_NOT_REGISTERED,
      "Email is not registered",
    );
  if (user.status === userStatusSchema.enum.disabled) {
    throw new ApiFailure(ERROR_CODES.USER_DISABLED, "User account is disabled");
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
  await limitAuthRequest(request, "reset");
  const input = await parseJsonBody(request, passwordResetRequestSchema);
  await limitAuthAttempt("reset", input.email);
  await requireMailer();
  const response = await runAuthPost(request, "request-password-reset", {
    ...input,
    redirectTo: "/forgot-password",
  });
  if (!response.ok) throw authFailure(await readAuthError(response));
  return authSuccess("resetRequested");
}

async function resetPassword(request: Request) {
  await limitAuthRequest(request, "reset");
  const { password, token } = await parseJsonBody(request, passwordResetSchema);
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

export async function authPost(request: Request, endpoint: string) {
  const handler = Object.hasOwn(posts, endpoint) ? posts[endpoint] : undefined;
  if (!handler)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
  await assertAuthOrigin(request);
  return handler(request);
}

export async function authGet(request: Request, endpoint: string) {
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
    await limitAuthRequest(request, "verify");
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

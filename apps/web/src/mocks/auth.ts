import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  type ApiError,
  type ApiResponse,
  type AuthFlags,
  ERROR_CODES,
  type ErrorCode,
  type LoginInput,
  type PasswordChange,
  type PasswordResetRequest,
  type ProfileUpdate,
  type RegistrationInput,
  type UserRole,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { type MockUser, quotaTiers, users } from "./data";

const { admin, user } = userRoleSchema.enum;
const fixturePassword = "TikhubDemo!2026";
type AccountCredentials = Pick<
  RegistrationInput,
  "name" | "email" | "password"
>;

const setupToken = "tikhub-dev-setup";
const sessionDurationMs = 8 * 60 * 60 * 1000;

type MockSession = {
  userId: string;
  expiresAt: number;
};

type Credential = { salt: Buffer; digest: Buffer };
type Account = { user: MockUser; credential: Credential };
export type MockActor = { userId: string; role: UserRole };

function credentials(password: string): Credential {
  const salt = randomBytes(16);
  return { salt, digest: scryptSync(password, salt, 32) };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function failure(code: ErrorCode, message: string): ApiError {
  return { ok: false, error: { code, message } };
}

function initialState() {
  const sampleCredential = credentials(fixturePassword);
  const seed = structuredClone(users);
  const accounts = new Map<string, Account>(
    seed.map((user) => [user.email, { user, credential: sampleCredential }]),
  );
  const sessions = new Map<string, MockSession>();
  const attempts = new Map<string, { hits: number; expiresAt: number }>();
  const flags = { registrationEnabled: true, smtpEnabled: true };
  return { sampleCredential, seed, accounts, sessions, attempts, flags };
}

export function createMockAuth(state = initialState()) {
  const { sampleCredential, seed, accounts, sessions, attempts, flags } = state;
  const existingAdmin = () =>
    [...accounts.values()].find((account) => account.user.role === admin);
  const status = (): AuthFlags => ({
    initialized: Boolean(existingAdmin()),
    ...flags,
  });

  function changeFlags(next: AuthFlags) {
    if (next.initialized !== status().initialized) {
      if (next.initialized) {
        const seedAdmin = seed.find((account) => account.role === admin);
        if (!seedAdmin) throw new Error("Missing mock administrator fixture");
        accounts.set(seedAdmin.email, {
          user: seedAdmin,
          credential: sampleCredential,
        });
      } else {
        const account = existingAdmin();
        if (account) accounts.delete(account.user.email);
      }
      sessions.clear();
      attempts.clear();
    }
    flags.registrationEnabled = next.registrationEnabled;
    flags.smtpEnabled = next.smtpEnabled;
    return status();
  }

  function createAccount(input: AccountCredentials, role: UserRole) {
    const timestamp = new Date().toISOString();
    let tierId: string | null = null;
    if (role !== admin) {
      const defaultTier = quotaTiers.find(({ isDefault }) => isDefault);
      if (!defaultTier) throw new Error("Missing mock quota tier");
      tierId = defaultTier.id;
    }
    const account: MockUser = {
      id: randomUUID(),
      email: input.email,
      name: input.name,
      role,
      status: userStatusSchema.enum.active,
      tierId,
      createdAt: timestamp,
      lastActiveAt: null,
    };
    accounts.set(input.email, {
      user: account,
      credential: credentials(input.password),
    });
    return account;
  }

  function openSession(account: MockUser) {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(id);
    }
    const token = randomUUID();
    sessions.set(token, {
      userId: account.id,
      expiresAt: now + sessionDurationMs,
    });
    return token;
  }

  function checkSetup(token: string): ApiError | undefined {
    if (existingAdmin())
      return failure(
        ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
        "System is already initialized",
      );
    if (!timingSafeEqual(digest(token), digest(setupToken))) {
      return failure(ERROR_CODES.INVALID_SETUP_TOKEN, "Invalid setup token");
    }
  }

  function preflight(token: string) {
    return (
      checkSetup(token) ?? {
        ok: true as const,
        data: {
          postgres: true,
          environment: true,
          migrations: true,
          caddy: true,
        },
      }
    );
  }

  function initialize(
    token: string,
    input: AccountCredentials,
  ): ApiResponse<string> {
    const blocked = checkSetup(token);
    if (blocked) return blocked;
    if (accounts.has(input.email))
      return failure(
        ERROR_CODES.EMAIL_ALREADY_REGISTERED,
        "Email is already registered",
      );
    // All checks and the writes run synchronously in the same mock process.
    return { ok: true, data: openSession(createAccount(input, admin)) };
  }

  function checkRegistration(): ApiError | undefined {
    if (!existingAdmin())
      return failure(
        ERROR_CODES.SYSTEM_NOT_INITIALIZED,
        "System is not initialized",
      );
    if (!flags.registrationEnabled)
      return failure(
        ERROR_CODES.REGISTRATION_DISABLED,
        "Registration is disabled",
      );
  }

  function register(input: AccountCredentials): ApiResponse<null> {
    const blocked = checkRegistration();
    if (blocked) return blocked;
    if (accounts.has(input.email))
      return failure(
        ERROR_CODES.EMAIL_ALREADY_REGISTERED,
        "Email is already registered",
      );
    createAccount(input, user);
    return { ok: true, data: null };
  }

  function passwordMatches(password: string, { salt, digest }: Credential) {
    return timingSafeEqual(scryptSync(password, salt, 32), digest);
  }

  function accountForUser(id: string) {
    return [...accounts.values()].find(({ user }) => user.id === id);
  }

  function updateProfile(id: string, input: ProfileUpdate): ApiResponse<null> {
    const account = accountForUser(id);
    if (!account) return failure(ERROR_CODES.NOT_FOUND, "User not found");
    account.user.name = input.name;
    return { ok: true, data: null };
  }

  function changePassword(
    id: string,
    input: PasswordChange,
  ): ApiResponse<null> {
    const account = accountForUser(id);
    if (!account) return failure(ERROR_CODES.NOT_FOUND, "User not found");
    if (!passwordMatches(input.currentPassword, account.credential)) {
      return failure(ERROR_CODES.INVALID_PASSWORD, "Invalid password");
    }
    account.credential = credentials(input.newPassword);
    return { ok: true, data: null };
  }

  function revokeSessions(id: string) {
    for (const [token, session] of sessions) {
      if (session.userId === id) sessions.delete(token);
    }
  }

  function setServiceFlags(
    input: Partial<Pick<AuthFlags, "registrationEnabled" | "smtpEnabled">>,
  ) {
    Object.assign(flags, input);
  }

  function removeAccount(id: string, email: string): ApiResponse<null> {
    const account = accountForUser(id);
    if (!account) return failure(ERROR_CODES.NOT_FOUND, "User not found");
    if (account.user.role === admin) {
      return failure(
        ERROR_CODES.CANNOT_MODIFY_ADMIN,
        "Cannot delete the site administrator",
      );
    }
    if (account.user.email !== email) {
      return failure(
        ERROR_CODES.VALIDATION_ERROR,
        "Email confirmation does not match",
      );
    }
    accounts.delete(email);
    revokeSessions(id);
    return { ok: true, data: null };
  }

  function signIn(input: LoginInput): ApiResponse<string> {
    if (!existingAdmin())
      return failure(
        ERROR_CODES.SYSTEM_NOT_INITIALIZED,
        "System is not initialized",
      );
    const account = accounts.get(input.email);
    if (!account)
      return failure(
        ERROR_CODES.EMAIL_NOT_REGISTERED,
        "Email is not registered",
      );
    if (!passwordMatches(input.password, account.credential)) {
      return failure(ERROR_CODES.INVALID_PASSWORD, "Invalid password");
    }
    if (account.user.status === userStatusSchema.enum.disabled) {
      return failure(ERROR_CODES.USER_DISABLED, "Account is disabled");
    }
    return { ok: true, data: openSession(account.user) };
  }

  function checkReset(): ApiError | undefined {
    if (!flags.smtpEnabled)
      return failure(
        ERROR_CODES.EMAIL_SERVICE_DISABLED,
        "Email service is disabled",
      );
  }

  function requestReset(_input: PasswordResetRequest): ApiResponse<null> {
    return checkReset() ?? { ok: true, data: null };
  }

  function listUsers() {
    return [...accounts.values()].map(({ user }) => user);
  }

  function actorForSession(token: string): MockActor | null {
    const session = sessions.get(token);
    if (!session || session.expiresAt <= Date.now()) return null;
    const user = listUsers().find(({ id }) => id === session.userId);
    if (!user || user.status !== userStatusSchema.enum.active) return null;
    return { userId: user.id, role: user.role };
  }

  function allowAttempt(key: string) {
    const now = Date.now();
    for (const [id, attempt] of attempts) {
      if (attempt.expiresAt <= now) attempts.delete(id);
    }
    const attempt = attempts.get(key) ?? { hits: 0, expiresAt: now + 60_000 };
    attempt.hits += 1;
    attempts.set(key, attempt);
    return attempt.hits <= 30;
  }

  return {
    status,
    changeFlags,
    checkSetup,
    checkRegistration,
    checkReset,
    preflight,
    initialize,
    register,
    signIn,
    signOut: (token: string) => sessions.delete(token),
    requestReset,
    listUsers,
    actorForSession,
    updateProfile,
    changePassword,
    removeAccount,
    revokeSessions,
    setServiceFlags,
    allowAttempt,
  };
}

const mockProcess = globalThis as typeof globalThis & {
  tikhubMockAuthState?: ReturnType<typeof initialState>;
};

export function getMockAuth() {
  // Route bundles share the data, while hot reload can replace the handlers.
  mockProcess.tikhubMockAuthState ??= initialState();
  return createMockAuth(mockProcess.tikhubMockAuthState);
}

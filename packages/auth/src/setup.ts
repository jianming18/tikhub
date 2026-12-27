import { randomUUID } from "node:crypto";
import { authAccounts, type Db, type Transaction, users } from "@tikhub/db";
import {
  ApiFailure,
  type authSuccessSchema,
  ERROR_CODES,
  setupAdminSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { caddyRequest, okJson, parseJsonBody } from "@tikhub/shared/server";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { matchesSetupToken, readSetupToken } from "./setup-token.js";

const adminSetupLock = 1_364_879_201;

type DbReader = Pick<Db, "select">;
type SuccessMessage = z.infer<typeof authSuccessSchema>["message"];

export type SetupEnv = {
  token: { data?: string; success: boolean };
  caddy: { data?: string; success: boolean };
  complete: boolean;
};

export type SetupDeps = {
  getDb: () => Db;
  isInitialized: (db?: DbReader) => Promise<boolean>;
  defaultTierId: (db?: DbReader) => Promise<string | undefined>;
  getSetupEnv: () => SetupEnv;
  limitAuthRequest: (request: Request, operation: "setup") => Promise<void>;
  logger: { error: (message: string) => void };
  assertAuthOrigin: (request: Request) => Promise<void>;
  runAuthPost: (
    request: Request,
    endpoint: string,
    body: object,
    requireEmailVerification?: boolean,
  ) => Promise<Response>;
  authSuccess: (
    message: SuccessMessage,
    upstream?: Response,
    status?: number,
  ) => Response;
  cleanupSetupToken: () => void;
};

function alreadyInitialized() {
  return new ApiFailure(
    ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
    "Initial setup is closed",
  );
}

async function authorizeSetup(request: Request, deps: SetupDeps) {
  await deps.limitAuthRequest(request, "setup");
  const env = deps.getSetupEnv();
  if (!env.token.data && (await deps.isInitialized()))
    throw alreadyInitialized();
  if (!matchesSetupToken(readSetupToken(request), env.token.data)) {
    throw new ApiFailure(
      ERROR_CODES.INVALID_SETUP_TOKEN,
      "Invalid setup token",
    );
  }
  return env;
}

async function probeCaddy(url: string | undefined) {
  if (!url) return "unconfigured";
  try {
    const target = new URL("/config/", url);
    const response = await fetch(target, caddyRequest(target, 2000));
    await response.body?.cancel();
    return response.ok ? "connected" : "unreachable";
  } catch {
    return "unreachable";
  }
}

async function hasSetupMigrations(db: Db) {
  const { rows } = await db.execute<{ ready: boolean }>(sql`
    select to_regclass('drizzle.__drizzle_migrations') is not null
      and to_regclass('public.sessions') is not null
      and to_regclass('public.verifications') is not null
      and to_regclass('public.quota_tiers') is not null
      and to_regclass('public.system_settings') is not null
      and exists (
        select 1 from pg_constraint
        where conrelid = to_regclass('public.auth_accounts')
          and conname = 'auth_accounts_credentials_only_check'
      )
      and exists (
        select 1 from pg_constraint
        where conrelid = to_regclass('public.users')
          and conname = 'users_role_tier_check'
      ) as ready
  `);
  if (!rows[0]?.ready) return false;
  const { rows: journal } = await db.execute<{ present: boolean }>(
    sql`select exists (select 1 from drizzle.__drizzle_migrations) as present`,
  );
  return Boolean(journal[0]?.present);
}

async function probeDatabase(deps: SetupDeps) {
  const started = performance.now();
  let postgresLatencyMs: number | null = null;
  let initialized = false;
  try {
    const db = deps.getDb();
    await db.execute(sql`select 1`);
    postgresLatencyMs = Number((performance.now() - started).toFixed(2));
    const { rows } = await db.execute<{ usersExist: boolean }>(sql`
      select to_regclass('public.users') is not null as "usersExist"
    `);
    initialized =
      Boolean(rows[0]?.usersExist) && (await deps.isInitialized(db));
    const migrations =
      Boolean(rows[0]?.usersExist) &&
      !initialized &&
      (await hasSetupMigrations(db));
    return {
      postgres: true,
      postgresLatencyMs,
      migrations,
      defaultTier: migrations && Boolean(await deps.defaultTierId(db)),
      initialized,
    };
  } catch {
    return {
      postgres: postgresLatencyMs !== null,
      postgresLatencyMs,
      migrations: false,
      defaultTier: false,
      initialized,
    };
  }
}

export async function setupPreflight(request: Request, deps: SetupDeps) {
  const env = await authorizeSetup(request, deps);
  const { initialized, ...database } = await probeDatabase(deps);
  if (initialized) throw alreadyInitialized();

  const caddyStatus = env.caddy.success
    ? await probeCaddy(env.caddy.data)
    : "unreachable";
  return okJson({
    ...database,
    environment: env.complete,
    caddyStatus,
    caddy: caddyStatus === "connected",
  });
}

export async function setupAdmin(request: Request, deps: SetupDeps) {
  const env = await authorizeSetup(request, deps);
  if (await deps.isInitialized()) throw alreadyInitialized();
  if (!env.complete)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Startup configuration is incomplete",
    );

  await deps.assertAuthOrigin(request);
  const { email, name, password } = await parseJsonBody(
    request,
    setupAdminSchema,
  );
  const hash = await hashPassword(password);
  const db = deps.getDb();
  await db.transaction(async (tx: Transaction) => {
    // All setup requests recheck under the same transaction lock before inserting.
    await tx.execute(sql`select pg_advisory_xact_lock(${adminSetupLock})`);
    if (await deps.isInitialized(tx)) throw alreadyInitialized();
    const id = randomUUID();
    await tx.insert(users).values({
      id,
      email,
      name,
      tierId: null,
      role: userRoleSchema.enum.admin,
      status: userStatusSchema.enum.active,
    });
    await tx.insert(authAccounts).values({
      id: randomUUID(),
      userId: id,
      accountId: id,
      providerId: "credential",
      password: hash,
    });
  });
  // Initial setup is complete once the database commits. Sign-in can be retried on its own.
  deps.cleanupSetupToken();
  let session: Response | undefined;
  try {
    const response = await deps.runAuthPost(request, "sign-in/email", {
      email,
      password,
    });
    if (response.ok) session = response;
    else deps.logger.error("Setup completed without a session");
  } catch {
    deps.logger.error("Setup completed without a session");
  }
  return deps.authSuccess("adminCreated", session, 201);
}

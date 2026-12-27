import {
  setupAdmin as runSetupAdmin,
  setupPreflight as runSetupPreflight,
  type SetupDeps,
} from "@tikhub/auth";
import { assertAuthOrigin, authSuccess, runAuthPost } from "./auth-response";
import * as database from "./database";
import { getSetupEnv } from "./env";
import { webLogger } from "./log";
import { limitAuthRequest } from "./rate-limit";
import { cleanupSetupToken } from "./setup-token";

const deps: SetupDeps = {
  getDb: () => database.webDb(),
  isInitialized: (db) => database.isInitialized(db),
  defaultTierId: (db) => database.defaultTierId(db),
  getSetupEnv,
  limitAuthRequest,
  logger: webLogger,
  assertAuthOrigin,
  runAuthPost,
  authSuccess,
  cleanupSetupToken,
};

export function setupPreflight(request: Request) {
  return runSetupPreflight(request, deps);
}

export function setupAdmin(request: Request) {
  return runSetupAdmin(request, deps);
}

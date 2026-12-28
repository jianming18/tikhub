import { type AuthRuntimeDeps, createAuthRuntime } from "@tikhub/auth";
import * as database from "./database";
import * as env from "./env";
import * as log from "./log";
import * as redis from "./redis";

const deps: AuthRuntimeDeps = {
  getEnv: () => env.getWebEnv(),
  getDb: () => database.webDb(),
  isInitialized: (db) => database.isInitialized(db),
  readSetting: (key, db) => database.readSetting(key, db),
  registrationEnabled: (db) => database.registrationEnabled(db),
  defaultTierId: (db) => database.defaultTierId(db),
  findUserByEmail: (email, db) => database.findUserByEmail(email, db),
  getRedis: () => redis.webRedis(),
  logger: {
    error: (message) => log.webLogger.error(message),
  },
};

export const authRuntime = createAuthRuntime(deps);

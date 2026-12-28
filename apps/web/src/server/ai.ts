import { createAiRuntime } from "@tikhub/ai";
import * as database from "./database";
import * as env from "./env";
import * as log from "./log";

const runtime = createAiRuntime({
  readSetting: (key) => database.readSetting(key),
  getDb: () => database.webDb(),
  getEnv: () => env.getWebEnv(),
  logger: {
    warn: (context, message) => log.webLogger.warn(context, message),
  },
});

export const fetchAiModels = runtime.fetchAiModels;
export const testAiConnection = runtime.testAiConnection;

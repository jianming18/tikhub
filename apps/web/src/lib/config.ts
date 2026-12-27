import { z } from "zod";
import { loadServerEnv } from "@/server/env";

loadServerEnv();

export const production = process.env.NODE_ENV === "production";

const enableMockAuth = z.enum(["true", "false"]).default("true");
export const mockEnabled =
  process.env.NODE_ENV === "development" &&
  enableMockAuth.parse(process.env.ENABLE_MOCK_AUTH_SWITCHER) === "true";

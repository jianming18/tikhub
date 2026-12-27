import { readFileSync, unlinkSync } from "node:fs";
import process from "node:process";
import { webEnvSchema } from "@tikhub/shared/server";

type Environment = Readonly<Record<string, string | undefined>>;

function readSetupTokenFile(file: string) {
  try {
    const value = readFileSync(file, "utf8");
    return /^[a-f0-9]{64}$/.test(value) ? value : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function readSetupEnv(env: Environment = process.env) {
  const file = webEnvSchema.shape.SETUP_TOKEN_FILE.parse(env.SETUP_TOKEN_FILE);
  return {
    token: webEnvSchema.shape.SETUP_TOKEN.safeParse(
      file ? readSetupTokenFile(file) : env.SETUP_TOKEN,
    ),
    caddy: webEnvSchema.shape.CADDY_ADMIN_URL.safeParse(env.CADDY_ADMIN_URL),
    complete: webEnvSchema.safeParse(env).success,
  };
}

export function removeSetupTokenFile(env: Environment = process.env) {
  const file = webEnvSchema.shape.SETUP_TOKEN_FILE.parse(env.SETUP_TOKEN_FILE);
  if (!file) return;
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

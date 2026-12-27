import { afterEach, expect, it, vi } from "vitest";
import { getSetupEnv } from "./env";
import { cleanupSetupToken } from "./setup-token";

const { read, remove, log } = vi.hoisted(() => ({
  read: vi.fn(),
  remove: vi.fn(),
  log: vi.fn(),
}));

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  readFileSync: read,
  unlinkSync: remove,
}));
vi.mock("./log", () => ({ webLogger: { error: log } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const file = "/var/lib/tikhub-setup/setup-token";
const token = "1".repeat(64);

it("reads the current file and never falls back to an environment secret", () => {
  vi.stubEnv("SETUP_TOKEN_FILE", file);
  vi.stubEnv("SETUP_TOKEN", "unused");
  read
    .mockReturnValueOnce(token)
    .mockReturnValueOnce("truncated")
    .mockImplementation(() => {
      throw Object.assign(new Error(), { code: "ENOENT" });
    });
  expect(getSetupEnv().token.data).toBe(token);
  expect(read).toHaveBeenCalledWith(file, "utf8");
  expect(getSetupEnv().token.data).toBeUndefined();
  expect(getSetupEnv().token.data).toBeUndefined();
});

it("allows retry after cleanup errors without logging secrets or failing setup", () => {
  vi.stubEnv("SETUP_TOKEN_FILE", file);
  remove
    .mockImplementationOnce(() => {
      throw new Error(token);
    })
    .mockImplementationOnce(() => {
      throw Object.assign(new Error(), { code: "ENOENT" });
    });
  cleanupSetupToken();
  cleanupSetupToken();
  expect(remove).toHaveBeenCalledWith(file);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(log.mock.calls)).not.toContain(token);
});

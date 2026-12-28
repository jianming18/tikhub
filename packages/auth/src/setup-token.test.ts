import { afterEach, expect, it, vi } from "vitest";
import { readSetupEnv } from "./env.js";
import {
  cleanupSetupToken,
  matchesSetupToken,
  readSetupToken,
} from "./setup-token.js";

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

afterEach(() => {
  vi.resetAllMocks();
});

const file = "/var/lib/tikhub-setup/setup-token";
const token = "1".repeat(64);

it("reads the current file and never falls back to an environment secret", () => {
  read
    .mockReturnValueOnce(token)
    .mockReturnValueOnce("truncated")
    .mockImplementation(() => {
      throw Object.assign(new Error(), { code: "ENOENT" });
    });
  const env = { SETUP_TOKEN_FILE: file, SETUP_TOKEN: "unused" };
  expect(readSetupEnv(env).token.data).toBe(token);
  expect(read).toHaveBeenCalledWith(file, "utf8");
  expect(readSetupEnv(env).token.data).toBeUndefined();
  expect(readSetupEnv(env).token.data).toBeUndefined();
});

it.each([
  ["fixed-token", "fixed-token", true],
  ["fixed-tokeN", "fixed-token", false],
  ["short", "fixed-token", false],
  ["固定令牌", "固定令牌", true],
  [null, "fixed-token", false],
  ["fixed-token", undefined, false],
] as const)(
  "checks tokens with equal and different byte lengths (%j)",
  (token, expected, authorized) => {
    expect(matchesSetupToken(token, expected)).toBe(authorized);
  },
);

it("accepts only the setup header", () => {
  const url = "https://example.test/api/setup/preflight?token=query-token";
  expect(readSetupToken(new Request(url))).toBeNull();
  expect(
    readSetupToken(
      new Request(url, { headers: { "x-setup-token": "header-token" } }),
    ),
  ).toBe("header-token");
});

it("allows retry after cleanup errors without logging secrets or failing setup", () => {
  remove
    .mockImplementationOnce(() => {
      throw new Error(token);
    })
    .mockImplementationOnce(() => undefined);
  const cleanup = () =>
    cleanupSetupToken({
      removeSetupTokenFile: () => remove(file),
      logger: { error: log },
    });
  cleanup();
  cleanup();
  expect(remove).toHaveBeenCalledWith(file);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(log.mock.calls)).not.toContain(token);
});

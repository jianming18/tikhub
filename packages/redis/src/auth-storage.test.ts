import { ERROR_CODES } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import type { Redis } from "ioredis";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authStorage } from "./auth-storage.js";

const master = "5a".repeat(32);

function setup() {
  const client = {
    get: vi.fn(),
    getdel: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    eval: vi.fn(),
  };
  const unavailable = vi.fn();
  const logger = { error: vi.fn() };
  const storage = authStorage(
    client as unknown as Redis,
    "prefix",
    master,
    unavailable,
    logger,
  );
  return { client, unavailable, logger, storage };
}

describe("authStorage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("decrypts stored values for get and getAndDelete", async () => {
    const { client, unavailable, logger, storage } = setup();
    const encrypted = encryptSecret("sensitive", master);
    client.get.mockResolvedValue(encrypted);
    client.getdel.mockResolvedValue(encrypted);
    await expect(storage.get("session-1")).resolves.toBe("sensitive");
    await expect(storage.getAndDelete("session-1")).resolves.toBe("sensitive");
    expect(unavailable).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("treats Redis failures as a cache miss in both reads and reports them as unavailable", async () => {
    const { client, unavailable, logger, storage } = setup();
    const error = new Error("redis down");
    client.get.mockRejectedValue(error);
    client.getdel.mockRejectedValue(error);
    await expect(storage.get("session-1")).resolves.toBeNull();
    await expect(storage.getAndDelete("session-1")).resolves.toBeNull();
    expect(unavailable).toHaveBeenCalledTimes(2);
    expect(unavailable).toHaveBeenNthCalledWith(1, error);
    expect(unavailable).toHaveBeenNthCalledWith(2, error);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("fails closed and logs explicitly when stored values cannot be decrypted", async () => {
    const { client, unavailable, logger, storage } = setup();
    client.get.mockResolvedValue("not-encrypted");
    client.getdel.mockResolvedValue(
      encryptSecret("sensitive", "6b".repeat(32)),
    );
    await expect(storage.get("session-1")).rejects.toMatchObject({
      code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      message: "Stored session value could not be decrypted",
    });
    await expect(storage.getAndDelete("session-1")).rejects.toMatchObject({
      code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      message: "Stored session value could not be decrypted",
    });
    expect(unavailable).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ err: expect.any(Error), operation: "get" }),
      "Stored session value could not be decrypted",
    );
    expect(logger.error).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        err: expect.any(Error),
        operation: "getAndDelete",
      }),
      "Stored session value could not be decrypted",
    );
  });

  it("skips verification keys without touching storage", async () => {
    const { client, storage } = setup();
    await expect(storage.get("verification:abc")).resolves.toBeNull();
    await expect(storage.getAndDelete("verification:abc")).resolves.toBeNull();
    expect(client.get).not.toHaveBeenCalled();
    expect(client.getdel).not.toHaveBeenCalled();
  });
});

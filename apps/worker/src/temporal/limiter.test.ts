import { describe, expect, it } from "vitest";
import {
  limiterKeyForJobType,
  limitsFromSettings,
  PoolLimiter,
} from "./limiter.js";

const limits = {
  publish: 1,
  sync: 1,
  cleanup: 1,
  media: 1,
  revoke_youtube: 1,
  r2_usage_sync: 1,
  send_notification: 1,
  maintenance: 1,
};

describe("Temporal pool limiter", () => {
  it("maps job types to shared and independent pools", () => {
    expect(limiterKeyForJobType("publish_video")).toBe("publish");
    expect(limiterKeyForJobType("poll_publish_status")).toBe("publish");
    expect(limiterKeyForJobType("set_youtube_cover")).toBe("publish");
    expect(limiterKeyForJobType("sync_account")).toBe("sync");
    expect(limiterKeyForJobType("refresh_hourly_views")).toBe("sync");
    expect(limiterKeyForJobType("cleanup_object")).toBe("cleanup");
    expect(limiterKeyForJobType("inspect_media")).toBe("media");
    expect(limiterKeyForJobType("revoke_youtube")).toBe("revoke_youtube");
    expect(limiterKeyForJobType("r2_usage_sync")).toBe("r2_usage_sync");
    expect(limiterKeyForJobType("send_notification")).toBe("send_notification");
    expect(
      limitsFromSettings(
        { publishConcurrency: 3, syncConcurrency: 5, cleanupConcurrency: 4 },
        2,
      ),
    ).toEqual({
      publish: 3,
      sync: 5,
      cleanup: 4,
      media: 2,
      revoke_youtube: 2,
      r2_usage_sync: 2,
      send_notification: 2,
      maintenance: 1,
    });
  });

  it("holds waiters until a slot is released and ignores duplicate releases", async () => {
    const limiter = new PoolLimiter(limits);
    const first = await limiter.acquire("publish");
    expect(limiter.activeCount("publish")).toBe(1);
    const second = limiter.acquire("publish");
    expect(limiter.waitingCount("publish")).toBe(1);
    first();
    first();
    const release = await second;
    expect(limiter.activeCount("publish")).toBe(1);
    expect(limiter.waitingCount("publish")).toBe(0);
    release();
    expect(limiter.activeCount("publish")).toBe(0);
  });

  it("refreshes limits at runtime and wakes waiters when capacity grows", async () => {
    const limiter = new PoolLimiter(limits);
    const first = await limiter.acquire("sync");
    const second = limiter.acquire("sync");
    const third = limiter.acquire("sync");
    expect(limiter.waitingCount("sync")).toBe(2);
    limiter.setLimits({ sync: 3 });
    const [releaseSecond, releaseThird] = await Promise.all([second, third]);
    expect(limiter.activeCount("sync")).toBe(3);
    limiter.setLimits({ sync: 1 });
    const fourth = limiter.acquire("sync");
    expect(limiter.waitingCount("sync")).toBe(1);
    first();
    expect(limiter.waitingCount("sync")).toBe(1);
    releaseSecond();
    expect(limiter.waitingCount("sync")).toBe(1);
    releaseThird();
    const releaseFourth = await fourth;
    expect(limiter.activeCount("sync")).toBe(1);
    releaseFourth();
    expect(limiter.getLimits().sync).toBe(1);
  });

  it("rejects invalid limits and aborted waits", async () => {
    const limiter = new PoolLimiter(limits);
    expect(() => limiter.setLimits({ publish: 0 })).toThrow(RangeError);
    expect(() => limiter.setLimits({ publish: 1.5 })).toThrow(RangeError);
    const abort = new AbortController();
    const first = await limiter.acquire("cleanup");
    const waiting = limiter.acquire("cleanup", abort.signal);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    expect(limiter.waitingCount("cleanup")).toBe(0);
    await expect(
      limiter.acquire("cleanup", abort.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    first();
    expect(limiter.activeCount("cleanup")).toBe(0);
  });

  it("keeps independent pools isolated", async () => {
    const limiter = new PoolLimiter(limits);
    const revoke = await limiter.acquire("revoke_youtube");
    const r2 = await limiter.acquire("r2_usage_sync");
    expect(limiter.activeCount("revoke_youtube")).toBe(1);
    expect(limiter.activeCount("r2_usage_sync")).toBe(1);
    revoke();
    r2();
  });
});

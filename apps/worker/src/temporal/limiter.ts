import type { JobType } from "@tikhub/shared";

export type LimiterKey =
  | "publish"
  | "sync"
  | "cleanup"
  | "media"
  | "revoke_youtube"
  | "r2_usage_sync"
  | "send_notification"
  | "maintenance";

export type LimiterLimits = Record<LimiterKey, number>;

const limiterKeys: readonly LimiterKey[] = [
  "publish",
  "sync",
  "cleanup",
  "media",
  "revoke_youtube",
  "r2_usage_sync",
  "send_notification",
  "maintenance",
];

const jobLimiterKeys = {
  publish_video: "publish",
  poll_publish_status: "publish",
  set_youtube_cover: "publish",
  sync_account: "sync",
  refresh_hourly_views: "sync",
  cleanup_object: "cleanup",
  revoke_youtube: "revoke_youtube",
  r2_usage_sync: "r2_usage_sync",
  send_notification: "send_notification",
  inspect_media: "media",
} as const satisfies Record<JobType, LimiterKey>;

export function limiterKeyForJobType(type: JobType): LimiterKey {
  return jobLimiterKeys[type];
}

export function limitsFromSettings(
  settings: {
    publishConcurrency: number;
    syncConcurrency: number;
    cleanupConcurrency: number;
  },
  mediaConcurrency: number,
): LimiterLimits {
  return {
    publish: settings.publishConcurrency,
    sync: settings.syncConcurrency,
    cleanup: settings.cleanupConcurrency,
    media: mediaConcurrency,
    revoke_youtube: 2,
    r2_usage_sync: 2,
    send_notification: 2,
    maintenance: 1,
  };
}

type Waiter = {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
};

function abortError() {
  const error = new Error("Limiter wait aborted");
  error.name = "AbortError";
  return error;
}

function validateLimit(key: LimiterKey, value: number) {
  if (!Number.isInteger(value) || value < 1)
    throw new RangeError(`Invalid ${key} concurrency: ${value}`);
}

export class PoolLimiter {
  private readonly limits: LimiterLimits;
  private readonly active: LimiterLimits;
  private readonly waiters: Record<LimiterKey, Waiter[]>;

  constructor(limits: LimiterLimits) {
    this.limits = { ...limits };
    this.active = {
      publish: 0,
      sync: 0,
      cleanup: 0,
      media: 0,
      revoke_youtube: 0,
      r2_usage_sync: 0,
      send_notification: 0,
      maintenance: 0,
    };
    this.waiters = {
      publish: [],
      sync: [],
      cleanup: [],
      media: [],
      revoke_youtube: [],
      r2_usage_sync: [],
      send_notification: [],
      maintenance: [],
    };
    for (const key of limiterKeys) validateLimit(key, this.limits[key]);
  }

  getLimits(): LimiterLimits {
    return { ...this.limits };
  }

  setLimits(next: Partial<LimiterLimits>) {
    for (const key of limiterKeys) {
      const value = next[key];
      if (value === undefined) continue;
      validateLimit(key, value);
      this.limits[key] = value;
    }
    for (const key of limiterKeys) this.wake(key);
  }

  activeCount(key: LimiterKey) {
    return this.active[key];
  }

  waitingCount(key: LimiterKey) {
    return this.waiters[key].length;
  }

  acquire(key: LimiterKey, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError());
    if (this.active[key] < this.limits[key]) {
      this.active[key]++;
      return Promise.resolve(this.releaseFunction(key));
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters[key].indexOf(waiter);
          if (index >= 0) this.waiters[key].splice(index, 1);
          reject(abortError());
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters[key].push(waiter);
    });
  }

  private releaseFunction(key: LimiterKey) {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active[key]--;
      this.wake(key);
    };
  }

  private wake(key: LimiterKey) {
    while (
      this.active[key] < this.limits[key] &&
      this.waiters[key].length > 0
    ) {
      const waiter = this.waiters[key].shift();
      if (!waiter) return;
      if (waiter.signal && waiter.onAbort)
        waiter.signal.removeEventListener("abort", waiter.onAbort);
      if (waiter.signal?.aborted) {
        waiter.reject(abortError());
        continue;
      }
      this.active[key]++;
      waiter.resolve(this.releaseFunction(key));
    }
  }
}

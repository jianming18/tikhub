import { isIP, SocketAddress } from "node:net";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import type { Redis } from "ioredis";
import { consumeLimit, fixedWindow } from "./limits.js";

export type RateLimitRedis = {
  core: Redis;
  trustClientIp: boolean;
  limitKey(operation: string, identity?: string): string;
};

const budgets = {
  ai: [300, 6],
  password: [120, 6],
  setup: [20, 20],
  login: [300, 10],
  register: [100, 5],
  reset: [100, 5],
  verify: [100, 20],
} as const;

const ipBudgets = {
  setup: 10,
  login: 30,
  register: 10,
  reset: 15,
  password: 15,
  verify: 30,
} satisfies Record<Exclude<keyof typeof budgets, "ai">, number>;

const exportWindowSeconds = 60;
const exportRequestsPerWindow = 5;

function clientAddress(headers: Headers) {
  const value = headers.get("x-tikhub-client-ip") ?? "";
  if (value.includes("%") || !isIP(value)) return "unknown";
  if (isIP(value) === 4) return value;
  const normalized = new SocketAddress({ address: value, family: "ipv6" })
    .address;
  return normalized.startsWith("::ffff:") && isIP(normalized.slice(7)) === 4
    ? normalized.slice(7)
    : normalized;
}

export function createRateLimiter({
  redis,
  onAuthLimit,
  consume = consumeLimit,
}: {
  redis: () => RateLimitRedis;
  onAuthLimit?: (at: number) => void;
  consume?: typeof consumeLimit;
}) {
  async function checkBudget(
    auth: boolean,
    run: (store: RateLimitRedis) => Promise<boolean>,
  ) {
    let allowed: boolean;
    try {
      allowed = await run(redis());
    } catch {
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        "Rate limit service unavailable",
      );
    }
    if (!allowed) {
      if (auth) onAuthLimit?.(Date.now());
      throw new ApiFailure(ERROR_CODES.RATE_LIMITED, "Too many requests");
    }
  }

  function limitAuthAttempt(
    operation: keyof typeof budgets,
    identity?: string,
  ) {
    const ai = operation === "ai";
    const [global, individual] = budgets[operation];
    return checkBudget(!ai, ({ core, limitKey }) =>
      consume(
        core,
        limitKey(operation, identity),
        identity ? individual : global,
        ai ? "tokenBucket" : undefined,
      ),
    );
  }

  async function limitAiRequest(owner: string) {
    await limitAuthAttempt("ai");
    await limitAuthAttempt("ai", owner);
  }

  async function limitAuthRequest(
    request: Request,
    operation: keyof typeof ipBudgets,
  ) {
    // Only the private gateway overwrites this header. Never use a caller-supplied forwarding chain.
    await checkBudget(
      true,
      async ({ core, limitKey, trustClientIp }) =>
        !trustClientIp ||
        consume(
          core,
          limitKey(`ip:${operation}`, clientAddress(request.headers)),
          ipBudgets[operation],
        ),
    );
    await limitAuthAttempt(operation);
  }

  async function consumeExportBudget(owner: string) {
    try {
      const { core, limitKey } = redis();
      return await fixedWindow(
        core,
        limitKey("export", owner),
        exportRequestsPerWindow,
        exportWindowSeconds,
      );
    } catch {
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        "Rate limit service unavailable",
      );
    }
  }

  return {
    limitAuthAttempt,
    limitAiRequest,
    limitAuthRequest,
    consumeExportBudget,
  };
}

import { isIP, SocketAddress } from "node:net";
import { consumeLimit } from "@tikhub/redis";
import { ERROR_CODES } from "@tikhub/shared";
import { recordAuthLimit } from "./admin/request-samples";
import { ApiFailure } from "./http";
import { webRedis } from "./redis";

const budgets = {
  ai: [300, 6],
  password: [120, 6],
  setup: [20, 20],
  login: [300, 10],
  register: [100, 5],
  reset: [100, 5],
  verify: [100, 20],
} as const;

async function checkBudget(
  auth: boolean,
  consume: (store: ReturnType<typeof webRedis>) => Promise<boolean>,
) {
  let allowed: boolean;
  try {
    allowed = await consume(webRedis());
  } catch {
    throw new ApiFailure(
      ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
      "Rate limit service unavailable",
    );
  }
  if (!allowed) {
    if (auth) recordAuthLimit(Date.now());
    throw new ApiFailure(ERROR_CODES.RATE_LIMITED, "Too many requests");
  }
}

export function limitAuthAttempt(
  operation: keyof typeof budgets,
  identity?: string,
) {
  const ai = operation === "ai";
  const [global, individual] = budgets[operation];
  return checkBudget(!ai, ({ core, limitKey }) =>
    consumeLimit(
      core,
      limitKey(operation, identity),
      identity ? individual : global,
      ai ? "tokenBucket" : undefined,
    ),
  );
}

export async function limitAiRequest(owner: string) {
  await limitAuthAttempt("ai");
  await limitAuthAttempt("ai", owner);
}
const ipBudgets = {
  setup: 10,
  login: 30,
  register: 10,
  reset: 15,
  password: 15,
  verify: 30,
} satisfies Record<Exclude<keyof typeof budgets, "ai">, number>;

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

export async function limitAuthRequest(
  request: Request,
  operation: keyof typeof ipBudgets,
) {
  // Only the private gateway overwrites this header. Never use a caller-supplied forwarding chain.
  await checkBudget(
    true,
    async ({ core, limitKey, trustClientIp }) =>
      !trustClientIp ||
      consumeLimit(
        core,
        limitKey(`ip:${operation}`, clientAddress(request.headers)),
        ipBudgets[operation],
      ),
  );
  await limitAuthAttempt(operation);
}

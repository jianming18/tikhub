import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
  type Platform,
  type PlatformSample,
  platformEndpointSchema,
} from "@tikhub/shared";
import type { Redis } from "ioredis";

const sliding = `
local time=redis.call('time')
local now=time[1]*1000+math.floor(time[2]/1000)
redis.call('zremrangebyscore',KEYS[1],'-inf',now-60000)
if redis.call('zcard',KEYS[1])>=tonumber(ARGV[1]) then return 0 end
redis.call('zadd',KEYS[1],now,ARGV[2])
redis.call('pexpire',KEYS[1],60000)
return 1`;

// Store fractional credits as token-milliseconds so refill never rounds up.
const bucket = `
local time=redis.call('time')
local now=time[1]*1000+math.floor(time[2]/1000)
local refill=tonumber(ARGV[1])
local capacity=tonumber(ARGV[2]) or refill
local charge=60000
local previous=redis.call('hmget',KEYS[1],'credit','time')
local elapsed=math.max(0,now-(tonumber(previous[2]) or now))
local available=math.min(capacity*60000,(tonumber(previous[1]) or capacity*60000)+elapsed*refill)
if available<charge then return 0 end
redis.call('hset',KEYS[1],'credit',available-charge,'time',now)
redis.call('pexpire',KEYS[1],60000)
return 1`;

const fixed = `
local count=redis.call('incr',KEYS[1])
if count==1 then redis.call('expire',KEYS[1],ARGV[2]) end
if count>tonumber(ARGV[1]) then return math.max(1,redis.call('ttl',KEYS[1])) end
return 0`;

export async function consumeLimit(
  client: Redis,
  key: string,
  limit: number,
  mode?: "tokenBucket",
) {
  return (
    (mode === undefined
      ? await client.eval(sliding, 1, key, limit, randomUUID())
      : await client.eval(bucket, 1, key, limit)) === 1
  );
}
export async function fixedWindow(
  client: Redis,
  key: string,
  limit: number,
  seconds: number,
) {
  return Number(await client.eval(fixed, 1, key, limit, seconds));
}

type Endpoint = PlatformSample["endpoint"] | "hub_subscribe";

export class PlatformBudgetExceeded extends Error {}

export function platformGate(
  client: Redis,
  prefix: string,
  platform: Platform,
) {
  return async (endpoint: Endpoint, signal?: AbortSignal) => {
    const types = platformEndpointSchema.enum;
    const rate =
      endpoint === types.publish_init
        ? 60
        : endpoint === types.video_chunk
          ? 1200
          : 120;
    const key = `${prefix}:v1:platform:${platform}:${endpoint}`;
    const deadline = performance.now() + 2000;
    // A bounded wait absorbs short bursts without waiting out a job lease or an OAuth transaction.
    do {
      signal?.throwIfAborted();
      const admitted = await client.eval(bucket, 1, key, rate, rate / 10);
      signal?.throwIfAborted();
      if (admitted === 1) return;
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      await wait(
        Math.min(remaining, 60000 / rate + Math.random() * 40),
        undefined,
        { signal },
      );
    } while (performance.now() < deadline);
    throw new PlatformBudgetExceeded("Platform request budget exhausted");
  };
}

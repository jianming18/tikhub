import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  type PlatformSample,
  platformEndpointSchema,
  platformOutcomeSchema,
} from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";

type Gate = (
  endpoint: PlatformSample["endpoint"],
  signal?: AbortSignal,
) => Promise<void>;
const scope = new AsyncLocalStorage<{
  samples: PlatformSample[];
  gate?: Gate;
  reservedInit: boolean;
}>();
const outcome = platformOutcomeSchema.enum;
const log = createLogger({ service: "platform-metrics" });

// Flush after the token transaction or job callback releases its connection. A failed
// metrics write must never make an accepted upload look retryable.
export async function observePlatformRequests<T>(
  save: (samples: PlatformSample[]) => Promise<void>,
  run: () => Promise<T>,
  gate?: Gate,
) {
  const samples: PlatformSample[] = [];
  try {
    return await scope.run({ samples, gate, reservedInit: false }, run);
  } finally {
    if (samples.length) {
      try {
        await save(samples);
      } catch {
        log.warn(
          { samples: samples.length },
          "Platform HTTP metrics write failed",
        );
      }
    }
  }
}

// A local refusal before the running transition is safe to retry. Spend this permit once.
export async function reservePublishInit(signal: AbortSignal) {
  const current = scope.getStore();
  if (!current?.gate) throw new Error("Missing publish request budget");
  await current.gate(platformEndpointSchema.enum.publish_init, signal);
  current.reservedInit = true;
}

export function measuredRequest(endpoint: PlatformSample["endpoint"]) {
  let last: PlatformSample | undefined;
  const send: typeof fetch = async (input, init) => {
    const current = scope.getStore();
    if (!current) return fetch(input, init);
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (
      endpoint === platformEndpointSchema.enum.publish_init &&
      current.reservedInit
    )
      current.reservedInit = false;
    else await current.gate?.(endpoint, signal);
    signal?.throwIfAborted();
    const start = performance.now();
    let result: PlatformSample["outcome"] = outcome.network;
    try {
      const response = await fetch(input, init);
      const status = response.status;
      result =
        response.ok ||
        (endpoint === platformEndpointSchema.enum.video_chunk && status === 308)
          ? outcome.success
          : status === 429
            ? outcome.limited
            : status === 401
              ? outcome.auth_error
              : status >= 500
                ? outcome.upstream
                : outcome.rejected;
      return response;
    } finally {
      last = {
        id: randomUUID(),
        endpoint,
        outcome: result,
        occurredAt: new Date(),
        elapsedMs: Math.round(performance.now() - start),
      };
      current.samples.push(last);
    }
  };
  return {
    send,
    classify(value: PlatformSample["outcome"]) {
      if (last) last.outcome = value;
    },
  };
}

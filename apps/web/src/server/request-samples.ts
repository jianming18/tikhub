import { adminAlertTypeSchema } from "@tikhub/shared";

const minute = 60000;
const windowMinutes = 5;
const bucket = (ms: number) => Math.floor(ms / minute);
const auth = adminAlertTypeSchema.enum.auth_rate_limited;

// Next may bundle route handlers and page renderers separately.
const runtime = globalThis as typeof globalThis & {
  requestSamples?: {
    firstFullMinute: number;
    counts: Map<number, Map<string, number>>;
  };
};

function startRequestSampling(now: number) {
  runtime.requestSamples ??= {
    firstFullMinute: Math.ceil(now / minute),
    counts: new Map(),
  };
  return runtime.requestSamples;
}

export function recordAuthLimit(now: number) {
  const state = startRequestSampling(now);
  const current = bucket(now);
  for (const time of state.counts.keys()) {
    if (time < current - windowMinutes - 1) state.counts.delete(time);
  }
  const counts = state.counts.get(current) ?? new Map<string, number>();
  counts.set(auth, (counts.get(auth) ?? 0) + 1);
  state.counts.set(current, counts);
}

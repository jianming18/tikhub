import { type PlatformSample, platformOutcomeSchema } from "@tikhub/shared";
import { youtube } from "googleapis/build/src/apis/youtube/index.js";
import { youtubeAnalytics } from "googleapis/build/src/apis/youtubeAnalytics/index.js";
import { z } from "zod";
import { PlatformRequestError } from "./oauth.js";
import { measuredRequest } from "./traffic.js";

export const dataApi = youtube("v3");
export const analyticsApi = youtubeAnalytics("v2");

// The credential belongs to one request. Never set global SDK auth or let it refresh behind the lease holder.
function googleOptions(
  token: string,
  signal: AbortSignal | undefined,
  send: typeof fetch,
  timeoutMs: number,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return {
    headers: { authorization: `Bearer ${token}` },
    retry: false,
    redirect: "error" as const,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    fetchImplementation: send,
  };
}

const upstream = z.object({
  response: z.object({
    status: z.int(),
    data: z
      .object({
        error: z.object({ errors: z.array(z.object({ reason: z.string() })) }),
      })
      .optional()
      .catch(undefined),
  }),
});

export async function googleResult(
  endpoint: PlatformSample["endpoint"],
  token: string,
  signal: AbortSignal | undefined,
  run: (
    options: ReturnType<typeof googleOptions>,
  ) => Promise<{ data: unknown }>,
  timeoutMs = 12_000,
) {
  const request = measuredRequest(endpoint);
  try {
    return (await run(googleOptions(token, signal, request.send, timeoutMs)))
      .data;
  } catch (error) {
    // Gaxios errors can carry the full Authorization header and response body.
    const response = upstream.safeParse(error).data?.response;
    const reason = response?.data?.error.errors[0]?.reason;
    if (
      reason &&
      [
        "rateLimitExceeded",
        "userRateLimitExceeded",
        "quotaExceeded",
        "dailyLimitExceeded",
      ].includes(reason)
    ) {
      request.classify(platformOutcomeSchema.enum.limited);
      throw new PlatformRequestError(429, "rate_limit_exceeded");
    }
    if (reason === "authError" || reason === "insufficientPermissions")
      request.classify(platformOutcomeSchema.enum.auth_error);
    throw new PlatformRequestError(
      response?.status ?? 503,
      reason === "invalidPageToken" ? reason : undefined,
    );
  }
}

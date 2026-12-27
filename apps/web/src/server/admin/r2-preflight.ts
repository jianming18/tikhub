import {
  type CORSRule,
  GetBucketCorsCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { reserveR2Probe } from "@tikhub/db";
import {
  storagePreflightResultSchema,
  type storagePreflightSchema,
} from "@tikhub/shared";
import {
  collectR2,
  fetchR2Period,
  r2ClientDefaults,
  r2Endpoint,
} from "@tikhub/shared/server";
import type { z } from "zod";
import { authRuntime } from "../auth";
import { webDb } from "../database";

export function compatibleCors(rules: CORSRule[], origin: string) {
  return ["PUT", "GET", "HEAD"].every((method) =>
    rules.some((rule) => {
      if (
        !rule.AllowedOrigins?.includes(origin) ||
        !rule.AllowedMethods?.includes(method)
      )
        return false;
      const headers = rule.AllowedHeaders?.map((h) => h.toLowerCase()) ?? [];
      const supports = (header: string) =>
        headers.includes("*") || headers.includes(header);
      return (
        method === "HEAD" ||
        (method === "GET"
          ? supports("range")
          : supports("content-type") &&
            supports("if-none-match") &&
            Boolean(
              rule.ExposeHeaders?.some((h) => h.toLowerCase() === "etag"),
            ))
      );
    }),
  );
}

type Input = z.infer<typeof storagePreflightSchema>;
type Result = z.infer<typeof storagePreflightResultSchema>;

export async function inspectR2(input: Input): Promise<Result> {
  const { accountId, bucket, accessKeyId, secretAccessKey, analyticsToken } =
    input;
  const origin = await authRuntime.siteOrigin();
  const signal = AbortSignal.timeout(20000);
  const subscription = await fetchR2Period(accountId, analyticsToken, signal);
  const period =
    subscription && "period" in subscription
      ? {
          periodStart: subscription.period.periodStart.toISOString(),
          periodEnd: subscription.period.periodEnd.toISOString(),
        }
      : null;
  const window = period;
  const now = Date.now();
  // A short probe on an unverified period can diagnose Analytics permission only.
  const cycle = window
    ? {
        periodStart: new Date(window.periodStart),
        periodEnd: new Date(window.periodEnd),
      }
    : {
        periodStart: new Date(now - 3600000),
        periodEnd: new Date(now + 60000),
      };
  const statistics = await collectR2(
    { accountId, bucket, ...cycle },
    analyticsToken,
    signal,
  );
  const base: Result = {
    storage: false,
    cors: "unknown",
    period,
    analytics: statistics.analytics === true,
  };
  if (!base.analytics)
    return {
      ...base,
      issue:
        statistics.error === "permission"
          ? "permission"
          : statistics.error === "rate"
            ? "rate"
            : statistics.error === "period"
              ? "period"
              : "upstream",
    };
  if (!window && subscription && "error" in subscription)
    return {
      ...base,
      issue:
        subscription.error === "permission" ? "billing" : subscription.error,
    };
  if (!window || (!statistics.operations && !statistics.emptyOperations))
    return { ...base, issue: "missing" };
  if (
    !(await reserveR2Probe(
      webDb(),
      { accountId, ...cycle },
      statistics.operations,
      0,
      2,
    ))
  )
    return { ...base, issue: "budget" };
  const client = new S3Client({
    ...r2ClientDefaults,
    endpoint: r2Endpoint(accountId),
    credentials: { accessKeyId, secretAccessKey },
  });
  try {
    const [storage, cors] = await Promise.all([
      client
        .send(new HeadBucketCommand({ Bucket: bucket }), {
          abortSignal: signal,
        })
        .then(
          () => true,
          () => false,
        ),
      client
        .send(new GetBucketCorsCommand({ Bucket: bucket }), {
          abortSignal: signal,
        })
        .then(
          (response) =>
            compatibleCors(response.CORSRules ?? [], origin)
              ? "compatible"
              : "incomplete",
          () => "unknown",
        ),
    ]);
    return storagePreflightResultSchema.parse({
      ...base,
      storage,
      cors,
      issue: storage ? undefined : "bucket",
    });
  } finally {
    client.destroy();
  }
}

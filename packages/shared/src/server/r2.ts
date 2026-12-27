import { z } from "zod";
import { type r2FailureSchema, r2Limits } from "../admin.js";
import { retryAfterMs } from "./retry-after.js";

const actions = {
  a: new Set(
    "ListBuckets PutBucket ListObjects ListObjectsV2 PutObject CopyObject CompleteMultipartUpload CreateMultipartUpload LifecycleStorageTierTransition ListMultipartUploads UploadPart UploadPartCopy ListParts PutBucketEncryption PutBucketCors PutBucketLifecycleConfiguration".split(
      " ",
    ),
  ),
  b: new Set(
    "HeadBucket HeadObject GetObject UsageSummary GetBucketEncryption GetBucketLocation GetBucketCors GetBucketLifecycleConfiguration".split(
      " ",
    ),
  ),
  // Observed in R2 GraphQL but not classified by Cloudflare's public pricing table.
  configuration: new Set([
    "DeleteObjects",
    "GetBucketSippyConfiguration",
    "GetBucketNotificationConfiguration",
  ]),
  free: new Set("DeleteObject DeleteBucket AbortMultipartUpload".split(" ")),
};
const count = z.int().nonnegative();
const storage = z
  .array(
    z.object({
      dimensions: z.object({ datetime: z.iso.datetime({ offset: true }) }),
      max: z.object({
        payloadSize: count,
        metadataSize: count,
      }),
    }),
  )
  .length(1);
const operations = z
  .array(
    z.object({
      dimensions: z.object({
        actionType: z.string(),
        actionStatus: z.string().min(1),
      }),
      sum: z.object({ requests: count }),
    }),
  )
  .min(1)
  .max(9999);
const query = `query R2Usage($account:string!, $bucket:string, $from:Time, $to:Time, $recent:Time){
 viewer { accounts(filter:{accountTag:$account}){
  capacity:r2StorageAdaptiveGroups(limit:1,filter:{bucketName:$bucket,datetime_geq:$recent,datetime_lt:$to},orderBy:[datetime_DESC]){
    dimensions{datetime} max{payloadSize metadataSize}
  }
  requests:r2OperationsAdaptiveGroups(limit:10000,filter:{datetime_geq:$from,datetime_lt:$to}){
    dimensions{actionType actionStatus} sum{requests}
  }
 }}
}`;
type Failure = z.infer<typeof r2FailureSchema>;
type Result = {
  analytics?: boolean;
  checkInventory?: boolean;
  emptyOperations?: boolean;
  error?: Failure;
  retryMs?: number;
  capacity?: {
    objectBytes: bigint;
    sampleAt: Date;
  };
  operations?: {
    classA: number;
    classB: number;
    operationsAt: Date;
  };
};
const envelope = z.object({
  data: z
    .object({
      viewer: z.object({
        accounts: z
          .array(z.object({ capacity: z.unknown(), requests: z.unknown() }))
          .length(1),
      }),
    })
    .nullish(),
  errors: z
    .array(
      z.object({
        path: z.array(z.union([z.string(), z.number()])).nullish(),
        extensions: z.object({ code: z.unknown() }).nullish(),
      }),
    )
    .nullish(),
});

function totals(input: unknown) {
  const rows = operations.safeParse(input);
  if (!rows.success) return;
  const total = {
    classA: 0,
    classB: 0,
  };
  for (const {
    dimensions: { actionType },
    sum: { requests },
  } of rows.data) {
    // Count even failed attempts conservatively. Never drop an unclassified operation.
    if (actions.a.has(actionType)) total.classA += requests;
    else if (actions.b.has(actionType)) total.classB += requests;
    else if (actions.configuration.has(actionType)) {
      total.classA += requests;
      total.classB += requests;
    } else if (actions.free.has(actionType)) continue;
    else return;
  }
  return total;
}

export async function collectR2(
  node: {
    accountId: string;
    bucket: string;
    periodStart: Date;
    periodEnd: Date;
  },
  token: string,
  signal: AbortSignal,
  now = new Date(),
): Promise<Result> {
  const end = now.getTime();
  if (now < node.periodStart || now >= node.periodEnd)
    return { error: "period" };
  const result: Result = {};
  let complete = true;
  let classA = 0,
    classB = 0;
  try {
    for (let from = node.periodStart.getTime(); from < end; ) {
      const to = Math.min(end, from + 31 * 86400000);
      const response = await fetch(
        "https://api.cloudflare.com/client/v4/graphql",
        {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query,
            variables: {
              account: node.accountId,
              bucket: node.bucket,
              from: new Date(from),
              to: new Date(to),
              recent: new Date(to - 86400000),
            },
          }),
        },
      );
      if (response.status === 429)
        return { error: "rate", retryMs: retryAfterMs(response, now) };
      if ([401, 403].includes(response.status)) return { error: "permission" };
      if (!response.ok) return { error: "upstream" };
      const { data, errors } = envelope.parse(await response.json());
      if (
        errors?.some((e) =>
          ["401", "403", "FORBIDDEN", "UNAUTHORIZED", "authz"].includes(
            String(e.extensions?.code),
          ),
        )
      )
        return { error: "permission" };
      const row = data?.viewer.accounts[0];
      if (!row || errors?.length) result.analytics = false;
      else result.analytics ??= true;
      const failed = (field: string) =>
        errors?.some(
          (e) =>
            !e.path?.length ||
            e.path.includes(field) ||
            !e.path.some((p) => p === "capacity" || p === "requests"),
        );
      // Never use the S3 fallback on GraphQL errors or invalid samples.
      if (
        to === end &&
        result.analytics &&
        Array.isArray(row?.capacity) &&
        row.capacity.length === 0
      )
        result.checkInventory = true;
      const sample = storage.safeParse(row?.capacity);
      if (to === end && sample.success && !failed("capacity")) {
        const [{ dimensions, max }] = sample.data;
        const sampleAt = new Date(dimensions.datetime);
        if (
          result.analytics &&
          end - sampleAt.getTime() >= r2Limits.freshnessMs
        )
          result.checkInventory = true;
        if (sampleAt <= now)
          result.capacity = {
            sampleAt,
            objectBytes: BigInt(max.payloadSize) + BigInt(max.metadataSize),
          };
      }
      if (
        result.analytics &&
        from === node.periodStart.getTime() &&
        to === end &&
        Array.isArray(row?.requests) &&
        !row.requests.length
      )
        result.emptyOperations = true;
      const counts = totals(row?.requests);
      if (!counts || failed("requests")) complete = false;
      else {
        classA += counts.classA;
        classB += counts.classB;
      }
      from = to;
    }
    if (
      complete &&
      end > node.periodStart.getTime() &&
      classA <= 2147483647 &&
      classB <= 2147483647
    )
      result.operations = {
        classA,
        classB,
        operationsAt: now,
      };
    if (!result.capacity || !result.operations) result.error = "missing";
    return result;
  } catch {
    return { error: "upstream" };
  }
}

export function r2Endpoint(accountId: string) {
  if (!/^[a-f0-9]{32}$/.test(accountId)) throw new Error("Invalid R2 account");
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

export const r2ClientDefaults = {
  region: "auto",
  forcePathStyle: true,
  maxAttempts: 1,
} as const;

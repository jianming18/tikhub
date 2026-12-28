import {
  type CORSRule,
  GetBucketCorsCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { r2ClientDefaults, r2Endpoint } from "@tikhub/shared/server";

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

export async function inspectBucket(input: {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  origin: string;
  signal: AbortSignal;
}): Promise<{
  storage: boolean;
  cors: "compatible" | "incomplete" | "unknown";
}> {
  const client = new S3Client({
    ...r2ClientDefaults,
    endpoint: r2Endpoint(input.accountId),
    credentials: {
      accessKeyId: input.accessKeyId,
      secretAccessKey: input.secretAccessKey,
    },
  });
  try {
    const [storage, cors] = await Promise.all([
      client
        .send(new HeadBucketCommand({ Bucket: input.bucket }), {
          abortSignal: input.signal,
        })
        .then(
          () => true,
          () => false,
        ),
      client
        .send(new GetBucketCorsCommand({ Bucket: input.bucket }), {
          abortSignal: input.signal,
        })
        .then(
          (response): "compatible" | "incomplete" =>
            compatibleCors(response.CORSRules ?? [], input.origin)
              ? "compatible"
              : "incomplete",
          (): "unknown" => "unknown",
        ),
    ]);
    return { storage, cors };
  } finally {
    client.destroy();
  }
}

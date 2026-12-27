import type { z } from "zod";
import { ApiFailure, ERROR_CODES } from "../errors.js";

const noStore = "private, no-store";

export function itemError(error: unknown) {
  return error instanceof ApiFailure
    ? { code: error.code, message: error.message, details: error.details }
    : {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: "An internal error occurred",
      };
}

export function attachmentDisposition(downloadName: string) {
  return `attachment; filename*=UTF-8''${encodeURIComponent(downloadName.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}

export function okJson<T>(
  data: T,
  status = 200,
  cacheControl = noStore,
): Response {
  return Response.json(
    { ok: true, data },
    { status, headers: { "Cache-Control": cacheControl } },
  );
}

async function parseBodyValue<T extends z.ZodType>(
  body: unknown,
  schema: T,
  pathname: string,
): Promise<z.output<T>> {
  if (
    body &&
    typeof body === "object" &&
    ("userId" in body || (body as { scope?: unknown }).scope === "all") &&
    /^\/api\/(media|publish)(\/|$)/.test(pathname)
  )
    throw new ApiFailure(ERROR_CODES.FORBIDDEN, "Use the resource owner");
  const result = await schema.safeParseAsync(body);
  if (!result.success) {
    const { fieldErrors, formErrors } = result.error.flatten();
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
      {
        fieldErrors,
        formErrors,
      },
    );
  }
  return result.data;
}

export async function parseJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  const body = await request.json().catch(() => undefined);
  return parseBodyValue(body, schema, new URL(request.url).pathname);
}

export async function parseJsonBytes<T extends z.ZodType>(
  bytes: Uint8Array | undefined,
  schema: T,
  pathname: string,
): Promise<z.output<T>> {
  let body: unknown;
  if (bytes && bytes.byteLength > 0) {
    try {
      body = JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch {
      body = undefined;
    }
  }
  return parseBodyValue(body, schema, pathname);
}

export async function readBoundedBody(
  request: Request | Response,
  limit: number,
  invalid: () => Error,
) {
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    throw invalid();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > limit) throw invalid();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export function parseInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
  return result.data;
}

export function queryInput<T extends z.ZodType>(
  request: Request,
  schema: T,
): z.output<T> {
  return parseInput(
    schema,
    Object.fromEntries(new URL(request.url).searchParams),
  );
}

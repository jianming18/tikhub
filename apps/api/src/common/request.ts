import { parseInput, parseJsonBytes } from "@tikhub/shared/server";
import type { Request } from "express";
import type { z } from "zod";

export function firstHeader(value: string | string[] | undefined) {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(",")[0]?.trim() || undefined;
}

export function normalizedHeaders(req: Request): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  const host = firstHeader(req.headers["x-forwarded-host"]) ?? req.headers.host;
  if (host) headers.set("host", host);
  return headers;
}

export async function parseBody<T extends z.ZodType>(
  req: Request,
  schema: T,
): Promise<z.output<T>> {
  const bytes = Buffer.isBuffer(req.body) ? req.body : undefined;
  return parseJsonBytes(
    bytes,
    schema,
    new URL(req.originalUrl, "http://internal").pathname,
  );
}

export function queryInput<T extends z.ZodType>(
  req: Request,
  schema: T,
): z.output<T> {
  const url = new URL(req.originalUrl, "http://internal");
  return parseInput(schema, Object.fromEntries(url.searchParams));
}

export function readBoundedBody(
  req: Request,
  limit: number,
  invalid: () => Error,
): Buffer {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) throw invalid();
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (body.byteLength > limit) throw invalid();
  return body;
}

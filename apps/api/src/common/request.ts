import { parseInput, parseJsonBytes } from "@tikhub/shared/server";
import type { Request } from "express";
import type { z } from "zod";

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

import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { Injectable } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";

function firstHeader(value: string | string[] | undefined) {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(",")[0]?.trim() || undefined;
}

@Injectable()
export class WebResponseAdapter {
  externalOrigin(req: ExpressRequest): string {
    const proto =
      firstHeader(req.headers["x-forwarded-proto"]) ??
      (req.secure ? "https" : "http");
    const host =
      firstHeader(req.headers["x-forwarded-host"]) ??
      req.headers.host ??
      "localhost";
    return `${proto}://${host}`;
  }

  toWebRequest(
    req: ExpressRequest,
    externalOrigin = this.externalOrigin(req),
  ): Request {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else {
        headers.set(key, value);
      }
    }
    const host =
      firstHeader(req.headers["x-forwarded-host"]) ?? req.headers.host;
    if (host) headers.set("host", host);
    const controller = new AbortController();
    req.on("close", () => controller.abort());
    const rawBody = Buffer.isBuffer(req.body) ? req.body : undefined;
    const body = rawBody ? new Uint8Array(rawBody) : undefined;
    const method = req.method.toUpperCase();
    const url = `${externalOrigin.replace(/\/$/, "")}${req.originalUrl}`;
    return new Request(url, {
      method,
      headers,
      ...(body && body.byteLength > 0 && method !== "GET" && method !== "HEAD"
        ? { body }
        : {}),
      signal: controller.signal,
    });
  }

  sendWebResponse(res: ExpressResponse, webRes: Response) {
    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") return;
      res.setHeader(key, value);
    });
    const cookies = webRes.headers.getSetCookie();
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    if (!webRes.body) {
      res.end();
      return;
    }
    const stream = Readable.fromWeb(webRes.body as NodeReadableStream);
    stream.on("error", () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    res.on("close", () => {
      if (!res.writableEnded) {
        stream.destroy();
        void webRes.body?.cancel().catch(() => undefined);
      }
    });
    stream.pipe(res);
  }
}

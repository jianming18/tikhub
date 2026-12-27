import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { Injectable } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { firstHeader, normalizedHeaders } from "./request.js";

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

  toHeaders(req: ExpressRequest): Headers {
    return normalizedHeaders(req);
  }

  toWebRequest(
    req: ExpressRequest,
    externalOrigin = this.externalOrigin(req),
  ): Request {
    const headers = this.toHeaders(req);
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

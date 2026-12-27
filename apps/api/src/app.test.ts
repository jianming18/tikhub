import "reflect-metadata";
import {
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { recordWebError } from "@tikhub/db";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import express, { type Request, type Response } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppModule } from "./app.module.js";
import {
  AdminIfScopeAll,
  AllowPendingConsent,
  CacheControl,
  CurrentUser,
  Public,
  RawResponse,
  RequestHeaders,
  RequireAdmin,
  RequireUser,
} from "./common/decorators.js";
import { parseBody, queryInput, readBoundedBody } from "./common/request.js";
import { securityHeadersMiddleware } from "./common/security-headers.middleware.js";
import { WebResponseAdapter } from "./common/web-response.adapter.js";

vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  recordWebError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tikhub/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tikhub/auth")>();
  const { ApiFailure, ERROR_CODES } = await import("@tikhub/shared");
  const unauthorized = () => {
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required");
  };
  return {
    ...actual,
    createAuthRuntime: () => ({
      readSession: async () => null,
      requireUser: async () => unauthorized(),
      requireAdmin: async () => unauthorized(),
      assertAuthOrigin: async () => {},
    }),
  };
});

const echoSchema = z.object({ name: z.string().min(1) });

@Controller("test")
class TestController {
  constructor(private readonly adapter: WebResponseAdapter) {}

  @Public()
  @Get("public")
  publicRoute() {
    return { value: 1 };
  }

  @Get("private")
  privateRoute() {
    return { value: 2 };
  }

  @RequireUser()
  @Get("user-only")
  userOnly() {
    return { value: 3 };
  }

  @RequireAdmin()
  @Get("admin-only")
  adminOnly() {
    return { value: 4 };
  }

  @AdminIfScopeAll()
  @Get("scope-all")
  scopeAll() {
    return { value: 5 };
  }

  @AllowPendingConsent()
  @Get("pending-consent")
  pendingConsent() {
    return { value: 6 };
  }

  @Public()
  @Get("query")
  query(@Req() req: Request) {
    return queryInput(req, z.object({ q: z.string().default("x") }));
  }

  @Public()
  @Post("bounded")
  @HttpCode(200)
  bounded(@Req() req: Request) {
    return {
      length: readBoundedBody(
        req,
        4,
        () =>
          new ApiFailure(
            ERROR_CODES.VALIDATION_ERROR,
            "Invalid form submission",
          ),
      ).byteLength,
    };
  }

  @Public()
  @Post("echo")
  @HttpCode(200)
  echo(@Req() req: Request) {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    return {
      hex: body.toString("hex"),
      contentType: req.headers["content-type"],
    };
  }

  @Public()
  @Post("parse")
  @HttpCode(200)
  parse(@Req() req: Request) {
    return parseBody(req, echoSchema);
  }

  @Public()
  @Get("failure")
  failure() {
    throw new ApiFailure(
      ERROR_CODES.RATE_LIMITED,
      "Too many report exports",
      undefined,
      { "Retry-After": "42" },
    );
  }

  @Public()
  @Get("stream")
  @RawResponse()
  stream(@Res() res: Response) {
    const web = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("part-1;"));
          controller.enqueue(new TextEncoder().encode("part-2"));
          controller.close();
        },
      }),
      {
        status: 206,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Range": "bytes 0-11/12",
          "Set-Cookie": "a=1; Path=/; HttpOnly",
        },
      },
    );
    web.headers.append("Set-Cookie", "b=2; Path=/; SameSite=Lax");
    this.adapter.sendWebResponse(res, web);
  }

  @Public()
  @Get("redirect")
  @RawResponse()
  redirect(@Res() res: Response) {
    const web = new Response(null, {
      status: 303,
      headers: {
        Location: "/accounts?account=1",
        "Set-Cookie": "s=1; Path=/; Max-Age=0",
      },
    });
    this.adapter.sendWebResponse(res, web);
  }

  @Public()
  @Get("empty")
  @RawResponse()
  empty(@Res() res: Response) {
    this.adapter.sendWebResponse(res, new Response(null, { status: 204 }));
  }

  @Public()
  @Get("csv")
  @RawResponse()
  csv(@Res() res: Response) {
    const body = "\uFEFFa,b\r\n1,2\r\n";
    this.adapter.sendWebResponse(
      res,
      new Response(body, {
        headers: { "Content-Type": "text/csv; charset=utf-8" },
      }),
    );
  }

  @Public()
  @Get("cached")
  @CacheControl("no-store")
  cached() {
    return { ok: true };
  }

  @Public()
  @Get("zod")
  zod() {
    echoSchema.parse({ name: "" });
  }

  @Public()
  @Get("boom")
  boom() {
    throw new Error("secret sql");
  }

  @Public()
  @Get("headers")
  headers(@RequestHeaders() headers: Headers, @CurrentUser() user: unknown) {
    return { host: headers.get("host"), user: user ?? null };
  }

  @Public()
  @Get("web-request")
  webRequest(@Req() req: Request) {
    const web = this.adapter.toWebRequest(req);
    return {
      url: web.url,
      host: web.headers.get("host"),
      forwardedHost: web.headers.get("x-forwarded-host"),
      method: web.method,
      aborted: web.signal.aborted,
    };
  }

  @Public()
  @Post("web-request")
  @HttpCode(200)
  async webRequestPost(@Req() req: Request) {
    const web = this.adapter.toWebRequest(req);
    const body = await web.arrayBuffer();
    return {
      method: web.method,
      aborted: web.signal.aborted,
      length: body.byteLength,
    };
  }
}

@Controller("auth")
class AuthPathController {
  @Public()
  @Get("probe")
  probe() {
    return { ok: true };
  }
}

@Controller("tour")
class TourController {
  @Public()
  @Get(":id")
  tour() {
    return { ok: true };
  }
}

@Controller("media")
class MediaProbeController {
  @Public()
  @Post("probe")
  @HttpCode(200)
  probe(@Req() req: Request) {
    return parseBody(req, z.object({ name: z.string() }));
  }
}

@Module({
  imports: [AppModule],
  controllers: [
    TestController,
    AuthPathController,
    TourController,
    MediaProbeController,
  ],
})
class TestModule {}

describe("API skeleton", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it("wraps public JSON in the success envelope with security headers", async () => {
    const res = await fetch(`${base}/api/test/public`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { value: 1 } });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
  });

  it("denies routes without @Public through the global guard", async () => {
    for (const path of [
      "private",
      "user-only",
      "admin-only",
      "scope-all",
      "pending-consent",
    ]) {
      const res = await fetch(`${base}/api/test/${path}`);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message: "A session is required",
        },
      });
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("parses query strings and enforces bounded bodies", async () => {
    const query = await fetch(`${base}/api/test/query?q=hello`);
    expect(await query.json()).toEqual({ ok: true, data: { q: "hello" } });
    const fallback = await fetch(`${base}/api/test/query`);
    expect(await fallback.json()).toEqual({ ok: true, data: { q: "x" } });

    const ok = await fetch(`${base}/api/test/bounded`, {
      method: "POST",
      body: "abcd",
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, data: { length: 4 } });

    const tooLarge = await fetch(`${base}/api/test/bounded`, {
      method: "POST",
      body: "abcde",
    });
    expect(tooLarge.status).toBe(400);
    expect(await tooLarge.json()).toEqual({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid form submission",
      },
    });
  });

  it("preserves raw request bytes", async () => {
    const bytes = Buffer.from([0x00, 0xff, 0x7b, 0x22, 0x0a, 0x80]);
    const res = await fetch(`${base}/api/test/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      data: {
        hex: bytes.toString("hex"),
        contentType: "application/octet-stream",
      },
    });
  });

  it("parses JSON through parseJsonBody and maps Zod failures", async () => {
    const ok = await fetch(`${base}/api/test/parse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "ok" }),
    });
    expect(await ok.json()).toEqual({ ok: true, data: { name: "ok" } });

    const bad = await fetch(`${base}/api/test/parse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid form submission",
        details: {
          fieldErrors: {},
          formErrors: ["Invalid input: expected object, received undefined"],
        },
      },
    });
  });

  it("rejects oversized raw bodies as validation errors", async () => {
    const res = await fetch(`${base}/api/test/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: Buffer.alloc(1024 * 1024 + 1),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid form submission",
      },
    });
  });

  it("rejects resource owner fields in media/publish bodies", async () => {
    for (const body of [
      { name: "a", userId: "other" },
      { name: "a", scope: "all" },
    ]) {
      const res = await fetch(`${base}/api/media/probe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        ok: false,
        error: {
          code: "FORBIDDEN",
          message: "Use the resource owner",
        },
      });
    }
    const ok = await fetch(`${base}/api/media/probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "a" }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, data: { name: "a" } });
  });

  it("maps ApiFailure with headers and records the web error", async () => {
    const res = await fetch(`${base}/api/test/failure`);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(await res.json()).toEqual({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: "Too many report exports",
      },
    });
    expect(vi.mocked(recordWebError)).toHaveBeenCalledWith({
      page: "api",
      code: "RATE_LIMITED",
      status: 429,
    });
  });

  it("maps ZodError thrown by a handler", async () => {
    const res = await fetch(`${base}/api/test/zod`);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message).toBe("Invalid form submission");
    expect(body.error.details.fieldErrors.name).toBeDefined();
  });

  it("hides unknown errors behind INTERNAL_ERROR", async () => {
    const res = await fetch(`${base}/api/test/boom`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "An internal error occurred",
      },
    });
  });

  it("streams standard Response bodies and multiple Set-Cookie headers", async () => {
    const res = await fetch(`${base}/api/test/stream`);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-11/12");
    expect(res.headers.getSetCookie()).toEqual([
      "a=1; Path=/; HttpOnly",
      "b=2; Path=/; SameSite=Lax",
    ]);
    expect(await res.text()).toBe("part-1;part-2");
  });

  it("sends 303 redirects without following", async () => {
    const res = await fetch(`${base}/api/test/redirect`, {
      redirect: "manual",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/accounts?account=1");
    expect(res.headers.getSetCookie()).toEqual(["s=1; Path=/; Max-Age=0"]);
    expect(await res.text()).toBe("");
  });

  it("sends empty 204 responses", async () => {
    const res = await fetch(`${base}/api/test/empty`);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("preserves CSV BOM and CRLF bytes", async () => {
    const res = await fetch(`${base}/api/test/csv`);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.equals(Buffer.from("\uFEFFa,b\r\n1,2\r\n"))).toBe(true);
  });

  it("applies tour CSP and no-referrer path headers", async () => {
    const tour = await fetch(`${base}/api/tour/abc`);
    expect(tour.headers.get("content-security-policy")).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'; base-uri 'none'",
    );
    const auth = await fetch(`${base}/api/auth/probe`);
    expect(auth.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("normalizes request headers for decorators", async () => {
    const res = await fetch(`${base}/api/test/headers`, {
      headers: { "x-forwarded-host": "app.example.test" },
    });
    expect(await res.json()).toEqual({
      ok: true,
      data: { host: "app.example.test", user: null },
    });
  });

  it("builds a standard Request with external host and raw body", async () => {
    const res = await fetch(`${base}/api/test/web-request`, {
      headers: {
        "x-forwarded-host": "app.example.test",
        "x-forwarded-proto": "https",
      },
    });
    expect(await res.json()).toEqual({
      ok: true,
      data: {
        url: "https://app.example.test/api/test/web-request",
        host: "app.example.test",
        forwardedHost: "app.example.test",
        method: "GET",
        aborted: false,
      },
    });
  });

  it("keeps the abort signal open while reading a POST body", async () => {
    const res = await fetch(`${base}/api/test/web-request`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: "hello",
    });
    expect(await res.json()).toEqual({
      ok: true,
      data: { method: "POST", aborted: false, length: 5 },
    });
  });

  it("returns NOT_FOUND envelope for unknown routes without recording", async () => {
    vi.mocked(recordWebError).mockClear();
    const res = await fetch(`${base}/api/missing`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      ok: false,
      error: { code: "NOT_FOUND", message: "Resource not found" },
    });
    expect(vi.mocked(recordWebError)).not.toHaveBeenCalled();
  });

  it("resolves the adapter through Nest DI", () => {
    expect(app.get(WebResponseAdapter)).toBeInstanceOf(WebResponseAdapter);
  });
});

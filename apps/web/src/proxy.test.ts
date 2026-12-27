import { ERROR_CODES } from "@tikhub/shared";
import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { requireAdmin } from "@/server/auth-guard";
import { ApiFailure } from "@/server/http";
import { proxy } from "./proxy";

vi.mock("@/lib/config", () => ({ mockEnabled: false, production: true }));
vi.mock("@/server/auth-guard", () => ({ requireAdmin: vi.fn() }));

it.each(["/login", "/admin"])(
  "keeps renderer and browser nonces aligned on %s",
  async (path) => {
    if (path === "/admin")
      vi.mocked(requireAdmin).mockRejectedValueOnce(
        new ApiFailure(ERROR_CODES.FORBIDDEN, "Forbidden"),
      );
    const request = new NextRequest(new URL(path, "https://example.test"), {
      headers: {
        "x-tikhub-nonce": "client",
        "content-security-policy": "script-src 'nonce-client'",
        "content-security-policy-report-only": "script-src 'nonce-client'",
      },
    });
    const { headers, status } = await proxy(request);
    expect(status).toBe(path === "/admin" ? 403 : 200);
    const nonce = headers.get("x-middleware-request-x-tikhub-nonce");
    expect(nonce).toHaveLength(24);
    const policy = headers.get("content-security-policy");
    expect(policy).toContain(`'nonce-${nonce}'`);
    expect(headers.get("x-middleware-request-content-security-policy")).toBe(
      policy,
    );
    expect(headers.get("content-security-policy-report-only")).toContain(
      policy,
    );
    expect(
      headers.has("x-middleware-request-content-security-policy-report-only"),
    ).toBe(false);
    expect(headers.has("x-tikhub-nonce")).toBe(false);
  },
);

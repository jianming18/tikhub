import { domainConfig } from "@tikhub/shared/server";
import { describe, expect, it } from "vitest";
import { pagePolicies, securityHeaders } from "./security-headers.mjs";

describe("response security policies", () => {
  it("enforces embedding restrictions while observing script and storage sources", () => {
    const [global, publicTour, adminTour, ...sensitive] = securityHeaders;
    expect(global.source).toBe("/:path*");
    const headers = Object.fromEntries(
      global.headers.map(({ key, value }) => [key, value]),
    );
    expect(headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "Content-Security-Policy":
        "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    });
    expect(headers).not.toHaveProperty("Strict-Transport-Security");
    expect([publicTour.source, adminTour.source]).toEqual([
      "/api/tour/:id",
      "/api/admin/tour/:id",
    ]);
    for (const route of [publicTour, adminTour])
      expect(route.headers).toEqual([
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'none'; sandbox; frame-ancestors 'none'; base-uri 'none'",
        },
      ]);
    expect(sensitive.map(({ source }) => source)).toEqual([
      "/setup",
      "/forgot-password",
      "/api/setup/:path*",
      "/api/auth/:path*",
      "/api/accounts/oauth/:path*",
    ]);
    for (const route of sensitive)
      expect(route.headers).toEqual([
        { key: "Referrer-Policy", value: "no-referrer" },
      ]);
  });

  it("uses a fresh nonce and keeps storage restrictions in observation", () => {
    const { nonce, policy, observation } = pagePolicies();
    expect(nonce).toMatch(/^[a-zA-Z0-9+/]{24}$/);
    expect(pagePolicies().nonce).not.toBe(nonce);
    expect(policy.split("; ")).toContain(`script-src 'self' 'nonce-${nonce}'`);
    expect(policy).not.toContain("unsafe-");
    expect(policy).not.toContain("connect-src");
    expect(observation).toContain(policy);
    expect(observation).toContain(
      "connect-src 'self' https://*.r2.cloudflarestorage.com",
    );
    expect(observation).toContain(
      "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
    );
    expect(observation).not.toContain("report-uri");
  });

  it("only sets HSTS on the bound HTTPS site", () => {
    const { bootstrap, site } = domainConfig(
      "site.example",
      "localhost",
      "http://caddy:2019",
    ).apps.http.servers;
    if (!bootstrap) throw new Error("Missing bootstrap");
    expect(bootstrap.listen).toEqual([":80"]);
    expect(JSON.stringify(bootstrap)).not.toContain(
      "Strict-Transport-Security",
    );
    const closed = domainConfig(
      "site.example",
      "localhost",
      "http://caddy:2019",
      true,
    );
    expect(closed.apps.http.servers).toEqual({ site });
    expect(
      domainConfig("site.example", "SITE.EXAMPLE", "http://caddy:2019", true)
        .apps.http.servers.site,
    ).toEqual(site);
    expect(site.listen).toEqual([":443"]);
    expect(site.routes[0].handle).toEqual([
      {
        handler: "headers",
        response: { set: { "Strict-Transport-Security": ["max-age=86400"] } },
      },
      ...bootstrap.routes[0].handle,
    ]);
  });
});

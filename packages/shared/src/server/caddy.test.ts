import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { domainConfig } from "./caddy.js";

const caddyfile = readFileSync(
  new URL("../../../../deploy/Caddyfile", import.meta.url),
  "utf8",
);

const proxy = (dial: string) => ({
  handler: "reverse_proxy",
  headers: {
    request: {
      delete: ["Accept-Encoding"],
      set: { "X-Tikhub-Client-IP": ["{http.request.remote.host}"] },
    },
  },
  transport: { protocol: "http", compression: false },
  upstreams: [{ dial }],
});

const proxyHandlers = [
  {
    handler: "encode",
    encodings: { zstd: {}, gzip: {} },
    prefer: ["zstd", "gzip"],
  },
  {
    handler: "subroute",
    routes: [
      { match: [{ path: ["/api", "/api/*"] }], handle: [proxy("api:3001")] },
      { handle: [proxy("web:3000")] },
    ],
  },
];

describe("domain config", () => {
  it("routes /api and /api/* directly to the API service and the rest to Web", () => {
    const { bootstrap, site } = domainConfig(
      "site.example",
      "localhost",
      "http://caddy:2019",
    ).apps.http.servers;
    if (!bootstrap) throw new Error("Missing bootstrap");
    expect(bootstrap.routes[0].handle).toEqual(proxyHandlers);
    expect(site.routes[0].handle).toEqual([
      {
        handler: "headers",
        response: { set: { "Strict-Transport-Security": ["max-age=86400"] } },
      },
      ...proxyHandlers,
    ]);
  });

  it("closes the bootstrap server once the domain differs", () => {
    const closed = domainConfig(
      "site.example",
      "localhost",
      "http://caddy:2019",
      true,
    );
    expect(closed.apps.http.servers).toEqual({
      site: domainConfig(
        "site.example",
        "SITE.EXAMPLE",
        "http://caddy:2019",
        true,
      ).apps.http.servers.site,
    });
  });

  it("keeps the bootstrap Caddyfile in sync with the generated domain config", () => {
    expect(caddyfile).toContain("encode zstd gzip");
    expect(caddyfile).toContain("@api path /api /api/*");
    expect(caddyfile).toContain("handle @api {");
    expect(caddyfile).toContain("reverse_proxy api:3001 {");
    expect(caddyfile).toContain("reverse_proxy web:3000 {");
    expect(caddyfile.match(/reverse_proxy /g)).toHaveLength(2);
    expect(caddyfile.match(/header_up X-Tikhub-Client-IP/g)).toHaveLength(2);
    expect(caddyfile.match(/header_up -Accept-Encoding/g)).toHaveLength(2);
  });
});

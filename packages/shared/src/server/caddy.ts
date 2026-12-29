// Node fetch sends Sec-Fetch-Mode. Caddy validates Origin on these requests,
// so use the configured Admin API origin, never an incoming browser header.
export function caddyRequest(
  url: URL,
  timeoutMs: number,
  headers: Record<string, string> = {},
): RequestInit {
  return {
    headers: { ...headers, origin: url.origin },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  };
}

const encode = {
  handler: "encode",
  encodings: { zstd: {}, gzip: {} },
  prefer: ["zstd", "gzip"],
};

function proxy(dial: string) {
  return {
    handler: "reverse_proxy",
    headers: {
      request: {
        delete: ["Accept-Encoding"],
        set: { "X-Tikhub-Client-IP": ["{http.request.remote.host}"] },
      },
    },
    transport: { protocol: "http", compression: false },
    upstreams: [{ dial }],
  };
}

const proxyHandlers = [
  encode,
  {
    handler: "subroute",
    routes: [
      { match: [{ path: ["/api", "/api/*"] }], handle: [proxy("api:3001")] },
      { handle: [proxy("web:3000")] },
    ],
  },
];

export function domainConfig(
  domain: string,
  bootstrapHost: string,
  adminOrigin: string,
  closeBootstrap = false,
) {
  return {
    admin: { listen: ":2019", origins: [adminOrigin] },
    apps: {
      http: {
        metrics: {},
        servers: {
          ...(closeBootstrap &&
          domain.toLowerCase() !== bootstrapHost.toLowerCase()
            ? {}
            : {
                bootstrap: {
                  listen: [":80"],
                  routes: [
                    {
                      match: [{ host: [bootstrapHost] }],
                      handle: proxyHandlers,
                    },
                  ],
                },
              }),
          site: {
            listen: [":443"],
            routes: [
              {
                match: [{ host: [domain] }],
                handle: [
                  {
                    handler: "headers",
                    response: {
                      set: { "Strict-Transport-Security": ["max-age=86400"] },
                    },
                  },
                  ...proxyHandlers,
                ],
              },
            ],
          },
        },
      },
    },
  };
}

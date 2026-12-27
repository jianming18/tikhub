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

export function domainConfig(
  domain: string,
  bootstrapHost: string,
  adminOrigin: string,
  closeBootstrap = false,
) {
  const proxy = {
    handle: [
      {
        handler: "encode",
        encodings: { zstd: {}, gzip: {} },
        prefer: ["zstd", "gzip"],
      },
      {
        handler: "reverse_proxy",
        headers: {
          request: {
            delete: ["Accept-Encoding"],
            set: { "X-Tikhub-Client-IP": ["{http.request.remote.host}"] },
          },
        },
        transport: { protocol: "http", compression: false },
        upstreams: [{ dial: "web:3000" }],
      },
    ],
  };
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
                      ...proxy,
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
                  ...proxy.handle,
                ],
              },
            ],
          },
        },
      },
    },
  };
}

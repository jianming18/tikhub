import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const apiInternalUrl = (
  process.env.API_INTERNAL_URL ??
  (process.env.NODE_ENV === "development"
    ? "http://127.0.0.1:3001"
    : "http://api:3001")
).replace(/\/$/, "");
const config: NextConfig = {
  agentRules: false,
  allowedDevOrigins: [
    "19935-agrjhelpei6alss4xasvy73rty.instabox.tech",
    "127.0.0.1",
    "localhost",
  ],
  serverExternalPackages: [
    "@tikhub/redis",
    "@tikhub/shared",
    "@tikhub/db",
    "@tikhub/accounts",
    "@tikhub/platforms",
    "@tikhub/auth",
    "@tikhub/storage",
    "@tikhub/ai",
  ],
  logging: {
    incomingRequests: {
      ignore: [
        /^\/api\/accounts\/oauth(?:\/|\?|$)/,
        /^\/(?:setup|forgot-password)(?:\?|$)/,
        /^\/api\/setup(?:\/|\?|$)/,
        /^\/api\/auth(?:\/|\?|$)/,
        /^\/api\/admin\/storage\/files\/[^/]+\/preview(?:\?|$)/,
      ],
    },
  },
  poweredByHeader: false,
  async headers() {
    const { securityHeaders } = await import(
      "./src/server/security-headers.mjs"
    );
    return securityHeaders;
  },
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [],
      fallback: [
        {
          source: "/api/:path*",
          destination: `${apiInternalUrl}/api/:path*`,
        },
      ],
    };
  },
  experimental: {
    agentUpgrade: false,
    authInterrupts: true,
    proxyTimeout: 90_000,
    proxyClientMaxBodySize: "20mb",
  },
};

export default withNextIntl(config);

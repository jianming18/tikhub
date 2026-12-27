import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { securityHeaders } from "./src/server/security-headers.mjs";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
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
    "@tikhub/platforms",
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
    return securityHeaders;
  },
  experimental: { agentUpgrade: false, authInterrupts: true },
};

export default withNextIntl(config);

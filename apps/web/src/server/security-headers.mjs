import { randomBytes } from "node:crypto";

const enforced = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

// The local report group has no endpoint. Never send signed URLs to a collector.
export function pagePolicies() {
  const nonce = randomBytes(18).toString("base64");
  const script = `script-src 'self' 'nonce-${nonce}'`;
  const storage = "https://*.r2.cloudflarestorage.com";
  const policy = [
    enforced,
    script,
    "frame-src 'none'",
    "worker-src 'self' blob:",
  ].join("; ");
  return {
    nonce,
    policy,
    observation: [
      policy,
      "default-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      `media-src 'self' blob: ${storage}`,
      `connect-src 'self' ${storage}`,
      "font-src 'self'",
      "report-to tikhub-local",
    ].join("; "),
  };
}

export const securityHeaders = [
  {
    source: "/((?!api(?:/|$)).*)",
    headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      },
      { key: "Content-Security-Policy", value: enforced },
    ],
  },
  // Next.js applies later matches last, including on error responses.
  ...["/setup", "/forgot-password"].map((source) => ({
    source,
    headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
  })),
];

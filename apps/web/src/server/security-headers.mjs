import { randomBytes } from "node:crypto";
import { globalSecurityHeaders } from "@tikhub/shared";

const enforced = globalSecurityHeaders["Content-Security-Policy"];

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
    headers: Object.entries(globalSecurityHeaders).map(([key, value]) => ({
      key,
      value,
    })),
  },
  // Next.js applies later matches last, including on error responses.
  ...["/setup", "/forgot-password"].map((source) => ({
    source,
    headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
  })),
];

export const enforcedCsp =
  "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

export const globalSecurityHeaders = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Content-Security-Policy": enforcedCsp,
} as const;

export const tourPolicy =
  "default-src 'none'; sandbox; frame-ancestors 'none'; base-uri 'none'";

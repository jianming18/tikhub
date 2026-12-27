import { tourPolicy } from "@tikhub/shared";
import type { NextFunction, Request, Response } from "express";

const globalHeaders = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Content-Security-Policy":
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
};

function applySecurityHeaders(res: Response, pathname: string) {
  for (const [key, value] of Object.entries(globalHeaders)) {
    res.setHeader(key, value);
  }
  if (/^\/api\/(?:admin\/)?tour\/[^/]+$/.test(pathname)) {
    res.setHeader("Content-Security-Policy", tourPolicy);
  }
  if (/^\/api\/(?:setup|auth|accounts\/oauth)(?:\/|$)/.test(pathname)) {
    res.setHeader("Referrer-Policy", "no-referrer");
  }
}

export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const pathname = new URL(req.originalUrl, "http://internal").pathname;
  applySecurityHeaders(res, pathname);
  next();
}

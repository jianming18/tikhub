import { globalSecurityHeaders, tourPolicy } from "@tikhub/shared";
import type { NextFunction, Request, Response } from "express";

function applySecurityHeaders(res: Response, pathname: string) {
  for (const [key, value] of Object.entries(globalSecurityHeaders)) {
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

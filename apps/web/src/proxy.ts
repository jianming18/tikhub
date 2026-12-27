import { ERROR_CODES } from "@tikhub/shared";
import { type NextRequest, NextResponse } from "next/server";
import { mockEnabled, production } from "@/lib/config";
import { requireAdmin } from "@/server/auth-guard";
import { ApiFailure } from "@/server/http";
import { pagePolicies } from "@/server/security-headers.mjs";

export async function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(
    "x-tikhub-next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  // Next.js reads the request CSP to nonce framework and streamed scripts.
  // Replace client-supplied values before rendering, including forbidden pages.
  requestHeaders.delete("x-tikhub-nonce");
  requestHeaders.delete("content-security-policy");
  requestHeaders.delete("content-security-policy-report-only");
  const responseHeaders = new Headers();
  if (production) {
    const { nonce, policy, observation } = pagePolicies();
    requestHeaders.set("x-tikhub-nonce", nonce);
    requestHeaders.set("Content-Security-Policy", policy);
    responseHeaders.set("Content-Security-Policy", policy);
    responseHeaders.set("Content-Security-Policy-Report-Only", observation);
  }
  let status: number | undefined;
  if (!mockEnabled && request.nextUrl.pathname === "/admin") {
    try {
      await requireAdmin(request.headers);
    } catch (error) {
      // Set the response status before the workspace begins streaming its localized forbidden view.
      if (error instanceof ApiFailure && error.code === ERROR_CODES.FORBIDDEN)
        status = 403;
    }
  }
  return NextResponse.next({
    status,
    headers: responseHeaders,
    request: { headers: requestHeaders },
  });
}

export const config = {
  matcher: ["/((?!api(?:/|$)|_next(?:/|$)|icon[.]svg$|favicon[.]ico$).*)"],
};

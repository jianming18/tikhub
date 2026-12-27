import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ApiFailure,
  ERROR_CODES,
  type ProfileUser,
  userRoleSchema,
} from "@tikhub/shared";
import type { Request } from "express";
import { SessionService } from "../modules/auth/session.service.js";
import {
  ADMIN_IF_SCOPE_ALL_KEY,
  ALLOW_PENDING_CONSENT_KEY,
  IS_PUBLIC_KEY,
  REQUIRE_ADMIN_KEY,
} from "./decorators.js";
import { WebResponseAdapter } from "./web-response.adapter.js";

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly adapter: WebResponseAdapter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets))
      return true;
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: ProfileUser }>();
    const headers = this.adapter.toHeaders(request);
    const url = new URL(request.originalUrl, "http://internal");
    const admin = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_ADMIN_KEY,
      targets,
    );
    const adminIfScopeAll = this.reflector.getAllAndOverride<boolean>(
      ADMIN_IF_SCOPE_ALL_KEY,
      targets,
    );
    const allowPendingConsent = this.reflector.getAllAndOverride<boolean>(
      ALLOW_PENDING_CONSENT_KEY,
      targets,
    );
    const scopeAll =
      Boolean(adminIfScopeAll) &&
      url.searchParams.getAll("scope").includes("all");
    if (admin || scopeAll) {
      const user = await this.sessions.requireAdmin(headers);
      if (request.method !== "GET")
        await this.sessions.assertAuthOriginHeaders(headers);
      request.user = user;
      return true;
    }
    const user = await this.sessions.requireUser(headers, {
      authorize: async (_user, consentRequired) => {
        if (request.method !== "GET" && request.method !== "HEAD")
          await this.sessions.assertAuthOriginHeaders(headers);
        if (consentRequired && !allowPendingConsent)
          throw new ApiFailure(
            ERROR_CODES.POLICY_CONSENT_REQUIRED,
            "Review the current policies",
          );
      },
    });
    if (
      user.role !== userRoleSchema.enum.admin &&
      /^\/api\/(media|publish)(\/|$)/.test(url.pathname) &&
      (url.searchParams.getAll("scope").includes("all") ||
        url.searchParams.has("userId") ||
        url.searchParams.has("ownerId"))
    )
      throw new ApiFailure(
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    request.user = user;
    return true;
  }
}

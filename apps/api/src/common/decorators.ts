import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from "@nestjs/common";
import type { ProfileUser } from "@tikhub/shared";
import type { Request } from "express";
import { normalizedHeaders } from "./request.js";

export const IS_PUBLIC_KEY = "tikhub:public";
const REQUIRE_USER_KEY = "tikhub:require-user";
export const REQUIRE_ADMIN_KEY = "tikhub:require-admin";
export const ADMIN_IF_SCOPE_ALL_KEY = "tikhub:admin-if-scope-all";
export const ALLOW_PENDING_CONSENT_KEY = "tikhub:allow-pending-consent";
export const RAW_RESPONSE_KEY = "tikhub:raw-response";
export const CACHE_CONTROL_KEY = "tikhub:cache-control";

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequireUser = () => SetMetadata(REQUIRE_USER_KEY, true);
export const RequireAdmin = () => SetMetadata(REQUIRE_ADMIN_KEY, true);
export const AdminIfScopeAll = () => SetMetadata(ADMIN_IF_SCOPE_ALL_KEY, true);
export const AllowPendingConsent = () =>
  SetMetadata(ALLOW_PENDING_CONSENT_KEY, true);
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
export const CacheControl = (value: string) =>
  SetMetadata(CACHE_CONTROL_KEY, value);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: ProfileUser }>();
    return request.user;
  },
);

export const RequestHeaders = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<Request>();
    return normalizedHeaders(request);
  },
);

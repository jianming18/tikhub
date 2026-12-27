import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC_KEY = "tikhub:public";
const REQUIRE_USER_KEY = "tikhub:require-user";
const REQUIRE_ADMIN_KEY = "tikhub:require-admin";
const ADMIN_IF_SCOPE_ALL_KEY = "tikhub:admin-if-scope-all";
const ALLOW_PENDING_CONSENT_KEY = "tikhub:allow-pending-consent";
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

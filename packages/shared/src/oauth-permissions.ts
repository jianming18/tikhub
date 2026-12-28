import type { Platform } from "./enums.js";
import { youtubeAnalyticsScope } from "./insights.js";
import { uploadScopes } from "./publish-rules.js";

export function oauthCallbackPath(platform: Platform) {
  return `/api/accounts/oauth/${platform}/callback`;
}

export const oauthPermissions = {
  tiktok: {
    identity: "user.info.basic",
    profile: "user.info.profile",
    stats: "user.info.stats",
    publish: uploadScopes.tiktok,
    videos: "video.list",
  },
  youtube: {
    channel: "https://www.googleapis.com/auth/youtube.readonly",
    upload: uploadScopes.youtube,
    reports: youtubeAnalyticsScope,
  },
} as const satisfies Record<Platform, Record<string, string>>;

export function permissionReport(
  platform: Platform,
  granted: readonly string[] | null,
) {
  const scopes = granted === null ? null : new Set(granted);
  const permissions = Object.entries(oauthPermissions[platform]).map(
    ([key, scope]) => ({
      key,
      scope,
      granted: scopes?.has(scope) ?? null,
    }),
  );
  const requested = new Set<string>(Object.values(oauthPermissions[platform]));
  return {
    permissions,
    missing: permissions.filter((item) => item.granted === false),
    additional: scopes
      ? Array.from(scopes).filter((scope) => !requested.has(scope))
      : [],
    known: scopes !== null,
  };
}

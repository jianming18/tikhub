import { describe, expect, it } from "vitest";
import { platformSchema } from "./enums.js";
import {
  oauthCallbackPath,
  oauthPermissions,
  permissionReport,
} from "./oauth-permissions.js";
import { canUpload } from "./publish-rules.js";

describe.each(platformSchema.options)("%s scope comparison", (platform) => {
  const requested = Object.values(oauthPermissions[platform]);
  it("distinguishes unknown and empty grants", () => {
    const unknown = permissionReport(platform, null);
    expect(unknown.known).toBe(false);
    expect(unknown.permissions.every((item) => item.granted === null)).toBe(
      true,
    );
    expect(unknown.missing).toEqual([]);
    expect(permissionReport(platform, []).missing).toHaveLength(
      requested.length,
    );
  });
  it("does not mistake additional or duplicate scopes for an exact grant", () => {
    const [first, ...rest] = requested;
    const extra = `${first}.extra`;
    const partial = permissionReport(platform, [...rest, extra, extra]);
    expect(partial.additional).toEqual([extra]);
    expect(partial.missing.map((item) => item.scope)).toEqual([first]);
    expect(permissionReport(platform, requested).missing).toEqual([]);
  });
});
it("does not require analytics for YouTube upload", () => {
  const platform = platformSchema.enum.youtube;
  const { channel, upload, reports } = oauthPermissions.youtube;
  expect(permissionReport(platform, [channel, upload]).missing[0].scope).toBe(
    reports,
  );
  expect(canUpload(platform, [channel, upload])).toBe(true);
  expect(canUpload(platform, [channel, reports])).toBe(false);
});

it("builds the platform OAuth callback path consistently", () => {
  expect(oauthCallbackPath(platformSchema.enum.tiktok)).toBe(
    "/api/accounts/oauth/tiktok/callback",
  );
  expect(oauthCallbackPath(platformSchema.enum.youtube)).toBe(
    "/api/accounts/oauth/youtube/callback",
  );
});

import {
  httpUrlSchema,
  oauthPermissions,
  platformEndpointSchema,
} from "@tikhub/shared";
import { z } from "zod";
import {
  assertPlatformSuccess,
  exchangeToken,
  optionalMetric,
  type PlatformAdapter,
  platformJson,
} from "./oauth.js";

const responseSchema = z.object({
  error: z.object({ code: z.literal("ok") }),
  data: z.object({
    user: z.object({
      open_id: z.string().min(1),
      display_name: z.string(),
      username: z.string().optional(),
      avatar_url: httpUrlSchema.nullish().catch(null),
      avatar_url_100: httpUrlSchema.nullish().catch(null),
      avatar_large_url: httpUrlSchema.nullish().catch(null),
      bio_description: z.string().optional(),
      profile_deep_link: httpUrlSchema.nullish().catch(null),
      is_verified: z.boolean().optional(),
      following_count: optionalMetric,
      follower_count: optionalMetric,
      likes_count: optionalMetric,
      video_count: optionalMetric,
    }),
  }),
});

export const tiktok: PlatformAdapter = {
  authorize(client, state) {
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
    url.search = new URLSearchParams({
      client_key: client.clientId,
      response_type: "code",
      redirect_uri: client.redirectUri,
      state,
      scope: Object.values(oauthPermissions.tiktok).join(","),
    }).toString();
    return url;
  },
  // Web Login Kit uses the client secret. TikTok documents PKCE for mobile and desktop clients.
  exchange(client, code) {
    return exchangeToken("https://open.tiktokapis.com/v2/oauth/token/", {
      client_key: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
      code,
    });
  },
  refresh(client, token) {
    return exchangeToken("https://open.tiktokapis.com/v2/oauth/token/", {
      client_key: client.clientId,
      client_secret: client.clientSecret,
      grant_type: "refresh_token",
      refresh_token: token,
    });
  },
  async identity(accessToken, _accountId, scopes, signal) {
    const url = new URL("https://open.tiktokapis.com/v2/user/info/");
    const fields = [
      "open_id",
      "display_name",
      "avatar_url",
      "avatar_url_100",
      "avatar_large_url",
    ];
    if (!scopes || scopes.includes("user.info.profile"))
      fields.push(
        "username",
        "bio_description",
        "profile_deep_link",
        "is_verified",
      );
    if (!scopes || scopes.includes("user.info.stats"))
      fields.push(
        "follower_count",
        "following_count",
        "likes_count",
        "video_count",
      );
    url.searchParams.set("fields", fields.join(","));
    const body = await platformJson(platformEndpointSchema.enum.identity, url, {
      signal,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assertPlatformSuccess(body);
    const {
      data: { user },
    } = responseSchema.parse(body);
    return {
      platformAccountId: user.open_id,
      platformProfile: {
        avatarSmall: user.avatar_url_100 ?? undefined,
        avatarLarge: user.avatar_large_url ?? undefined,
        biography: user.bio_description,
        profileUrl: user.profile_deep_link ?? undefined,
        verified: user.is_verified,
        followingCount: user.following_count ?? undefined,
      },
      username: user.username ?? user.display_name,
      displayName: user.display_name,
      avatarUrl: user.avatar_url ?? null,
      followerCount: user.follower_count ?? null,
      totalViews: null,
      totalLikes: user.likes_count ?? null,
      videoCount: user.video_count ?? null,
    };
  },
};

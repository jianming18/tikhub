import {
  httpUrlSchema,
  oauthPermissions,
  platformEndpointSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { dataApi, googleResult } from "./google-client.js";
import {
  exchangeToken,
  type PlatformAdapter,
  PlatformRequestError,
  platformJson,
} from "./oauth.js";

const metric = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().nonnegative())
  .nullish()
  .catch(null);
const channelList = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        contentDetails: z
          .object({
            relatedPlaylists: z.object({ uploads: z.string().min(1) }),
          })
          .optional(),
        snippet: z.object({
          title: z.string(),
          description: z.string().optional(),
          customUrl: z.string().optional(),
          thumbnails: z
            .object({
              default: z
                .object({ url: httpUrlSchema.nullable().catch(null) })
                .optional(),
            })
            .optional(),
        }),
        statistics: z
          .object({
            subscriberCount: metric,
            viewCount: metric,
            videoCount: metric,
          })
          .optional(),
      }),
    )
    .optional(),
});

export const youtube: PlatformAdapter = {
  authorize(client, state, challenge) {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: client.clientId,
      response_type: "code",
      redirect_uri: client.redirectUri,
      state,
      scope: Object.values(oauthPermissions.youtube).join(" "),
      access_type: "offline",
      prompt: "consent",
      code_challenge_method: "S256",
      code_challenge: challenge,
    }).toString();
    return url;
  },
  exchange(client, code, verifier) {
    return exchangeToken("https://oauth2.googleapis.com/token", {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
      code,
      code_verifier: verifier,
    });
  },
  refresh(client, token) {
    return exchangeToken("https://oauth2.googleapis.com/token", {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      grant_type: "refresh_token",
      refresh_token: token,
    });
  },
  async identity(accessToken, accountId, _scopes, signal) {
    const { items } = channelList.parse(
      await googleResult(
        platformEndpointSchema.enum.identity,
        accessToken,
        signal,
        (options) =>
          dataApi.channels.list(
            {
              part: ["snippet", "statistics", "contentDetails"],
              mine: true,
              maxResults: 50,
            },
            options,
          ),
      ),
    );
    const channel = accountId
      ? items?.find(({ id }) => id === accountId)
      : items?.[0];
    if (!channel) throw new Error("Authorized YouTube channel was not found");
    return {
      platformAccountId: channel.id,
      platformProfile: {
        biography: channel.snippet.description,
        profileUrl: `https://www.youtube.com/channel/${encodeURIComponent(channel.id)}`,
        uploadsPlaylist: channel.contentDetails?.relatedPlaylists.uploads,
      },
      username: channel.snippet.customUrl ?? channel.snippet.title,
      displayName: channel.snippet.title,
      avatarUrl: channel.snippet.thumbnails?.default?.url ?? null,
      followerCount: channel.statistics?.subscriberCount ?? null,
      totalViews: channel.statistics?.viewCount ?? null,
      totalLikes: null,
      videoCount: channel.statistics?.videoCount ?? null,
    };
  },
};

// A refresh token may already be invalid after a previous request lost its response.
export async function revokeYoutubeToken(token: string, signal?: AbortSignal) {
  if (!token) throw new Error("Missing revocation credential");
  try {
    await platformJson(
      platformEndpointSchema.enum.oauth_token,
      "https://oauth2.googleapis.com/revoke",
      {
        method: "POST",
        body: new URLSearchParams({ token }),
        signal: AbortSignal.any([
          AbortSignal.timeout(6000),
          ...(signal ? [signal] : []),
        ]),
      },
      async () => undefined,
    );
  } catch (error) {
    if (
      error instanceof PlatformRequestError &&
      error.status === 400 &&
      error.code === "invalid_token"
    )
      return;
    throw error;
  }
}

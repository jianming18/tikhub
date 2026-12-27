import {
  type PlatformSample,
  platformEndpointSchema,
  platformOutcomeSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { z } from "zod";
import { measuredRequest } from "./traffic.js";

type OAuthClient = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};
type Identity = Pick<
  SocialAccount,
  | "platformProfile"
  | "platformAccountId"
  | "username"
  | "displayName"
  | "avatarUrl"
  | "followerCount"
  | "totalViews"
  | "totalLikes"
  | "videoCount"
>;
type Tokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  grantedScopes: string[] | null;
};

export type PlatformAdapter = {
  authorize: (client: OAuthClient, state: string, challenge: string) => URL;
  exchange: (
    client: OAuthClient,
    code: string,
    verifier: string,
  ) => Promise<Tokens>;
  refresh: (
    client: Omit<OAuthClient, "redirectUri">,
    token: string,
  ) => Promise<Tokens>;
  identity: (
    accessToken: string,
    accountId?: string,
    scopes?: string[] | null,
    signal?: AbortSignal,
  ) => Promise<Identity>;
};

export class PlatformRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super("Platform rejected the request");
  }
}

export async function platformJson(
  endpoint: PlatformSample["endpoint"],
  url: string | URL,
  init: RequestInit,
  read: (response: Response) => Promise<unknown> = (response) =>
    response.json(),
) {
  const request = measuredRequest(endpoint);
  const response = await request.send(url, {
    ...init,
    redirect: "error",
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(12_000)])
      : AbortSignal.timeout(12_000),
  });
  const body: unknown = response.ok
    ? await read(response)
    : await response.json().catch(() => undefined);
  const code = upstreamError(body);
  const outcomes = platformOutcomeSchema.enum;
  if (response.status === 429 || code === "rate_limit_exceeded")
    request.classify(outcomes.limited);
  else if (
    code &&
    [
      "access_token_invalid",
      "scope_not_authorized",
      "invalid_grant",
      "invalid_token",
      "invalid_client",
    ].includes(code)
  )
    request.classify(outcomes.auth_error);
  else if (response.ok && code && code !== "ok")
    request.classify(
      code === "internal_error" ? outcomes.upstream : outcomes.rejected,
    );
  if (!response.ok) throw new PlatformRequestError(response.status, code);
  if (
    endpoint === "oauth_token" &&
    body !== undefined &&
    (!code || code === "ok") &&
    !tokenSchema.safeParse(body).success
  )
    request.classify(outcomes.auth_error);
  return body;
}

function upstreamError(body: unknown) {
  const parsed = z
    .object({
      error: z.union([z.string(), z.object({ code: z.string() })]).optional(),
    })
    .safeParse(body);
  const error = parsed.success ? parsed.data.error : undefined;
  return typeof error === "string" ? error : error?.code;
}

export function assertPlatformSuccess(body: unknown) {
  const code = upstreamError(body);
  if (!code || code === "ok") return;
  const status =
    code === "internal_error"
      ? 500
      : code === "rate_limit_exceeded"
        ? 429
        : 400;
  throw new PlatformRequestError(status, code);
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.int().positive(),
  scope: z.string().optional(),
});

export async function exchangeToken(
  url: string,
  values: Record<string, string>,
): Promise<Tokens> {
  const body = await platformJson(
    platformEndpointSchema.enum.oauth_token,
    url,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        ...values,
      }),
    },
    async (response) => {
      try {
        return await response.json();
      } catch {
        return null;
      }
    },
  );
  assertPlatformSuccess(body);
  const data = tokenSchema.parse(body);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresIn: data.expires_in,
    grantedScopes: data.scope
      ? [...new Set(data.scope.split(/[ ,]+/).filter(Boolean))]
      : null,
  };
}

export const optionalMetric = z.int().nonnegative().nullish().catch(null);

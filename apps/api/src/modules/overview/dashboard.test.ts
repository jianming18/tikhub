import {
  ApiFailure,
  ERROR_CODES,
  platformSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { platformService, platformServices } from "./dashboard.js";

const checkSavedPlatform = vi.hoisted(() => vi.fn());
vi.mock("@tikhub/accounts", () => ({ checkSavedPlatform }));

it("only counts active unpaused accounts by platform", () => {
  const { active, reauth_required, disconnected } =
    socialAccountStatusSchema.enum;
  const { youtube, tiktok } = platformSchema.enum;
  const base = {
    platform: youtube,
    status: active,
  };
  const result = platformService(
    [
      base,
      base,
      { ...base, paused: true },
      { ...base, status: reauth_required },
      { ...base, status: disconnected },
      { ...base, platform: tiktok },
    ],
    youtube,
    true,
  );
  expect(result).toEqual({
    configured: true,
    active: 2,
  });
});

it("marks platforms without saved credentials as unconfigured and rethrows other failures", async () => {
  const { youtube, tiktok } = platformSchema.enum;
  const accounts = [
    {
      platform: youtube,
      status: socialAccountStatusSchema.enum.active,
      paused: false,
    },
  ];
  const deps = {
    db: {} as never,
    master: "fixture",
    siteOrigin: async () => "http://127.0.0.1:3000",
  };
  checkSavedPlatform.mockResolvedValue(null);
  await expect(platformServices(deps, accounts)).resolves.toEqual({
    [tiktok]: { configured: true, active: 0 },
    [youtube]: { configured: true, active: 1 },
  });
  checkSavedPlatform.mockRejectedValue(
    new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Platform OAuth credentials are missing",
    ),
  );
  await expect(platformServices(deps, accounts)).resolves.toEqual({
    [tiktok]: { configured: false, active: 0 },
    [youtube]: { configured: false, active: 1 },
  });
  checkSavedPlatform.mockRejectedValue(
    new ApiFailure(
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform OAuth credentials could not be decrypted",
    ),
  );
  await expect(platformServices(deps, accounts)).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "Platform OAuth credentials could not be decrypted",
  });
  checkSavedPlatform.mockRejectedValue(new Error("unexpected"));
  await expect(platformServices(deps, accounts)).rejects.toThrow("unexpected");
});

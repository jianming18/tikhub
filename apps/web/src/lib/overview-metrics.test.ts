import { platformSchema, socialAccountStatusSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { platformService } from "./overview-metrics";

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

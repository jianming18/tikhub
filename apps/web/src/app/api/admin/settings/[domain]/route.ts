import {
  aiSettingsInputSchema,
  platformSchema,
  platformSettingsInputSchema,
  publicContactSchema,
  registrationSettingsSchema,
  runtimeSettingsInputSchema,
  adminSettingInputs as settingInputs,
  siteAvailabilityWriteSchema,
  siteSettingsSchema,
  smtpSettingsInputSchema,
} from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import {
  saveAiSettings,
  saveMockSiteAvailability,
  savePlatformSettings,
  savePublicContact,
  saveRegistrationSettings,
  saveRuntimeSettings,
  saveSite,
  saveSmtpSettings,
} from "@/mocks/admin-settings";
import {
  mockAdminMutation,
  mockAdminRole,
  withMockSession,
} from "@/mocks/route";
import { notFound } from "@/mocks/workspace";
import { adminRoute, found } from "@/server/admin/route";
import { saveSettings } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

const updates: Record<string, (request: Request) => Promise<Response>> = {
  site_availability: mockAdminMutation(
    siteAvailabilityWriteSchema,
    saveMockSiteAvailability,
  ),
  site: mockAdminMutation(siteSettingsSchema, saveSite),
  public_contact: mockAdminMutation(publicContactSchema, savePublicContact),
  platform_tiktok: mockAdminMutation(
    platformSettingsInputSchema,
    (actor, input) =>
      savePlatformSettings(actor, platformSchema.enum.tiktok, input),
  ),
  platform_youtube: mockAdminMutation(
    platformSettingsInputSchema,
    (actor, input) =>
      savePlatformSettings(actor, platformSchema.enum.youtube, input),
  ),
  ai: mockAdminMutation(aiSettingsInputSchema, saveAiSettings),
  smtp: mockAdminMutation(smtpSettingsInputSchema, saveSmtpSettings),
  auth: mockAdminMutation(registrationSettingsSchema, saveRegistrationSettings),
  runtime: mockAdminMutation(runtimeSettingsInputSchema, saveRuntimeSettings),
};

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ domain: string }> },
) {
  const { domain } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) => {
      const key = found(
        Object.hasOwn(settingInputs, domain)
          ? (domain as keyof typeof settingInputs)
          : undefined,
      );
      return saveSettings(
        key,
        await parseJsonBody(request, settingInputs[key]),
        admin.id,
      );
    });
  return Object.hasOwn(updates, domain)
    ? updates[domain](request)
    : withMockSession(notFound, mockAdminRole);
}

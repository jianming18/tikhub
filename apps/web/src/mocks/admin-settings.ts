import {
  type AdminSettings,
  adminSettingsSchema,
  aiProtocolSchema,
  type aiSettingsInputSchema,
  type aiSettingsTestSchema,
  ERROR_CODES,
  type Platform,
  platformSchema,
  type platformSettingsInputSchema,
  publicContactSchema,
  RECOMMENDED_RUNTIME_SETTINGS,
  type runtimeSettingsInputSchema,
  type SiteAvailabilityWrite,
  type smtpSettingsInputSchema,
  type smtpTestInputSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { mockSubscriptions } from "./admin-insights";
import { getMockAuth, type MockActor } from "./auth";
import {
  mockSiteAvailability,
  updateMockSiteAvailability,
} from "./site-availability";
import { getMockTour } from "./tour";
import { adminResult, failure, ok } from "./workspace";

function initialSettings(): Omit<
  AdminSettings,
  | "alertSubscriptions"
  | "tour"
  | "oauthCallbacks"
  | "auth"
  | "site_availability"
> {
  const { retentionDays, unpublishedRetentionDays, ...scheduler } =
    RECOMMENDED_RUNTIME_SETTINGS;
  return {
    site: {
      domain: "tikhub.example.test",
      ipAccessClosedAt: null,
      caddySyncedAt: null,
    },
    public_contact: publicContactSchema.parse({}),
    platforms: {
      [platformSchema.enum.tiktok]: {
        clientId: "preview-tiktok",
        hasSecret: true,
      },
      [platformSchema.enum.youtube]: { clientId: "", hasSecret: false },
    },
    ai: {
      enabled: true,
      baseUrl: "https://ai.example.test/v1",
      model: "preview",
      protocol: aiProtocolSchema.enum.chat_completions,
      hasSecret: true,
    },
    smtp: {
      enabled: true,
      host: "smtp.example.test",
      port: 587,
      from: "noreply@example.test",
      username: "preview",
      hasSecret: true,
    },
    versions: { storage_policy: null, scheduler: null },
    storage_policy: { retentionDays, unpublishedRetentionDays },
    scheduler,
  };
}

const mockProcess = globalThis as typeof globalThis & {
  tikhubAdminSettings?: ReturnType<typeof initialSettings>;
};
mockProcess.tikhubAdminSettings ??= initialSettings();
const settings = mockProcess.tikhubAdminSettings;
const protocolPaths = {
  [aiProtocolSchema.enum.chat_completions]: "/chat/completions",
  [aiProtocolSchema.enum.responses]: "/responses",
} as const;

export function mockPublicContact() {
  return settings.public_contact;
}

export function aiServiceEnabled() {
  const { enabled, baseUrl, model, hasSecret } = settings.ai;
  return Boolean(enabled && baseUrl && model && hasSecret);
}

function publicSettings(actor: MockActor): AdminSettings {
  const { smtpEnabled, registrationEnabled } = getMockAuth().status();
  const callback = (platform: Platform) =>
    `https://${settings.site.domain}/api/accounts/oauth/${platform}/callback`;
  return adminSettingsSchema.parse({
    ...settings,
    site_availability: mockSiteAvailability(),
    tour: getMockTour(),
    alertSubscriptions: mockSubscriptions(actor.userId).data,
    smtp: { ...settings.smtp, enabled: smtpEnabled },
    auth: { registrationEnabled },
    oauthCallbacks: {
      [platformSchema.enum.tiktok]: callback(platformSchema.enum.tiktok),
      [platformSchema.enum.youtube]: callback(platformSchema.enum.youtube),
    },
  });
}

export function checkMockPlatform(
  actor: MockActor,
  { platform }: { platform: Platform },
) {
  return adminResult(actor, () => {
    const config = settings.platforms[platform];
    return config.clientId && config.hasSecret
      ? ok(null)
      : failure(
          ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
          "Platform OAuth credentials are missing",
        );
  });
}
export function getAdminSettings(actor: MockActor) {
  return adminResult(actor, () => ok(publicSettings(actor)));
}

export function saveSite(actor: MockActor, { domain }: { domain: string }) {
  return adminResult(actor, () => {
    settings.site = {
      domain,
      ipAccessClosedAt: null,
      caddySyncedAt: new Date().toISOString(),
    };
    return ok(publicSettings(actor));
  });
}

export function savePlatformSettings(
  actor: MockActor,
  platform: Platform,
  { clientId, clientSecret }: z.infer<typeof platformSettingsInputSchema>,
) {
  return adminResult(actor, () => {
    // Mock integrations only need a credential presence flag. Submitted secret values are discarded.
    settings.platforms[platform] = {
      clientId,
      hasSecret:
        settings.platforms[platform].hasSecret || Boolean(clientSecret),
    };
    return ok(publicSettings(actor));
  });
}

export function saveAiSettings(
  actor: MockActor,
  { apiKey, ...fields }: z.infer<typeof aiSettingsInputSchema>,
) {
  return adminResult(actor, () => {
    settings.ai = {
      ...fields,
      hasSecret: settings.ai.hasSecret || Boolean(apiKey),
    };
    return ok(publicSettings(actor));
  });
}

function aiCredentialError({
  baseUrl,
  apiKey,
}: z.infer<typeof aiSettingsTestSchema>) {
  if (
    !apiKey &&
    settings.ai.hasSecret &&
    baseUrl !== undefined &&
    baseUrl !== settings.ai.baseUrl
  )
    return failure(
      ERROR_CODES.VALIDATION_ERROR,
      "Provide credentials for the new destination",
      { field: "apiKey" },
    );
  if (!(baseUrl ?? settings.ai.baseUrl) || !(apiKey || settings.ai.hasSecret))
    return incomplete();
}

export function mockAiModels(
  actor: MockActor,
  input: z.infer<typeof aiSettingsTestSchema>,
) {
  return adminResult(
    actor,
    () =>
      aiCredentialError(input) ??
      ok({
        models: [
          "deepseek-chat",
          "deepseek-reasoner",
          "gpt-4.1",
          "gpt-4.1-mini",
          "gpt-4o",
          "gpt-4o-mini",
        ],
      }),
  );
}

export function testAiSettings(
  actor: MockActor,
  { apiKey, ...fields }: z.infer<typeof aiSettingsTestSchema>,
) {
  return adminResult(actor, () => {
    const candidate = { ...settings.ai, ...fields };
    if (!candidate.enabled)
      return failure(ERROR_CODES.AI_SERVICE_DISABLED, "AI service is disabled");
    const error = aiCredentialError({ ...fields, apiKey });
    if (error) return error;
    if (!candidate.model) return incomplete();
    return ok({
      protocol: candidate.protocol,
      path: protocolPaths[candidate.protocol],
    });
  });
}

function smtpConfigured({
  host,
  from,
  username,
  hasSecret,
}: AdminSettings["smtp"]) {
  return Boolean(host && from && (!username || hasSecret));
}

export function saveSmtpSettings(
  actor: MockActor,
  { password, ...fields }: z.infer<typeof smtpSettingsInputSchema>,
) {
  return adminResult(actor, () => {
    const candidate = {
      ...fields,
      hasSecret: settings.smtp.hasSecret || Boolean(password),
    };
    if (candidate.enabled && !smtpConfigured(candidate)) return incomplete();
    settings.smtp = candidate;
    getMockAuth().setServiceFlags({ smtpEnabled: fields.enabled });
    return ok(publicSettings(actor));
  });
}

function incomplete() {
  return failure(
    ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    "Service configuration is incomplete",
  );
}

export function testSmtpSettings(
  actor: MockActor,
  { to, password, ...fields }: z.infer<typeof smtpTestInputSchema>,
) {
  return adminResult(actor, () => {
    const stored = publicSettings(actor).smtp;
    const candidate = {
      ...stored,
      ...fields,
      hasSecret: stored.hasSecret || Boolean(password),
    };
    if (!candidate.enabled)
      return failure(
        ERROR_CODES.EMAIL_SERVICE_DISABLED,
        "Email service is disabled",
      );
    if (!smtpConfigured(candidate)) return incomplete();
    return ok({ to });
  });
}

export function saveRegistrationSettings(
  actor: MockActor,
  input: AdminSettings["auth"],
) {
  return adminResult(actor, () => {
    getMockAuth().setServiceFlags(input);
    return ok(publicSettings(actor));
  });
}

export function savePublicContact(
  actor: MockActor,
  input: AdminSettings["public_contact"],
) {
  return adminResult(actor, () => {
    settings.public_contact = structuredClone(input);
    return ok(publicSettings(actor));
  });
}

export function saveRuntimeSettings(
  actor: MockActor,
  input: z.infer<typeof runtimeSettingsInputSchema>,
) {
  return adminResult(actor, () => {
    const versions = { ...settings.versions };
    const changes: Partial<
      Pick<AdminSettings, "scheduler" | "storage_policy">
    > = {};
    for (const key of ["storage_policy", "scheduler"] as const) {
      const group = input[key];
      if (!group) continue;
      const { expectedUpdatedAt, ...fields } = group;
      if (expectedUpdatedAt !== (versions[key] ?? null))
        return failure(
          ERROR_CODES.SITE_SETTINGS_CONFLICT,
          "Site configuration changed",
        );
      versions[key] = new Date(
        Math.max(
          Date.now(),
          expectedUpdatedAt ? Date.parse(expectedUpdatedAt) + 1 : 0,
        ),
      ).toISOString();
      Object.assign(changes, { [key]: fields });
    }
    Object.assign(settings, changes, { versions });
    return ok(publicSettings(actor));
  });
}

export function saveMockSiteAvailability(
  actor: MockActor,
  input: SiteAvailabilityWrite,
) {
  return adminResult(actor, () => {
    if (input.expectedUpdatedAt !== mockSiteAvailability().updatedAt)
      return failure(
        ERROR_CODES.SITE_SETTINGS_CONFLICT,
        "Site configuration changed",
      );
    updateMockSiteAvailability(input);
    return ok(publicSettings(actor));
  });
}

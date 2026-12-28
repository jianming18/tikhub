import {
  auditActionSchema,
  emptyTour,
  schedulerSettingsSchema,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { auditSummary, tourAuditChanges } from "./admin-audit.js";

it("records only known field names and a credential overwrite flag", () => {
  const marker = "sensitive-fixture";
  const data = {
    enabled: true,
    model: marker,
    baseUrl: `https://example.test/?token=${marker}`,
    apiKey: marker,
    password: marker,
    clientSecret: marker,
    accessToken: marker,
    refreshToken: marker,
    secretsEncrypted: marker,
    arbitrary: { credentials: marker },
  };
  expect(
    auditSummary(auditActionSchema.enum.update_site_settings, "ai", data),
  ).toEqual({
    changedFields: ["enabled", "baseUrl", "model"],
    credentialsUpdated: true,
  });
  expect(
    JSON.stringify(
      auditSummary(auditActionSchema.enum.update_site_settings, "smtp", data),
    ),
  ).not.toContain(marker);
  expect(
    auditSummary(auditActionSchema.enum.resolve_manual_review, "fixture", {
      resolution: "published",
      platformPostUrl: data.baseUrl,
      notes: marker,
    }),
  ).toEqual({ resolution: "published" });
});

it("limits manual R2 sync summaries to the task and reuse flag", () => {
  for (const reused of [false, true]) {
    expect(
      auditSummary(auditActionSchema.enum.request_r2_sync, "node", {
        taskId: "task",
        reused,
        analyticsToken: "private",
        url: "private",
      }),
    ).toEqual({ taskId: "task", reused });
  }
});

const previous = {
  ...emptyTour(),
  video: { id: "first", duration: 2 },
  screens: [{ id: "old", title: "" }],
};
it.each([
  ["replace screenshot", { screens: [{ id: "new", title: "" }] }, "screens"],
  ["replace video", { video: { id: "second", duration: 2 } }, "video"],
  ["remove video", { video: undefined }, "video"],
] as const)("audits only changed tour fields: %s", (_, patch, field) => {
  const next = { ...previous, ...patch, version: 1 };
  expect(
    auditSummary(
      "update_site_settings",
      "public_tour",
      tourAuditChanges(previous, { ...next, screens: [...next.screens] }),
    ),
  ).toEqual({ changedFields: [field], credentialsUpdated: false });
});

it("keeps the scheduler audit allowlist aligned with the input contract", () => {
  const fields = Object.keys(schedulerSettingsSchema.shape);
  const input = Object.fromEntries(
    [
      ...fields,
      "manualReviewAfterHours",
      "heartbeatStaleSeconds",
      "expectedUpdatedAt",
    ].map((key) => [key, 1]),
  );
  const { changedFields } = auditSummary(
    "update_site_settings",
    "scheduler",
    input,
  );
  expect(Array.isArray(changedFields) && changedFields.toSorted()).toEqual(
    fields.sort(),
  );
});

import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import {
  type ApiResponse,
  adminLogsQuerySchema,
  aiProtocolSchema,
  apiErrorSchema,
  apiResponseSchema,
  apiSuccessSchema,
  ERROR_CODES,
  errorCodeSchema,
  jobStatusSchema,
  jobTypeSchema,
  mediaFileStatusSchema,
  type PaginatedData,
  paginatedDataSchema,
  paginationMetaSchema,
  paginationQuerySchema,
  publishStatusSchema,
  smtpTransportOptions,
  socialAccountStatusSchema,
  storageNodeStatusSchema,
  userRoleSchema,
  userStatusSchema,
  workerHeartbeatStatusSchema,
} from "./index.js";

it.each([
  [465, "ops", true, false],
  [587, "ops", false, true],
  [2525, "ops", false, true],
  [587, "", false, false],
] as const)(
  "uses the matching SMTP security mode on port %i with user %s",
  (port, user, secure, requireTLS) => {
    expect(smtpTransportOptions(port, user)).toEqual({ secure, requireTLS });
  },
);

const enumCases = [
  ["role", userRoleSchema, ["user", "admin"]],
  ["user status", userStatusSchema, ["active", "disabled"]],
  [
    "account status",
    socialAccountStatusSchema,
    ["active", "reauth_required", "disconnected"],
  ],
  [
    "storage status",
    storageNodeStatusSchema,
    ["active", "readonly", "disabled"],
  ],
  [
    "media status",
    mediaFileStatusSchema,
    ["pending_upload", "ready", "deleting", "delete_failed", "deleted"],
  ],
  [
    "publication status",
    publishStatusSchema,
    [
      "draft",
      "queued",
      "running",
      "platform_accepted",
      "published",
      "manual_review",
      "failed",
      "cancelled",
    ],
  ],
  [
    "job type",
    jobTypeSchema,
    [
      "publish_video",
      "poll_publish_status",
      "set_youtube_cover",
      "sync_account",
      "refresh_hourly_views",
      "cleanup_object",
      "revoke_youtube",
      "r2_usage_sync",
      "send_notification",
      "inspect_media",
    ],
  ],
  [
    "job status",
    jobStatusSchema,
    ["queued", "running", "succeeded", "failed", "cancelled"],
  ],
  ["heartbeat status", workerHeartbeatStatusSchema, ["running", "stopped"]],
  ["AI protocol", aiProtocolSchema, ["chat_completions", "responses"]],
] as const;

it.each(enumCases)(
  "%s exposes its exact set of values",
  (_, schema, values) => {
    expect(schema.options).toEqual(values);
    for (const value of values) expect(schema.parse(value)).toBe(value);
    expect(schema.safeParse("unknown_value").success).toBe(false);
    expect(schema.safeParse(null).success).toBe(false);
  },
);

it("recognizes all documented errors by stable code", () => {
  expect(Object.keys(ERROR_CODES).sort()).toEqual(
    [
      "VIDEO_CONTAINER_INVALID",
      "UPLOAD_REJECTED",
      "UPLOAD_STALLED",
      "VIDEO_SPECIFICATION_WARNING",
      "ACCOUNT_LIMIT_EXCEEDED",
      "ACTIVE_PUBLISH_IN_PROGRESS",
      "ADMIN_ALREADY_INITIALIZED",
      "AI_SERVICE_DISABLED",
      "AI_UPSTREAM_FAILED",
      "CANNOT_MODIFY_ADMIN",
      "CREDENTIAL_DECRYPTION_FAILED",
      "DAILY_PUBLISH_LIMIT_EXCEEDED",
      "EMAIL_ALREADY_REGISTERED",
      "EMAIL_NOT_REGISTERED",
      "EMAIL_NOT_VERIFIED",
      "EMAIL_SERVICE_DISABLED",
      "FILE_SIZE_LIMIT_EXCEEDED",
      "FORBIDDEN",
      "POLICY_CONSENT_REQUIRED",
      "INVALID_PASSWORD",
      "INVALID_RESET_TOKEN",
      "INTERNAL_ERROR",
      "INVALID_SCHEDULE_TIME",
      "INVALID_SETUP_TOKEN",
      "INVALID_STATE_TRANSITION",
      "NAME_ALREADY_EXISTS",
      "NOT_FOUND",
      "OAUTH_FAILED",
      "OAUTH_REVOCATION_PENDING",
      "SITE_SETTINGS_CONFLICT",
      "PUBLISH_TARGET_CONFLICT",
      "QUOTA_TIER_DEFAULT",
      "QUOTA_TIER_IN_USE",
      "SERVICE_CONFIGURATION_INCOMPLETE",
      "STORAGE_NODE_IN_USE",
      "EXPORT_ROW_LIMIT_EXCEEDED",
      "QUEUE_UNAVAILABLE",
      "RATE_LIMIT_UNAVAILABLE",
      "RATE_LIMITED",
      "REGISTRATION_DISABLED",
      "SCHEDULE_DST_OVERLAP",
      "SCHEDULE_PRESET_REQUIRED",
      "SCHEDULE_SLOT_UNAVAILABLE",
      "STORAGE_CAPACITY_EXCEEDED",
      "STORAGE_NODE_UNAVAILABLE",
      "STORAGE_QUOTA_EXCEEDED",
      "SYNC_COOLDOWN_ACTIVE",
      "SYSTEM_NOT_INITIALIZED",
      "UNAUTHORIZED",
      "USER_DISABLED",
      "VALIDATION_ERROR",
    ].sort(),
  );
  for (const [key, value] of Object.entries(ERROR_CODES)) {
    expect(value).toBe(key);
    expect(errorCodeSchema.parse(value)).toBe(key);
  }
  expect(errorCodeSchema.safeParse("FORBID").success).toBe(false);
});

describe("API response", () => {
  const response = apiResponseSchema(z.string());
  const error = {
    ok: false,
    error: { code: ERROR_CODES.VALIDATION_ERROR, message: "Invalid request" },
  };

  it("parses the correct variant and matches the public generic", () => {
    expectTypeOf<z.output<typeof response>>().toEqualTypeOf<
      ApiResponse<string>
    >();
    expect(response.parse({ ok: true, data: "example" })).toEqual({
      ok: true,
      data: "example",
    });
    expect(response.parse(error)).toEqual(error);
    expect(
      apiErrorSchema.parse({
        ...error,
        error: { ...error.error, details: { remaining: 0 } },
      }),
    ).toMatchObject({ error: { details: { remaining: 0 } } });
  });

  it("rejects cross-variant fields, invalid data and invalid errors", () => {
    expect(
      apiSuccessSchema(z.string()).safeParse({ ok: true, data: 2 }).success,
    ).toBe(false);
    expect(response.safeParse({ ...error, data: "example" }).success).toBe(
      false,
    );
    expect(
      response.safeParse({ ok: true, data: "example", error: error.error })
        .success,
    ).toBe(false);
    expect(
      response.safeParse({ ...error, error: { ...error.error, details: [] } })
        .success,
    ).toBe(false);
    expect(
      response.safeParse({
        ok: false,
        error: { ...error.error, code: "UNKNOWN" },
      }).success,
    ).toBe(false);
  });
});

describe("pagination", () => {
  it("shares page sizes while keeping distinct query coercion and page caps", () => {
    expect(adminLogsQuerySchema.parse({}).level).toBe("all");
    for (const input of [
      { kind: "error" },
      { level: "job" },
      { level: "INFO" },
    ])
      expect(adminLogsQuerySchema.safeParse(input).success).toBe(false);
    expect(adminLogsQuerySchema.parse({})).toMatchObject(
      paginationQuerySchema.parse({}),
    );
    for (const size of [0, 1, 100, 101]) {
      const input = { pageSize: String(size) };
      expect(adminLogsQuerySchema.safeParse(input).success).toBe(
        paginationQuerySchema.safeParse(input).success,
      );
    }
    expect(adminLogsQuerySchema.parse({ page: "1e6" }).page).toBe(1_000_000);
    expect(paginationQuerySchema.safeParse({ page: "1e6" }).success).toBe(
      false,
    );
    expect(adminLogsQuerySchema.safeParse({ page: 1_000_001 }).success).toBe(
      false,
    );
    expect(paginationQuerySchema.parse({ page: 1_000_001 }).page).toBe(
      1_000_001,
    );
  });

  it("coerces query parameters, uses defaults and respects maximum page sizes", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuerySchema.parse({ page: "3", pageSize: "100" })).toEqual(
      { page: 3, pageSize: 100 },
    );
    for (const query of [
      { page: 0 },
      { page: "NaN" },
      { page: 1.5 },
      { pageSize: 101 },
      { pageSize: 0 },
    ]) {
      expect(paginationQuerySchema.safeParse(query).success).toBe(false);
    }
  });

  it("supports empty lists and requires consistent metadata and item types", () => {
    const schema = paginatedDataSchema(z.string());
    const pagination = { page: 1, pageSize: 20, total: 0, totalPages: 0 };
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<
      PaginatedData<string>
    >();
    expect(schema.parse({ items: [], pagination })).toEqual({
      items: [],
      pagination,
    });
    expect(
      paginationMetaSchema.safeParse({
        ...pagination,
        total: 22,
        totalPages: 1,
      }).success,
    ).toBe(false);
    expect(schema.safeParse({ items: [7], pagination }).success).toBe(false);
  });
});

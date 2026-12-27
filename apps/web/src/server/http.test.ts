import { ERROR_CODES, loginSchema } from "@tikhub/shared";
import { describe, expect, it, vi } from "vitest";
import {
  ApiFailure,
  errorJson,
  handleApiError,
  itemError,
  okJson,
  parseJsonBody,
} from "./http";
import { matchesSetupToken, readSetupToken } from "./setup-token";

describe("setup token", () => {
  it.each([
    ["fixed-token", "fixed-token", true],
    ["fixed-tokeN", "fixed-token", false],
    ["short", "fixed-token", false],
    ["固定令牌", "固定令牌", true],
    [null, "fixed-token", false],
    ["fixed-token", undefined, false],
  ] as const)(
    "checks tokens with equal and different byte lengths (%j)",
    (token, expected, authorized) => {
      expect(matchesSetupToken(token, expected)).toBe(authorized);
    },
  );

  it("accepts only the setup header", () => {
    const url = "https://example.test/api/setup/preflight?token=query-token";
    expect(readSetupToken(new Request(url))).toBeNull();
    expect(
      readSetupToken(
        new Request(url, { headers: { "x-setup-token": "header-token" } }),
      ),
    ).toBe("header-token");
  });
});

describe("JSON API responses", () => {
  it("uses the common envelope, status and no-store header", async () => {
    const success = okJson({ initialized: true }, 201);
    expect(success.status).toBe(201);
    expect(success.headers.get("cache-control")).toBe("private, no-store");
    await expect(success.json()).resolves.toEqual({
      ok: true,
      data: { initialized: true },
    });

    const failure = errorJson(
      ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
      "Setup is closed",
    );
    expect(failure.status).toBe(409);
    await expect(failure.json()).resolves.toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.ADMIN_ALREADY_INITIALIZED,
        message: "Setup is closed",
      },
    });
  });

  it.each(["{", '{"email":"invalid","password":""}'])(
    "maps invalid input to field errors",
    async (body) => {
      const logger = { error: vi.fn() };
      const request = new Request("https://example.test", {
        method: "POST",
        body,
      });
      const error = await parseJsonBody(request, loginSchema).catch(
        (failure) => failure,
      );
      const response = handleApiError(error, logger);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        ok: false,
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          details: { fieldErrors: expect.any(Object) },
        },
      });
      expect(logger.error).not.toHaveBeenCalled();
    },
  );

  it("keeps raw exceptions out of the logger and response", async () => {
    const logger = { error: vi.fn() };
    const response = handleApiError(new Error("raw-sensitive-value"), logger);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("raw-sensitive-value");
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      "raw-sensitive-value",
    );
  });
});

it("keeps item validation details and hides unexpected errors", () => {
  const code = ERROR_CODES.VALIDATION_ERROR;
  const details = { field: "title" };
  expect(itemError(new ApiFailure(code, "Invalid", details))).toEqual({
    code,
    message: "Invalid",
    details,
  });
  expect(itemError(new Error("private"))).toEqual({
    code: ERROR_CODES.INTERNAL_ERROR,
    message: "An internal error occurred",
  });
});

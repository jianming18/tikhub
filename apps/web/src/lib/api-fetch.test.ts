import { ERROR_CODES } from "@tikhub/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fetchApi } from "./api-fetch";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function read(response: Response, path = "/api/settings/profile") {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  return fetchApi(path, z.string());
}

describe("API error handling", () => {
  it.each([
    "<html>Unavailable</html>",
    "",
    JSON.stringify({ message: "Unavailable" }),
    JSON.stringify({
      ok: false,
      error: { code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE },
    }),
    JSON.stringify({ ok: true, data: "unexpected" }),
  ])("rejects unverified 503 responses (%#)", async (body) => {
    expect(await read(new Response(body, { status: 503 }))).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.INTERNAL_ERROR },
    });
  });

  it("preserves validated 503 error codes", async () => {
    const payload = {
      ok: false,
      error: {
        code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        message: "Unavailable",
      },
    };
    expect(await read(Response.json(payload, { status: 503 }))).toEqual(
      payload,
    );
  });

  it("preserves rate limiting even when the response is not JSON", async () => {
    expect(await read(new Response("", { status: 429 }))).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.RATE_LIMITED },
    });
  });
});

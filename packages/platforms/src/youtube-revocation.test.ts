import { afterEach, expect, it, vi } from "vitest";
import { revokeYoutubeToken } from "./youtube.js";

afterEach(() => vi.unstubAllGlobals());

it("sends a revocation credential only in a POST form and accepts the empty Google response", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response(""));
  vi.stubGlobal("fetch", fetch);
  await revokeYoutubeToken("private+/&=fixture");
  const [[url, options]] = fetch.mock.calls;
  expect(String(url)).toBe("https://oauth2.googleapis.com/revoke");
  expect(options).toMatchObject({ method: "POST", redirect: "error" });
  expect(String(options?.body)).toBe("token=private%2B%2F%26%3Dfixture");
});
it("treats a previously invalidated token as terminal but keeps other rejections retryable", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  fetch.mockResolvedValueOnce(
    Response.json({ error: "invalid_token" }, { status: 400 }),
  );
  await expect(revokeYoutubeToken("fixture")).resolves.toBeUndefined();
  for (const status of [400, 429, 503]) {
    fetch.mockResolvedValueOnce(
      Response.json(
        { error: "invalid_request", error_description: "secret" },
        { status },
      ),
    );
    await expect(revokeYoutubeToken("fixture")).rejects.toMatchObject({
      status,
      message: "Platform rejected the request",
    });
  }
});

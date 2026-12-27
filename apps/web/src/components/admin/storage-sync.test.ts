import { ERROR_CODES } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { requestSync } from "./storage-sync";

const node = { id: "node", name: "Test", bucket: "example" };
afterEach(() => vi.unstubAllGlobals());

it("keeps only a valid UTC retry time on a cooldown response", async () => {
  const retryAt = new Date().toISOString();
  const code = ERROR_CODES.SYNC_COOLDOWN_ACTIVE;
  for (const time of [retryAt, "private"]) {
    vi.stubGlobal("fetch", async () =>
      Response.json(
        {
          ok: false,
          error: {
            code,
            message: "private",
            details: { retryAt: time, token: "private" },
          },
        },
        { status: 429 },
      ),
    );
    expect(await requestSync(node)).toStrictEqual({
      ...node,
      code,
      retryAt: time === retryAt ? time : undefined,
    });
  }
});

it("isolates accepted, forbidden and lost responses without resubmitting", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ ok: true, data: { taskId: "one" } }, { status: 202 }),
    )
    .mockResolvedValueOnce(new Response("", { status: 403 }))
    .mockRejectedValueOnce(new Error("private"));
  vi.stubGlobal("fetch", fetch);
  const responses = await Promise.all(
    ["a", "b", "c"].map((id) => requestSync({ ...node, id })),
  );
  expect(responses).toMatchObject([
    { id: "a", taskId: "one" },
    { id: "b", code: ERROR_CODES.FORBIDDEN },
    { id: "c", code: "NETWORK" },
  ]);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(responses)).not.toContain("private");
});

import { platformEndpointSchema, platformSchema } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { platformAdapters } from "./index.js";
import {
  measuredRequest,
  observePlatformRequests,
  reservePublishInit,
} from "./traffic.js";

const endpoint = platformEndpointSchema.enum;
afterEach(() => vi.unstubAllGlobals());

it.each(platformSchema.options)(
  "blocks %s before the network and never reports a local refusal as an upstream sample",
  async (platform) => {
    const send = vi.fn();
    const save = vi.fn();
    const gate = vi.fn().mockRejectedValue(new Error("budget"));
    vi.stubGlobal("fetch", send);
    await expect(
      observePlatformRequests(
        save,
        () => platformAdapters[platform].identity("token"),
        gate,
      ),
    ).rejects.toThrow();
    expect(gate).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  },
);

it("reserves publish init once before submission and meters subsequent calls separately", async () => {
  const signal = new AbortController().signal;
  const send = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", send);
  const save = vi.fn();
  const gate = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValue(new Error("budget"));
  const init = measuredRequest(endpoint.publish_init);
  await expect(
    observePlatformRequests(
      save,
      async () => {
        await reservePublishInit(signal);
        expect(gate).toHaveBeenCalledWith(endpoint.publish_init, signal);
        await init.send("https://test.invalid");
        await measuredRequest(endpoint.video_chunk).send(
          "https://test.invalid",
        );
        await init.send("https://test.invalid");
      },
      gate,
    ),
  ).rejects.toThrow("budget");
  expect(send).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0][0]).toHaveLength(2);
  expect(gate.mock.calls.map((args) => args[0])).toEqual([
    endpoint.publish_init,
    endpoint.video_chunk,
    endpoint.publish_init,
  ]);
});

it("blocks the submission boundary when a permit cannot be acquired", async () => {
  const submit = vi.fn();
  await expect(
    observePlatformRequests(
      vi.fn(),
      async () => {
        await reservePublishInit(new AbortController().signal);
        submit();
      },
      async () => {
        throw new Error("offline");
      },
    ),
  ).rejects.toThrow("offline");
  expect(submit).not.toHaveBeenCalled();
});

it.each([
  [401, "auth_error"],
  [403, "rejected"],
  [429, "limited"],
] as const)(
  "classifies HTTP %i without retaining credentials",
  async (status, outcome) => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("private-marker", { status }),
    );
    const save = vi.fn();
    await observePlatformRequests(save, () =>
      measuredRequest(endpoint.identity).send(
        "https://example.test/?token=private-marker",
      ),
    );
    expect(save.mock.calls[0][0]).toMatchObject([
      { endpoint: "identity", outcome },
    ]);
    expect(JSON.stringify(save.mock.calls)).not.toContain("private-marker");
  },
);

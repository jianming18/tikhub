import { jobTypeSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { jobRegistry } from "./job-registry.js";

it("registers every job type and shares the publication budget only across publication work", () => {
  expect(Object.keys(jobRegistry).sort()).toEqual(
    [...jobTypeSchema.options].sort(),
  );
  for (const kind of jobTypeSchema.options) {
    expect(jobRegistry[kind].handler).toBeTypeOf("function");
  }
  expect(
    jobTypeSchema.options
      .filter((kind) => jobRegistry[kind].pool === "publish")
      .sort(),
  ).toEqual(["poll_publish_status", "publish_video", "set_youtube_cover"]);
});

it("checks uncertain publication and notification outcomes before retrying", () => {
  expect(jobRegistry.publish_video.beforeRetry).toBeTypeOf("function");
  expect(jobRegistry.send_notification.beforeRetry).toBeTypeOf("function");
  expect(jobRegistry.poll_publish_status.beforeRetry).toBeUndefined();
  expect(jobRegistry.poll_publish_status.onExhausted).toBeTypeOf("function");
});

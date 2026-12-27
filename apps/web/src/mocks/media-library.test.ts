import {
  mediaListItemSchema,
  mediaQuerySchema,
  platformSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { getMedia } from "./client";
import { jobs, publishRecords } from "./data";

it("filters owned public videos before sorting and paginating", async () => {
  const query = mediaQuerySchema.parse({
    quick: "published",
    sort: "largest",
    pageSize: 1,
  });
  const result = await getMedia(
    { userId: "user-alex", role: userRoleSchema.enum.admin },
    query,
  );
  if (!result.ok) throw new Error(result.error.code);
  expect(result.data.pagination.total).toBeGreaterThan(1);
  expect(result.data.items).toHaveLength(1);
  const file = mediaListItemSchema.parse(result.data.items[0]);
  expect(file.originalFilename).toBe("studio-tour.mp4");
  expect(file.publishedPlatforms).toEqual([platformSchema.enum.youtube]);
  expect(file.publishedCount).toBeGreaterThan(0);
  const other = await getMedia(
    { userId: "user-jamie", role: userRoleSchema.enum.user },
    { ...query, search: file.originalFilename },
  );
  expect(other).toMatchObject({
    ok: true,
    data: { items: [], pagination: { total: 0 } },
  });
});

it("classifies a video once, prioritizing published over queued jobs", async () => {
  const actor = { userId: "user-alex", role: userRoleSchema.enum.admin };
  const city = publishRecords.find((record) => record.id === "publish-city");
  const job = jobs.find((job) => job.id === "job-city");
  if (!city || !job) throw new Error("Missing scheduled fixture");
  async function matches() {
    const states = [];
    for (const quick of ["published", "scheduled", "unpublished", "failed"]) {
      const result = await getMedia(
        actor,
        mediaQuerySchema.parse({ quick, search: "city-walk.mp4" }),
      );
      if (!result.ok) throw new Error(result.error.code);
      if (result.data.items.some((file) => file.id === "media-alex-city"))
        states.push(quick);
    }
    return states;
  }
  const previous = job.status;
  const count = publishRecords.length;
  try {
    expect(await matches()).toEqual(["scheduled"]);
    job.status = "running";
    expect(await matches()).toEqual(["unpublished"]);
    job.status = previous;
    publishRecords.push(
      { ...city, id: "city-history", status: "published" },
      { ...city, id: "city-failure", status: "failed" },
    );
    expect(await matches()).toEqual(["published", "failed"]);
  } finally {
    job.status = previous;
    publishRecords.splice(count);
  }
});

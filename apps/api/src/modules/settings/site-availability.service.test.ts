import { expect, it, vi } from "vitest";
import { DatabaseService } from "../../common/database.service.js";
import { SiteAvailabilityService } from "./site-availability.service.js";

const { readSiteAvailability, writeSiteAvailability } = vi.hoisted(() => ({
  readSiteAvailability: vi.fn(),
  writeSiteAvailability: vi.fn(),
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  readSiteAvailability,
  writeSiteAvailability,
}));

it("delegates site availability reads and writes to the shared database helpers", async () => {
  const db = { select: vi.fn() };
  const service = new SiteAvailabilityService({
    getDb: () => db,
  } as unknown as DatabaseService);
  readSiteAvailability.mockResolvedValue({ announcement: null });
  writeSiteAvailability.mockResolvedValue({ announcement: null });
  const input = {
    announcement: {
      enabled: false,
      level: "notice" as const,
      message: { zh: "" },
      startsAt: null,
      endsAt: null,
      version: 0,
    },
    expectedUpdatedAt: null,
  };
  await expect(service.read()).resolves.toEqual({ announcement: null });
  expect(readSiteAvailability).toHaveBeenCalledWith(db);
  await expect(service.write(input, "admin")).resolves.toEqual({
    announcement: null,
  });
  expect(writeSiteAvailability).toHaveBeenCalledWith(input, "admin", db);
});

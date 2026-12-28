import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTour: vi.fn(),
  visibleTour: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("@tikhub/db", async (load) => ({
  ...(await load<typeof import("@tikhub/db")>()),
  getTour: mocks.getTour,
  visibleTour: mocks.visibleTour,
}));
vi.mock("./database", () => ({ webDb: () => ({}) }));
vi.mock("./log", () => ({ webLogger: mocks.webLogger }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

it("returns the visible public tour", async () => {
  const tour = { screens: [{ id: "screen" }], video: undefined };
  mocks.getTour.mockResolvedValue(tour);
  mocks.visibleTour.mockReturnValue(tour);
  const { publicTour } = await import("./tour");
  await expect(publicTour()).resolves.toEqual(tour);
  expect(mocks.webLogger.error).not.toHaveBeenCalled();
});

it("fails explicitly and logs when the public tour cannot be loaded", async () => {
  const error = new Error("database offline");
  mocks.getTour.mockRejectedValue(error);
  const { publicTour } = await import("./tour");
  await expect(publicTour()).rejects.toBe(error);
  expect(mocks.webLogger.error).toHaveBeenCalledWith(
    { err: error },
    "Public preview unavailable",
  );
});

import { getTour, visibleTour } from "@tikhub/db";
import { cache } from "react";
import { webDb } from "./database";
import { webLogger } from "./log";

export const publicTour = cache(async () => {
  try {
    return visibleTour(await getTour(webDb()));
  } catch {
    webLogger.warn("Public preview unavailable");
    return { screens: [], video: undefined };
  }
});

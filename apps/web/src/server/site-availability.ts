import {
  readSiteAvailability as readAvailability,
  siteAvailabilityFromRow,
  writeSiteAvailability as writeAvailability,
} from "@tikhub/db";
import type { SiteAvailabilityWrite } from "@tikhub/shared";
import { webDb } from "./database";

export { siteAvailabilityFromRow };

export async function readSiteAvailability() {
  return readAvailability(webDb());
}

export async function writeSiteAvailability(
  input: SiteAvailabilityWrite,
  adminId: string,
) {
  return writeAvailability(input, adminId, webDb());
}

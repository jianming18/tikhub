import { emptyTour, type Tour, tourSchema, visibleTour } from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { type Db, getDb } from "./client.js";
import { systemSettings } from "./schema/index.js";

const key = "public_tour";

export { visibleTour };

export async function getTour(db: Pick<Db, "select"> = getDb()): Promise<Tour> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key));
  return row ? tourSchema.parse(row.valueJson) : emptyTour();
}

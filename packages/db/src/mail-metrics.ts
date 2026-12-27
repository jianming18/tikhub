import type { Db } from "./client.js";
import { recordMetricEvents } from "./insights.js";

export async function recordMailResult(
  db: Pick<Db, "insert">,
  key: string,
  result: "accepted" | "failed" | "unknown" | "suppressed",
  dimension: "user" | "admin" | "auth",
) {
  const event = { eventKey: key, dimensionKey: dimension, value: 1n };
  await recordMetricEvents(db, [
    ...(result === "suppressed"
      ? []
      : [{ ...event, metric: "email_attempted" }]),
    { ...event, metric: `email_${result}` },
  ]);
}

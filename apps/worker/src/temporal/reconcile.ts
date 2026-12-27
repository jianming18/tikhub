export type ReconcileRow = {
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  deliveryId: string;
  lockedUntil: Date | null;
};

export type ReconcileDecision =
  | { action: "queued" }
  | { action: "terminal" }
  | { action: "waiting"; waitUntil: Date }
  | { action: "expire" };

export function decideReconcile(
  row: ReconcileRow | null,
  deliveryId: string,
  now: Date,
): ReconcileDecision {
  if (!row) return { action: "terminal" };
  if (row.status === "queued") return { action: "queued" };
  if (row.status !== "running") return { action: "terminal" };
  if (row.deliveryId !== deliveryId) return { action: "terminal" };
  if (row.lockedUntil && row.lockedUntil.getTime() > now.getTime())
    return { action: "waiting", waitUntil: row.lockedUntil };
  return { action: "expire" };
}

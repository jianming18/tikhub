import { describe, expect, it } from "vitest";
import { decideReconcile } from "./reconcile.js";

const deliveryId = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-12-28T00:00:00.000Z");
const future = new Date(now.getTime() + 60_000);
const past = new Date(now.getTime() - 60_000);

describe("reconcile decision", () => {
  it("treats a missing row or a non-running row as terminal", () => {
    expect(decideReconcile(null, deliveryId, now)).toEqual({
      action: "terminal",
    });
    for (const status of ["succeeded", "failed", "cancelled"] as const)
      expect(
        decideReconcile(
          { status, deliveryId, lockedUntil: future },
          deliveryId,
          now,
        ),
      ).toEqual({ action: "terminal" });
  });

  it("returns queued for any queued row so the workflow can retry or exit", () => {
    expect(
      decideReconcile(
        { status: "queued", deliveryId, lockedUntil: null },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "queued" });
    expect(
      decideReconcile(
        {
          status: "queued",
          deliveryId: "22222222-2222-4222-8222-222222222222",
          lockedUntil: null,
        },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "queued" });
  });

  it("does not touch a running row owned by another delivery", () => {
    expect(
      decideReconcile(
        {
          status: "running",
          deliveryId: "22222222-2222-4222-8222-222222222222",
          lockedUntil: past,
        },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "terminal" });
  });

  it("waits while the lease is still valid and expires once it lapses", () => {
    expect(
      decideReconcile(
        { status: "running", deliveryId, lockedUntil: future },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "waiting", waitUntil: future });
    expect(
      decideReconcile(
        { status: "running", deliveryId, lockedUntil: now },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "expire" });
    expect(
      decideReconcile(
        { status: "running", deliveryId, lockedUntil: past },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "expire" });
    expect(
      decideReconcile(
        { status: "running", deliveryId, lockedUntil: null },
        deliveryId,
        now,
      ),
    ).toEqual({ action: "expire" });
  });
});

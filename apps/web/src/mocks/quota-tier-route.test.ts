import { ERROR_CODES, userRoleSchema } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { PATCH } from "@/app/api/admin/quota-tiers/[id]/route";
import { mockAdminLogs } from "./admin-insights";
import { quotaTiers } from "./data";

vi.mock("@/lib/config", () => ({ mockEnabled: true }));
vi.mock("@/lib/dev-session-server", () => ({
  getDevSession: async () => actor,
}));
const actor = { userId: "user-alex", role: userRoleSchema.enum.admin };

it("rejects unsetting the default tier without editing limits or recording success", async () => {
  const tier = quotaTiers.find((tier) => tier.isDefault);
  if (!tier) throw new Error("Missing default tier");
  const before = { ...tier };
  const audit = () =>
    mockAdminLogs(actor.userId, {
      kind: "audit",
      level: "info",
      q: tier.id,
      page: 1,
      pageSize: 10,
    });
  const logs = audit();
  const response = await PATCH(
    new Request(`http://localhost/api/admin/quota-tiers/${tier.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        isDefault: false,
        maxAccounts: tier.maxAccounts + 1,
      }),
    }),
    { params: Promise.resolve({ id: tier.id }) },
  );
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe(
    ERROR_CODES.QUOTA_TIER_DEFAULT,
  );
  expect(tier).toEqual(before);
  expect(audit()).toEqual(logs);
});

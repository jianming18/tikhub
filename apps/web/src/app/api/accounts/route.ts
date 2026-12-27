import { accountQuerySchema, userRoleSchema } from "@tikhub/shared";
import { z } from "zod";
import { mockManagedAccounts } from "@/mocks/overview-insights";
import { accountsWithTraffic } from "@/server/accounts";
import { insightRoute } from "@/server/insights/route";

export function GET(request: Request) {
  return insightRoute(
    request,
    accountQuerySchema.extend({ search: z.string().optional() }),
    (user, query) =>
      accountsWithTraffic(
        user.id,
        query.groupId,
        user.role === userRoleSchema.enum.admin,
        query.search,
      ),
    (actor, query) => mockManagedAccounts(actor, query.groupId, query.search),
  );
}

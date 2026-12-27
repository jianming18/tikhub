import { queueDueSync, socialAccounts } from "@tikhub/db";
import {
  type OverviewData,
  type ProfileUser,
  userRoleSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { readSchedulingPolicy, webDb } from "./database";
import { platformServices } from "./insights/dashboard";

async function scheduleSync(owner: string) {
  const policy = await readSchedulingPolicy();
  await queueDueSync(
    owner,
    policy.activeWindowDays,
    policy.syncCooldownHours,
    webDb(),
  );
}

export async function getOverview(user: ProfileUser): Promise<OverviewData> {
  const { platform, status, paused, userId } = socialAccounts;
  const [accounts] = await Promise.all([
    webDb()
      .select({ platform, status, paused })
      .from(socialAccounts)
      .where(
        user.role === userRoleSchema.enum.admin
          ? undefined
          : eq(userId, user.id),
      ),
    scheduleSync(user.id),
  ]);
  return { dashboard: { services: await platformServices(accounts) } };
}

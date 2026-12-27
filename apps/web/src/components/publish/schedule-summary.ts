import type { SocialAccount } from "@tikhub/shared";
import { type RowForm, targetEdit } from "./publish-editor-model";

export function commonSchedule(
  items: readonly { scheduledAt: string | null }[],
) {
  const instants = new Set(
    items.map(({ scheduledAt }) =>
      scheduledAt === null ? null : Date.parse(scheduledAt),
    ),
  );
  return instants.size === 1 ? items[0].scheduledAt : undefined;
}

export function batchSchedules(
  form: RowForm,
  accounts: Pick<SocialAccount, "id" | "platform">[],
) {
  const schedules = [];
  for (const id of form.accountIds) {
    const account = accounts.find((a) => a.id === id);
    if (!account) return;
    const { scheduledAt } = targetEdit(form, account.platform, id);
    const timing = form.overrides[account.platform]?.timing ?? form.timing;
    if (!form.variants[id] && !scheduledAt && timing.timing === "scheduled")
      return;
    schedules.push({ scheduledAt });
  }
  return schedules;
}

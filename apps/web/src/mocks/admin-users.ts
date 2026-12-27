import { randomUUID } from "node:crypto";
import {
  type AdminUserUpdate,
  ERROR_CODES,
  jobStatusSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  type QuotaTierInput,
  quotaTierInputSchema,
  socialAccountStatusSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { queueCleanup } from "./admin-storage";
import { getMockAuth, type MockActor } from "./auth";
import { jobs, mediaFiles, publishRecords, quotaTiers } from "./data";
import { cancelPublication } from "./publish-actions";
import {
  accountsOwnedBy,
  adminResult,
  failure,
  findProfile,
  hasRunningPublication,
  notFound,
  ok,
  removeAccountPublications,
  removeMatching,
} from "./workspace";

function adminProtected() {
  return failure(
    ERROR_CODES.CANNOT_MODIFY_ADMIN,
    "The site administrator cannot be modified",
  );
}

export function updateAdminUser(
  actor: MockActor,
  id: string,
  input: AdminUserUpdate,
) {
  return adminResult(actor, () => {
    const profile = findProfile(id);
    if (!profile) return notFound();
    const { user } = profile;
    if (user.role === userRoleSchema.enum.admin) return adminProtected();
    if (input.tierId && !quotaTiers.some((tier) => tier.id === input.tierId))
      return notFound();
    if (input.tierId) user.tierId = input.tierId;
    if (input.status && input.status !== user.status) {
      user.status = input.status;
      const accounts = accountsOwnedBy(id);
      const paused = user.status === userStatusSchema.enum.disabled;
      for (const account of accounts) {
        account.nextSyncAt =
          paused ||
          account.paused ||
          account.status !== socialAccountStatusSchema.enum.active
            ? null
            : new Date().toISOString();
      }
      if (paused) {
        getMockAuth().revokeSessions(id);
        const accountIds = new Set(accounts.map(({ id }) => id));
        for (const job of jobs) {
          if (
            job.status === jobStatusSchema.enum.queued &&
            accountIds.has(job.payload.socialAccountId ?? "")
          ) {
            job.status = jobStatusSchema.enum.cancelled;
          }
        }
        for (const record of publishRecords) {
          if (
            record.userId === id &&
            record.status === publishStatusSchema.enum.queued
          ) {
            cancelPublication({ userId: id, role: user.role }, record.id);
          }
        }
      }
    }
    return ok(null);
  });
}

export function deleteAdminUser(actor: MockActor, id: string) {
  return adminResult(actor, () => {
    const profile = findProfile(id);
    if (!profile) return notFound();
    if (profile.user.role === userRoleSchema.enum.admin)
      return adminProtected();
    const recordIds = new Set(
      publishRecords
        .filter((record) => record.userId === id)
        .map((record) => record.id),
    );
    if (hasRunningPublication(recordIds))
      return failure(
        ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
        "A publication is in progress",
      );
    const result = getMockAuth().removeAccount(id, profile.user.email);
    if (!result.ok) return result;
    const accountIds = new Set(
      accountsOwnedBy(id).map((account) => account.id),
    );
    removeAccountPublications(accountIds, recordIds);
    for (const file of mediaFiles) {
      if (file.userId !== id) continue;
      file.userId = null;
      if (file.status !== mediaFileStatusSchema.enum.deleted)
        queueCleanup(file);
    }
    return result;
  });
}

export function saveQuotaTier(
  actor: MockActor,
  input: Partial<QuotaTierInput>,
  id?: string,
) {
  return adminResult(actor, () => {
    const current = quotaTiers.find((tier) => tier.id === id);
    if (id && !current) return notFound();
    if (current?.isDefault && input.isDefault === false)
      return failure(
        ERROR_CODES.QUOTA_TIER_DEFAULT,
        "Select another default quota tier first",
      );
    const { id: _id, ...existing } = current ?? {};
    const parsed = quotaTierInputSchema.safeParse({ ...existing, ...input });
    if (!parsed.success)
      return failure(ERROR_CODES.VALIDATION_ERROR, "Invalid quota values");
    const tier = {
      ...parsed.data,
      id: id ?? randomUUID(),
      isDefault: parsed.data.isDefault ?? false,
    };
    if (tier.isDefault)
      for (const option of quotaTiers) option.isDefault = false;
    if (current) Object.assign(current, tier);
    else quotaTiers.push(tier);
    return ok(tier);
  });
}

export function deleteQuotaTier(actor: MockActor, id: string) {
  return adminResult(actor, () => {
    const tier = quotaTiers.find((entry) => entry.id === id);
    if (!tier) return notFound();
    if (tier.isDefault)
      return failure(
        ERROR_CODES.QUOTA_TIER_DEFAULT,
        "The default quota tier cannot be deleted",
      );
    if (
      getMockAuth()
        .listUsers()
        .some(({ tierId }) => tierId === id)
    ) {
      return failure(
        ERROR_CODES.QUOTA_TIER_IN_USE,
        "The quota tier is assigned to users",
      );
    }
    removeMatching(quotaTiers, (entry) => entry.id === id);
    return ok(null);
  });
}

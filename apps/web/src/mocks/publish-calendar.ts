import {
  type PublishCalendarItem,
  type PublishCalendarQuery,
  publishStatusSchema,
} from "@tikhub/shared";
import { canReschedulePublication } from "@/server/publish-scheduling";
import { paginate } from "@/server/serialization";
import { mediaFiles, publishRecords, socialAccounts } from "./data";
import { mockPublicationTarget } from "./publish-targets";
import { mockAdmin, mockOwner, ok, publicationJob } from "./workspace";

export function mockPublishCalendar(
  owner: string,
  query: PublishCalendarQuery,
) {
  const admin = mockAdmin(owner);
  const start = Date.parse(query.from);
  const end = Date.parse(query.to);
  const items = publishRecords
    .flatMap((record): PublishCalendarItem[] => {
      const {
        id,
        status,
        scheduledAt,
        quotaDate,
        mediaFileId,
        socialAccountId,
        platform,
      } = record;
      const instant = Date.parse(scheduledAt);
      if (
        (!admin && record.userId !== owner) ||
        status === publishStatusSchema.enum.draft ||
        instant < start ||
        instant >= end ||
        (query.platform && query.platform !== platform) ||
        (query.socialAccountId && query.socialAccountId !== socialAccountId) ||
        (query.status && query.status !== status)
      )
        return [];
      const account = socialAccounts.find(
        (row) => row.userId === record.userId && row.id === socialAccountId,
      );
      const media = mediaFiles.find(
        (row) => row.userId === record.userId && row.id === mediaFileId,
      );
      if (!account || !media) return [];
      const { batchId, version, copy, scheduleTimeZone } =
        mockPublicationTarget(record);
      return [
        {
          id,
          status,
          scheduledAt,
          quotaUtcDate: quotaDate,
          mediaFileId,
          socialAccountId,
          platform,
          batchId,
          version,
          copy,
          scheduleTimeZone,
          account: {
            displayName: account.displayName,
            username: account.username,
          },
          media: { originalFilename: media.originalFilename },
          ...(admin && { owner: mockOwner(record.userId) }),
          canReschedule: canReschedulePublication(status, publicationJob(id)),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id),
    );
  const offset = (query.page - 1) * query.pageSize;
  return ok(
    paginate(items.slice(offset, offset + query.pageSize), items.length, query),
  );
}

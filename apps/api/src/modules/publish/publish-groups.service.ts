import { Injectable } from "@nestjs/common";
import { mediaFiles, publishRecords as t } from "@tikhub/db";
import type { PublishQuery } from "@tikhub/shared";
import { and, countDistinct, desc, eq, type SQL, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";

@Injectable()
export class PublishGroupsService {
  constructor(private readonly database: DatabaseService) {}

  // A standalone attempt and a batch may share the same ID. Keep their namespaces separate.
  async publishGroupPage(
    where: SQL | undefined,
    query: Pick<PublishQuery, "page" | "pageSize">,
    time: typeof t.createdAt | typeof t.updatedAt,
  ) {
    const db = this.database.getDb();
    const key = sql<string>`case when ${t.batchId} is null then 'record:' || ${t.id} else 'batch:' || ${t.batchId} end`;
    const heads = db
      .selectDistinctOn([key], {
        groupKey: key.as("group_key"),
        stamp: time,
        id: t.id,
      })
      .from(t)
      .where(where)
      .orderBy(key, desc(time), desc(t.id))
      .as("heads");
    const page = db
      .select({ groupKey: heads.groupKey })
      .from(heads)
      .orderBy(desc(heads.stamp), desc(heads.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .as("page_groups");
    const [[{ total }], rows] = await Promise.all([
      db
        .select({ total: countDistinct(key) })
        .from(t)
        .where(where),
      db
        .select({ record: t, originalFilename: mediaFiles.originalFilename })
        .from(t)
        .innerJoin(page, eq(key, page.groupKey))
        .leftJoin(
          mediaFiles,
          and(
            eq(mediaFiles.userId, t.userId),
            eq(mediaFiles.id, t.mediaFileId),
          ),
        )
        .where(where)
        .orderBy(desc(time), desc(t.id)),
    ]);
    return { rows, total };
  }
}

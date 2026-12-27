import { jobs, jobType, mediaFiles } from "@tikhub/db";
import {
  ERROR_CODES,
  inspectionSchema,
  mediaFileStatusSchema,
} from "@tikhub/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { webDb } from "@/server/database";
import { ApiFailure } from "@/server/http";
import { userRoute } from "@/server/user-route";

export function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return userRoute(request, async (user) => {
    const { id } = await params;
    const [result] = await webDb()
      .select({
        status: jobs.status,
        key: mediaFiles.thumbnailKey,
        pending: mediaFiles.thumbnailPending,
      })
      .from(mediaFiles)
      .leftJoin(
        jobs,
        and(
          eq(jobs.type, jobType.inspect_media),
          eq(jobs.dedupeKey, `inspect:${id}`),
        ),
      )
      .where(
        and(
          user.role === "admin" ? undefined : eq(mediaFiles.userId, user.id),
          eq(mediaFiles.id, id),
          eq(mediaFiles.status, mediaFileStatusSchema.enum.ready),
          isNull(mediaFiles.coverForId),
        ),
      )
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    if (!result) throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video not found");
    return inspectionSchema.parse({
      status: result.status,
      hasCover: !!result.key && !result.pending,
    });
  });
}

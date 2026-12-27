import { jobsQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { listJobs } from "@/server/admin/ops";
import { adminRoute } from "@/server/admin/route";
import { queryInput } from "@/server/user-route";

export function GET(request: NextRequest) {
  return adminRoute(request, () =>
    listJobs(queryInput(request, jobsQuerySchema)),
  );
}

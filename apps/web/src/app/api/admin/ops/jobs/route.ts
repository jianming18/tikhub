import { jobsQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { getJobs } from "@/mocks/client";
import { mockAdminRole, mockList } from "@/mocks/route";
import { listJobs } from "@/server/admin/ops";
import { adminRoute } from "@/server/admin/route";
import { queryInput } from "@/server/user-route";

const mockGET = mockList(jobsQuerySchema, getJobs, mockAdminRole);
export function GET(request: NextRequest) {
  return mockEnabled
    ? mockGET(request)
    : adminRoute(request, () => listJobs(queryInput(request, jobsQuerySchema)));
}

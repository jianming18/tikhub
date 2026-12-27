import { adminUsersQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { mockEnabled } from "@/lib/config";
import { getAdminUsers } from "@/mocks/client";
import { mockAdminRole, mockList } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { listUsers } from "@/server/admin/users";
import { queryInput } from "@/server/user-route";

const mockGET = mockList(adminUsersQuerySchema, getAdminUsers, mockAdminRole);
export function GET(request: NextRequest) {
  return mockEnabled
    ? mockGET(request)
    : adminRoute(request, () =>
        listUsers(queryInput(request, adminUsersQuerySchema)),
      );
}

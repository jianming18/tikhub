import { adminUsersQuerySchema } from "@tikhub/shared";
import type { NextRequest } from "next/server";
import { adminRoute } from "@/server/admin/route";
import { listUsers } from "@/server/admin/users";
import { queryInput } from "@/server/user-route";

export function GET(request: NextRequest) {
  return adminRoute(request, () =>
    listUsers(queryInput(request, adminUsersQuerySchema)),
  );
}

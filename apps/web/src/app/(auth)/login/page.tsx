import { ERROR_CODES, notificationLoginTarget } from "@tikhub/shared";
import { redirect } from "next/navigation";
import { AuthAccessPage } from "@/components/auth/access-pages";
import { mockEnabled } from "@/lib/config";
import { getDevSession } from "@/lib/dev-session-server";
import { safeWorkspaceNext } from "@/lib/login-next";
import { authMetadata } from "@/lib/page-metadata";
import { getSessionUser } from "@/server/auth-guard";
import { ApiFailure } from "@/server/http";

export const generateMetadata = () => authMetadata("login");

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const rawNext = (await searchParams).next;
  const target = notificationLoginTarget(rawNext) ?? safeWorkspaceNext(rawNext);
  if (target) {
    const session = mockEnabled
      ? await getDevSession()
      : await getSessionUser().catch((error) => {
          if (
            error instanceof ApiFailure &&
            error.code === ERROR_CODES.USER_DISABLED
          )
            return null;
          throw error;
        });
    if (session) redirect(target);
  }
  return <AuthAccessPage page="login" loginTarget={target} />;
}

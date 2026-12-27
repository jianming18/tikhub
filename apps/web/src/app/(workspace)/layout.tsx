import { userRoleSchema } from "@tikhub/shared";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import type { ReactNode } from "react";
import { PolicyReview } from "@/components/auth/policy-review";
import { AppShell } from "@/components/layout/app-shell";
import { AuthShell } from "@/components/layout/auth-shell";
import { mockEnabled } from "@/lib/config";
import { DevSessionProvider } from "@/lib/dev-session";
import { getDevSession } from "@/lib/dev-session-server";
import { getPageSession } from "@/server/page-session";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const page = mockEnabled ? undefined : await getPageSession();
  const realUser = page?.user;
  const session = realUser
    ? { userId: realUser.id, role: realUser.role, restoreFromStorage: false }
    : await getDevSession();

  const {
    Legal: _legal,
    Admin,
    AdminInsights,
    ...messages
  } = await getMessages();
  const clientMessages =
    session?.role === userRoleSchema.enum.admin
      ? { ...messages, Admin, AdminInsights }
      : messages;
  return (
    <NextIntlClientProvider messages={clientMessages}>
      {page?.connections ? (
        <AuthShell mock={false}>
          <PolicyReview user={page.user} connections={page.connections} />
        </AuthShell>
      ) : (
        <DevSessionProvider initialSession={session} realUser={realUser}>
          <AppShell>{children}</AppShell>
        </DevSessionProvider>
      )}
    </NextIntlClientProvider>
  );
}

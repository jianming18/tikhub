import { ERROR_CODES } from "@tikhub/shared";
import { forbidden, redirect } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { parseAdminTab } from "@/components/admin/admin-sections";
import { AdminWorkspace } from "@/components/admin/admin-workspace";
import { workspaceMetadata } from "@/lib/page-metadata";
import { requireAdmin } from "@/server/auth-guard";
import { isInitialized } from "@/server/database";
import { ApiFailure } from "@/server/http";
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const key = parseAdminTab((await searchParams).tab ?? null);
  if (!key) return workspaceMetadata("admin");
  const [meta, t] = await Promise.all([
    workspaceMetadata("admin"),
    getTranslations("Admin"),
  ]);
  return { ...meta, title: `${t(`tabs.${key}`)} | ${meta.title}` };
}

export default async function AdminPage() {
  await connection();
  if (!(await isInitialized())) redirect("/setup");
  try {
    await requireAdmin();
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error;
    if (error.code === ERROR_CODES.FORBIDDEN) forbidden();
    if (
      error.code === ERROR_CODES.UNAUTHORIZED ||
      error.code === ERROR_CODES.USER_DISABLED
    )
      redirect("/login");
    throw error;
  }
  return <AdminWorkspace />;
}

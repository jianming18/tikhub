import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SetupPage } from "@/components/auth/setup-page";
import { mockEnabled } from "@/lib/config";
import { authMetadata } from "@/lib/page-metadata";
import { isInitialized } from "@/server/database";

export const generateMetadata = () => authMetadata("setup");

export default async function Page() {
  if (!mockEnabled) {
    await connection();
    if (await isInitialized()) redirect("/login");
  }
  return <SetupPage />;
}

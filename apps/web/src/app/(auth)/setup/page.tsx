import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SetupPage } from "@/components/auth/setup-page";
import { authMetadata } from "@/lib/page-metadata";
import { isInitialized } from "@/server/database";

export const generateMetadata = () => authMetadata("setup");

export default async function Page() {
  await connection();
  if (await isInitialized()) redirect("/login");
  return <SetupPage />;
}

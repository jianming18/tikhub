import { redirect } from "next/navigation";
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = new URLSearchParams();
  for (const key of [
    "range",
    "platform",
    "socialAccountId",
    "period",
    "metric",
    "from",
    "to",
    "weekStart",
  ]) {
    const value = params[key];
    if (typeof value === "string" && value) next.set(key, value);
  }
  redirect(next.size ? `/overview?${next}` : "/overview");
}

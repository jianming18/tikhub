import { OverviewDashboard } from "@/components/overview/overview-dashboard";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("overview");

export default function OverviewPage() {
  return <OverviewDashboard />;
}

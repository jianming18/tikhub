import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("analytics");

export default function AnalyticsPage() {
  return <AnalyticsDashboard />;
}

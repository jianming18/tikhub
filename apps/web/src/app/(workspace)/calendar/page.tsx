import { Suspense } from "react";
import { CalendarPage } from "@/components/publish/calendar/calendar-page";
import { WorkspaceScreen } from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("calendar");

export default function PublishCalendarPage() {
  return (
    <WorkspaceScreen page="calendar" headingInContent>
      <Suspense fallback={null}>
        <CalendarPage />
      </Suspense>
    </WorkspaceScreen>
  );
}

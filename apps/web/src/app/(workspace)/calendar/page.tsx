import { Suspense } from "react";
import { CalendarPage } from "@/components/publish/calendar/calendar-page";
import {
  BusinessLoading,
  WorkspaceScreen,
} from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("calendar");

export default function PublishCalendarPage() {
  return (
    <WorkspaceScreen page="calendar" headingInContent>
      <Suspense fallback={<BusinessLoading />}>
        <CalendarPage />
      </Suspense>
    </WorkspaceScreen>
  );
}

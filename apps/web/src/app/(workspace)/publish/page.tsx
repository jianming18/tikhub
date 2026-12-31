import { Suspense } from "react";
import { PublishWorkspace } from "@/components/publish/publish-workspace";
import { WorkspaceScreen } from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("publish");

export default function PublishPage() {
  return (
    <WorkspaceScreen page="publish" headingInContent>
      <Suspense fallback={null}>
        <PublishWorkspace />
      </Suspense>
    </WorkspaceScreen>
  );
}

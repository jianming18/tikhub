import { SettingsWorkspace } from "@/components/settings/settings-workspace";
import { WorkspaceScreen } from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("settings");

export default function SettingsPage() {
  return (
    <WorkspaceScreen page="settings" headingInContent>
      <SettingsWorkspace />
    </WorkspaceScreen>
  );
}

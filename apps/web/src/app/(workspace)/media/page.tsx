import { MediaLibrary } from "@/components/media/media-library";
import { WorkspaceScreen } from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("media");

export default async function MediaPage({
  searchParams,
}: {
  searchParams: Promise<{ file?: string }>;
}) {
  const { file } = await searchParams;
  return (
    <WorkspaceScreen page="media" headingInContent>
      <MediaLibrary
        key={file}
        initialFile={typeof file === "string" ? file : undefined}
      />
    </WorkspaceScreen>
  );
}

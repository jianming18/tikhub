import { mediaOrganizationPatchSchema } from "@tikhub/shared";
import { mockOrganizeMedia } from "@/mocks/media-governance";
import { governanceMutation } from "@/server/governance-route";
import { organizeMedia } from "@/server/media-organization";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return governanceMutation(
    mediaOrganizationPatchSchema,
    (owner, input) => organizeMedia(owner, id, input),
    (owner, input) => mockOrganizeMedia(owner, id, input),
  )(request);
}

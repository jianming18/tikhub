import { adminSettingInputs as settingInputs } from "@tikhub/shared";
import { adminRoute, found } from "@/server/admin/route";
import { saveSettings } from "@/server/admin/settings";
import { parseJsonBody } from "@/server/http";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ domain: string }> },
) {
  const { domain } = await params;
  return adminRoute(request, async (admin) => {
    const key = found(
      Object.hasOwn(settingInputs, domain)
        ? (domain as keyof typeof settingInputs)
        : undefined,
    );
    return saveSettings(
      key,
      await parseJsonBody(request, settingInputs[key]),
      admin.id,
    );
  });
}

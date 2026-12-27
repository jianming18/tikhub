import { type AdminSettings, adminSettingsSchema } from "@tikhub/shared";
import { jsonMutation, workspaceRequest } from "@/lib/workspace-api";

export function saveSettings(
  path: string,
  input: unknown,
): Promise<AdminSettings> {
  return workspaceRequest(
    `/api/admin/settings/${path}`,
    adminSettingsSchema,
    jsonMutation("PUT", input),
  );
}

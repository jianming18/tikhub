import { auditTargetSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";

export function useAuditTarget() {
  const t = useTranslations("AdminInsights");
  return (type: string, id: string | null) => ({
    type: t.has(`targets.${type}`) ? t(`targets.${type}`) : type,
    setting:
      type === auditTargetSchema.enum.setting &&
      id &&
      t.has(`settingsTargets.${id}`)
        ? t(`settingsTargets.${id}`)
        : null,
  });
}

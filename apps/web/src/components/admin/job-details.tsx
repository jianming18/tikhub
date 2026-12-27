import {
  type AdminJob,
  jobTypeSchema,
  r2FailureSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";

export function useJobError() {
  const storage = useTranslations("Admin.Storage");
  const insights = useTranslations("AdminInsights");
  return (job: AdminJob) => {
    const code =
      job.type === jobTypeSchema.enum.r2_usage_sync
        ? r2FailureSchema.safeParse(job.lastError).data
        : undefined;
    if (code) return `${storage(`failures.${code}`)} · ${code}`;
    if (job.lastError === WORKER_FAILURE_CODES.SMTP_RESULT_UNKNOWN) {
      return `${insights(`deliveryErrors.${job.lastError}`)} · ${job.lastError}`;
    }
    return job.lastError ?? "—";
  };
}

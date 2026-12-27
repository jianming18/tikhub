export { caddyRequest, domainConfig } from "./caddy.js";
export {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
} from "./crypto.js";
export { renderEmail } from "./email-templates.js";
export {
  apiEnvSchema,
  EnvironmentValidationError,
  mediaToolEnv,
  parseApiEnv,
  parseDatabaseEnv,
  parseRedisEnv,
  parseWebEnv,
  parseWorkerEnv,
  webEnvSchema,
  workerEnvSchema,
} from "./env.js";
export {
  attachmentDisposition,
  itemError,
  okJson,
  parseInput,
  parseJsonBody,
  parseJsonBytes,
  queryInput,
  readBoundedBody,
} from "./http.js";
export function processStats() {
  try {
    const { user, system } = process.cpuUsage();
    const seconds = process.uptime();
    return seconds > 0
      ? {
          averageCpuCores: (user + system) / 1_000_000 / seconds,
          rssBytes: process.memoryUsage.rss(),
        }
      : null;
  } catch {
    return null;
  }
}
export { createLogger } from "./logger.js";
export {
  hasScheduleOverlap,
  parsePublishSchedule,
  startOfZonedDay,
  zonedDay,
} from "./publish-time.js";
export { collectR2, r2ClientDefaults, r2Endpoint } from "./r2.js";
export * from "./r2-period.js";
export * from "./reports/csv.js";
export * from "./reports/rows.js";
export { createSmtpMailer, mailerFromSettings, smtpFailure } from "./smtp.js";

import { Injectable } from "@nestjs/common";
import {
  adminAuditLogs as audits,
  adminAlertEvents as events,
  jobState,
  jobs,
  paginate,
  platformRequests as requests,
  webErrors,
  webErrorView,
} from "@tikhub/db";
import {
  type AdminLogItem,
  type AdminLogsQuery,
  type AdminLogsResult,
  ApiFailure,
  type adminLogsExportQuerySchema,
  adminLogsResultSchema,
  ERROR_CODES,
  incidentCode,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import {
  assertExportSize,
  csvResponse,
  exportMaxRows,
} from "@tikhub/shared/server";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  ne,
  or,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { jobView } from "./admin-ops.service.js";
import { alertView } from "./alerts.service.js";

function logsCsv({ items, pagination }: AdminLogsResult) {
  assertExportSize(pagination.total);
  return {
    name: "admin-logs.csv",
    headers: [
      "id",
      "timestamp_utc",
      "level",
      "kind",
      "label",
      "target",
      "summary",
    ],
    rows: items.map((r) => [
      r.id,
      r.timestamp,
      r.level,
      r.kind,
      r.label,
      r.target,
      typeof r.summary === "string" ? r.summary : JSON.stringify(r.summary),
    ]),
  };
}

@Injectable()
export class AdminLogsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly rateLimit: RateLimitService,
    private readonly audit: AdminAuditService,
  ) {}

  // Rebuild the public summary from the same field allowlists used at write time.
  private auditView(row: typeof audits.$inferSelect) {
    const { changeSummary: source, actionType, targetId } = row;
    const changed = Array.isArray(source.changedFields)
      ? source.changedFields
      : [];
    const changeSummary = this.audit.summary(actionType, targetId, {
      ...Object.fromEntries(changed.map((key) => [key, true])),
      ...source,
    });
    if ("credentialsUpdated" in changeSummary)
      changeSummary.credentialsUpdated = source.credentialsUpdated === true;
    return { ...row, changeSummary, createdAt: row.createdAt.toISOString() };
  }

  listAdminLogs(adminId: string, query: AdminLogsQuery) {
    return this.database.getDb().transaction(
      async (tx) => {
        const { kind, level, page, pageSize } = query;
        const { from, to, q } = query;
        function filters(at: SQLWrapper, ...fields: SQLWrapper[]) {
          return and(
            from
              ? sql`${at} >= ${new Date(from).toISOString()}::timestamptz`
              : undefined,
            to
              ? sql`${at} < ${new Date(to).toISOString()}::timestamptz`
              : undefined,
            q
              ? or(
                  ...fields.map(
                    (field) =>
                      sql`strpos(lower(${field}::text),lower(${q})) > 0`,
                  ),
                )
              : undefined,
          );
        }
        const own = and(
          eq(events.adminUserId, adminId),
          filters(
            events.triggeredAt,
            events.id,
            events.subjectKey,
            events.alertType,
          ),
        );
        const auditFilter = filters(
          audits.createdAt,
          audits.id,
          audits.targetId,
          audits.actionType,
        );
        const jobFilter = and(
          eq(jobs.status, jobState.failed),
          filters(
            jobs.updatedAt,
            jobs.id,
            jobs.type,
            sql`case when ${inArray(jobs.lastError, [...Object.values(ERROR_CODES), ...Object.values(WORKER_FAILURE_CODES)])} then ${jobs.lastError} end`,
          ),
        );
        const issues = and(
          filters(
            requests.occurredAt,
            requests.id,
            requests.socialAccountId,
            requests.platform,
            requests.endpoint,
            sql`case when ${requests.outcome}='limited' then 'rate_limited' else 'auth_error' end`,
          ),
          or(
            eq(requests.outcome, "limited"),
            eq(requests.outcome, "auth_error"),
            and(
              eq(requests.endpoint, "oauth_token"),
              ne(requests.outcome, "success"),
            ),
          ),
        );
        // Limit the merged keys before loading JSON details. All branches retain timestamp precision.
        const alerts = tx
          .select({
            id: events.id,
            at: sql<Date>`${events.triggeredAt}`.as("at_time"),
            kind: sql<string>`'alert'`.as("kind"),
            level: sql<
              AdminLogItem["level"]
            >`case when ${events.resolvedAt} is null then 'error' else 'warn' end`.as(
              "stream_level",
            ),
          })
          .from(events)
          .where(own);
        const history = tx
          .select({
            id: audits.id,
            at: sql<Date>`${audits.createdAt}`.as("at_time"),
            kind: sql<string>`'audit'`.as("kind"),
            level: sql<AdminLogItem["level"]>`'info'`.as("stream_level"),
          })
          .from(audits)
          .where(auditFilter);
        const failures = tx
          .select({
            id: requests.id,
            at: sql<Date>`${requests.occurredAt}`.as("at_time"),
            kind: sql<string>`'platform'`.as("kind"),
            level: sql<
              AdminLogItem["level"]
            >`case when ${requests.outcome}='limited' then 'warn' else 'error' end`.as(
              "stream_level",
            ),
          })
          .from(requests)
          .where(issues);
        const failedJobs = tx
          .select({
            id: jobs.id,
            at: sql<Date>`${jobs.updatedAt}`.as("at_time"),
            kind: sql<string>`'job'`.as("kind"),
            level: sql<AdminLogItem["level"]>`'error'`.as("stream_level"),
          })
          .from(jobs)
          .where(jobFilter);
        const web = tx
          .select({
            id: webErrors.id,
            at: sql<Date>`${webErrors.occurredAt}`.as("at_time"),
            kind: sql<string>`'web'`.as("kind"),
            level: sql<AdminLogItem["level"]>`${webErrors.level}`.as(
              "stream_level",
            ),
          })
          .from(webErrors)
          .where(
            filters(
              webErrors.occurredAt,
              webErrors.id,
              webErrors.label,
              webErrors.target,
            ),
          );
        const stream = alerts
          .unionAll(web)
          .unionAll(history)
          .unionAll(failures)
          .unionAll(failedJobs)
          .as("stream");
        const sourceFilter = kind === "all" ? undefined : eq(stream.kind, kind);
        const counts = { all: 0, info: 0, warn: 0, error: 0 };
        for (const row of await tx
          .select({ level: stream.level, n: count() })
          .from(stream)
          .where(sourceFilter)
          .groupBy(stream.level)) {
          counts[row.level] = row.n;
          counts.all += row.n;
        }
        const keys = tx
          .select()
          .from(stream)
          .where(
            and(
              sourceFilter,
              level === "all" ? undefined : eq(stream.level, level),
            ),
          )
          .orderBy(desc(stream.at), desc(stream.id), desc(stream.kind))
          .limit(pageSize)
          .offset((page - 1) * pageSize)
          .as("page_keys");
        const rows = await tx
          .select({
            entryLevel: keys.level,
            event: events,
            audit: audits,
            request: requests,
            task: jobs,
            web: webErrors,
          })
          .from(keys)
          .leftJoin(
            webErrors,
            and(eq(keys.kind, "web"), eq(webErrors.id, keys.id)),
          )
          .leftJoin(jobs, and(eq(keys.kind, "job"), eq(jobs.id, keys.id)))
          .leftJoin(
            events,
            and(eq(keys.kind, "alert"), eq(events.id, keys.id), own),
          )
          .leftJoin(audits, and(eq(keys.kind, "audit"), eq(audits.id, keys.id)))
          .leftJoin(
            requests,
            and(eq(keys.kind, "platform"), eq(requests.id, keys.id)),
          )
          .orderBy(desc(keys.at), desc(keys.id), desc(keys.kind));
        const items = rows.map(
          ({ entryLevel, event, audit, request, task, web }) => {
            if (web) return webErrorView(web);
            if (task)
              return {
                kind: "job",
                level: entryLevel,
                id: task.id,
                target: task.id,
                timestamp: task.updatedAt.toISOString(),
                label: task.type,
                summary: jobView({
                  ...task,
                  lastError: incidentCode(task.lastError),
                }),
              };
            if (request) {
              const limited = request.outcome === "limited";
              return {
                kind: "platform",
                level: entryLevel,
                id: request.id,
                timestamp: request.occurredAt.toISOString(),
                platform: request.platform,
                endpoint: request.endpoint,
                target: request.socialAccountId ?? request.endpoint,
                label: limited ? "rate_limited" : "auth_error",
                summary: limited
                  ? "平台接口触发限流，请稍后重试。"
                  : request.endpoint === "oauth_callback"
                    ? "授权回调未完成，请重新授权。"
                    : request.endpoint === "oauth_token"
                      ? "令牌请求失败，请检查授权配置和平台连接。"
                      : "平台拒绝授权，请检查账号权限或重新授权。",
              };
            }
            if (event)
              return {
                id: event.id,
                kind: "alert",
                level: entryLevel,
                timestamp: event.triggeredAt.toISOString(),
                label: event.alertType,
                status: event.resolvedAt ? "resolved" : "unresolved",
                target: event.subjectKey,
                summary: alertView(event),
              };
            if (!audit) throw new Error("Missing log row");
            return {
              id: audit.id,
              kind: "audit",
              level: entryLevel,
              timestamp: audit.createdAt.toISOString(),
              label: audit.actionType,
              target: audit.targetId,
              summary: this.auditView(audit),
            };
          },
        );
        return adminLogsResultSchema.parse({
          counts,
          ...paginate(items, counts[level], query),
        });
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async exportLogs(
    adminId: string,
    query: z.output<typeof adminLogsExportQuerySchema>,
  ) {
    const retryAfter = await this.rateLimit.consumeExportBudget(adminId);
    if (retryAfter)
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMITED,
        "Too many report exports",
        undefined,
        { "Retry-After": String(retryAfter) },
      );
    // Read one bounded snapshot. Pagination is never accepted from the export URL.
    const result = await this.listAdminLogs(adminId, {
      ...query,
      page: 1,
      pageSize: exportMaxRows + 1,
    });
    return csvResponse(logsCsv(result));
  }
}

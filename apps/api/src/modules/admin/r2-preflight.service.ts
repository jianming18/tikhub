import { Injectable } from "@nestjs/common";
import { reserveR2Probe } from "@tikhub/db";
import {
  storagePreflightResultSchema,
  type storagePreflightSchema,
} from "@tikhub/shared";
import { collectR2, fetchR2Period } from "@tikhub/shared/server";
import { inspectBucket } from "@tikhub/storage";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { SessionService } from "../auth/session.service.js";

type Input = z.infer<typeof storagePreflightSchema>;
type Result = z.infer<typeof storagePreflightResultSchema>;

@Injectable()
export class R2PreflightService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
  ) {}

  async inspectR2(input: Input): Promise<Result> {
    const { accountId, bucket, accessKeyId, secretAccessKey, analyticsToken } =
      input;
    const origin = await this.sessions.siteOrigin();
    const signal = AbortSignal.timeout(20000);
    const subscription = await fetchR2Period(accountId, analyticsToken, signal);
    const period =
      subscription && "period" in subscription
        ? {
            periodStart: subscription.period.periodStart.toISOString(),
            periodEnd: subscription.period.periodEnd.toISOString(),
          }
        : null;
    const window = period;
    const now = Date.now();
    // A short probe on an unverified period can diagnose Analytics permission only.
    const cycle = window
      ? {
          periodStart: new Date(window.periodStart),
          periodEnd: new Date(window.periodEnd),
        }
      : {
          periodStart: new Date(now - 3600000),
          periodEnd: new Date(now + 60000),
        };
    const statistics = await collectR2(
      { accountId, bucket, ...cycle },
      analyticsToken,
      signal,
    );
    const base: Result = {
      storage: false,
      cors: "unknown",
      period,
      analytics: statistics.analytics === true,
    };
    if (!base.analytics)
      return {
        ...base,
        issue:
          statistics.error === "permission"
            ? "permission"
            : statistics.error === "rate"
              ? "rate"
              : statistics.error === "period"
                ? "period"
                : "upstream",
      };
    if (!window && subscription && "error" in subscription)
      return {
        ...base,
        issue:
          subscription.error === "permission" ? "billing" : subscription.error,
      };
    if (!window || (!statistics.operations && !statistics.emptyOperations))
      return { ...base, issue: "missing" };
    if (
      !(await reserveR2Probe(
        this.database.getDb(),
        { accountId, ...cycle },
        statistics.operations,
        0,
        2,
      ))
    )
      return { ...base, issue: "budget" };
    const bucketResult = await inspectBucket({
      accountId,
      bucket,
      accessKeyId,
      secretAccessKey,
      origin,
      signal,
    });
    return storagePreflightResultSchema.parse({
      ...base,
      ...bucketResult,
      issue: bucketResult.storage ? undefined : "bucket",
    });
  }
}

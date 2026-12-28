import { Injectable } from "@nestjs/common";
import type { Db } from "@tikhub/db";
import { RedisService } from "../../common/redis.service.js";
import { RequestSamplesService } from "../../common/request-samples.service.js";
import { reconcileAlerts, scanAdminAlerts } from "./alert-detector.js";

@Injectable()
export class AlertDetectorService {
  constructor(
    private readonly redis: RedisService,
    private readonly samples: RequestSamplesService,
  ) {}

  reconcileAlerts(
    db: Db,
    subscription: Parameters<typeof reconcileAlerts>[1],
    observations: Parameters<typeof reconcileAlerts>[2],
    now: Date,
  ) {
    return reconcileAlerts(db, subscription, observations, now);
  }

  scanAdminAlerts(db: Db, now = new Date()) {
    return scanAdminAlerts(db, now, {
      flushRequestSamples: (target, at) =>
        this.samples.flushRequestSamples(target, at),
      authLimitCount: (target, at) => this.samples.authLimitCount(target, at),
      webhookProcessing: (target, at) =>
        this.samples.webhookProcessing(target, at),
      redis: () => this.redis.getAppRedis(),
    });
  }
}

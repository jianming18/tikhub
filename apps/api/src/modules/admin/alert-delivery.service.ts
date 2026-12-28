import { Injectable } from "@nestjs/common";
import type { adminAlertEvents, Db } from "@tikhub/db";
import type { mailerFromSettings } from "@tikhub/shared/server";
import { SessionService } from "../auth/session.service.js";
import { dispatchAdminAlerts, sendAlert } from "./alert-delivery.js";

@Injectable()
export class AlertDeliveryService {
  constructor(private readonly sessions: SessionService) {}

  sendAlert(
    event: Pick<
      typeof adminAlertEvents.$inferSelect,
      "alertType" | "subjectKey" | "observedValue" | "id"
    >,
    email: string,
    mailer: NonNullable<ReturnType<typeof mailerFromSettings>>,
  ) {
    return sendAlert(event, email, mailer, () => this.sessions.siteOrigin());
  }

  dispatchAdminAlerts(db: Db, master: string) {
    return dispatchAdminAlerts(db, master, () => this.sessions.siteOrigin());
  }
}

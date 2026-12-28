import { Injectable } from "@nestjs/common";
import {
  auditSummary,
  type Transaction,
  tourAuditChanges,
  writeAdminAudit,
} from "@tikhub/db";
import type { auditActionSchema, Tour } from "@tikhub/shared";
import type { z } from "zod";

type Action = z.output<typeof auditActionSchema>;

@Injectable()
export class AdminAuditService {
  write(
    tx: Transaction,
    actorId: string | undefined,
    actionType: Action,
    targetType: string,
    targetId: string | null,
    input: Record<string, unknown> = {},
  ) {
    return writeAdminAudit(
      tx,
      actorId,
      actionType,
      targetType,
      targetId,
      input,
    );
  }

  summary(type: Action, target: string | null, input: Record<string, unknown>) {
    return auditSummary(type, target, input);
  }

  tourChanges(previous: Tour, next: Tour) {
    return tourAuditChanges(previous, next);
  }
}

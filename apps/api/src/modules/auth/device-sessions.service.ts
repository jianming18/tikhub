import { Injectable } from "@nestjs/common";
import type { Transaction } from "@tikhub/db";
import { SessionService } from "./session.service.js";

@Injectable()
export class DeviceSessionsService {
  constructor(private readonly sessions: SessionService) {}

  revokeSessions(tx: Transaction, owner: string) {
    return this.sessions.revokeSessions(tx, owner);
  }

  clearSessionCache(owner: string, rows: { token: string }[]) {
    return this.sessions.clearSessionCache(owner, rows);
  }
}

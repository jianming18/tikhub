import { Injectable } from "@nestjs/common";
import { SessionService } from "./session.service.js";

@Injectable()
export class MailerService {
  constructor(private readonly sessions: SessionService) {}

  readMailer() {
    return this.sessions.readMailer();
  }

  requireMailer() {
    return this.sessions.requireMailer();
  }

  createMailer(config: Parameters<SessionService["createMailer"]>[0]) {
    return this.sessions.createMailer(config);
  }
}

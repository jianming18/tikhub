import { Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import {
  aiCandidatesInputSchema,
  aiDraftCandidatesInputSchema,
  aiGenerateSchema,
  type ProfileUser,
} from "@tikhub/shared";
import type { Request as ExpressRequest } from "express";
import { CurrentUser, RequireUser } from "../../common/decorators.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { parseBody } from "../../common/request.js";
import { AiService } from "./ai.service.js";
import { AiCandidatesService } from "./ai-candidates.service.js";

@Controller("ai")
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly aiCandidates: AiCandidatesService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Get("availability")
  @RequireUser()
  availability() {
    return this.ai.aiAvailability();
  }

  @Post("generate")
  @RequireUser()
  @HttpCode(200)
  async generate(@CurrentUser() user: ProfileUser, @Req() req: ExpressRequest) {
    const input = await parseBody(req, aiGenerateSchema);
    await this.rateLimit.limitAiRequest(user.id);
    return this.ai.generateCopy(input);
  }

  @Post("candidates")
  @RequireUser()
  @HttpCode(200)
  async candidates(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, aiCandidatesInputSchema);
    return this.aiCandidates.requestCandidates(user.id, input);
  }

  @Post("drafts/candidates")
  @RequireUser()
  @HttpCode(200)
  async draftCandidates(
    @CurrentUser() user: ProfileUser,
    @Req() req: ExpressRequest,
  ) {
    const input = await parseBody(req, aiDraftCandidatesInputSchema);
    return this.aiCandidates.requestDraftCandidates(user.id, input);
  }
}

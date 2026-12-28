import { Module } from "@nestjs/common";
import { AiController } from "./ai.controller.js";
import { AiService } from "./ai.service.js";
import { AiCandidatesService } from "./ai-candidates.service.js";

@Module({
  controllers: [AiController],
  providers: [AiService, AiCandidatesService],
  exports: [AiService, AiCandidatesService],
})
export class AiModule {}

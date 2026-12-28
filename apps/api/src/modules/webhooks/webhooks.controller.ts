import { Controller, Get, Param, Post, Req, Res } from "@nestjs/common";
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
} from "express";
import { Public, RawResponse } from "../../common/decorators.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { TikTokWebhookService } from "./tiktok-webhook.service.js";
import { YouTubeCallbackService } from "./youtube-callback.service.js";

@Public()
@Controller("webhooks")
export class WebhooksController {
  constructor(
    private readonly adapter: WebResponseAdapter,
    private readonly tiktok: TikTokWebhookService,
    private readonly youtube: YouTubeCallbackService,
  ) {}

  @Post("tiktok")
  @RawResponse()
  async tiktokWebhook(@Req() req: ExpressRequest, @Res() res: ExpressResponse) {
    await this.tiktok.receiveTikTokWebhook(this.adapter.toWebRequest(req));
    this.adapter.sendWebResponse(
      res,
      new Response(null, {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }),
    );
  }

  @Get("youtube/:callbackId")
  @RawResponse()
  async youtubeVerify(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("callbackId") callbackId: string,
  ) {
    const challenge = await this.youtube.youtubeCallback(
      this.adapter.toWebRequest(req),
      callbackId,
    );
    this.sendYouTube(res, challenge);
  }

  @Post("youtube/:callbackId")
  @RawResponse()
  async youtubeNotify(
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
    @Param("callbackId") callbackId: string,
  ) {
    const challenge = await this.youtube.youtubeCallback(
      this.adapter.toWebRequest(req),
      callbackId,
    );
    this.sendYouTube(res, challenge);
  }

  private sendYouTube(res: ExpressResponse, challenge: string | null) {
    this.adapter.sendWebResponse(
      res,
      new Response(challenge, {
        status: challenge === null ? 204 : 200,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
      }),
    );
  }
}

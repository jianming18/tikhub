import { Injectable } from "@nestjs/common";
import { clientErrorSchema } from "@tikhub/shared";
import { readBoundedBody } from "@tikhub/shared/server";
import { WebErrorsService } from "../../common/web-errors.service.js";

@Injectable()
export class ClientErrorsService {
  constructor(private readonly webErrors: WebErrorsService) {}

  // Login errors occur before a session exists. Accept only small same-origin reports.
  async report(request: Request): Promise<Response> {
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (!origin || (site && site !== "same-origin"))
      return new Response(null, { status: 403 });
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      return new Response(null, { status: 415 });
    let report: typeof clientErrorSchema._output;
    try {
      const url = new URL(request.url);
      if (
        origin !== url.origin &&
        !(
          site === "same-origin" &&
          new URL(origin).host === request.headers.get("host")
        )
      )
        return new Response(null, { status: 403 });
      const bytes = await readBoundedBody(request, 512, () => new Error());
      report = clientErrorSchema.parse(JSON.parse(bytes.toString()));
    } catch {
      return new Response(null, { status: 400 });
    }
    try {
      await this.webErrors.recordClientError(report);
      return new Response(null, { status: 204 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
}

import { clientErrorSchema } from "@tikhub/shared";
import { readBoundedBody } from "@/server/http";
import { recordWebError } from "@/server/web-errors";

// Login errors occur before a session exists. Accept only small same-origin reports.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin"))
    return new Response(null, { status: 403 });
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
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
    await recordWebError(report);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}

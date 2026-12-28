import { Injectable } from "@nestjs/common";
import type { AdminHealth } from "@tikhub/shared";
import { caddyRequest } from "@tikhub/shared/server";
import { LoggerService } from "../../common/logger.service.js";

type Responses = AdminHealth["caddy"]["responses"];
type Sample = { generation: string; at: number; codes: Record<string, number> };
const maxGap = 120_000;

export function parseGateway(text: string, at: number): Sample | null {
  const started = /^process_start_time_seconds (\S+)$/m.exec(text)?.[1];
  const loaded =
    /^caddy_config_last_reload_success_timestamp_seconds (\S+)$/m.exec(
      text,
    )?.[1];
  if (
    ![started, loaded].every(
      (value) => Number.isFinite(Number(value)) && Number(value) > 0,
    )
  )
    return null;
  const codes: Sample["codes"] = {};
  // Both deployment configurations place encode first. Summing nested handlers
  // or other histogram families would count the same response more than once.
  for (const line of text.split("\n")) {
    if (!line.startsWith("caddy_http_request_duration_seconds_count{"))
      continue;
    const match = /\{([^}]+)\} (\S+)$/.exec(line);
    if (!match) return null;
    const labels = match[1].split(",");
    if (!labels.includes('handler="encode"')) continue;
    const code = labels
      .find((label) => label.startsWith("code="))
      ?.match(/^code="([1-5]\d\d)"$/)?.[1];
    const value = Number(match[2]);
    if (!code || !Number.isSafeInteger(value) || value < 0) return null;
    codes[code] = (codes[code] ?? 0) + value;
    if (!Number.isSafeInteger(codes[code])) return null;
  }
  return Object.keys(codes).length
    ? { at, generation: `${started}:${loaded}`, codes }
    : null;
}

export function responseDelta(
  before: Sample | undefined,
  after: Sample,
): Responses {
  if (
    !before ||
    before.generation !== after.generation ||
    after.at <= before.at ||
    after.at - before.at > maxGap
  )
    return null;
  for (const [code, n] of Object.entries(before.codes)) {
    if (!(code in after.codes) || after.codes[code] < n) return null;
  }
  const codes: Sample["codes"] = {};
  for (const [code, n] of Object.entries(after.codes)) {
    const diff = n - (before.codes[code] ?? 0);
    if (diff) codes[code] = diff;
  }
  return {
    from: new Date(before.at).toISOString(),
    to: new Date(after.at).toISOString(),
    codes,
  };
}

@Injectable()
export class GatewayService {
  private gatewayMetrics?: { last: Sample; responses: Responses };

  constructor(private readonly logger: LoggerService) {}

  async collectGateway(base?: string) {
    if (!base) return;
    try {
      const url = new URL("/metrics", base);
      const response = await fetch(
        url,
        caddyRequest(url, 2500, { accept: "text/plain" }),
      );
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error();
      }
      let text = "";
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        text += decoder.decode(chunk, { stream: true });
        if (text.length > 4_194_304) throw new Error();
      }
      const last = parseGateway(text + decoder.decode(), Date.now());
      if (!last) throw new Error();
      this.gatewayMetrics = {
        last,
        responses: responseDelta(this.gatewayMetrics?.last, last),
      };
    } catch (err) {
      this.logger.warn({ err }, "Gateway metrics unavailable");
      this.gatewayMetrics = undefined;
    }
  }

  gatewayResponses(): Responses {
    const data = this.gatewayMetrics;
    return data && Date.now() - data.last.at <= maxGap ? data.responses : null;
  }
}

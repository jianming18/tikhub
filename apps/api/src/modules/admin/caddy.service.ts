import { Injectable } from "@nestjs/common";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import { caddyRequest, domainConfig } from "@tikhub/shared/server";
import { getApiEnv } from "../../config/env.js";

@Injectable()
export class CaddyService {
  private caddyUrl(path: string) {
    const base = getApiEnv().CADDY_ADMIN_URL;
    return base ? new URL(path, base) : undefined;
  }

  async caddyOnline() {
    const url = this.caddyUrl("/config/");
    if (!url) return false;
    return fetch(url, caddyRequest(url, 2500))
      .then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      })
      .catch(() => false);
  }

  async applyDomain(domain: string, closeBootstrap = false) {
    const url = this.caddyUrl("/load");
    if (!url)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Caddy Admin API is unavailable",
      );
    const config = domainConfig(
      domain,
      new URL(getApiEnv().BETTER_AUTH_URL).hostname,
      url.origin,
      closeBootstrap,
    );
    const ok = await fetch(url, {
      method: "POST",
      ...caddyRequest(url, 10000, { "content-type": "application/json" }),
      body: JSON.stringify(config),
    })
      .then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      })
      .catch(() => false);
    if (!ok)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Caddy did not apply the site configuration",
      );
  }
}

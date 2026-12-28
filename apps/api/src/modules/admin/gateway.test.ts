import { expect, it, vi } from "vitest";
import {
  GatewayService,
  parseGateway,
  responseDelta,
} from "./gateway.service.js";

const counter = "caddy_http_request_duration_seconds_count";
const metrics = `process_start_time_seconds 1.77e+09
caddy_config_last_reload_success_timestamp_seconds 1.78e+09
caddy_admin_http_requests_total{code="200",handler="admin"} 42
${counter}{code="200",handler="reverse_proxy",server="site"} 20
${counter}{code="200",handler="encode",method="GET",server="site"} 20
${counter}{code="200",handler="encode",method="POST",server="bootstrap"} 2
${counter}{code="502",handler="encode",method="GET",server="site"} 1`;

it("counts only gateway responses across both servers and rejects discontinuities", () => {
  const first = parseGateway(metrics, 0);
  expect(first?.codes).toEqual({ 200: 22, 502: 1 });
  if (!first) throw new Error();
  const next = { ...first, at: 60000 };
  expect(responseDelta(undefined, next)).toBeNull();
  expect(responseDelta(first, next)?.codes).toEqual({});
  expect(
    responseDelta(first, { ...next, codes: { 200: 25, 404: 1, 502: 1 } })
      ?.codes,
  ).toEqual({ 200: 3, 404: 1 });
  const changes: Partial<typeof next>[] = [
    { at: 121000 },
    { generation: "reload" },
    { codes: { 200: 25 } },
    { codes: { 200: 21, 502: 1 } },
  ];
  for (const change of changes) {
    expect(responseDelta(first, { ...next, ...change })).toBeNull();
  }
  expect(parseGateway(metrics.replaceAll("encode", "other"), 0)).toBeNull();
  expect(parseGateway(metrics.replace(/ 1$/, " NaN"), 0)).toBeNull();
});

it("drops stale samples and requires a fresh baseline after a failed scrape", async () => {
  vi.useFakeTimers();
  const request = vi.fn(async () => new Response(metrics));
  vi.stubGlobal("fetch", request);
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const gateway = new GatewayService(logger as never);
  const poll = () => gateway.collectGateway("http://caddy:2019");
  try {
    await poll();
    expect(request).toHaveBeenCalledWith(
      new URL("http://caddy:2019/metrics"),
      expect.objectContaining({
        redirect: "error",
        headers: { accept: "text/plain", origin: "http://caddy:2019" },
      }),
    );
    vi.advanceTimersByTime(60000);
    await poll();
    expect(gateway.gatewayResponses()?.codes).toEqual({});
    vi.advanceTimersByTime(120001);
    expect(gateway.gatewayResponses()).toBeNull();
    request.mockRejectedValueOnce(new Error("offline"));
    await poll();
    expect(logger.warn).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      "Gateway metrics unavailable",
    );
    vi.advanceTimersByTime(1);
    await poll();
    expect(gateway.gatewayResponses()).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

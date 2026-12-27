export function retryAfterMs(response: Response, now: Date) {
  const after = response.headers.get("Retry-After") ?? "";
  const ms = /^\d+$/.test(after)
    ? Number(after) * 1000
    : Date.parse(after) - now.getTime();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

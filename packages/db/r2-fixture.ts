import { vi } from "vitest";

const endpoints = vi.hoisted(() => new Map<string, string>());
vi.mock("@tikhub/shared/server", async (original) => {
  const server = await original<typeof import("@tikhub/shared/server")>();
  return {
    ...server,
    r2Endpoint: (accountId: string) =>
      endpoints.get(accountId) ?? server.r2Endpoint(accountId),
  };
});
export function r2Fixture(endpoint: string, bucket: string) {
  const accountId = crypto.randomUUID().replaceAll("-", "");
  endpoints.set(accountId, endpoint);
  return {
    bucket,
    accountId,
    analyticsEncrypted: "unused",
    periodStart: new Date(Date.now() - 60000),
    periodEnd: new Date(Date.now() + 86400000),
    sampleAt: new Date(),
    operationsAt: new Date(),
    objectBytes: 0n,
    classA: 0,
    classB: 0,
    nextSyncAt: new Date(Date.now() + 300000),
  };
}

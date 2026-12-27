import { type AdminStorageNode, storageNodeStatusSchema } from "@tikhub/shared";

const nodeStatuses = storageNodeStatusSchema.enum;

export function mockR2(accountId: string) {
  const time = new Date().toISOString();
  return {
    accountId,
    hasAnalyticsToken: true,
    objectBytes: 200000000,
    lastSuccessAt: time,
    reservedBytes: 0,
    classA: 1200,
    classB: 9000,
    sampleAt: time,
    operationsAt: time,
    nextSyncAt: new Date(Date.now() + 300000).toISOString(),
    fresh: true,
    writeAvailable: true,
    pauseReason: null,
  };
}
export const seedStorage: Omit<AdminStorageNode, "usedBytes">[] = [
  {
    ...mockR2("1".repeat(32)),
    id: "storage-primary",
    nextSyncAt: new Date().toISOString(),
    name: "Primary",
    status: nodeStatuses.active,
    capacityLimitBytes: 2 * 1000 ** 3,
    bucket: "tikhub-media",
    hasCredentials: true,
  },
  {
    ...mockR2("2".repeat(32)),
    id: "storage-east",
    nextSyncAt: new Date().toISOString(),
    name: "East",
    status: nodeStatuses.active,
    capacityLimitBytes: 1000 ** 3,
    bucket: "tikhub-east",
    hasCredentials: true,
  },
  {
    ...mockR2("3".repeat(32)),
    id: "storage-west",
    name: "West",
    status: nodeStatuses.readonly,
    writeAvailable: false,
    capacityLimitBytes: 1000 ** 3,
    bucket: "tikhub-west",
    hasCredentials: true,
  },
  {
    ...mockR2("4".repeat(32)),
    id: "storage-archive",
    name: "Archive",
    status: nodeStatuses.readonly,
    writeAvailable: false,
    capacityLimitBytes: 0,
    bucket: "tikhub-archive",
    hasCredentials: true,
  },
];

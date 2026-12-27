import {
  ERROR_CODES,
  jobStatusSchema,
  storageNodeStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { syncStorageNode } from "./admin-storage";
import { getJobs, getStorageNodes } from "./client";
import { jobs, storageNodes } from "./data";

const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
const status = jobStatusSchema.enum;
afterEach(() => vi.useRealTimers());

it.each([
  ["storage-primary", status.succeeded],
  ["storage-east", status.failed],
  ["storage-west", status.cancelled],
] as const)(
  "tracks R2 samples and terminal status for %s",
  async (id, expected) => {
    vi.useFakeTimers();
    const node = storageNodes.find((n) => n.id === id);
    expect.assert(node);
    const original = { ...node };
    const start = Date.now();
    node.nextSyncAt = new Date(start).toISOString();
    const sync = syncStorageNode(admin, id);
    expect.assert(sync.ok);
    const jobId = sync.data.taskId;
    async function lookup() {
      const result = await getJobs(admin, { jobId, page: 1, pageSize: 8 });
      expect.assert(result.ok);
      return result.data.items;
    }
    try {
      expect(await lookup()).toMatchObject([
        { id: jobId, status: status.queued, payload: { nodeId: id } },
      ]);
      vi.setSystemTime(start + 1500);
      expect(await lookup()).toMatchObject([{ status: status.running }]);
      expect(syncStorageNode(admin, id)).toEqual(sync);
      expect(node.sampleAt).toBe(original.sampleAt);
      if (expected === status.cancelled)
        node.status = storageNodeStatusSchema.enum.disabled;
      vi.setSystemTime(start + 5000);
      await getStorageNodes(admin);
      expect(await lookup()).toMatchObject([{ status: expected }]);
      if (expected === status.succeeded) {
        expect(node.sampleAt).not.toBe(original.sampleAt);
        expect(node.operationsAt).toBe(node.sampleAt);
        expect(node.fresh).toBe(true);
      } else expect(node.sampleAt).toBe(original.sampleAt);
      if (expected === status.failed) {
        expect(node.fresh).toBe(false);
        expect(jobs.find((job) => job.id === jobId)?.lastError).toBe(
          "upstream",
        );
        expect(node).not.toHaveProperty("syncError");
      }
      if (expected !== status.cancelled)
        expect(syncStorageNode(admin, id)).toMatchObject({
          ok: false,
          error: {
            code: ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
            details: { retryAt: node.nextSyncAt },
          },
        });
    } finally {
      Object.assign(node, original);
      const index = jobs.findIndex((job) => job.id === jobId);
      if (index >= 0) jobs.splice(index, 1);
    }
    expect(await lookup()).toEqual([]);
  },
);

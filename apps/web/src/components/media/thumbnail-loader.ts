import { thumbnailBatchSize, thumbnailResponseSchema } from "@tikhub/shared";
import { jsonMutation, workspaceRequest } from "@/lib/workspace-api";

const cache = new Map<string, { url: string; expiresAt: number }>();
const inflight = new Map<string, Promise<string | null>>();
const queue = new Map<string, (url: string | null) => void>();

export function cachedThumbnail(id: string) {
  const entry = cache.get(id);
  return entry && entry.expiresAt > Date.now() ? entry.url : null;
}

export function loadThumbnailUrl(id: string): Promise<string | null> {
  const cached = cachedThumbnail(id);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(id);
  if (pending) return pending;
  const request = new Promise<string | null>((resolve) => {
    if (!queue.size) setTimeout(flush, 0);
    queue.set(id, resolve);
  });
  inflight.set(id, request);
  return request;
}

function flush() {
  const entries = Array.from(queue);
  queue.clear();
  for (let i = 0; i < entries.length; i += thumbnailBatchSize) {
    void loadBatch(entries.slice(i, i + thumbnailBatchSize));
  }
}

async function loadBatch(entries: [string, (url: string | null) => void][]) {
  const started = Date.now();
  const response = await workspaceRequest(
    "/api/media/thumbnails",
    thumbnailResponseSchema,
    jsonMutation("POST", { mediaFileIds: entries.map(([id]) => id) }),
  ).catch(() => null);
  const urls = new Map(response?.items.map(({ id, url }) => [id, url]));
  // Leave time for the browser to start a lazy image fetch before expiry.
  const expiresAt = started + ((response?.expiresIn ?? 0) - 15) * 1000;
  for (const [id, resolve] of entries) {
    const url = urls.get(id) ?? null;
    if (url) cache.set(id, { url, expiresAt });
    inflight.delete(id);
    resolve(url);
  }
  for (const [id, entry] of cache) {
    if (entry.expiresAt <= Date.now() || cache.size > 128) cache.delete(id);
  }
}

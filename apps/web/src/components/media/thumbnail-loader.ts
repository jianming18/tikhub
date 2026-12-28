import {
  ERROR_CODES,
  thumbnailBatchSize,
  thumbnailResponseSchema,
} from "@tikhub/shared";
import { reportClientError } from "@/lib/client-errors";
import {
  jsonMutation,
  WorkspaceRequestError,
  workspaceRequest,
} from "@/lib/workspace-api";

const RETRY_DELAY_MS = 1000;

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

function retryable(error: unknown) {
  if (!(error instanceof WorkspaceRequestError)) return true;
  return (
    error.code === ERROR_CODES.INTERNAL_ERROR ||
    error.code === ERROR_CODES.RATE_LIMITED ||
    error.code === ERROR_CODES.RATE_LIMIT_UNAVAILABLE
  );
}

async function signBatch(entries: [string, (url: string | null) => void][]) {
  const sign = () =>
    workspaceRequest(
      "/api/media/thumbnails",
      thumbnailResponseSchema,
      jsonMutation("POST", { mediaFileIds: entries.map(([id]) => id) }),
    );
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await sign();
    } catch (error) {
      lastError = error;
      if (attempt === 0 && retryable(error)) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      break;
    }
  }
  // fetchApi already reports network and invalid-response failures; a valid
  // API error envelope (500/429/...) is reported here.
  if (lastError instanceof WorkspaceRequestError) {
    reportClientError("INVALID_RESPONSE");
  }
  return null;
}

async function loadBatch(entries: [string, (url: string | null) => void][]) {
  const started = Date.now();
  const response = await signBatch(entries);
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

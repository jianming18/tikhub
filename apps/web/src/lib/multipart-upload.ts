import {
  ERROR_CODES,
  multipartChunkBytes,
  multipartStatusSchema,
  putSignatureSchema,
} from "@tikhub/shared";
import { uploadVideo } from "./video-upload";
import { jsonMutation, requestError, workspaceRequest } from "./workspace-api";

export const leaveUpload = Symbol("leave upload");

export class TransferControl {
  private current = new AbortController();
  private listeners = new Set<() => void>();
  getPaused = () => this.current.signal.aborted;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  toggle = () => {
    if (this.getPaused()) this.current = new AbortController();
    else this.current.abort();
    for (const notify of this.listeners) notify();
  };
  async wait(signal: AbortSignal) {
    signal.throwIfAborted();
    while (this.getPaused()) {
      await new Promise<void>((resolve, reject) => {
        const unsubscribe = this.subscribe(() => {
          signal.removeEventListener("abort", abort);
          unsubscribe();
          resolve();
        });
        const abort = () => {
          unsubscribe();
          reject(signal.reason);
        };
        signal.addEventListener("abort", abort, { once: true });
      });
      signal.throwIfAborted();
    }
  }

  async transfer(
    signal: AbortSignal,
    run: (active: AbortSignal) => Promise<void>,
  ) {
    let attempt = 0;
    for (;;) {
      await this.wait(signal);
      const pause = this.current.signal;
      try {
        await run(AbortSignal.any([signal, pause]));
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (pause.aborted) continue;
        const code = requestError(error);
        if (
          attempt >= 3 ||
          !(
            code === "NETWORK" ||
            code === ERROR_CODES.UPLOAD_STALLED ||
            code === ERROR_CODES.UPLOAD_REJECTED ||
            code === ERROR_CODES.STORAGE_NODE_UNAVAILABLE ||
            code === ERROR_CODES.INTERNAL_ERROR
          )
        )
          throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, 500 * 2 ** attempt++),
        );
      }
    }
  }
}

// Hash every byte in bounded chunks so a reselected file cannot mix with unrelated parts.
export async function uploadFingerprint(
  file: File,
  signal: AbortSignal,
  control: TransferControl,
) {
  const hashes = new Uint8Array(
    32 * Math.ceil(file.size / multipartChunkBytes),
  );
  for (
    let offset = 0, i = 0;
    offset < file.size;
    offset += multipartChunkBytes, i += 32
  ) {
    await control.wait(signal);
    const chunk = await file
      .slice(offset, offset + multipartChunkBytes)
      .arrayBuffer();
    hashes.set(new Uint8Array(await crypto.subtle.digest("SHA-256", chunk)), i);
  }
  const digest = await crypto.subtle.digest("SHA-256", hashes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function sendParts(
  path: string,
  file: File,
  size: number,
  control: TransferControl,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const endpoint = `${path}/multipart`;
  const uploaded = new Set<number>();
  await control.transfer(signal, async (active) => {
    const result = await workspaceRequest(endpoint, multipartStatusSchema, {
      ...jsonMutation("POST", {}),
      signal: active,
    });
    for (const number of result.uploaded) uploaded.add(number);
  });
  let done = 0;
  for (const part of uploaded)
    done += Math.min(size, file.size - (part - 1) * size);
  const report = (bytes: number) =>
    progress(Math.min(99, Math.floor((100 * (done + bytes)) / file.size)));
  report(0);
  for (let start = 0, part = 1; start < file.size; start += size, part++) {
    if (uploaded.has(part)) continue;
    const chunk = file.slice(start, start + size, file.type);
    await control.transfer(signal, async (active) => {
      const { url } = await workspaceRequest(endpoint, putSignatureSchema, {
        ...jsonMutation("POST", { part }),
        signal: active,
      });
      await uploadVideo(
        url,
        chunk,
        (percent) => report((chunk.size * percent) / 100),
        active,
        true,
      );
    });
    done += chunk.size;
    report(0);
  }
}

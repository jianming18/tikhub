import { ERROR_CODES } from "@tikhub/shared";
import { WorkspaceRequestError } from "./workspace-api";
export function uploadVideo(
  url: string,
  file: Blob,
  progress: (value: number) => void,
  signal: AbortSignal,
  part = false,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    let stalled = false;
    const timeout = () => {
      stalled = true;
      xhr.abort();
    };
    let timer = setTimeout(timeout, 60000);
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.addEventListener(
      "loadend",
      () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      },
      { once: true },
    );
    xhr.upload.addEventListener(
      "progress",
      ({ lengthComputable, loaded, total }) => {
        clearTimeout(timer);
        timer = setTimeout(timeout, 60000);
        if (lengthComputable && total)
          progress(Math.round((100 * loaded) / total));
      },
    );
    xhr.addEventListener("load", () => {
      if (
        (xhr.status >= 200 && xhr.status < 300) ||
        (!part && xhr.status === 412)
      )
        resolve();
      else reject(new WorkspaceRequestError(ERROR_CODES.UPLOAD_REJECTED));
    });
    xhr.addEventListener("abort", () =>
      reject(
        stalled
          ? new WorkspaceRequestError(ERROR_CODES.UPLOAD_STALLED)
          : signal.reason,
      ),
    );
    xhr.addEventListener("error", () =>
      reject(new Error("Object storage upload failed")),
    );
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    if (!part) xhr.setRequestHeader("If-None-Match", "*");
    xhr.send(file);
  });
}

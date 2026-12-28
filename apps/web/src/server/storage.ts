import { chargeR2 } from "@tikhub/db";
import { ERROR_CODES } from "@tikhub/shared";
import {
  createStorageRuntime,
  invalidUpload,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";

type Node = Parameters<typeof chargeR2>[1];

const storageRuntime = createStorageRuntime({
  env: () => getWebEnv(),
});

async function budget(
  node: Node,
  a: number,
  b: number,
  mode: "link" | "normal" | "finish" = "normal",
  fileId?: string,
  step?: string,
) {
  if (
    !(await webDb().transaction((tx) =>
      chargeR2(tx, node, a, b, mode, fileId, step),
    ))
  )
    throw new ApiFailure(
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "R2 operation budget unavailable",
    );
}

export async function createPresignedPutUrl(
  node: Node,
  key: string,
  length: number,
  mimeType: string,
  expiresIn = uploadUrlSeconds,
) {
  return storageRuntime.createPresignedPutUrl(
    node,
    key,
    length,
    mimeType,
    expiresIn,
  );
}

export async function headObject(node: Node, key: string, fileId?: string) {
  await budget(node, 0, 1, "finish", fileId, `head:${key}`);
  return storageRuntime.headObject(node, key);
}

export async function readSmallObject(
  node: Node,
  key: string,
  size: number,
  fileId?: string,
  objectSize = size,
) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > objectSize)
    throw invalidUpload();
  await budget(node, 0, 1, "finish", fileId, `read:${key}`);
  return storageRuntime.readSmallObject(node, key, size, objectSize);
}

export async function tourStream(
  node: Node,
  key: string,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  await budget(node, 0, 1);
  return storageRuntime.tourStream(node, key, start, end, signal);
}

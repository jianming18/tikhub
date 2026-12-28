import { Injectable } from "@nestjs/common";
import { chargeR2, type storageNodes } from "@tikhub/db";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import {
  createStorageRuntime,
  type StorageClient,
  type StorageNode,
} from "@tikhub/storage";
import { getApiEnv } from "../config/env.js";
import { DatabaseService } from "./database.service.js";

type StorageNodeRow = typeof storageNodes.$inferSelect;

@Injectable()
export class R2Service {
  private readonly storage;

  constructor(private readonly database: DatabaseService) {
    this.storage = createStorageRuntime({ env: () => getApiEnv() });
  }

  async tourStream(
    node: StorageNodeRow,
    key: string,
    start: number,
    end: number,
    signal: AbortSignal,
  ) {
    const charged = await this.database
      .getDb()
      .transaction((tx) => chargeR2(tx, node, 0, 1));
    if (!charged)
      throw new ApiFailure(
        ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
        "R2 operation budget unavailable",
      );
    return this.storage.tourStream(node, key, start, end, signal);
  }

  withClient<T>(node: StorageNode, run: (client: StorageClient) => Promise<T>) {
    return this.storage.withClient(node, run);
  }

  createPresignedPutUrl(
    node: StorageNode,
    key: string,
    length: number,
    mimeType: string,
    expiresIn?: number,
  ) {
    return this.storage.createPresignedPutUrl(
      node,
      key,
      length,
      mimeType,
      expiresIn,
    );
  }

  createPresignedGetUrl(node: StorageNode, key: string, downloadName?: string) {
    return this.storage.createPresignedGetUrl(node, key, downloadName);
  }

  createPresignedGetUrls(
    node: StorageNode,
    keys: string[],
    downloadName?: string,
  ) {
    return this.storage.createPresignedGetUrls(node, keys, downloadName);
  }

  headObject(node: StorageNode, key: string) {
    return this.storage.headObject(node, key);
  }

  readSmallObject(
    node: StorageNode,
    key: string,
    size: number,
    objectSize?: number,
  ) {
    return this.storage.readSmallObject(node, key, size, objectSize);
  }

  listMultipartUploads(
    client: StorageClient,
    node: StorageNode,
    objectKey: string,
  ) {
    return this.storage.listMultipartUploads(client, node, objectKey);
  }

  createMultipartUpload(
    client: StorageClient,
    node: StorageNode,
    objectKey: string,
    mimeType: string,
  ) {
    return this.storage.createMultipartUpload(
      client,
      node,
      objectKey,
      mimeType,
    );
  }

  signUploadPart(
    client: StorageClient,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    partNumber: number,
    contentLength: number | undefined,
    expiresIn?: number,
  ) {
    return this.storage.signUploadPart(
      client,
      node,
      objectKey,
      uploadId,
      partNumber,
      contentLength,
      expiresIn,
    );
  }

  listParts(
    client: StorageClient,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    marker?: string,
  ) {
    return this.storage.listParts(client, node, objectKey, uploadId, marker);
  }

  completeMultipartUpload(
    client: StorageClient,
    node: StorageNode,
    objectKey: string,
    uploadId: string,
    parts: { PartNumber: number; ETag: string }[],
  ) {
    return this.storage.completeMultipartUpload(
      client,
      node,
      objectKey,
      uploadId,
      parts,
    );
  }
}

import { Injectable } from "@nestjs/common";
import {
  chargeR2,
  selectStorageNodeForUpload as selectNode,
  type storageNodes,
  type Transaction,
} from "@tikhub/db";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import {
  invalidUpload,
  type StorageClient,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { DatabaseService } from "../../common/database.service.js";
import { R2Service } from "../../common/r2.service.js";

type Node = typeof storageNodes.$inferSelect;

@Injectable()
export class StorageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly r2: R2Service,
  ) {}

  selectStorageNodeForUpload(
    fileSizeBytes: number | bigint,
    tx: Transaction,
    objects = 1,
    multipartParts = 0,
  ) {
    return selectNode(fileSizeBytes, tx, objects, multipartParts);
  }

  async budget(
    node: Node,
    a: number,
    b: number,
    mode: "link" | "normal" | "finish" = "normal",
    fileId?: string,
    step?: string,
  ) {
    if (
      !(await this.database
        .getDb()
        .transaction((tx) => chargeR2(tx, node, a, b, mode, fileId, step)))
    )
      throw new ApiFailure(
        ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
        "R2 operation budget unavailable",
      );
  }

  createPresignedPutUrl(
    node: Node,
    key: string,
    length: number,
    mimeType: string,
    expiresIn = uploadUrlSeconds,
  ) {
    return this.r2.createPresignedPutUrl(
      node,
      key,
      length,
      mimeType,
      expiresIn,
    );
  }

  async headObject(node: Node, key: string, fileId?: string) {
    await this.budget(node, 0, 1, "finish", fileId, `head:${key}`);
    return this.r2.headObject(node, key);
  }

  async createPresignedGetUrl(node: Node, key: string, downloadName?: string) {
    return (await this.createPresignedGetUrls(node, [key], downloadName))[0];
  }

  async createPresignedGetUrls(
    node: Node,
    keys: string[],
    downloadName?: string,
  ) {
    await this.budget(node, 0, keys.length, "link");
    return this.r2.createPresignedGetUrls(node, keys, downloadName);
  }

  async readSmallObject(
    node: Node,
    key: string,
    size: number,
    fileId?: string,
    objectSize = size,
  ) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > objectSize)
      throw invalidUpload();
    await this.budget(node, 0, 1, "finish", fileId, `read:${key}`);
    return this.r2.readSmallObject(node, key, size, objectSize);
  }

  withClient<T>(node: Node, run: (client: StorageClient) => Promise<T>) {
    return this.r2.withClient(node, run);
  }

  listMultipartUploads(client: StorageClient, node: Node, objectKey: string) {
    return this.r2.listMultipartUploads(client, node, objectKey);
  }

  createMultipartUpload(
    client: StorageClient,
    node: Node,
    objectKey: string,
    mimeType: string,
  ) {
    return this.r2.createMultipartUpload(client, node, objectKey, mimeType);
  }

  signUploadPart(
    client: StorageClient,
    node: Node,
    objectKey: string,
    uploadId: string,
    partNumber: number,
    contentLength: number | undefined,
    expiresIn = uploadUrlSeconds,
  ) {
    return this.r2.signUploadPart(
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
    node: Node,
    objectKey: string,
    uploadId: string,
    marker?: string,
  ) {
    return this.r2.listParts(client, node, objectKey, uploadId, marker);
  }

  completeMultipartUpload(
    client: StorageClient,
    node: Node,
    objectKey: string,
    uploadId: string,
    parts: { PartNumber: number; ETag: string }[],
  ) {
    return this.r2.completeMultipartUpload(
      client,
      node,
      objectKey,
      uploadId,
      parts,
    );
  }
}

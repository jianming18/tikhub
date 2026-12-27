import { Injectable } from "@nestjs/common";
import { chargeR2, type storageNodes } from "@tikhub/db";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import { createStorageRuntime } from "@tikhub/storage";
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
}

import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { closeDb, type Db, getDb } from "@tikhub/db";

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  getDb(): Db {
    return getDb();
  }

  async onApplicationShutdown() {
    await closeDb();
  }
}

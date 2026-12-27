import type { Db } from "@tikhub/db";
import { type Job, renew } from "../queue.js";

export type ActiveTask = {
  job: Job;
  abort: AbortController;
  done: Promise<void>;
};

export class TaskRegistry {
  private readonly tasks = new Map<string, ActiveTask>();

  add(key: string, task: ActiveTask) {
    this.tasks.set(key, task);
  }

  delete(key: string) {
    this.tasks.delete(key);
  }

  get size() {
    return this.tasks.size;
  }

  values() {
    return [...this.tasks.values()];
  }

  async refreshLeases(db: Db) {
    await Promise.all(
      this.values()
        .filter(({ abort }) => !abort.signal.aborted)
        .map(async ({ job, abort }) => {
          if (!(await renew(db, job))) abort.abort();
        }),
    );
  }

  abortAll() {
    for (const { abort } of this.tasks.values()) abort.abort();
  }

  waitAll() {
    return Promise.all(this.values().map(({ done }) => done));
  }
}

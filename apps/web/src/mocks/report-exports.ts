import {
  exportRequestsPerWindow,
  exportWindowSeconds,
} from "@/server/reports/limit";

import { workspace } from "./data";

const windows = workspace.reportExportWindows;

export function consumeMockExportBudget(owner: string) {
  const now = Date.now();
  const current = windows.get(owner);
  const left = current
    ? exportWindowSeconds - (now - current.started) / 1000
    : 0;
  if (!current || left <= 0) {
    windows.set(owner, { started: now, count: 1 });
    return 0;
  }
  if (current.count >= exportRequestsPerWindow) return Math.ceil(left);
  current.count++;
  return 0;
}

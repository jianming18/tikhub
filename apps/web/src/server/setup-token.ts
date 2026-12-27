import {
  cleanupSetupToken as cleanup,
  matchesSetupToken,
  readSetupToken,
} from "@tikhub/auth";
import { removeSetupTokenFile } from "./env";
import { webLogger } from "./log";

export { matchesSetupToken, readSetupToken };

export function cleanupSetupToken() {
  cleanup({ removeSetupTokenFile, logger: webLogger });
}

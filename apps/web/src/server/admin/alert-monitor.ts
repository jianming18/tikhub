import { mockEnabled } from "@/lib/config";
import { webDb } from "../database";
import { getWebEnv } from "../env";
import { webLogger } from "../log";
import { dispatchAdminAlerts } from "./alert-delivery";
import { scanAdminAlerts } from "./alert-detector";
import { collectGateway } from "./gateway";
import { startRequestSampling } from "./request-samples";
import { reconcileDomain } from "./settings";

let started = false;

export function startAdminAlertMonitor() {
  if (started || mockEnabled) return;
  started = true;
  startRequestSampling(Date.now());
  async function tick() {
    try {
      const env = getWebEnv();
      const db = webDb();
      await reconcileDomain().catch(() =>
        webLogger.warn("Domain reconciliation failed"),
      );
      await Promise.all([
        collectGateway(env.CADDY_ADMIN_URL),
        scanAdminAlerts(db),
      ]);
      await dispatchAdminAlerts(db, env.ENCRYPTION_MASTER_KEY);
    } catch {
      webLogger.warn("Administrator alert scan could not complete");
    } finally {
      setTimeout(tick, 60_000).unref();
    }
  }
  setTimeout(tick, 1000).unref();
}

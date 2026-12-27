export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAdminAlertMonitor } = await import(
      "./server/admin/alert-monitor"
    );
    startAdminAlertMonitor();
    const { startYouTubeSubscriptions } = await import(
      "./server/youtube/subscriptions"
    );
    startYouTubeSubscriptions();
  }
}

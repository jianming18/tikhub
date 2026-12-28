export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startYouTubeSubscriptions } = await import(
      "./server/youtube/subscriptions"
    );
    startYouTubeSubscriptions();
  }
}

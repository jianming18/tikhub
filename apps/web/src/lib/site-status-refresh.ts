const event = "tikhub:site-status";

export function refreshSiteStatus() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(event));
}

export function listenForSiteStatusRefresh(refresh: () => void) {
  window.addEventListener(event, refresh);
  window.addEventListener("focus", refresh);
  return () => {
    window.removeEventListener(event, refresh);
    window.removeEventListener("focus", refresh);
  };
}

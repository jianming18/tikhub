export function formatDuration(seconds: number) {
  if (seconds > 0 && seconds < 1) return "<00:01";
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${hours ? `${hours}:` : ""}${pad(minutes)}:${pad(total % 60)}`;
}

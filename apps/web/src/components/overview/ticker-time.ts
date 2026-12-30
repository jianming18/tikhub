const hourFormat = (zone: string) =>
  new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: zone,
  });
const clockFormat = (zone: string) =>
  new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: zone,
  });

export function formatHour(value: string | number, zone: string) {
  return hourFormat(zone).format(new Date(value));
}

export function formatClock(value: string | number, zone: string) {
  return clockFormat(zone).format(new Date(value));
}

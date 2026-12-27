export function notificationLoginTarget(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) return undefined;
  if (value === "/media") return value;
  const match = /^\/(accounts|publish)\?([^#]+)$/.exec(value);
  if (!match) return undefined;
  const [, page, query] = match;
  const key = page === "accounts" ? "account" : "record";
  const entries = [...new URLSearchParams(query)];
  if (
    entries.length !== 1 ||
    entries[0][0] !== key ||
    !entries[0][1] ||
    entries[0][1].length > 255
  )
    return undefined;
  return `/${page}?${new URLSearchParams({ [key]: entries[0][1] })}`;
}

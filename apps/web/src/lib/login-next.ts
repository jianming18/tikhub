const workspacePrefixes = [
  "/overview",
  "/accounts",
  "/media",
  "/publish",
  "/calendar",
  "/settings",
  "/admin",
  "/dashboard",
] as const;

export function safeWorkspaceNext(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000)
    return undefined;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\"))
    return undefined;
  const hashIndex = value.indexOf("#");
  const clean = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const queryIndex = clean.indexOf("?");
  const pathname = queryIndex >= 0 ? clean.slice(0, queryIndex) : clean;
  if (!workspacePrefixes.some((prefix) => pathname === prefix))
    return undefined;
  if (queryIndex < 0) return pathname;
  const query = clean.slice(queryIndex + 1);
  if (!query) return pathname;
  const params = new URLSearchParams(query);
  // Reject sensitive token-like parameters from being carried through login redirects.
  if (params.has("token") || params.has("code") || params.has("state"))
    return undefined;
  const serialized = params.toString();
  return serialized ? `${pathname}?${serialized}` : pathname;
}

export function loginHrefWithNext(next?: string | null): string {
  const safe = safeWorkspaceNext(next);
  if (!safe) return "/login";
  return `/login?${new URLSearchParams({ next: safe }).toString()}`;
}

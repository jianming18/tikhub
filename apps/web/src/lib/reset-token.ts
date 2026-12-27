export function extractResetToken(address: string) {
  const url = new URL(address);
  const token = url.searchParams.get("token");
  if (url.searchParams.has("token")) url.searchParams.delete("token");
  return { token, cleanAddress: `${url.pathname}${url.search}${url.hash}` };
}

export async function putPresigned(
  url: string,
  file: Blob,
  signal: AbortSignal,
) {
  const result = await fetch(url, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": file.type, "If-None-Match": "*" },
    signal,
    redirect: "error",
  });
  return result.ok;
}

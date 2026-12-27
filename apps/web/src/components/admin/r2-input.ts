// Parse locally. Never submit the original clipboard text or choose between ambiguous S3 key pairs.
export function parseR2Input(text: string) {
  if (text.length > 16384) return;
  const endpoints = [
    ...text.matchAll(
      /https:\/\/([0-9a-f]{32})\.r2\.cloudflarestorage\.com\/?(?=\s|$)/g,
    ),
  ];
  const accounts = [...new Set(endpoints.map((m) => m[1]))];
  const tokens = [
    ...new Set(text.match(/cf[au]t_[A-Za-z0-9_-]{40,100}/g) ?? []),
  ];
  if (accounts.length !== 1 || tokens.length > 2) return;
  const stripped = text
    .replaceAll(accounts[0], " ")
    .replace(/cf[au]t_[A-Za-z0-9_-]{40,100}/g, " ");
  const ids = [
    ...new Set(
      stripped.match(/(?<![A-Za-z0-9])[a-f0-9]{32}(?![a-zA-Z0-9])/g) ?? [],
    ),
  ];
  const secrets = [
    ...new Set(
      stripped.match(/(?<![A-Za-z0-9])[a-f0-9]{64}(?![a-zA-Z0-9])/g) ?? [],
    ),
  ];
  if (ids.length !== 1 || secrets.length !== 1) return;
  return {
    accountId: accounts[0],
    accessKeyId: ids[0],
    secretAccessKey: secrets[0],
    tokens: tokens.sort(
      (a, b) => Number(b.startsWith("cfut_")) - Number(a.startsWith("cfut_")),
    ),
  };
}

// Accept only the default jurisdiction. The backend always constructs its own endpoint.
export function accountInput(value: string) {
  const endpoint =
    /^https:\/\/([0-9a-f]{32})\.r2\.cloudflarestorage\.com\/?$/.exec(
      value.trim(),
    );
  return endpoint?.[1] ?? value;
}

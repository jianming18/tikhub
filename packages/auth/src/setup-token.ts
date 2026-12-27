import { createHash, timingSafeEqual } from "node:crypto";

export function matchesSetupToken(
  token: string | null,
  expected: string | undefined,
) {
  if (!token || !expected) return false;
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(token), hash(expected));
}

export function readSetupToken(request: Request) {
  return request.headers.get("x-setup-token");
}

export function cleanupSetupToken({
  removeSetupTokenFile,
  logger,
}: {
  removeSetupTokenFile: () => void;
  logger: { error: (message: string) => void };
}) {
  try {
    removeSetupTokenFile();
  } catch {
    logger.error(
      "Setup token cleanup failed. The next status check will retry.",
    );
  }
}

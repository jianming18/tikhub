import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function browserTarget(server = "local Mock") {
  const [playwright, executablePath, port = "3000"] = process.argv.slice(2);
  if (!playwright || !executablePath || !/^\d+$/.test(port))
    throw Error(
      `Expected playwright-core directory, Chromium executable and optional ${server} port`,
    );
  return {
    origin: `http://127.0.0.1:${port}`,
    async launch() {
      const { chromium } = await import(
        pathToFileURL(resolve(playwright, "index.mjs")).href
      );
      return chromium.launch({ executablePath });
    },
  };
}

export async function signInMock(page, origin, email) {
  const login = await page.request.post(`${origin}/api/auth/sign-in/email`, {
    headers: { origin },
    data: { email, password: "TikhubDemo!2026" },
  });
  assert.equal(login.status(), 200, "Start the local Mock preview first");
  assert(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "tikhub-mock-session",
    ),
    "Requires Mock mode",
  );
}

import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function browserTarget(server = "local Web") {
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

export function browserAccount(role = "member") {
  const prefix = role === "admin" ? "TIKHUB_BROWSER_ADMIN" : "TIKHUB_BROWSER";
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  assert.ok(
    email && password,
    `Set ${prefix}_EMAIL and ${prefix}_PASSWORD to an isolated test account`,
  );
  return { email, password };
}

export async function signIn(page, origin, { email, password }) {
  const login = await page.request.post(`${origin}/api/auth/sign-in/email`, {
    headers: { origin },
    data: { email, password },
  });
  assert.equal(
    login.status(),
    200,
    `Real sign-in failed for ${email}; start the real Web server with isolated test data`,
  );
  const cookies = await page.context().cookies();
  assert(
    cookies.some(
      (cookie) =>
        cookie.name.includes("session_token") && cookie.value.length > 0,
    ),
    "Requires a real signed-in session",
  );
}

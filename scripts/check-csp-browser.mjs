import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import {
  browserTarget,
  openDesktopPage,
  trackPageErrors,
} from "./browser-harness.mjs";

const { origin, launch } = browserTarget("production Web");
const storage =
  "https://00000000000000000000000000000000.r2.cloudflarestorage.com";
const blockedSource = "https://outside.example.test/blocked";
function isExpectedCspConsoleError(text) {
  if (
    text ===
    `Fetch API cannot load ${blockedSource}. Refused to connect because it violates the document's Content Security Policy.`
  )
    return true;
  const normalized = text.replace(/\s+/g, " ");
  return (
    (normalized.startsWith(
      `Connecting to '${blockedSource}' violates the following Content Security Policy directive: "connect-src `,
    ) ||
      normalized.startsWith(
        `Loading media from '${blockedSource}' violates the following Content Security Policy directive: "media-src `,
      )) &&
    normalized.endsWith('". The action has been blocked.')
  );
}
const video = execFileSync("ffmpeg", [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=128x72:rate=10",
  "-t",
  "2",
  "-c:v",
  "libvpx",
  "-f",
  "webm",
  "pipe:1",
]);
const browser = await launch();
try {
  const page = await openDesktopPage(browser, { serviceWorkers: "block" });
  page.setDefaultTimeout(12000);
  const errors = trackPageErrors(page, ({ text }) =>
    isExpectedCspConsoleError(text),
  );
  const violations = [];
  const unexpected = [];
  let uploaded;
  let ranged = false;
  await page.exposeFunction("recordDirective", (directive) =>
    violations.push(directive),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.recordDirective(event.effectiveDirective);
    });
  });
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin) {
      if (req.resourceType() !== "document") return route.continue();
      const response = await route.fetch({ maxRedirects: 0 });
      const headers = response.headers();
      // Exercise the exact candidate from this response, including its nonce.
      const candidate = headers["content-security-policy-report-only"];
      assert.ok(candidate?.includes("connect-src"));
      assert.ok(candidate.includes(headers["content-security-policy"]));
      headers["content-security-policy"] = candidate;
      delete headers["content-security-policy-report-only"];
      return route.fulfill({ response, headers });
    }
    if (url.href === "https://avatars.example.test/profile.svg")
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle r="6"/></svg>',
      });
    if (url.origin !== storage) {
      unexpected.push(req.resourceType());
      return route.abort();
    }
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Content-Type": "video/webm",
    };
    if (req.method() === "PUT") {
      assert.equal(req.headers()["if-none-match"], "*");
      uploaded = req.postDataBuffer();
      return route.fulfill({ status: 200, headers });
    }
    assert.ok(uploaded);
    if (url.pathname === "/download")
      return route.fulfill({
        headers: {
          ...headers,
          "Content-Disposition": "attachment; filename=demo.webm",
        },
        body: uploaded,
      });
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range ?? "");
    if (!range) return route.fulfill({ headers, body: uploaded });
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : uploaded.length - 1;
    ranged = true;
    return route.fulfill({
      status: 206,
      headers: {
        ...headers,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${end}/${uploaded.length}`,
      },
      body: uploaded.subarray(start, end + 1),
    });
  });
  const result = await page.goto(`${origin}/privacy`);
  assert.equal(result.status(), 200);
  await page.locator("h1").first().waitFor();
  await page.evaluate(
    async ({ storage, bytes }) => {
      const avatar = new Image();
      avatar.src = "https://avatars.example.test/profile.svg";
      await avatar.decode();
      const file = new Blob([Uint8Array.from(bytes)], { type: "video/webm" });
      const url = `${storage}/demo.webm`;
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", url);
        xhr.timeout = 5000;
        xhr.ontimeout = () => reject(Error("PUT timed out"));
        xhr.setRequestHeader("If-None-Match", "*");
        xhr.onload = () =>
          xhr.status === 200 ? resolve() : reject(Error("PUT failed"));
        xhr.onerror = () => reject(Error("PUT blocked"));
        xhr.send(file);
      });
      const blob = URL.createObjectURL(file);
      try {
        for (const src of [blob, url]) {
          const player = document.createElement("video");
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(Error("Video load timed out")),
              5000,
            );
            player.onloadeddata = () => {
              clearTimeout(timeout);
              resolve();
            };
            player.onerror = () => reject(Error("Video unavailable"));
            player.src = src;
          });
          if (player.videoWidth !== 128) throw Error("Invalid video");
        }
      } finally {
        URL.revokeObjectURL(blob);
      }
      const link = document.createElement("a");
      link.href = `${storage}/download`;
      link.id = "download-test";
      link.textContent = "Download";
      document.body.prepend(link);
    },
    { storage, bytes: [...video] },
  );
  assert.deepEqual(uploaded, video);
  assert.ok(ranged);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#download-test").click(),
  ]);
  assert.equal(await download.failure(), null);
  assert.equal(download.suggestedFilename(), "demo.webm");
  assert.deepEqual(await readFile(await download.path()), video);
  assert.deepEqual(violations, []);
  // A rejected request alone could be a network failure. Require a CSP event.
  await page.evaluate(async (outside) => {
    const expected = new Set(["connect-src", "media-src"]);
    const blocked = new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("Missing CSP violation")),
        3000,
      );
      document.addEventListener("securitypolicyviolation", (event) => {
        if (event.disposition !== "enforce") return;
        expected.delete(event.effectiveDirective);
        if (!expected.size) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
    const player = document.createElement("video");
    player.src = outside;
    player.load();
    await fetch(outside).catch(() => {});
    await blocked;
  }, blockedSource);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  console.log(
    "Candidate CSP passed isolated image, PUT, blob and Range playback, download and blocked source checks.",
  );
} finally {
  await browser.close();
}

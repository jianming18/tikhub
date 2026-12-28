import { legalVersions } from "@tikhub/shared";
import { expect } from "vitest";

type Api = (
  path: string,
  method: string,
  cookie: string,
  body?: object,
) => Promise<Response>;
type Page = (path: string, cookie?: string) => Promise<Response>;
export async function publicSiteCases(
  api: Api,
  page: Page,
  adminCookie: string,
  ordinaryCookie: string,
) {
  const path = "/api/admin/settings/public_contact";
  const supportEmail = "review+support@example.test";
  expect(
    (await api(path, "PUT", ordinaryCookie, { supportEmail })).status,
  ).toBe(403);
  expect(
    (await api(path, "PUT", adminCookie, { supportEmail: "not-an-email" }))
      .status,
  ).toBe(400);
  const dates = {
    version: legalVersions.privacy,
    effectiveOn: "2026-03-01",
    updatedOn: "2026-02-20",
  };
  const operatorName = "Review Operator";
  for (const privacy of [
    { ...dates, version: "stale" },
    { ...dates, updatedOn: "2026-02-30" },
    { effectiveOn: dates.effectiveOn },
  ]) {
    expect(
      (await api(path, "PUT", adminCookie, { supportEmail, privacy })).status,
    ).toBe(400);
  }
  const saved = await api(path, "PUT", adminCookie, {
    supportEmail,
    operatorName,
    privacy: dates,
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    data: { public_contact: { supportEmail } },
  });

  for (const route of ["/", "/privacy", "/terms"]) {
    const response = await page(route);
    expect(response.status, route).toBe(200);
    const html = await response.text();
    expect(html).not.toContain('rel="canonical"');
    expect(html.includes(operatorName)).toBe(route !== "/");
    expect(html.includes(dates.updatedOn)).toBe(route === "/privacy");
    expect(html.includes(dates.effectiveOn)).toBe(route === "/privacy");
    expect(html).toContain("mailto:review%2Bsupport@example.test");
  }
}
export async function publicMetadataCases(page: Page) {
  for (const path of ["/", "/privacy", "/terms"]) {
    const html = await (await page(`${path}?utm_source=test`)).text();
    const url = `https://applied.example.test${path}`;
    expect(html).toContain(`rel="canonical" href="${url}"`);
    expect(html).toContain(`property="og:url" content="${url}"`);
    expect(html).not.toContain('property="og:image"');
    expect(html).toContain('name="twitter:card" content="summary"');
  }
}

import { expect } from "vitest";
export async function data(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body.ok).toBe(true);
  return body.data;
}

export async function error(response: Response, status: number, code: string) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body).toMatchObject({ ok: false, error: { code } });
  return body.error;
}

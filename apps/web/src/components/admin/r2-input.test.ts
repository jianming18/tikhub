import { expect, it } from "vitest";
import { accountInput, parseR2Input } from "./r2-input";

const id = "a".repeat(32);
const block = [
  id,
  "b".repeat(32),
  "c".repeat(64),
  `https://${id}.r2.cloudflarestorage.com`,
].join("\n");
it("separates the endpoint and keys and keeps both token types for permission checks", () => {
  const tokens = [`cfat_${"x".repeat(48)}`, `cfut_${"y".repeat(48)}`];
  expect(parseR2Input([block, ...tokens].join("\n"))).toEqual({
    accountId: id,
    accessKeyId: "b".repeat(32),
    secretAccessKey: "c".repeat(64),
    tokens: tokens.reverse(),
  });
});
it("does not mix accounts, multiple keys or non-R2 endpoints", () => {
  expect(parseR2Input(`${block}\n${"d".repeat(32)}`)).toBeUndefined();
  expect(parseR2Input(`${block}.example.org`)).toBeUndefined();
  expect(
    parseR2Input(`${block}\n${block.replaceAll(id, "e".repeat(32))}`),
  ).toBeUndefined();
});

it("accepts a pasted default endpoint only", () => {
  const endpoint = `https://${id}.r2.cloudflarestorage.com`;
  expect(accountInput(`${endpoint}/`)).toBe(id);
  for (const other of [
    `${endpoint}/bucket`,
    `${endpoint}.invalid`,
    endpoint.replace(".r2.", ".eu.r2."),
    endpoint.replace("https:", "http:"),
  ])
    expect(accountInput(other)).toBe(other);
});

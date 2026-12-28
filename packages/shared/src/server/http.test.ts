import { describe, expect, it } from "vitest";
import { ApiFailure, ERROR_CODES } from "../errors.js";
import { loginSchema } from "../index.js";
import {
  itemError,
  okJson,
  parseInput,
  parseJsonBody,
  parseJsonBytes,
  queryInput,
  readBoundedBody,
} from "./http.js";

describe("shared HTTP helpers", () => {
  it("uses the common envelope, status and no-store header", async () => {
    const success = okJson({ initialized: true }, 201);
    expect(success.status).toBe(201);
    expect(success.headers.get("cache-control")).toBe("private, no-store");
    await expect(success.json()).resolves.toEqual({
      ok: true,
      data: { initialized: true },
    });
  });

  it.each(["{", '{"email":"invalid","password":""}'])(
    "maps invalid input to field errors",
    async (body) => {
      const request = new Request("https://example.test", {
        method: "POST",
        body,
      });
      const error = await parseJsonBody(request, loginSchema).catch(
        (failure) => failure,
      );
      expect(error).toBeInstanceOf(ApiFailure);
      expect(error).toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid form submission",
        details: { fieldErrors: expect.any(Object) },
      });
    },
  );

  it("parses JSON bytes and rejects resource owner fields", async () => {
    const schema = loginSchema;
    await expect(
      parseJsonBytes(
        Buffer.from('{"email":"invalid","password":""}'),
        schema,
        "/api/auth/sign-in/email",
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
    await expect(
      parseJsonBytes(Buffer.from('{"userId":"other"}'), schema, "/api/media"),
    ).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
      message: "Use the resource owner",
    });
  });

  it("reads bounded bodies and rejects missing or oversized input", async () => {
    const invalid = () => new Error("invalid");
    const request = (body?: string, headers?: Record<string, string>) =>
      new Request("https://example.test", {
        method: "POST",
        ...(body === undefined ? {} : { body }),
        headers,
      });
    expect(await readBoundedBody(request("abc"), 3, invalid)).toEqual(
      Buffer.from("abc"),
    );
    for (const input of [
      request(),
      request("abc", { "content-length": "4" }),
      request("abcd"),
    ]) {
      await expect(readBoundedBody(input, 3, invalid)).rejects.toThrow(
        "invalid",
      );
    }
  });

  it("parses query input with Object.fromEntries semantics", () => {
    const schema = loginSchema.pick({ email: true });
    expect(parseInput(schema, { email: "a@example.test" })).toEqual({
      email: "a@example.test",
    });
    expect(() => parseInput(schema, {})).toThrow(ApiFailure);
    const request = new Request(
      "https://example.test/?email=a%40example.test&email=b%40example.test",
    );
    expect(queryInput(request, schema)).toEqual({ email: "b@example.test" });
  });

  it("keeps item validation details and hides unexpected errors", () => {
    const code = ERROR_CODES.VALIDATION_ERROR;
    const details = { field: "title" };
    expect(itemError(new ApiFailure(code, "Invalid", details))).toEqual({
      code,
      message: "Invalid",
      details,
    });
    expect(itemError(new Error("private"))).toEqual({
      code: ERROR_CODES.INTERNAL_ERROR,
      message: "An internal error occurred",
    });
  });
});

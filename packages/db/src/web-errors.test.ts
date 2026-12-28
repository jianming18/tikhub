import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { recordWebError } from "./web-errors.js";

it("warns once for repeated reads of invalid settings without configuration data", async () => {
  const values = vi.fn(() => ({ onConflictDoNothing: async () => {} }));
  const db = { insert: () => ({ values }) } as never;
  const input = {
    page: "api" as const,
    operation: "invalid-settings" as const,
    code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    status: 400,
  };
  await recordWebError(input, () => db);
  await recordWebError(input, () => db);
  expect(values).toHaveBeenCalledTimes(1);
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({
      level: "warn",
      label: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    }),
  );
  expect(JSON.stringify(values.mock.calls)).not.toContain("private");
});

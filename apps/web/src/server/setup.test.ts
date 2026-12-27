import { expect, it, vi } from "vitest";
import { setupAdmin } from "./setup";

const { transaction, remove, signIn } = vi.hoisted(() => ({
  transaction: vi.fn(),
  remove: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock("./database", () => ({
  isInitialized: async () => false,
  webDb: () => ({ transaction }),
}));
vi.mock("./env", () => ({
  loadServerEnv: vi.fn(),
  getSetupEnv: () => ({ token: { data: "secret" }, complete: true }),
  removeSetupTokenFile: remove,
}));
vi.mock("./auth-response", () => ({
  assertAuthOrigin: vi.fn(),
  runAuthPost: signIn,
  authSuccess: () => new Response(null, { status: 201 }),
}));
vi.mock("./rate-limit", () => ({ limitAuthRequest: vi.fn() }));
vi.mock("./log", () => ({ webLogger: { error: vi.fn() } }));
vi.mock("better-auth/crypto", () => ({ hashPassword: async () => "hash" }));

function request() {
  const password = "Test-password-123!";
  return new Request("https://example.test/api/setup/admin", {
    method: "POST",
    headers: { "x-setup-token": "secret", "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test admin",
      email: "admin@example.test",
      password,
      confirmPassword: password,
    }),
  });
}

it("retains the token on rollback and removes it after commit even if sign-in fails", async () => {
  const values = vi.fn();
  const tx = { execute: vi.fn(), insert: () => ({ values }) };
  const committed = vi.fn();
  transaction
    .mockImplementationOnce(async (run) => {
      await run(tx);
      throw new Error("rollback");
    })
    .mockImplementationOnce(async (run) => {
      await run(tx);
      committed();
    });
  await expect(setupAdmin(request())).rejects.toThrow("rollback");
  expect(remove).not.toHaveBeenCalled();
  signIn.mockRejectedValueOnce(new Error("session unavailable"));
  expect((await setupAdmin(request())).status).toBe(201);
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({ role: "admin", tierId: null }),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledAfter(committed);
  expect(remove).toHaveBeenCalledBefore(signIn);
});

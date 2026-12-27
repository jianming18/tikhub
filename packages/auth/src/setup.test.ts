import { expect, it, vi } from "vitest";
import { type SetupDeps, setupAdmin } from "./setup.js";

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
  const transaction = vi
    .fn()
    .mockImplementationOnce(async (run: (tx: unknown) => Promise<void>) => {
      await run(tx);
      throw new Error("rollback");
    })
    .mockImplementationOnce(async (run: (tx: unknown) => Promise<void>) => {
      await run(tx);
      committed();
    });
  const remove = vi.fn();
  const signIn = vi.fn();
  const deps: SetupDeps = {
    getDb: () => ({ transaction }) as never,
    isInitialized: async () => false,
    defaultTierId: async () => "tier",
    getSetupEnv: () => ({
      token: { data: "secret", success: true },
      caddy: { success: false },
      complete: true,
    }),
    limitAuthRequest: vi.fn(async () => {}),
    logger: { error: vi.fn() },
    assertAuthOrigin: vi.fn(async () => {}),
    runAuthPost: signIn,
    authSuccess: (_message, _upstream, status) =>
      new Response(null, { status: status ?? 200 }),
    cleanupSetupToken: remove,
  };
  await expect(setupAdmin(request(), deps)).rejects.toThrow("rollback");
  expect(remove).not.toHaveBeenCalled();
  signIn.mockRejectedValueOnce(new Error("session unavailable"));
  expect((await setupAdmin(request(), deps)).status).toBe(201);
  expect(values).toHaveBeenCalledWith(
    expect.objectContaining({ role: "admin", tierId: null }),
  );
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledAfter(committed);
  expect(remove).toHaveBeenCalledBefore(signIn);
});

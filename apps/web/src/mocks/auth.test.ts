import {
  ERROR_CODES,
  legalVersions,
  registrationSchema,
  setupAdminSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { createMockAuth } from "./auth";

const setupToken = "tikhub-dev-setup";
const admin = {
  email: "new-admin@example.test",
  name: "New Administrator",
  password: "example-Password42",
};
const member = {
  email: "new-member@example.test",
  name: "New Member",
  password: "example-Password42",
};
const fixturePassword = "TikhubDemo!2026";

describe("mock setup", () => {
  it("checks setup tokens and closes the wizard after a unique administrator is created", () => {
    const auth = createMockAuth();
    expect(auth.preflight(setupToken)).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.ADMIN_ALREADY_INITIALIZED },
    });
    auth.changeFlags({ ...auth.status(), initialized: false });
    expect(auth.preflight("")).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.INVALID_SETUP_TOKEN },
    });
    expect(auth.register(member)).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.SYSTEM_NOT_INITIALIZED },
    });
    expect(auth.preflight(setupToken)).toEqual({
      ok: true,
      data: {
        postgres: true,
        environment: true,
        migrations: true,
        caddy: true,
      },
    });
    const created = auth.initialize(setupToken, admin);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(auth.actorForSession(created.data)?.role).toBe(
      userRoleSchema.enum.admin,
    );
    expect(
      auth.initialize(setupToken, { ...admin, email: "another@example.test" }),
    ).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.ADMIN_ALREADY_INITIALIZED },
    });
    expect(
      auth.listUsers().filter(({ role }) => role === userRoleSchema.enum.admin),
    ).toHaveLength(1);
    expect(auth.status().initialized).toBe(true);
  });

  it("requires both matching passwords and current policy consent only for registration", () => {
    const input = {
      ...member,
      confirmPassword: member.password,
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    };
    expect(registrationSchema.safeParse(input).success).toBe(true);
    for (const invalid of [
      { confirmPassword: undefined },
      { confirmPassword: "different" },
      { acceptedPolicies: undefined },
      { acceptedPolicies: false },
      { termsVersion: "obsolete" },
      { privacyVersion: "obsolete" },
      { role: userRoleSchema.enum.admin },
    ]) {
      expect(
        registrationSchema.safeParse({ ...input, ...invalid }).success,
      ).toBe(false);
    }
    expect(setupAdminSchema.safeParse(input).success).toBe(false);
  });

  it("requires matching passwords and rejects administrative fields on registration", () => {
    const { password } = admin;
    expect(
      setupAdminSchema.safeParse({ ...admin, confirmPassword: "different" })
        .success,
    ).toBe(false);
    expect(
      setupAdminSchema.safeParse({ ...admin, confirmPassword: password })
        .success,
    ).toBe(true);
    expect(
      registrationSchema.safeParse({
        ...member,
        role: userRoleSchema.enum.admin,
      }).success,
    ).toBe(false);
  });
});

describe("mock access", () => {
  it("honors registration state and opens a session scoped to the new member", () => {
    const auth = createMockAuth();
    auth.changeFlags({ ...auth.status(), registrationEnabled: false });
    expect(auth.register(member)).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.REGISTRATION_DISABLED },
    });
    auth.changeFlags({ ...auth.status(), registrationEnabled: true });
    expect(auth.register(member).ok).toBe(true);
    expect(auth.register(member)).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.EMAIL_ALREADY_REGISTERED },
    });
    const signedIn = auth.signIn(member);
    if (!signedIn.ok) throw new Error("Member session was not created");
    const account = auth
      .listUsers()
      .find(({ email }) => email === member.email);
    expect(auth.actorForSession(signedIn.data)).toEqual({
      userId: account?.id,
      role: userRoleSchema.enum.user,
    });
    auth.changeFlags({ ...auth.status(), initialized: false });
    expect(auth.actorForSession(signedIn.data)).toBeNull();
  });

  it("returns stable login errors and applies SMTP and frequency controls", () => {
    const auth = createMockAuth();
    expect(
      auth.signIn({ email: member.email, password: member.password }),
    ).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.EMAIL_NOT_REGISTERED },
    });
    expect(
      auth.signIn({ email: "jamie@example.test", password: "incorrect" }),
    ).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.INVALID_PASSWORD },
    });
    expect(
      auth.signIn({ email: "sam@example.test", password: fixturePassword }),
    ).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.USER_DISABLED },
    });
    expect(auth.requestReset({ email: member.email }).ok).toBe(true);
    auth.changeFlags({ ...auth.status(), smtpEnabled: false });
    expect(auth.requestReset({ email: member.email })).toMatchObject({
      ok: false,
      error: { code: ERROR_CODES.EMAIL_SERVICE_DISABLED },
    });
    for (let count = 0; count < 30; count += 1)
      expect(auth.allowAttempt("sign-in")).toBe(true);
    expect(auth.allowAttempt("sign-in")).toBe(false);
    expect(auth.allowAttempt("register")).toBe(true);
  });
});

import { userRoleSchema, userStatusSchema } from "@tikhub/shared";
import { cookies } from "next/headers";
import { getMockAuth, type MockActor } from "@/mocks/auth";
import { mockEnabled } from "./config";

export const devRoleCookie = "tikhub-dev-role";
export const mockSignedOutCookie = "tikhub-mock-signed-out";
export const mockSessionCookie = "tikhub-mock-session";

export async function clearMockSession() {
  const jar = await cookies();
  const token = jar.get(mockSessionCookie)?.value;
  if (token) getMockAuth().signOut(token);
  jar.delete(mockSessionCookie);
  jar.delete(devRoleCookie);
  jar.set(mockSignedOutCookie, "true", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
}

export async function getDevSession(): Promise<
  (MockActor & { restoreFromStorage: boolean }) | null
> {
  if (!mockEnabled) return null;
  const auth = getMockAuth();
  if (!auth.status().initialized) return null;
  const jar = await cookies();
  const token = jar.get(mockSessionCookie)?.value;
  if (token) {
    const actor = auth.actorForSession(token);
    return actor ? { ...actor, restoreFromStorage: false } : null;
  }

  if (jar.get(mockSignedOutCookie)?.value === "true") return null;

  const stored = userRoleSchema.safeParse(jar.get(devRoleCookie)?.value);
  const role = stored.success ? stored.data : userRoleSchema.enum.admin;
  const fixture = auth
    .listUsers()
    .find(
      (user) =>
        user.role === role && user.status === userStatusSchema.enum.active,
    );
  return fixture
    ? { userId: fixture.id, role, restoreFromStorage: !stored.success }
    : null;
}

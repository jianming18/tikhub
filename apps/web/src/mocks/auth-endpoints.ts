import {
  ERROR_CODES,
  loginSchema,
  passwordResetRequestSchema,
  registrationSchema,
} from "@tikhub/shared";
import { clearMockSession } from "@/lib/dev-session-server";
import { authPost, mockPublic } from "./auth-route";
import { mockJson } from "./route";

const mockSignIn = authPost(loginSchema, (auth, input) => auth.signIn(input), {
  message: "signedIn",
  session: true,
});
const mockSignUp = authPost(
  registrationSchema,
  (auth, input) => auth.register(input),
  {
    check: (auth) => auth.checkRegistration(),
    message: "registered",
    status: 201,
  },
);
const mockReset = authPost(
  passwordResetRequestSchema,
  (auth, input) => auth.requestReset(input),
  {
    check: (auth) => auth.checkReset(),
    message: "resetRequested",
  },
);

export async function mockAuthEndpoint(request: Request, endpoint: string) {
  if (request.method === "GET" && endpoint === "config") {
    return mockPublic((auth) => ({ ok: true, data: auth.status() }));
  }
  if (request.method === "POST") {
    switch (endpoint) {
      case "sign-out":
        await clearMockSession();
        return mockJson({ ok: true, data: { message: "signedOut" } });
      case "sign-in/email":
        return mockSignIn(request);
      case "sign-up/email":
        return mockSignUp(request);
      case "request-password-reset":
        return mockReset(request);
    }
  }
  return mockJson({
    ok: false,
    error: { code: ERROR_CODES.NOT_FOUND, message: "Resource not found" },
  });
}

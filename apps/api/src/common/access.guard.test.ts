import { Reflector } from "@nestjs/core";
import {
  ApiFailure,
  ERROR_CODES,
  type ProfileUser,
  userRoleSchema,
} from "@tikhub/shared";
import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionService } from "../modules/auth/session.service.js";
import { AccessGuard } from "./access.guard.js";
import {
  AdminIfScopeAll,
  AllowPendingConsent,
  Public,
  RequireAdmin,
  RequireUser,
} from "./decorators.js";
import { WebResponseAdapter } from "./web-response.adapter.js";

class TestController {
  @Public()
  publicRoute() {}

  @RequireUser()
  userRoute() {}

  @RequireAdmin()
  adminRoute() {}

  @AdminIfScopeAll()
  scopeRoute() {}

  @AllowPendingConsent()
  pendingRoute() {}

  defaultRoute() {}
}

const member: ProfileUser = {
  id: "member",
  email: "member@example.test",
  name: "Member",
  role: userRoleSchema.enum.user,
  status: "active",
};
const admin: ProfileUser = {
  ...member,
  id: "admin",
  role: userRoleSchema.enum.admin,
};

function request(
  method: string,
  url: string,
  headers: Record<string, string> = {},
) {
  return {
    method,
    originalUrl: url,
    headers: { host: "app.example.test", ...headers },
  } as unknown as Request & { user?: ProfileUser };
}

function context(handler: () => void, req: Request) {
  return {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
}

describe("AccessGuard", () => {
  const sessions = {
    requireUser: vi.fn(),
    requireAdmin: vi.fn(),
    assertAuthOriginHeaders: vi.fn(),
  };
  const guard = new AccessGuard(
    new Reflector(),
    sessions as unknown as SessionService,
    new WebResponseAdapter(),
  );

  beforeEach(() => {
    vi.clearAllMocks();
    sessions.requireUser.mockResolvedValue(member);
    sessions.requireAdmin.mockResolvedValue(admin);
    sessions.assertAuthOriginHeaders.mockResolvedValue(undefined);
  });

  it("bypasses public routes and defaults to requiring a user", async () => {
    await expect(
      guard.canActivate(
        context(TestController.prototype.publicRoute, request("GET", "/api/x")),
      ),
    ).resolves.toBe(true);
    expect(sessions.requireUser).not.toHaveBeenCalled();

    const req = request("GET", "/api/x");
    await expect(
      guard.canActivate(context(TestController.prototype.defaultRoute, req)),
    ).resolves.toBe(true);
    expect(sessions.requireUser).toHaveBeenCalledWith(
      expect.any(Headers),
      expect.objectContaining({ authorize: expect.any(Function) }),
    );
    expect(req.user).toEqual(member);
  });

  it("runs origin and consent checks in the userRoute order", async () => {
    const req = request("POST", "/api/x", {
      origin: "https://app.example.test",
      "x-forwarded-host": "app.example.test",
    });
    await guard.canActivate(context(TestController.prototype.userRoute, req));
    const options = sessions.requireUser.mock.calls[0][1];
    expect(options.authorize).toBeTypeOf("function");
    await expect(options.authorize(member, true)).rejects.toMatchObject({
      code: ERROR_CODES.POLICY_CONSENT_REQUIRED,
    });
    expect(sessions.assertAuthOriginHeaders).toHaveBeenCalledTimes(1);
    await options.authorize(member, false);
    expect(sessions.assertAuthOriginHeaders).toHaveBeenCalledTimes(2);

    sessions.assertAuthOriginHeaders.mockClear();
    const head = request("HEAD", "/api/x");
    await guard.canActivate(context(TestController.prototype.userRoute, head));
    const headOptions = sessions.requireUser.mock.calls[1][1];
    await headOptions.authorize(member, false);
    expect(sessions.assertAuthOriginHeaders).not.toHaveBeenCalled();

    const pending = request("POST", "/api/x");
    await guard.canActivate(
      context(TestController.prototype.pendingRoute, pending),
    );
    const pendingOptions = sessions.requireUser.mock.calls[2][1];
    await expect(
      pendingOptions.authorize(member, true),
    ).resolves.toBeUndefined();
  });

  it("blocks non-admin resource owner overrides on media and publish routes", async () => {
    for (const url of [
      "/api/media?scope=all",
      "/api/media?userId=other",
      "/api/publish?ownerId=other",
    ]) {
      await expect(
        guard.canActivate(
          context(TestController.prototype.userRoute, request("GET", url)),
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
    }
    sessions.requireUser.mockResolvedValue(admin);
    await expect(
      guard.canActivate(
        context(
          TestController.prototype.userRoute,
          request("GET", "/api/media?scope=all"),
        ),
      ),
    ).resolves.toBe(true);
  });

  it("enforces admin origin checks for non-GET including HEAD", async () => {
    const get = request("GET", "/api/admin/x");
    await guard.canActivate(context(TestController.prototype.adminRoute, get));
    expect(sessions.requireAdmin).toHaveBeenCalledTimes(1);
    expect(sessions.assertAuthOriginHeaders).not.toHaveBeenCalled();
    expect(get.user).toEqual(admin);

    for (const method of ["POST", "HEAD"]) {
      sessions.assertAuthOriginHeaders.mockClear();
      await guard.canActivate(
        context(
          TestController.prototype.adminRoute,
          request(method, "/api/admin/x"),
        ),
      );
      expect(sessions.assertAuthOriginHeaders).toHaveBeenCalledTimes(1);
    }
  });

  it("upgrades scope=all routes to admin and keeps other scopes as user routes", async () => {
    await guard.canActivate(
      context(
        TestController.prototype.scopeRoute,
        request("GET", "/api/overview?scope=all"),
      ),
    );
    expect(sessions.requireAdmin).toHaveBeenCalledTimes(1);
    expect(sessions.requireUser).not.toHaveBeenCalled();

    await guard.canActivate(
      context(
        TestController.prototype.scopeRoute,
        request("GET", "/api/overview?scope=owner"),
      ),
    );
    expect(sessions.requireUser).toHaveBeenCalledTimes(1);
  });

  it("propagates session failures", async () => {
    sessions.requireUser.mockRejectedValueOnce(
      new ApiFailure(ERROR_CODES.UNAUTHORIZED, "A session is required"),
    );
    await expect(
      guard.canActivate(
        context(TestController.prototype.userRoute, request("GET", "/api/x")),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
  });
});

import {
  type ApiResponse,
  ERROR_CODES,
  type UserRole,
  userRoleSchema,
} from "@tikhub/shared";
import type { NextRequest } from "next/server";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import { getDevSession } from "@/lib/dev-session-server";
import {
  errorJson,
  handleApiError,
  okJson,
  parseJsonBody,
} from "@/server/http";
import { webLogger } from "@/server/log";
import type { MockActor } from "./auth";

export function mockJson<T>(response: ApiResponse<T>, successStatus = 200) {
  return response.ok
    ? okJson(response.data, successStatus)
    : errorJson(
        response.error.code,
        response.error.message,
        undefined,
        response.error.details,
      );
}

export async function withMockSession<T>(
  read: (
    actor: MockActor,
  ) => Response | ApiResponse<T> | Promise<ApiResponse<T>>,
  requiredRole?: UserRole,
  successStatus = 200,
) {
  if (!mockEnabled) {
    return errorJson(ERROR_CODES.NOT_FOUND, "Resource not found");
  }
  const session = await getDevSession();
  if (!session)
    return errorJson(ERROR_CODES.UNAUTHORIZED, "A session is required");
  if (requiredRole && session.role !== requiredRole) {
    return mockJson({
      ok: false,
      error: {
        code: ERROR_CODES.FORBIDDEN,
        message: "Administrator access required",
      },
    });
  }
  try {
    const result = await read(session);
    return result instanceof Response
      ? result
      : mockJson(result, successStatus);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}

export function mockGet<T>(
  read: (actor: MockActor) => ApiResponse<T> | Promise<ApiResponse<T>>,
  requiredRole?: UserRole,
) {
  return () => withMockSession(read, requiredRole);
}

export function mockList<Query, T>(
  schema: z.ZodType<Query>,
  read: (
    actor: MockActor,
    query: Query,
  ) => ApiResponse<T> | Promise<ApiResponse<T>>,
  requiredRole?: UserRole,
) {
  return (request: NextRequest) =>
    withMockSession<T>((actor) => {
      const params = request.nextUrl.searchParams;
      if (
        actor.role !== userRoleSchema.enum.admin &&
        /^\/api\/(media|publish)(\/|$)/.test(request.nextUrl.pathname) &&
        (params.getAll("scope").includes("all") ||
          params.has("ownerId") ||
          params.has("userId"))
      )
        return Promise.resolve({
          ok: false as const,
          error: {
            code: ERROR_CODES.FORBIDDEN,
            message: "Administrator access required",
          },
        });
      const query = schema.safeParse(
        Object.fromEntries(request.nextUrl.searchParams),
      );
      if (!query.success) {
        return Promise.resolve({
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Invalid query parameters",
            details: { fieldErrors: query.error.flatten().fieldErrors },
          },
        });
      }
      return read(actor, query.data);
    }, requiredRole);
}

export const mockAdminRole = userRoleSchema.enum.admin;

export function mockMutation<Input, Output>(
  schema: z.ZodType<Input>,
  run: (
    actor: MockActor,
    input: Input,
  ) => ApiResponse<Output> | Promise<ApiResponse<Output>>,
  afterSuccess?: (input: Input) => Promise<void>,
  requiredRole?: UserRole,
) {
  return (request: Request) =>
    withMockSession(async (actor) => {
      if (/^\/api\/(media|publish)(\/|$)/.test(new URL(request.url).pathname)) {
        const data = await parseJsonBody(request, schema);
        const result = await run(actor, data);
        if (result.ok) await afterSuccess?.(data);
        return result;
      }
      const input = schema.safeParse(
        await request.json().catch(() => undefined),
      );
      if (!input.success) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Invalid form submission",
            details: { fieldErrors: input.error.flatten().fieldErrors },
          },
        };
      }
      const result = await run(actor, input.data);
      if (result.ok) await afterSuccess?.(input.data);
      return result;
    }, requiredRole);
}

export function mockAdminMutation<Input, Output>(
  schema: z.ZodType<Input>,
  run: (actor: MockActor, input: Input) => ApiResponse<Output>,
) {
  return mockMutation(schema, run, undefined, mockAdminRole);
}

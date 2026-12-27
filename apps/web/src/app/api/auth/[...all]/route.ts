import { mockEnabled } from "@/lib/config";
import { mockAuthEndpoint } from "@/mocks/auth-endpoints";
import { authGet, authPost } from "@/server/auth-routes";
import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";

type Context = { params: Promise<{ all: string[] }> };

async function handle(request: Request, { params }: Context) {
  const endpoint = (await params).all.join("/");
  try {
    if (mockEnabled) return await mockAuthEndpoint(request, endpoint);
    return request.method === "GET"
      ? await authGet(request, endpoint)
      : await authPost(request, endpoint);
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}

export { handle as GET, handle as POST };

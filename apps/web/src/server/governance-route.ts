import {
  type ApiResponse,
  collectionNameSchema,
  paginationQuerySchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { mockEnabled } from "@/lib/config";
import {
  mockDeleteCollection,
  mockGetCollection,
  mockListCollections,
  mockWriteCollection,
} from "@/mocks/governance-collections";
import { withMockSession } from "@/mocks/route";
import {
  type CollectionKind,
  deleteCollection,
  getCollection,
  listCollections,
  writeCollection,
} from "./governance-collections";
import { handleApiError, okJson, parseJsonBody } from "./http";
import { webLogger } from "./log";
import { queryInput, userRoute } from "./user-route";

type Run<T> = (owner: string) => T | Promise<T>;
type MockRun<T> = (owner: string) => ApiResponse<T> | Promise<ApiResponse<T>>;
type Context = { params: Promise<{ id: string }> };

export function governanceRoute<T, M>(
  request: Request,
  live: Run<T>,
  mock: MockRun<M>,
  status = 200,
) {
  if (mockEnabled) {
    return withMockSession(
      async ({ userId }) => mock(userId),
      undefined,
      status,
    ).catch((error) => handleApiError(error, webLogger));
  }
  return userRoute(request, async ({ id }) => okJson(await live(id), status));
}

export function governanceMutation<T extends z.ZodType, Live, Mock>(
  schema: T,
  live: (owner: string, input: z.output<T>) => Live | Promise<Live>,
  mock: (
    owner: string,
    input: z.output<T>,
  ) => ApiResponse<Mock> | Promise<ApiResponse<Mock>>,
) {
  return (request: Request) =>
    governanceRoute(
      request,
      async (owner) => live(owner, await parseJsonBody(request, schema)),
      async (owner) => mock(owner, await parseJsonBody(request, schema)),
    );
}

export function collectionRoutes(kind: CollectionKind) {
  return {
    GET: (request: Request) =>
      governanceRoute(
        request,
        (owner) =>
          listCollections(
            kind,
            owner,
            queryInput(request, paginationQuerySchema),
          ),
        (owner) =>
          mockListCollections(
            kind,
            owner,
            queryInput(request, paginationQuerySchema),
          ),
      ),
    POST: (request: Request) =>
      governanceRoute(
        request,
        async (owner) =>
          writeCollection(
            kind,
            owner,
            (await parseJsonBody(request, collectionNameSchema)).name,
          ),
        async (owner) =>
          mockWriteCollection(
            kind,
            owner,
            (await parseJsonBody(request, collectionNameSchema)).name,
          ),
        201,
      ),
  };
}

export function collectionItemRoutes(kind: CollectionKind) {
  return {
    GET: (request: Request, { params }: Context) =>
      governanceRoute(
        request,
        async (owner) => getCollection(kind, owner, (await params).id),
        async (owner) => mockGetCollection(kind, owner, (await params).id),
      ),
    PATCH: (request: Request, { params }: Context) =>
      governanceRoute(
        request,
        async (owner) =>
          writeCollection(
            kind,
            owner,
            (await parseJsonBody(request, collectionNameSchema)).name,
            (await params).id,
          ),
        async (owner) =>
          mockWriteCollection(
            kind,
            owner,
            (await parseJsonBody(request, collectionNameSchema)).name,
            (await params).id,
          ),
      ),
    DELETE: (request: Request, { params }: Context) =>
      governanceRoute(
        request,
        async (owner) => deleteCollection(kind, owner, (await params).id),
        async (owner) => mockDeleteCollection(kind, owner, (await params).id),
      ),
  };
}

import { collectionNameSchema, paginationQuerySchema } from "@tikhub/shared";
import type { z } from "zod";
import {
  type CollectionKind,
  deleteCollection,
  getCollection,
  listCollections,
  writeCollection,
} from "./governance-collections";
import { okJson, parseJsonBody } from "./http";
import { queryInput, userRoute } from "./user-route";

type Run<T> = (owner: string) => T | Promise<T>;
type Context = { params: Promise<{ id: string }> };

export function governanceRoute<T>(
  request: Request,
  live: Run<T>,
  status = 200,
) {
  return userRoute(request, async ({ id }) => okJson(await live(id), status));
}

export function governanceMutation<T extends z.ZodType, Live>(
  schema: T,
  live: (owner: string, input: z.output<T>) => Live | Promise<Live>,
) {
  return (request: Request) =>
    governanceRoute(request, async (owner) =>
      live(owner, await parseJsonBody(request, schema)),
    );
}

export function collectionRoutes(kind: CollectionKind) {
  return {
    GET: (request: Request) =>
      governanceRoute(request, (owner) =>
        listCollections(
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
        201,
      ),
  };
}

export function collectionItemRoutes(kind: CollectionKind) {
  return {
    GET: (request: Request, { params }: Context) =>
      governanceRoute(request, async (owner) =>
        getCollection(kind, owner, (await params).id),
      ),
    PATCH: (request: Request, { params }: Context) =>
      governanceRoute(request, async (owner) =>
        writeCollection(
          kind,
          owner,
          (await parseJsonBody(request, collectionNameSchema)).name,
          (await params).id,
        ),
      ),
    DELETE: (request: Request, { params }: Context) =>
      governanceRoute(request, async (owner) =>
        deleteCollection(kind, owner, (await params).id),
      ),
  };
}

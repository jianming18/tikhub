"use client";

import { type QueryClient, useQuery } from "@tanstack/react-query";
import {
  ERROR_CODES,
  type ErrorCode,
  paginatedDataSchema,
} from "@tikhub/shared";
import { useCallback, useRef, useState } from "react";
import type { z } from "zod";
import { fetchApi, jsonPost } from "./api-fetch";

export type WorkspaceError = ErrorCode | "NETWORK";

export class WorkspaceRequestError extends Error {
  constructor(public readonly code: ErrorCode) {
    super(code);
  }
}

export function requestError(error: unknown): WorkspaceError {
  return error instanceof WorkspaceRequestError ? error.code : "NETWORK";
}

// 只在同一会话、同一路径的临时读取故障中沿用上次结果。
export function canRetainWorkspaceData(code: WorkspaceError) {
  return (
    code === "NETWORK" ||
    code === ERROR_CODES.INTERNAL_ERROR ||
    code === ERROR_CODES.RATE_LIMITED ||
    code === ERROR_CODES.RATE_LIMIT_UNAVAILABLE
  );
}

export async function workspaceRequest<T extends z.ZodType>(
  path: string,
  schema: T,
  options?: RequestInit,
): Promise<z.output<T>> {
  const result = await fetchApi(path, schema, options);
  if (!result.ok) throw new WorkspaceRequestError(result.error.code);
  return result.data;
}

export async function readAllPages<T extends z.ZodType>(
  path: string,
  schema: T,
  signal?: AbortSignal,
): Promise<z.output<T>[]> {
  const list = paginatedDataSchema(schema);
  const separator = path.includes("?") ? "&" : "?";
  const read = (page: number) =>
    workspaceRequest(`${path}${separator}page=${page}&pageSize=100`, list, {
      signal,
    });
  const first = await read(1);
  const items = first.items;
  // Bound concurrent page reads and preserve page order.
  for (let page = 2; page <= first.pagination.totalPages; page += 3) {
    const remaining = first.pagination.totalPages - page + 1;
    const pages = await Promise.all(
      Array.from({ length: Math.min(3, remaining) }, (_, index) =>
        read(page + index),
      ),
    );
    for (const result of pages) items.push(...result.items);
  }
  return items;
}

export function jsonMutation(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  data: unknown,
): RequestInit {
  return { ...jsonPost(data), method };
}

// key 是缓存键的附加项：刷新计数或会话用户 id；同一 path 下 key 变化视为新查询。
export function workspaceQueryOptions<T extends z.ZodType>(
  path: string | null,
  schema: T,
  key: string | number = 0,
  method: "GET" | "POST" = "GET",
) {
  return {
    queryKey: ["workspace", method, path, key] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      try {
        return await workspaceRequest(path as string, schema, {
          signal,
          method,
        });
      } catch (error) {
        throw requestError(error);
      }
    },
  };
}

export function prefetchWorkspaceQuery<T extends z.ZodType>(
  queryClient: QueryClient,
  path: string,
  schema: T,
  key: string | number = 0,
  method: "GET" | "POST" = "GET",
) {
  void queryClient.prefetchQuery(
    workspaceQueryOptions(path, schema, key, method),
  );
}

export function useWorkspaceQuery<T extends z.ZodType>(
  path: string | null,
  schema: T,
  key: string | number = 0,
  method: "GET" | "POST" = "GET",
  onRefreshError: "clear" | "retain" = "clear",
) {
  const query = useQuery<z.output<T>, WorkspaceError>({
    ...workspaceQueryOptions(path, schema, key, method),
    enabled: !!path,
    placeholderData:
      onRefreshError === "retain"
        ? (previous, previousQuery) =>
            previousQuery?.queryKey[1] === method &&
            previousQuery?.queryKey[2] === path
              ? previous
              : undefined
        : undefined,
  });
  const refetch = query.refetch;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  if (!path) {
    return {
      data: undefined,
      error: undefined,
      loading: false,
      reload,
    };
  }
  const error = query.error ?? undefined;
  const retain =
    onRefreshError === "retain" && error
      ? canRetainWorkspaceData(error)
      : false;
  return {
    data: error && !retain ? undefined : query.data,
    error,
    loading: query.isPending,
    reload,
  };
}

export function useWorkspaceAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<WorkspaceError>();
  const busy = useRef(false);

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError(undefined);
    setPending(true);
    try {
      await action();
    } catch (error) {
      setError(requestError(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return {
    pending,
    error,
    run,
    clear: () => setError(undefined),
  };
}

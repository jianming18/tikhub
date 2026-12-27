"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import type { z } from "zod";
import { useDevSession } from "@/lib/dev-session";
import {
  readAllPages,
  requestError,
  type WorkspaceError,
} from "@/lib/workspace-api";

export const publishPagesQueryKey = ["publish-pages"] as const;

export function usePublishPages<T extends z.ZodType>(
  path: string,
  schema: T,
  revision: number,
) {
  const { userId } = useDevSession();
  const enabled = Boolean(userId && path);
  const query = useQuery<z.output<T>[], WorkspaceError>({
    queryKey: [...publishPagesQueryKey, userId ?? "", path, revision],
    enabled,
    queryFn: async ({ signal }) => {
      try {
        return await readAllPages(path, schema, signal);
      } catch (error) {
        throw requestError(error);
      }
    },
  });
  const refetch = query.refetch;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);
  const error = query.error ?? undefined;
  return {
    items: error ? undefined : query.data,
    error,
    loading: enabled && query.isPending,
    reload,
  };
}

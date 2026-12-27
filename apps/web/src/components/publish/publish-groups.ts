"use client";

import { accountListSchema } from "@tikhub/shared";
import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { useCollectionOptions } from "@/components/governance/collection-manager";
import { useWorkspaceQuery } from "@/lib/workspace-api";

const maxAgeMs = 5 * 60_000;

export function usePublishDirectory() {
  const [enabled, setEnabled] = useState(false);
  const [revision, setRevision] = useState(0);
  const lastRead = useRef(0);
  const accounts = useWorkspaceQuery(
    "/api/accounts",
    accountListSchema,
    revision,
    "GET",
    "retain",
  );
  const groups = useCollectionOptions("groups", revision, {
    enabled,
    retain: true,
  });
  const refresh = useCallback(() => {
    lastRead.current = Date.now();
    setRevision((value) => value + 1);
  }, []);
  const activate = useCallback(() => {
    setEnabled(true);
    if (Date.now() - lastRead.current >= maxAgeMs) refresh();
  }, [refresh]);
  useEffect(() => {
    lastRead.current = Date.now();
  }, []);
  useEffect(() => {
    function visible() {
      if (document.visibilityState !== "visible") return;
      if (enabled) refresh();
      else lastRead.current = 0;
    }
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [enabled, refresh]);

  return {
    accounts,
    groups: {
      activate,
      options: groups.options,
      loading: groups.loading || accounts.loading,
      error: groups.error ?? accounts.error,
      refresh,
      refreshIfStale() {
        if (
          Date.now() - lastRead.current >= maxAgeMs &&
          !groups.loading &&
          !accounts.loading
        )
          refresh();
      },
    },
  };
}

export const PublishGroups = createContext<
  ReturnType<typeof usePublishDirectory>["groups"] | null
>(null);

"use client";

import { type AuthFlags, authFlagsSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { Skeleton } from "@/components/shadcn/skeleton";
import { fetchApi } from "@/lib/api-fetch";

type Preview = {
  flags: AuthFlags | null;
  failed: boolean;
};

const AuthPreviewContext = createContext<Preview | null>(null);

export function AuthPreviewProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<AuthFlags | null>(null);
  const [failed, setFailed] = useState(false);
  const loadFlags = useCallback(async (signal?: AbortSignal) => {
    setFailed(false);
    try {
      const response = await fetchApi("/api/auth/config", authFlagsSchema, {
        signal,
      });
      if (signal?.aborted) return;
      if (response.ok) setFlags(response.data);
      else setFailed(true);
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadFlags(controller.signal);
    return () => controller.abort();
  }, [loadFlags]);

  return (
    <AuthPreviewContext value={{ flags, failed }}>
      {children}
    </AuthPreviewContext>
  );
}

export function useAuthPreview() {
  const preview = useContext(AuthPreviewContext);
  if (!preview) throw new Error("Auth preview context is missing");
  return preview;
}

export function AuthGate({
  children,
  page = "setup",
}: {
  children: ReactNode;
  page?: "login" | "register" | "forgot" | "setup";
}) {
  const t = useTranslations("Auth");
  const { flags, failed } = useAuthPreview();
  if (failed)
    return (
      <div role="alert" className="text-sm text-destructive">
        {t("requestFailed")}
      </div>
    );
  if (!flags)
    return (
      <div
        role="status"
        aria-label={t("loading")}
        className="flex min-w-0 flex-col gap-4"
      >
        {[1, 2, 3, 4]
          .slice(0, { login: 2, register: 4, forgot: 1, setup: 2 }[page])
          .map((row) => (
            <div key={row} className="flex min-w-0 flex-col gap-1.5">
              <Skeleton className="h-[14px] w-[32%]" />
              <Skeleton className="h-[36px]" />
            </div>
          ))}
        {page === "register" && <Skeleton className="h-[44px]" />}
        <Skeleton className="h-[40px]" />
      </div>
    );
  return children;
}

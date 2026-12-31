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

export function AuthGate({ children }: { children: ReactNode }) {
  const t = useTranslations("Auth");
  const { flags, failed } = useAuthPreview();
  if (failed)
    return (
      <div role="alert" className="text-sm text-negative">
        {t("requestFailed")}
      </div>
    );
  if (!flags) return null;
  return children;
}

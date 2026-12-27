"use client";

import { IconFlask } from "@tabler/icons-react";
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
import { Button } from "@/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/shadcn/dialog";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Switch } from "@/components/shadcn/switch";
import { fetchApi, jsonPost } from "@/lib/api-fetch";

type Preview = {
  enabled: boolean;
  flags: AuthFlags | null;
  failed: boolean;
  saving: boolean;
  saveFailed: boolean;
  setFlag: (key: keyof AuthFlags, value: boolean) => void;
};

const AuthPreviewContext = createContext<Preview | null>(null);
const flagKeys = ["initialized", "registrationEnabled", "smtpEnabled"] as const;

export function AuthPreviewProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const [flags, setFlags] = useState<AuthFlags | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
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

  async function setFlag(key: keyof AuthFlags, value: boolean) {
    if (!enabled || !flags || saving) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const result = await fetchApi(
        "/api/setup/mock-state",
        authFlagsSchema,
        jsonPost({ ...flags, [key]: value }),
      );
      if (result.ok) setFlags(result.data);
      else setSaveFailed(true);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AuthPreviewContext
      value={{
        enabled,
        flags,
        failed,
        saving,
        saveFailed,
        setFlag,
      }}
    >
      {children}
    </AuthPreviewContext>
  );
}

export function useAuthPreview() {
  const preview = useContext(AuthPreviewContext);
  if (!preview) throw new Error("Auth preview context is missing");
  return preview;
}

export function AuthPreviewSwitches() {
  const t = useTranslations("Auth");
  const { enabled, flags, setFlag, saving, saveFailed } = useAuthPreview();
  if (!enabled) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button aria-label={t("previewControls")} variant="ghost" size="icon">
          <IconFlask size={20} aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="w-80">
        <DialogTitle className="mb-4">{t("previewControls")}</DialogTitle>
        <div className="flex min-w-0 flex-col gap-4">
          {flagKeys.map((key) => (
            <div key={key} className="flex items-center justify-between">
              <label htmlFor={key}>{t(`flags.${key}`)}</label>
              <Switch
                id={key}
                checked={flags?.[key] ?? false}
                disabled={!flags || saving}
                onCheckedChange={(checked) => setFlag(key, checked)}
              />
            </div>
          ))}
          {saveFailed && (
            <div role="alert" className="text-sm text-destructive">
              {t("updateFailed")}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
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

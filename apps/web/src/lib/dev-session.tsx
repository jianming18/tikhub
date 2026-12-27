"use client";

import {
  ERROR_CODES,
  type Profile,
  type ProfileUser,
  profileSchema,
  type UserRole,
} from "@tikhub/shared";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  requestError,
  type WorkspaceError,
  workspaceRequest,
} from "./workspace-api";

type Session = { role: UserRole; userId: string };
type ProfileState = {
  userId: string;
  data?: Profile;
  error?: { code: WorkspaceError; revision: string };
};
type DevSession = {
  role: UserRole | null;
  userId: string | null;
  user: ProfileUser | undefined;
  profile: Profile | undefined;
  profileError: WorkspaceError | undefined;
  retryProfile: () => void;
  acceptProfile: (data: Profile) => void;
};

const DevSessionContext = createContext<DevSession | null>(null);

export function DevSessionProvider({
  initialSession,
  realUser,
  children,
}: {
  initialSession: Session | null;
  realUser?: ProfileUser;
  children: ReactNode;
}) {
  const role = initialSession?.role ?? null;
  const userId = initialSession?.userId ?? null;
  const [profile, setProfile] = useState<ProfileState>();
  const [attempt, setAttempt] = useState(0);
  const revision = String(attempt);
  const retryProfile = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const acceptProfile = useCallback(
    (data: Profile) => {
      if (userId && data.user.id === userId) setProfile({ userId, data });
    },
    [userId],
  );

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    workspaceRequest("/api/settings/profile", profileSchema, { signal }).then(
      (data) => {
        if (signal.aborted) return;
        setProfile(
          data.user.id === userId
            ? { userId, data }
            : { userId, error: { code: ERROR_CODES.UNAUTHORIZED, revision } },
        );
      },
      (error) => {
        if (!signal.aborted)
          setProfile((previous) => ({
            userId,
            data: previous?.userId === userId ? previous.data : undefined,
            error: { code: requestError(error), revision },
          }));
      },
    );
    return () => controller.abort();
  }, [userId, revision]);

  const currentProfile = profile?.userId === userId ? profile : undefined;
  const profileError =
    currentProfile?.error?.revision === revision
      ? currentProfile.error.code
      : undefined;
  const value = useMemo(
    () => ({
      role,
      userId,
      user: currentProfile?.data?.user ?? realUser,
      profile: currentProfile?.data,
      profileError,
      retryProfile,
      acceptProfile,
    }),
    [
      realUser,
      role,
      userId,
      currentProfile?.data,
      profileError,
      retryProfile,
      acceptProfile,
    ],
  );
  return <DevSessionContext value={value}>{children}</DevSessionContext>;
}

export function useDevSession() {
  const context = useContext(DevSessionContext);
  if (!context) throw new Error("Dev session context is missing");
  return context;
}

"use client";

import {
  ERROR_CODES,
  type Profile,
  type ProfileUser,
  profileSchema,
  type UserRole,
  userRoleSchema,
} from "@tikhub/shared";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { changeDevRole } from "./change-dev-role";
import {
  requestError,
  type WorkspaceError,
  workspaceRequest,
} from "./workspace-api";

const storageKey = "tikhub-dev-role";

type Session = { role: UserRole; userId: string; restoreFromStorage: boolean };
type ProfileState = {
  userId: string;
  data?: Profile;
  error?: { code: WorkspaceError; revision: string };
};
type DevSession = {
  mock: boolean;
  role: UserRole | null;
  userId: string | null;
  pending: boolean;
  roleError: boolean;
  selectRole: (role: UserRole) => void;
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
  const [pending, startTransition] = useTransition();
  const [roleError, setRoleError] = useState(false);
  const [profile, setProfile] = useState<ProfileState>();
  const [attempt, setAttempt] = useState(0);
  const restored = useRef(false);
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
  const selectRole = useCallback((nextRole: UserRole) => {
    setRoleError(false);
    startTransition(async () => {
      try {
        const response = await changeDevRole(nextRole);
        if (!response.ok) {
          setRoleError(true);
          return;
        }
        try {
          localStorage.setItem(storageKey, response.data);
        } catch {
          // The server cookie also preserves the session when browser storage is blocked.
        }
      } catch {
        setRoleError(true);
      }
    });
  }, []);

  useEffect(() => {
    if (!initialSession?.restoreFromStorage || restored.current) return;
    restored.current = true;
    try {
      const stored = userRoleSchema.safeParse(localStorage.getItem(storageKey));
      if (stored.success && stored.data !== initialSession.role)
        selectRole(stored.data);
    } catch {
      // The server default covers browsers without local storage.
    }
  }, [initialSession, selectRole]);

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
      mock: !realUser,
      role,
      userId,
      pending,
      roleError,
      selectRole,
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
      pending,
      roleError,
      selectRole,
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

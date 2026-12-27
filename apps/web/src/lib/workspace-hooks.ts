import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export const DESKTOP_TOOLBAR_QUERY = "(min-width: 75em)";

export function useDisclosure() {
  const [opened, set] = useState(false);
  return [
    opened,
    {
      open: () => set(true),
      close: () => set(false),
      toggle: () => set((value) => !value),
    },
  ] as const;
}
export function useMediaQuery(query: string) {
  return useMediaQueryState(query) ?? false;
}
export function useMediaQueryState(query: string): boolean | undefined {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => undefined,
  );
}
export function useDebouncedValue<T>(
  value: T,
  delay: number,
  immediateEmpty = false,
) {
  const [current, set] = useState(value);
  useEffect(() => {
    // 清空后立即重新输入时，不能复用清空前的搜索词。
    if (immediateEmpty && !value) {
      set(value);
      return;
    }
    const timer = setTimeout(() => set(value), delay);
    return () => clearTimeout(timer);
  }, [delay, immediateEmpty, value]);
  return immediateEmpty && !value ? value : current;
}

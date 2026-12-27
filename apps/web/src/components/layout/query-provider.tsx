"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { installClientErrorListeners } from "@/lib/client-errors";

export function QueryProvider({ children }: { children: ReactNode }) {
  useEffect(() => installClientErrorListeners(), []);
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // 对齐 Supabase Studio：默认 1 分钟内视为新鲜，切回页签秒出且不重复请求。
            staleTime: 60_000,
            gcTime: 5 * 60_000,
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

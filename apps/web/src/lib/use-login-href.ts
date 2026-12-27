"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { loginHrefWithNext } from "./login-next";

export function useLoginHref() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const current = query ? `${pathname}?${query}` : pathname;
  return loginHrefWithNext(current);
}

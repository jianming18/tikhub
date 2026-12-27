import type { ReactNode } from "react";
import { AuthShell } from "@/components/layout/auth-shell";
import { mockEnabled } from "@/lib/config";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthShell mock={mockEnabled}>{children}</AuthShell>;
}

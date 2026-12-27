"use client";
import type { ReactNode } from "react";
import { SectionCard } from "@/components/shadcn/sections";
export function SettingsSection({
  title,
  description,
  toggle,
  className,
  children,
}: {
  title?: string;
  description?: string;
  toggle?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      description={description}
      toggle={toggle}
      className={className}
      data-admin-section
    >
      {children}
    </SectionCard>
  );
}

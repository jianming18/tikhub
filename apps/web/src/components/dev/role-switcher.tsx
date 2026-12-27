"use client";

import { IconArrowsExchange } from "@tabler/icons-react";
import { userRoleSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { Button } from "@/components/shadcn/button";
import { Hint } from "@/components/shadcn/workspace-elements";
import { useDevSession } from "@/lib/dev-session";

export function RoleSwitcher() {
  const t = useTranslations("Shell");
  const { mock, role, pending, selectRole } = useDevSession();
  if (!mock || !role) return null;
  const next =
    role === userRoleSchema.enum.admin
      ? userRoleSchema.enum.user
      : userRoleSchema.enum.admin;
  const label = t("switchRole", { role: t(`roles.${next}`) });
  return (
    <>
      <Hint label={label}>
        <Button
          variant="ghost"
          aria-busy={pending}
          disabled={!!pending}
          className="hidden sm:flex"
          onClick={() => selectRole(next)}
          aria-label={label}
        >
          {t("devRole", { role: t(`roles.${role}`) })}
        </Button>
      </Hint>
      <Button
        size="icon"
        variant="ghost"
        aria-busy={pending}
        disabled={!!pending}
        className="hidden sm:hidden"
        onClick={() => selectRole(next)}
        aria-label={label}
      >
        <IconArrowsExchange size={19} aria-hidden="true" />
      </Button>
    </>
  );
}

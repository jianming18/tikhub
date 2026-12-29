"use client";
import { IconChevronDown, IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/shadcn/button";
import {
  DESKTOP_TOOLBAR_QUERY,
  useMediaQueryState,
} from "@/lib/workspace-hooks";

// 断点切换只改变布局，不重建图表查询或列表条件。
export function CompactGroup({
  label,
  children,
  error,
  summary,
  trigger,
}: {
  label: string;
  children: ReactNode;
  error?: unknown;
  summary?: ReactNode;
  trigger?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wide = useMediaQueryState(DESKTOP_TOOLBAR_QUERY);
  useEffect(() => {
    if (error) setOpen(true);
  }, [error]);
  const collapsed = wide === false;
  const expanded = !collapsed || open;
  return (
    <>
      {collapsed && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            variant="outline"
            ref={trigger}
            aria-controls={id}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {label}
            {
              <IconChevronDown
                size={16}
                style={{ transform: open ? "rotate(180deg)" : undefined }}
              />
            }
          </Button>
          {!open && summary}
        </div>
      )}
      <div className="contents" id={id} data-expanded={open}>
        {expanded && children}
      </div>
    </>
  );
}
export function ActiveFilters({
  values,
  reset,
  resetLabel,
}: {
  values: { id: string; label: string; clear: () => void }[];
  reset?: () => void;
  resetLabel?: string;
}) {
  const business = useTranslations("Business");
  const admin = useTranslations("Admin");
  const groupRef = useRef<HTMLDivElement>(null);
  const active = values.filter((item) => item.label);
  if (!active.length) return null;

  function restoreFocus(removedId?: string, index = 0) {
    const container = groupRef.current;
    const scope =
      container?.closest<HTMLElement>("section") ?? container?.parentElement;
    if (removedId !== undefined && container) {
      const remaining = active.filter((item) => item.id !== removedId);
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) {
        const target = Array.from(
          container.querySelectorAll<HTMLButtonElement>("button[data-chip]"),
        ).find((button) => button.dataset.chip === next.id);
        if (target) {
          target.focus({ preventScroll: true });
          return;
        }
      }
    }
    const fallback =
      scope?.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select:not([disabled])',
      ) ?? scope?.querySelector<HTMLElement>('[role="region"][tabindex]');
    fallback?.focus({ preventScroll: true });
  }

  return (
    <div
      className="flex min-w-0 items-center flex-wrap gap-2 mb-2"
      ref={groupRef}
    >
      {active.map(({ id, label, clear }, index) => (
        <Button
          size="sm"
          variant="outline"
          key={id}
          data-chip={id}
          onClick={() => {
            restoreFocus(id, index);
            clear();
          }}
          aria-label={`${business("clear")} · ${label}`}
        >
          {label}
          {<IconX size={13} />}
        </Button>
      ))}
      {reset && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            restoreFocus();
            reset();
          }}
        >
          {resetLabel ?? admin("resetFilters")}
        </Button>
      )}
    </div>
  );
}

export function MoreFilters({
  values,
  order,
  children,
}: {
  values: { id: string; label: string; clear: () => void }[];
  order?: string;
  children: ReactNode;
}) {
  const t = useTranslations("AdminInsights.layout");
  const trigger = useRef<HTMLButtonElement>(null);
  const business = useTranslations("Business");
  return (
    <CompactGroup
      trigger={trigger}
      label={t("moreFilters")}
      summary={
        <>
          {order && (
            <div className="m-0 text-xs text-muted-foreground">{order}</div>
          )}
          {values.map(
            ({ id, label, clear }) =>
              label && (
                <Button
                  size="sm"
                  variant="ghost"
                  key={id}
                  onClick={() => {
                    trigger.current?.focus({ preventScroll: true });
                    clear();
                  }}
                  aria-label={`${business("clear")} · ${label}`}
                >
                  {label}
                  {<IconX size={14} />}
                </Button>
              ),
          )}
        </>
      }
    >
      {children}
    </CompactGroup>
  );
}

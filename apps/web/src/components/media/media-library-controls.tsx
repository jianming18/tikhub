"use client";

import { IconLayoutGrid, IconList, IconSearch } from "@tabler/icons-react";
import { mediaQuickFilterSchema, mediaSortSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Button } from "@/components/shadcn/button";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import { ToolbarSlot } from "@/components/shadcn/workspace-elements";
import { ChoiceField, TextField } from "@/components/shadcn/workspace-fields";
import { DESKTOP_TOOLBAR_QUERY } from "@/lib/workspace-hooks";

export type MediaFilters = {
  search: string;
  quick: string | null;
  sort: string | null;
  ownerId: string | null;
};

export function MediaLibraryControls({
  filters,
  total,
  filtering,
  selectPage,
  bulkActions,
  desktop,
  searchInput,
  view,
  ownerOptions,
  onView,
  onFilter,
}: {
  filters: MediaFilters;
  total?: number;
  filtering: boolean;
  selectPage: ReactNode;
  bulkActions?: ReactNode;
  desktop: boolean | undefined;
  searchInput: RefObject<HTMLInputElement | null>;
  view: string;
  ownerOptions?: { value: string; label: string }[];
  onView: (view: string) => void;
  onFilter: (patch: Partial<MediaFilters>) => void;
}) {
  const t = useTranslations("Media");
  const governance = useTranslations("Governance");
  const { search, quick, sort, ownerId } = filters;
  const restoreSearchFocus = useRef(false);
  useEffect(() => {
    const media = window.matchMedia(DESKTOP_TOOLBAR_QUERY);
    const onChange = () => {
      if (
        searchInput.current &&
        document.activeElement === searchInput.current
      ) {
        restoreSearchFocus.current = true;
      }
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [searchInput]);
  useEffect(() => {
    if (desktop === undefined || !restoreSearchFocus.current) return;
    restoreSearchFocus.current = false;
    searchInput.current?.focus();
  }, [desktop, searchInput]);
  const quickOptions = [
    { value: "all", label: t("allVideos") },
    ...mediaQuickFilterSchema.options.map((value) => ({
      value,
      label: governance(`quick.${value}`),
    })),
  ];
  function changeQuick(value: string | null) {
    onFilter({ quick: value === "all" ? null : value });
  }
  const count = total !== undefined && (
    <p className="m-0 whitespace-nowrap text-sm text-muted-foreground tabular-nums">
      {t(filtering ? "matches" : "count", { count: total })}
    </p>
  );

  const input = (
    <TextField
      className="w-[clamp(20rem,25vw,26.25rem)] max-w-full [&_input::placeholder]:text-muted-foreground"
      ref={searchInput}
      aria-label={t("search")}
      placeholder={t("search")}
      startIcon={<IconSearch size={16} />}
      value={search}
      maxLength={255}
      onChange={(event) => onFilter({ search: event.currentTarget.value })}
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-2 [&_input::placeholder]:text-muted-foreground [&_button[role=checkbox][data-state=unchecked]]:border-muted-foreground [&_[role=radiogroup]]:border [&_[role=radiogroup]]:border-solid [&_[role=radiogroup]]:border-border [&_[role=radiogroup]]:bg-[color-mix(in_srgb,var(--color-panel)_92%,var(--color-muted-foreground))]">
      {desktop === true ? (
        <ToolbarSlot target="#media-search">{input}</ToolbarSlot>
      ) : desktop === false ? (
        input
      ) : null}
      {desktop === true ? (
        <ToolbarSlot target="#media-count">{count}</ToolbarSlot>
      ) : desktop === false ? (
        <div className="justify-between flex min-w-0 flex-wrap items-center gap-4">
          {count}
          {selectPage}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-solid border-border pb-2">
        <fieldset
          className="m-0 flex min-w-0 flex-wrap items-center gap-3 overflow-x-auto border-0 p-0 [scrollbar-width:thin] @max-[45rem]:gap-2 @max-[45rem]:overflow-visible @max-[45rem]:[&>button]:hidden [&>button]:flex [&>button]:min-h-9 [&>button]:flex-none [&>button]:items-center [&>button]:gap-1 [&>button]:whitespace-nowrap [&>button]:border-b-2 [&>button]:border-solid [&>button]:border-transparent [&>button]:px-1 [&>button]:text-sm [&>button]:font-medium [&>button]:text-muted-foreground [&>button]:motion-safe:transition-[border-color,box-shadow,color] [&>button]:motion-safe:duration-[160ms] [&>button:focus-visible]:outline-offset-[-3px] [&>button:hover]:text-foreground [&>button[aria-pressed=true]]:border-current [&>button[aria-pressed=true]]:font-semibold [&>button[aria-pressed=true]]:text-focus"
          aria-label={governance("quickFilter")}
        >
          <ChoiceField
            className="hidden @max-[45rem]:block @max-[45rem]:min-w-[8rem] @max-[45rem]:flex-1"
            aria-label={governance("quickFilter")}
            options={quickOptions}
            value={quick ?? "all"}
            onChange={changeQuick}
          />
          {quickOptions.map(({ value, label }) => (
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              key={value}
              aria-pressed={(quick ?? "all") === value}
              onClick={() => changeQuick(value)}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <div className="flex min-w-0 flex-wrap items-center gap-2 @max-[42rem]:w-full @max-[42rem]:justify-between @max-[42rem]:[&>button]:px-2">
          {desktop === true && selectPage}
          {bulkActions}
          {ownerOptions && ownerOptions.length > 0 && (
            <ChoiceField
              aria-label={t("ownerFilter")}
              width="default"
              className="@max-[42rem]:min-w-[8rem] @max-[42rem]:flex-1"
              value={ownerId ?? "all"}
              onChange={(value) =>
                onFilter({ ownerId: value === "all" ? null : value })
              }
              options={[
                { value: "all", label: t("allOwners") },
                ...ownerOptions,
              ]}
            />
          )}
          <ChoiceField
            aria-label={t("sort")}
            width="compact"
            className="@max-[42rem]:min-w-[8rem] @max-[42rem]:flex-1"
            value={sort ?? mediaSortSchema.enum.newest}
            onChange={(value) =>
              onFilter({
                sort: value === mediaSortSchema.enum.newest ? null : value,
              })
            }
            options={mediaSortSchema.options.map((value) => ({
              value,
              label: t(`sortOptions.${value}`),
            }))}
          />
          <SegmentedGroup
            aria-label={governance("mediaView")}
            value={view}
            onValueChange={onView}
          >
            {["grid", "list"].map((value, index) => {
              const Icon = [IconLayoutGrid, IconList][index];
              const label = governance(`views.${value}`);
              return (
                <SegmentedItem key={value} value={value}>
                  <span
                    title={label}
                    className="flex items-center justify-center gap-1 @max-[56rem]:[&_span]:sr-only"
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                </SegmentedItem>
              );
            })}
          </SegmentedGroup>
        </div>
      </div>
      {(search || ownerId || (filtering && total === 0)) && (
        <div className="gap-2 flex min-w-0 flex-wrap items-center">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onFilter({
                search: "",
                quick: null,
                ownerId: null,
              });
              searchInput.current?.focus();
            }}
          >
            {t("clearFilters")}
          </Button>
        </div>
      )}
    </div>
  );
}

import type { TablerIcon } from "@tabler/icons-react";

export function PublishLabel({
  icon: Icon,
  children,
}: {
  icon: TablerIcon;
  children: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-[8px]">
      <span
        className="inline-grid size-[1.625rem] place-items-center rounded-control bg-muted text-muted-foreground"
        aria-hidden="true"
      >
        <Icon size={16} stroke={1.75} />
      </span>
      {children}
    </span>
  );
}

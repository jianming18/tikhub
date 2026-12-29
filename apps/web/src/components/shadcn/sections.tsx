import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Card } from "./card";

type HeaderProps = {
  title: ReactNode;
  toggle?: ReactNode;
  description?: string;
  actions?: ReactNode;
};
function Heading({
  title,
  toggle,
  description,
  actions,
  page,
}: HeaderProps & { page?: boolean }) {
  const Title = page ? "h1" : "h2";
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-[1_1_10rem] wrap-anywhere">
        <div className="flex flex-wrap items-center gap-3">
          <Title
            className={cn("m-0 font-semibold", page ? "text-2xl" : "text-base")}
          >
            {title}
          </Title>
          {toggle}
        </div>
        {description && (
          <p className="m-0 mt-1 text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-2 [&>*]:min-w-0 [&>*]:max-w-full">
          {actions}
        </div>
      )}
    </div>
  );
}
export function PageHeader(props: HeaderProps) {
  return <Heading {...props} page />;
}
export function SectionCard({
  title,
  toggle,
  description,
  actions,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title"> & Partial<HeaderProps>) {
  return (
    <Card className={cn("p-[var(--panel-padding)]", className)} {...props}>
      {title ? (
        <div className="flex min-w-0 flex-col gap-4">
          <Heading {...{ title, toggle, description, actions }} />
          {children}
        </div>
      ) : (
        children
      )}
    </Card>
  );
}
export function SectionBlock({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-4 border-t border-solid border-border pt-[var(--panel-padding)]">
      {children}
    </div>
  );
}
export function EmptyState({
  children,
  action,
  className,
  ...props
}: ComponentProps<"div"> & { action?: ReactNode }) {
  if (!children && !action) return null;
  return (
    <div
      className={cn("flex min-w-0 flex-wrap gap-2 py-2", className)}
      {...props}
    >
      {children}
      {action}
    </div>
  );
}

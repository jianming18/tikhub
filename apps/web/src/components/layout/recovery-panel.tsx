import type { ReactNode } from "react";
import { Card } from "@/components/shadcn/card";

export function RecoveryPanel({
  code,
  title,
  description,
  children,
}: {
  code?: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="px-4 grid min-h-[calc(100dvh-var(--app-shell-header-offset,0px)-3rem)] place-items-center">
      <Card className="max-w-[30rem] w-full p-5">
        <div className="flex min-w-0 flex-col gap-4 items-center text-center">
          {code && (
            <p className="m-0 text-muted-foreground text-sm font-semibold font-mono">
              {code}
            </p>
          )}
          <h1 className="m-0 font-bold text-2xl">{title}</h1>
          <p className="m-0 text-muted-foreground text-sm">{description}</p>
          <div className="flex min-w-0 items-center flex-wrap gap-3 justify-center">
            {children}
          </div>
        </div>
      </Card>
    </div>
  );
}
